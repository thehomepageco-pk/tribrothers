import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, apiForm } from '@/api/client'
import { cachedApi, peekListCache } from '@/lib/listCache'
import { DocumentManager } from '@/components/DocumentManager'
import { RowActionsMenu } from '@/components/RowActionsMenu'
import { SearchableSelect } from '@/components/SearchableSelect'
import { Info } from '@/components/ui/Info'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useSelection } from '@/hooks/useSelection'
import { useSort } from '@/hooks/useSort'
import { useUrlSearch } from '@/hooks/useUrlSearch'
import { compareValues, errorMessage, includesText, unwrapList } from '@/lib/entity'
import { formatDate, formatMoney, nameOf } from '@/lib/utils'
import type { Broker } from '@/types'

type SortKey = 'name' | 'companyName' | 'contactPerson' | 'createdAt'

type FormState = {
  name: string
  companyName: string
  contactPerson: string
  phone: string
  email: string
  address: string
  notes: string
  showAsNew: boolean
}

const EMPTY_FORM: FormState = {
  name: '',
  companyName: '',
  contactPerson: '',
  phone: '',
  email: '',
  address: '',
  notes: '',
  showAsNew: false,
}

const TEXT_KEYS = ['companyName', 'contactPerson', 'phone', 'email', 'address', 'notes'] as const

function formFromBroker(b: Broker): FormState {
  return {
    name: b.name || '',
    companyName: b.companyName || '',
    contactPerson: b.contactPerson || '',
    phone: b.phone || '',
    email: b.email || '',
    address: b.address || '',
    notes: b.notes || '',
    showAsNew: !!b.showAsNew,
  }
}

function initials(text: string) {
  return (
    text
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0] || '')
      .join('')
      .toUpperCase() || '?'
  )
}

/** Normalises POST/PUT/DELETE-document responses (plain broker or `{ broker }`). */
function brokerFromResponse(data: unknown): Broker | null {
  if (!data || typeof data !== 'object') return null
  const obj = data as { broker?: Broker; _id?: string }
  if (obj.broker && obj.broker._id) return obj.broker
  return obj._id ? (data as Broker) : null
}

export default function BrokersPage() {
  const { canEdit, canDelete } = useAuth()
  const { toast } = useToast()
  const { confirm } = useConfirm()
  const [searchParams, setSearchParams] = useSearchParams()

  const [brokers, setBrokers] = useState<Broker[]>([])
  const [loading, setLoading] = useState(true)
  const { search, setSearch, highlightId } = useUrlSearch()
  const [companyFilter, setCompanyFilter] = useState('')
  const [newOnly, setNewOnly] = useState(false)
  const [docsFilter, setDocsFilter] = useState<'all' | 'with' | 'without'>('all')
  const sort = useSort<SortKey>('name')

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Broker | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [newFiles, setNewFiles] = useState<File[]>([])
  const [saving, setSaving] = useState(false)
  const [docBusy, setDocBusy] = useState(false)

  const [detail, setDetail] = useState<Broker | null>(null)

  const load = useCallback(async () => {
    const cached = peekListCache<unknown>('/api/brokers')
    if (cached) {
      setBrokers(unwrapList<Broker>(cached))
      setLoading(false)
    } else {
      setLoading(true)
    }
    try {
      setBrokers(unwrapList<Broker>(await cachedApi<unknown>('/api/brokers')))
    } catch (err) {
      toast(errorMessage(err, 'Failed to load brokers'), 'error')
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    document.title = 'Brokers | TRI Dashboard'
  }, [])

  const companyOptions = useMemo(
    () => [
      { value: '', label: 'All companies' },
      ...[...new Set(brokers.map((b) => (b.companyName || '').trim()).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b))
        .map((c) => ({ value: c, label: c })),
    ],
    [brokers],
  )

  const newCount = useMemo(() => brokers.filter((b) => b.showAsNew).length, [brokers])

  const filtered = useMemo(() => {
    const list = brokers.filter((b) => {
      if (newOnly && !b.showAsNew) return false
      if (companyFilter && (b.companyName || '').trim() !== companyFilter) return false
      const docCount = (b.documents || []).length
      if (docsFilter === 'with' && docCount === 0) return false
      if (docsFilter === 'without' && docCount > 0) return false
      return includesText(
        [b.name, b.companyName, b.contactPerson, b.phone, b.email, b.address, b.notes],
        search,
      )
    })
    const accessor = (b: Broker): unknown => {
      switch (sort.key) {
        case 'companyName':
          return b.companyName
        case 'contactPerson':
          return b.contactPerson
        case 'createdAt':
          return b.createdAt ? new Date(b.createdAt).getTime() : 0
        default:
          return b.name
      }
    }
    const mult = sort.dir === 'asc' ? 1 : -1
    return [...list].sort((a, b) => mult * compareValues(accessor(a), accessor(b)))
  }, [brokers, search, companyFilter, newOnly, docsFilter, sort.key, sort.dir])

  const selection = useSelection(filtered)
  const [bulkDeleting, setBulkDeleting] = useState(false)

  async function deleteSelected() {
    if (!selection.count || bulkDeleting) return
    if (!(await confirm({
      title: 'Delete brokers?',
      message: `Delete ${selection.count} selected broker(s)? This cannot be undone.`,
      confirmLabel: 'Yes, Delete',
      tone: 'danger',
    }))) return
    setBulkDeleting(true)
    let ok = 0
    const failures: string[] = []
    for (const id of selection.selectedIds) {
      try {
        await api(`/api/brokers/${id}`, { method: 'DELETE' })
        ok += 1
      } catch (err) {
        const b = brokers.find((x) => x._id === id)
        failures.push(`${b?.name || id}: ${errorMessage(err, 'failed')}`)
      }
    }
    if (ok) toast(`Deleted ${ok} broker(s)`, 'success')
    if (failures.length) toast(failures[0] + (failures.length > 1 ? ` (+${failures.length - 1} more)` : ''), 'error')
    selection.clear()
    setBulkDeleting(false)
    await load()
  }

  const openCreate = useCallback(() => {
    setEditing(null)
    setForm(EMPTY_FORM)
    setNewFiles([])
    setFormOpen(true)
  }, [])

  const openEdit = useCallback((b: Broker) => {
    setEditing(b)
    setForm(formFromBroker(b))
    setNewFiles([])
    setFormOpen(true)
  }, [])

  useEffect(() => {
    if (searchParams.get('new') !== '1' || loading) return
    if (canEdit) openCreate()
    const next = new URLSearchParams(searchParams)
    next.delete('new')
    setSearchParams(next, { replace: true })
  }, [searchParams, canEdit, loading, setSearchParams, openCreate])

  function buildFormData() {
    const fd = new FormData()
    fd.append('name', form.name.trim())
    for (const key of TEXT_KEYS) fd.append(key, form[key].trim())
    fd.append('showAsNew', form.showAsNew ? 'true' : 'false')
    for (const f of newFiles) fd.append('documents', f)
    return fd
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (!canEdit) return
    if (!form.name.trim()) {
      toast('Broker name is required', 'error')
      return
    }
    setSaving(true)
    try {
      if (editing) {
        await apiForm(`/api/brokers/${editing._id}`, buildFormData(), 'PUT')
        toast('Broker updated', 'success')
      } else {
        await apiForm('/api/brokers', buildFormData(), 'POST')
        toast('Broker created', 'success')
      }
      setFormOpen(false)
      setEditing(null)
      setNewFiles([])
      await load()
    } catch (err) {
      toast(errorMessage(err, 'Failed to save broker'), 'error')
    } finally {
      setSaving(false)
    }
  }

  async function onDelete(b: Broker) {
    if (!(await confirm({
      title: 'Delete broker?',
      message: `Are you sure you want to delete “${b.name}”? This cannot be undone.`,
      confirmLabel: 'Yes, Delete',
      tone: 'danger',
    }))) return
    try {
      await api(`/api/brokers/${b._id}`, { method: 'DELETE' })
      toast('Broker deleted', 'success')
      if (detail?._id === b._id) setDetail(null)
      if (editing?._id === b._id) {
        setEditing(null)
        setFormOpen(false)
      }
      await load()
    } catch (err) {
      toast(errorMessage(err, 'Delete failed'), 'error')
    }
  }

  async function dismissNew(b: Broker) {
    try {
      const fd = new FormData()
      fd.append('showAsNew', 'false')
      await apiForm(`/api/brokers/${b._id}`, fd, 'PUT')
      setBrokers((prev) => prev.map((x) => (x._id === b._id ? { ...x, showAsNew: false } : x)))
    } catch (err) {
      toast(errorMessage(err, 'Could not dismiss'), 'error')
    }
  }

  /** Document ops from inside the edit form (applied immediately, like the detail modal). */
  async function formUploadDocs(files: FileList) {
    if (!editing) return
    setDocBusy(true)
    try {
      const fd = new FormData()
      for (const f of Array.from(files)) fd.append('documents', f)
      const res = brokerFromResponse(await apiForm<unknown>(`/api/brokers/${editing._id}`, fd, 'PUT'))
      if (res) {
        setEditing((cur) => (cur ? { ...cur, documents: res.documents || [] } : cur))
        setBrokers((prev) => prev.map((x) => (x._id === res._id ? { ...x, documents: res.documents || [] } : x)))
      }
      toast('Documents uploaded', 'success')
    } catch (err) {
      toast(errorMessage(err, 'Upload failed'), 'error')
    } finally {
      setDocBusy(false)
    }
  }

  async function formDeleteDoc(filename: string) {
    if (!editing) return
    if (!(await confirm({
      title: 'Delete document?',
      message: `Delete document “${filename}”?`,
      confirmLabel: 'Yes, Delete',
      tone: 'danger',
    }))) return
    setDocBusy(true)
    try {
      const res = brokerFromResponse(
        await api<unknown>(`/api/brokers/${editing._id}/documents/${encodeURIComponent(filename)}`, {
          method: 'DELETE',
        }),
      )
      const docs = res?.documents ?? (editing.documents || []).filter((d) => d !== filename)
      setEditing((cur) => (cur ? { ...cur, documents: docs } : cur))
      setBrokers((prev) => prev.map((x) => (x._id === editing._id ? { ...x, documents: docs } : x)))
      toast('Document deleted', 'success')
    } catch (err) {
      toast(errorMessage(err, 'Delete failed'), 'error')
    } finally {
      setDocBusy(false)
    }
  }

  const set = (key: Exclude<keyof FormState, 'showAsNew'>) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }))

  const sortValue =
    sort.key === 'name' && sort.dir === 'desc'
      ? 'name-desc'
      : sort.key === 'companyName'
        ? 'company'
        : sort.key === 'contactPerson'
          ? 'contact'
          : sort.key === 'createdAt'
            ? 'createdAt'
            : 'name-asc'

  function onSortChange(v: string) {
    if (v === 'name-asc') {
      sort.setKey('name')
      sort.setDir('asc')
    } else if (v === 'name-desc') {
      sort.setKey('name')
      sort.setDir('desc')
    } else if (v === 'company') {
      sort.setKey('companyName')
      sort.setDir('asc')
    } else if (v === 'contact') {
      sort.setKey('contactPerson')
      sort.setDir('asc')
    } else if (v === 'createdAt') {
      sort.setKey('createdAt')
      sort.setDir('desc')
    }
  }

  return (
    <>
      <header className="page-header">
        <div>
          <p className="page-eyebrow">Data</p>
          <h1>Brokers</h1>
          <p className="page-lede">Intermediaries on your deals — contacts, documents, and linked indents.</p>
        </div>
      </header>

      <div className="clients-toolbar list-toolbar">
        <div className="toolbar-row">
          <div className="toolbar-group toolbar-search">
            <label htmlFor="brokerSearchInput">Search</label>
            <input
              type="search"
              id="brokerSearchInput"
              placeholder="Name, company, phone, email…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="toolbar-group toolbar-compact">
            <label htmlFor="filterBrokerCompany">Company</label>
            <SearchableSelect
              id="filterBrokerCompany"
              aria-label="Filter by company"
              value={companyFilter}
              onChange={setCompanyFilter}
              options={companyOptions}
              placeholder="All companies"
              searchPlaceholder="Search companies…"
            />
          </div>
          <div className="toolbar-group toolbar-compact">
            <label htmlFor="filterBrokerDocs">Documents</label>
            <select
              id="filterBrokerDocs"
              value={docsFilter}
              onChange={(e) => setDocsFilter(e.target.value as 'all' | 'with' | 'without')}
            >
              <option value="all">Any</option>
              <option value="with">With documents</option>
              <option value="without">No documents</option>
            </select>
          </div>
          <div className="toolbar-group toolbar-compact">
            <label htmlFor="filterBrokerNew">Show</label>
            <select
              id="filterBrokerNew"
              value={newOnly ? 'new' : 'all'}
              onChange={(e) => setNewOnly(e.target.value === 'new')}
            >
              <option value="all">All brokers</option>
              <option value="new">New only{newCount ? ` (${newCount})` : ''}</option>
            </select>
          </div>
          <div className="toolbar-group toolbar-compact">
            <label htmlFor="sortBrokers">Sort by</label>
            <select id="sortBrokers" value={sortValue} onChange={(e) => onSortChange(e.target.value)}>
              <option value="name-asc">Name A–Z</option>
              <option value="name-desc">Name Z–A</option>
              <option value="company">Company</option>
              <option value="contact">Contact person</option>
              <option value="createdAt">Newest first</option>
            </select>
          </div>
        </div>
        {canEdit ? (
          <div className="toolbar-actions">
            <button
              type="button"
              className="btn toolbar-cta"
              id="toggleBrokerFormBtn"
              onClick={() => {
                if (formOpen && !editing) setFormOpen(false)
                else openCreate()
              }}
            >
              {formOpen && !editing ? 'Close form' : 'Add broker'}
            </button>
          </div>
        ) : null}
      </div>

      <div className="bulk-actions">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={!canEdit || selection.count !== 1}
          onClick={() => {
            const b = filtered.find((x) => x._id === selection.selectedIds[0])
            if (b) openEdit(b)
          }}
        >
          Edit
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={!canDelete || selection.count === 0 || bulkDeleting}
          onClick={() => void deleteSelected()}
        >
          {bulkDeleting ? 'Deleting…' : 'Delete'}
        </button>
        <div className={`selected-count${selection.count ? ' has-selection' : ''}`}>
          Selected: {selection.count}
        </div>
      </div>

      <form
        id="brokerForm"
        className={`form-container entity-form${formOpen ? ' show' : ''}`}
        style={{ display: formOpen ? 'block' : 'none' }}
        onSubmit={onSubmit}
        noValidate
      >
        <div className="form-grid">
          <div className="field">
            <label htmlFor="brokerName">Broker name</label>
            <input
              type="text"
              id="brokerName"
              name="name"
              required
              autoComplete="off"
              value={form.name}
              onChange={set('name')}
            />
          </div>
          <div className="field">
            <label htmlFor="brokerCompanyName">Company name</label>
            <input
              type="text"
              id="brokerCompanyName"
              name="companyName"
              autoComplete="organization"
              value={form.companyName}
              onChange={set('companyName')}
            />
          </div>
        </div>

        <div className="form-section">
          <div className="form-section-title">Contact &amp; details</div>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="brokerContactPerson">Contact person</label>
              <input
                type="text"
                id="brokerContactPerson"
                name="contactPerson"
                value={form.contactPerson}
                onChange={set('contactPerson')}
              />
            </div>
            <div className="field">
              <label htmlFor="brokerPhone">Phone</label>
              <input type="text" id="brokerPhone" name="phone" value={form.phone} onChange={set('phone')} />
            </div>
            <div className="field">
              <label htmlFor="brokerEmail">Email</label>
              <input type="email" id="brokerEmail" name="email" value={form.email} onChange={set('email')} />
            </div>
            <div className="field span-2">
              <label htmlFor="brokerAddress">Address</label>
              <textarea id="brokerAddress" name="address" rows={2} value={form.address} onChange={set('address')} />
            </div>
            <div className="field span-2">
              <label htmlFor="brokerNotes">Notes</label>
              <textarea
                id="brokerNotes"
                name="notes"
                rows={2}
                placeholder="Optional notes about this broker"
                value={form.notes}
                onChange={set('notes')}
              />
            </div>
            <div className="field span-2">
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={form.showAsNew}
                  onChange={(e) => setForm((f) => ({ ...f, showAsNew: e.target.checked }))}
                />
                Mark as new
              </label>
            </div>
          </div>
        </div>

        <div className="form-section">
          <div className="form-section-title">Documents</div>
          {editing ? (
            <DocumentManager
              title="Attached documents"
              documents={editing.documents || []}
              canEdit={canEdit}
              canDelete={canDelete}
              uploading={docBusy}
              onUpload={(files) => void formUploadDocs(files)}
              onDelete={(f) => void formDeleteDoc(f)}
            />
          ) : (
            <div className="field span-2">
              <label htmlFor="brokerDocuments">Attach documents</label>
              <input
                id="brokerDocuments"
                type="file"
                name="documents"
                multiple
                onChange={(e) => setNewFiles(Array.from(e.target.files || []))}
              />
              <small className="form-hint">
                {newFiles.length ? `${newFiles.length} file(s) selected` : 'Optional — you can add more later.'}
              </small>
            </div>
          )}
        </div>

        <div className="form-actions">
          <button type="submit" className="btn btn-sm" id="brokerSubmitBtn" disabled={saving || docBusy || !canEdit}>
            {saving ? 'Saving…' : 'Save broker'}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={saving}
            onClick={() => {
              setFormOpen(false)
              setEditing(null)
              setNewFiles([])
            }}
          >
            Cancel
          </button>
        </div>
      </form>

      {loading ? (
        <div className="loading-block">Loading brokers…</div>
      ) : (
        <div className="table-wrap">
          <table className="data clients-table">
            <thead>
              <tr>
                <th className="checkbox-col">
                  <input
                    type="checkbox"
                    title="Select all"
                    checked={selection.allSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = selection.someSelected
                    }}
                    onChange={() => selection.toggleAll()}
                  />
                </th>
                <th>Broker</th>
                <th>Company</th>
                <th>Contact</th>
                <th>Phone</th>
                <th>Email</th>
                <th>Docs</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr className="mobile-empty-row">
                  <td colSpan={8}>
                    {brokers.length === 0 ? 'No brokers yet.' : 'No brokers match your filters.'}
                  </td>
                </tr>
              ) : (
                filtered.map((b) => (
                  <tr
                    key={b._id}
                    className={
                      highlightId === b._id || selection.has(b._id) ? 'is-selected is-highlight' : undefined
                    }
                  >
                    <td className="checkbox-col">
                      <input
                        type="checkbox"
                        checked={selection.has(b._id)}
                        onChange={() => selection.toggle(b._id)}
                      />
                    </td>
                    <td className="mobile-card-primary">
                      <div className="avatar-chip">
                        <span className={`avatar-circle tone-${(b.name || '').length % 6}`}>
                          {initials(b.name || '')}
                        </span>
                        <div>
                          <button
                            type="button"
                            className="entity-title"
                            style={{
                              border: 'none',
                              background: 'transparent',
                              color: 'var(--accent)',
                              padding: 0,
                              cursor: 'pointer',
                              textAlign: 'left',
                            }}
                            onClick={() => setDetail(b)}
                          >
                            {b.name || '—'}
                          </button>
                          {b.showAsNew ? (
                            <>
                              {' '}
                              <span className="badge badge-new">New</span>
                              {canEdit ? (
                                <button
                                  type="button"
                                  className="action-btn"
                                  style={{ marginLeft: 6 }}
                                  onClick={() => void dismissNew(b)}
                                >
                                  Dismiss
                                </button>
                              ) : null}
                            </>
                          ) : null}
                          <div className="entity-sub">{b.address || 'No address'}</div>
                        </div>
                      </div>
                    </td>
                    <td data-label="Company">{b.companyName || '—'}</td>
                    <td data-label="Contact">{b.contactPerson || '—'}</td>
                    <td data-label="Phone">{b.phone || '—'}</td>
                    <td data-label="Email">{b.email || '—'}</td>
                    <td data-label="Docs">{(b.documents || []).length || '—'}</td>
                    <td className="table-actions-cell client-actions-cell" data-label="Actions">
                      <RowActionsMenu
                        items={[
                          { label: 'View', onClick: () => setDetail(b) },
                          { label: 'Edit', onClick: () => openEdit(b), hidden: !canEdit },
                          { label: 'Delete', onClick: () => void onDelete(b), danger: true, hidden: !canDelete },
                        ]}
                      />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {detail ? (
        <BrokerDetail
          broker={detail}
          onClose={() => setDetail(null)}
          onChanged={() => void load()}
          onEdit={(fresh) => {
            setDetail(null)
            openEdit(fresh)
          }}
        />
      ) : null}
    </>
  )
}

function BrokerDetail({
  broker: initial,
  onClose,
  onEdit,
  onChanged,
}: {
  broker: Broker
  onClose: () => void
  onEdit: (broker: Broker) => void
  onChanged: () => void
}) {
  const { canEdit, canDelete } = useAuth()
  const { toast } = useToast()
  const { confirm } = useConfirm()
  const [broker, setBroker] = useState<Broker>(initial)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setBroker((cur) => ({ ...initial, indents: cur._id === initial._id ? cur.indents : undefined }))
  }, [initial])

  // Fetch fresh record (includes indents[]).
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const fresh = await api<Broker>(`/api/brokers/${initial._id}`)
        if (!cancelled && fresh?._id) setBroker(fresh)
      } catch {
        /* keep list snapshot */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [initial._id])

  function applyDocs(documents: string[]) {
    setBroker((cur) => ({ ...cur, documents }))
    onChanged()
  }

  async function upload(files: FileList) {
    setBusy(true)
    try {
      const fd = new FormData()
      for (const f of Array.from(files)) fd.append('documents', f)
      const res = brokerFromResponse(await apiForm<unknown>(`/api/brokers/${broker._id}`, fd, 'PUT'))
      if (res) applyDocs(res.documents || [])
      else onChanged()
      toast('Documents uploaded', 'success')
    } catch (err) {
      toast(errorMessage(err, 'Upload failed'), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function removeDoc(filename: string) {
    if (!(await confirm({
      title: 'Delete document?',
      message: `Delete document “${filename}”?`,
      confirmLabel: 'Yes, Delete',
      tone: 'danger',
    }))) return
    setBusy(true)
    try {
      const res = brokerFromResponse(
        await api<unknown>(`/api/brokers/${broker._id}/documents/${encodeURIComponent(filename)}`, {
          method: 'DELETE',
        }),
      )
      applyDocs(res?.documents ?? (broker.documents || []).filter((d) => d !== filename))
      toast('Document deleted', 'success')
    } catch (err) {
      toast(errorMessage(err, 'Delete failed'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const indents = broker.indents || []

  return (
    <Modal
      large
      title={broker.name || 'Broker'}
      onClose={onClose}
      footer={
        canEdit ? (
          <button type="button" className="btn" onClick={() => onEdit(broker)}>
            Edit broker
          </button>
        ) : undefined
      }
    >
      <div className="form-grid" style={{ marginBottom: 18 }}>
        <Info label="Company">{broker.companyName || '—'}</Info>
        <Info label="Contact person">{broker.contactPerson || '—'}</Info>
        <Info label="Phone">{broker.phone || '—'}</Info>
        <Info label="Email">{broker.email || '—'}</Info>
        <Info label="Added">{formatDate(broker.createdAt)}</Info>
        <div className="span-2">
          <Info label="Address">{broker.address || '—'}</Info>
        </div>
        <div className="span-2">
          <Info label="Notes">{broker.notes || '—'}</Info>
        </div>
      </div>

      <div className="panel">
        <div className="panel-title">Indents ({indents.length})</div>
        {broker.indents === undefined ? (
          <div className="loading-block">Loading…</div>
        ) : indents.length === 0 ? (
          <div className="empty-state" style={{ padding: 16 }}>No indents linked to this broker.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Indent</th>
                  <th>Date</th>
                  <th>Client</th>
                  <th>Contract</th>
                  <th>Commission</th>
                </tr>
              </thead>
              <tbody>
                {indents.map((i) => (
                  <tr key={i._id}>
                    <td>
                      <Link to={`/indents?highlight=${i._id}`} style={{ color: 'var(--accent)' }}>
                        {i.indentNumber || '—'}
                      </Link>
                    </td>
                    <td>{formatDate(i.indentDate)}</td>
                    <td>{nameOf(i.client)}</td>
                    <td>{nameOf(i.salesContract)}</td>
                    <td>
                      {i.brokerCommission != null
                        ? formatMoney(i.brokerCommission, i.brokerCommissionCurrency || 'USD')
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <DocumentManager
        documents={broker.documents || []}
        canEdit={canEdit}
        canDelete={canDelete}
        uploading={busy}
        onUpload={(files) => void upload(files)}
        onDelete={(f) => void removeDoc(f)}
      />
    </Modal>
  )
}
