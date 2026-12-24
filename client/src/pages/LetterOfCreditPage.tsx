import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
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
import { compareValues, displayFileName, errorMessage, includesText, unwrapList, uploadUrl } from '@/lib/entity'
import { formatDate, formatMoney, idOf, nameOf, toDateInput } from '@/lib/utils'

const STATUSES = ['Draft', 'Open', 'Negotiated', 'Closed', 'Cancelled'] as const
type LcStatus = (typeof STATUSES)[number]

type LcIndentRef = {
  _id: string
  indentNumber?: string
  client?: { _id?: string; companyName?: string; name?: string } | string | null
  salesContract?: {
    _id?: string
    contractNumber?: string
    supplier?: { _id?: string; companyName?: string; name?: string } | string | null
  } | string | null
}

type LetterOfCredit = {
  _id: string
  lcNumber: string
  indent?: LcIndentRef | string | null
  lcShipmentDate?: string | null
  negotiationDate?: string | null
  lcValue?: number
  currency?: string
  openingBank?: string
  supplierBank?: string
  status?: string
  notes?: string
  documents?: string[]
  createdAt?: string
}

type BankAccount = {
  _id?: string
  bankName?: string
  swiftCode?: string
  accountNumber?: string
  bankAddress?: string
  isDefault?: boolean
}

type FromIndentMeta = {
  indent?: LcIndentRef
  client?: { companyName?: string; name?: string } | null
  supplier?: { _id?: string; companyName?: string; name?: string } | null
  supplierId?: string | null
  contractNumber?: string
  currency?: string
  supplierBank?: string
  supplierBankAccountId?: string | null
  bankAccounts?: BankAccount[]
  bankName?: string
  swiftCode?: string
  accountNumber?: string
  bankAddress?: string
}

type IndentOption = {
  _id: string
  indentNumber?: string
  client?: { companyName?: string } | string | null
  salesContract?: { contractNumber?: string } | string | null
}

type SortKey =
  | 'lcNumber'
  | 'indent'
  | 'customer'
  | 'supplier'
  | 'lcValue'
  | 'currency'
  | 'openingBank'
  | 'lcShipmentDate'
  | 'negotiationDate'
  | 'createdAt'
  | 'status'

type FormState = {
  indent: string
  lcNumber: string
  lcShipmentDate: string
  negotiationDate: string
  lcValue: string
  currency: string
  openingBank: string
  supplierBankAccountId: string
  bankName: string
  swiftCode: string
  accountNumber: string
  bankAddress: string
  status: LcStatus
  notes: string
}

type Autofill = { client: string; supplier: string; contractNumber: string; supplierId: string }

const EMPTY_FORM: FormState = {
  indent: '',
  lcNumber: '',
  lcShipmentDate: '',
  negotiationDate: '',
  lcValue: '',
  currency: 'USD',
  openingBank: '',
  supplierBankAccountId: '',
  bankName: '',
  swiftCode: '',
  accountNumber: '',
  bankAddress: '',
  status: 'Draft',
  notes: '',
}

const EMPTY_AUTOFILL: Autofill = { client: '', supplier: '', contractNumber: '', supplierId: '' }

const dash = (v: string) => (v && v !== '—' ? v : '')

function formatBankLabel(bank?: BankAccount | string | null) {
  if (bank == null || bank === '') return ''
  if (typeof bank === 'string') {
    const s = bank.trim()
    return !s || s === '[object Object]' ? '' : s
  }
  return [bank.bankName, bank.accountNumber].filter(Boolean).join(' — ')
}

function bankLabelDisplay(value?: string | null) {
  const s = formatBankLabel(value || '')
  return s || '—'
}

function indentRef(lc: LetterOfCredit): LcIndentRef | null {
  return lc.indent && typeof lc.indent === 'object' ? lc.indent : null
}

function indentNumberOf(lc: LetterOfCredit) {
  return indentRef(lc)?.indentNumber || ''
}

function customerOf(lc: LetterOfCredit) {
  return dash(nameOf(indentRef(lc)?.client))
}

function supplierOf(lc: LetterOfCredit) {
  const sc = indentRef(lc)?.salesContract
  return dash(nameOf(sc && typeof sc === 'object' ? sc.supplier : null))
}

function contractOf(lc: LetterOfCredit) {
  const sc = indentRef(lc)?.salesContract
  return sc && typeof sc === 'object' ? sc.contractNumber || '' : ''
}

function normalizeStatus(s?: string): LcStatus {
  return (STATUSES as readonly string[]).includes(s || '') ? (s as LcStatus) : 'Draft'
}

function statusBadgeClass(s?: string) {
  switch (s) {
    case 'Open':
      return 'badge-accent'
    case 'Negotiated':
      return 'badge-success'
    case 'Closed':
      return ''
    case 'Cancelled':
      return 'badge-error'
    default:
      return 'badge-warning'
  }
}

function formFromLc(lc: LetterOfCredit): FormState {
  const label = formatBankLabel(lc.supplierBank)
  // Existing bad data was stored as the literal "[object Object]" — treat as empty.
  const bankNameFromLabel = label.includes(' — ') ? label.split(' — ')[0] : label
  return {
    indent: idOf(lc.indent),
    lcNumber: lc.lcNumber || '',
    lcShipmentDate: toDateInput(lc.lcShipmentDate),
    negotiationDate: toDateInput(lc.negotiationDate),
    lcValue: lc.lcValue != null ? String(lc.lcValue) : '',
    currency: lc.currency || 'USD',
    openingBank: lc.openingBank || '',
    supplierBankAccountId: idOf((lc as { supplierBankAccountId?: unknown }).supplierBankAccountId),
    bankName: bankNameFromLabel,
    swiftCode: '',
    accountNumber: label.includes(' — ') ? label.split(' — ').slice(1).join(' — ') : '',
    bankAddress: '',
    status: normalizeStatus(lc.status),
    notes: lc.notes || '',
  }
}

/** Normalises POST/PUT/DELETE-document responses to a LC (or null). */
function lcFromResponse(data: unknown): LetterOfCredit | null {
  if (!data || typeof data !== 'object') return null
  const obj = data as { letterOfCredit?: LetterOfCredit; lc?: LetterOfCredit; _id?: string }
  if (obj.letterOfCredit?._id) return obj.letterOfCredit
  if (obj.lc?._id) return obj.lc
  return obj._id ? (data as LetterOfCredit) : null
}

function StatusBadge({ status }: { status?: string }) {
  return <span className={`badge ${statusBadgeClass(status)}`.trim()}>{status || 'Draft'}</span>
}

export default function LetterOfCreditPage() {
  const { canEdit, canDelete } = useAuth()
  const { toast } = useToast()
  const { confirm } = useConfirm()
  const [searchParams, setSearchParams] = useSearchParams()

  const [items, setItems] = useState<LetterOfCredit[]>([])
  const [indents, setIndents] = useState<IndentOption[]>([])
  const [loading, setLoading] = useState(true)
  const { search, setSearch, highlightId } = useUrlSearch()
  const [statusFilter, setStatusFilter] = useState('')
  const sort = useSort<SortKey>('createdAt', 'desc')

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<LetterOfCredit | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [autofill, setAutofill] = useState<Autofill>(EMPTY_AUTOFILL)
  const [banks, setBanks] = useState<BankAccount[]>([])
  const [metaLoading, setMetaLoading] = useState(false)
  const metaReq = useRef(0)
  const [newFiles, setNewFiles] = useState<File[]>([])
  const [saving, setSaving] = useState(false)
  const [docBusy, setDocBusy] = useState(false)

  const [detail, setDetail] = useState<LetterOfCredit | null>(null)

  const load = useCallback(async () => {
    const cached = peekListCache<unknown>('/api/letters-of-credit')
    if (cached) {
      setItems(unwrapList<LetterOfCredit>(cached))
      setLoading(false)
    } else {
      setLoading(true)
    }
    try {
      setItems(unwrapList<LetterOfCredit>(await cachedApi<unknown>('/api/letters-of-credit')))
    } catch (err) {
      toast(errorMessage(err, 'Failed to load letters of credit'), 'error')
    } finally {
      setLoading(false)
    }
  }, [toast])

  const loadIndents = useCallback(async () => {
    try {
      setIndents(unwrapList<IndentOption>(await cachedApi<unknown>('/api/indents')))
    } catch (err) {
      toast(errorMessage(err, 'Failed to load indents'), 'error')
    }
  }, [toast])

  useEffect(() => {
    void load()
    void loadIndents()
  }, [load, loadIndents])

  useEffect(() => {
    document.title = 'Letters of Credit | TRI Dashboard'
  }, [])

  const indentOptions = useMemo(
    () => [
      { value: '', label: 'Select indent…' },
      ...indents.map((i) => {
        const client = dash(nameOf(i.client))
        const contract = dash(nameOf(i.salesContract))
        const extra = [client, contract].filter(Boolean).join(' · ')
        return {
          value: i._id,
          label: `${i.indentNumber || i._id}${extra ? ` — ${extra}` : ''}`,
        }
      }),
    ],
    [indents],
  )

  const statusOptions = useMemo(
    () => [{ value: '', label: 'All statuses' }, ...STATUSES.map((s) => ({ value: s, label: s }))],
    [],
  )

  const filtered = useMemo(() => {
    const list = items.filter((lc) => {
      if (statusFilter && normalizeStatus(lc.status) !== statusFilter) return false
      return includesText(
        [
          lc.lcNumber,
          indentNumberOf(lc),
          customerOf(lc),
          supplierOf(lc),
          contractOf(lc),
          lc.openingBank,
          formatBankLabel(lc.supplierBank),
          lc.currency,
          lc.status,
          lc.notes,
        ],
        search,
      )
    })
    const time = (v?: string | null) => (v ? new Date(v).getTime() || 0 : 0)
    const accessor = (lc: LetterOfCredit): unknown => {
      switch (sort.key) {
        case 'lcNumber':
          return lc.lcNumber
        case 'indent':
          return indentNumberOf(lc)
        case 'customer':
          return customerOf(lc)
        case 'supplier':
          return supplierOf(lc)
        case 'lcValue':
          return Number(lc.lcValue) || 0
        case 'currency':
          return lc.currency
        case 'openingBank':
          return lc.openingBank
        case 'lcShipmentDate':
          return time(lc.lcShipmentDate)
        case 'negotiationDate':
          return time(lc.negotiationDate)
        case 'status':
          return lc.status
        default:
          return time(lc.createdAt)
      }
    }
    const mult = sort.dir === 'asc' ? 1 : -1
    return [...list].sort((a, b) => mult * compareValues(accessor(a), accessor(b)))
  }, [items, search, statusFilter, sort.key, sort.dir])

  const selection = useSelection(filtered)
  const [bulkDeleting, setBulkDeleting] = useState(false)

  async function deleteSelected() {
    if (!selection.count || bulkDeleting) return
    if (!(await confirm({
      title: 'Delete letters of credit?',
      message: `Delete ${selection.count} selected letter(s) of credit? This cannot be undone.`,
      confirmLabel: 'Yes, Delete',
      tone: 'danger',
    }))) return
    setBulkDeleting(true)
    let ok = 0
    const failures: string[] = []
    for (const id of selection.selectedIds) {
      try {
        await api(`/api/letters-of-credit/${id}`, { method: 'DELETE' })
        ok += 1
      } catch (err) {
        const lc = items.find((x) => x._id === id)
        failures.push(`${lc?.lcNumber || id}: ${errorMessage(err, 'failed')}`)
      }
    }
    if (ok) toast(`Deleted ${ok} letter(s) of credit`, 'success')
    if (failures.length) toast(failures[0] + (failures.length > 1 ? ` (+${failures.length - 1} more)` : ''), 'error')
    selection.clear()
    setBulkDeleting(false)
    await load()
  }

  const openCreate = useCallback(() => {
    metaReq.current += 1
    setMetaLoading(false)
    setEditing(null)
    setForm(EMPTY_FORM)
    setAutofill(EMPTY_AUTOFILL)
    setBanks([])
    setNewFiles([])
    setFormOpen(true)
  }, [])

  const applyBankMeta = useCallback((meta: FromIndentMeta, keepManual = false) => {
    const list = Array.isArray(meta.bankAccounts) ? meta.bankAccounts : []
    setBanks(list)
    const supplierId = idOf(meta.supplierId) || idOf(meta.supplier) || ''
    setAutofill({
      client: dash(nameOf(meta.client)),
      supplier: dash(nameOf(meta.supplier)),
      contractNumber: meta.contractNumber || '',
      supplierId,
    })
    setForm((f) => {
      if (keepManual && (f.bankName.trim() || f.accountNumber.trim())) {
        return {
          ...f,
          currency: meta.currency ? String(meta.currency).toUpperCase() : f.currency,
        }
      }
      return {
        ...f,
        currency: meta.currency ? String(meta.currency).toUpperCase() : f.currency,
        supplierBankAccountId: meta.supplierBankAccountId ? String(meta.supplierBankAccountId) : '',
        bankName: meta.bankName || '',
        swiftCode: meta.swiftCode || '',
        accountNumber: meta.accountNumber || '',
        bankAddress: meta.bankAddress || '',
      }
    })
  }, [])

  const openEdit = useCallback(
    (lc: LetterOfCredit) => {
      metaReq.current += 1
      setMetaLoading(false)
      setEditing(lc)
      setForm(formFromLc(lc))
      setAutofill({
        client: customerOf(lc),
        supplier: supplierOf(lc),
        contractNumber: contractOf(lc),
        supplierId: '',
      })
      setBanks([])
      setNewFiles([])
      setFormOpen(true)
      const indentId = idOf(lc.indent)
      if (indentId) {
        const reqId = ++metaReq.current
        setMetaLoading(true)
        void api<FromIndentMeta>(`/api/letters-of-credit/meta/from-indent/${encodeURIComponent(indentId)}`)
          .then((meta) => {
            if (reqId !== metaReq.current) return
            const list = Array.isArray(meta.bankAccounts) ? meta.bankAccounts : []
            setBanks(list)
            const supplierId = idOf(meta.supplierId) || idOf(meta.supplier) || ''
            setAutofill({
              client: dash(nameOf(meta.client)) || customerOf(lc),
              supplier: dash(nameOf(meta.supplier)) || supplierOf(lc),
              contractNumber: meta.contractNumber || contractOf(lc),
              supplierId,
            })
            // Prefer full bank fields from meta when the LC account matches; otherwise keep parsed label.
            setForm((f) => {
              const match = list.find((b) => idOf(b._id) === f.supplierBankAccountId)
              if (match) {
                return {
                  ...f,
                  bankName: match.bankName || f.bankName,
                  swiftCode: match.swiftCode || '',
                  accountNumber: match.accountNumber || f.accountNumber,
                  bankAddress: match.bankAddress || '',
                }
              }
              if (!f.bankName && !f.accountNumber) {
                return {
                  ...f,
                  supplierBankAccountId: meta.supplierBankAccountId ? String(meta.supplierBankAccountId) : '',
                  bankName: meta.bankName || '',
                  swiftCode: meta.swiftCode || '',
                  accountNumber: meta.accountNumber || '',
                  bankAddress: meta.bankAddress || '',
                }
              }
              return f
            })
          })
          .catch(() => {
            /* keep parsed form values */
          })
          .finally(() => {
            if (reqId === metaReq.current) setMetaLoading(false)
          })
      }
    },
    [],
  )

  useEffect(() => {
    if (searchParams.get('new') !== '1' || loading) return
    if (canEdit) openCreate()
    const next = new URLSearchParams(searchParams)
    next.delete('new')
    setSearchParams(next, { replace: true })
  }, [searchParams, canEdit, loading, setSearchParams, openCreate])

  async function onIndentChange(indentId: string) {
    setForm((f) => ({
      ...f,
      indent: indentId,
      supplierBankAccountId: '',
      bankName: '',
      swiftCode: '',
      accountNumber: '',
      bankAddress: '',
    }))
    const reqId = ++metaReq.current
    if (!indentId) {
      setAutofill(EMPTY_AUTOFILL)
      setBanks([])
      setMetaLoading(false)
      return
    }
    setMetaLoading(true)
    try {
      const meta = await api<FromIndentMeta>(
        `/api/letters-of-credit/meta/from-indent/${encodeURIComponent(indentId)}`,
      )
      if (reqId !== metaReq.current) return
      applyBankMeta(meta)
    } catch (err) {
      if (reqId !== metaReq.current) return
      setAutofill(EMPTY_AUTOFILL)
      setBanks([])
      toast(errorMessage(err, 'Could not load indent details'), 'error')
    } finally {
      if (reqId === metaReq.current) setMetaLoading(false)
    }
  }

  function onBankSelect(accountId: string) {
    if (!accountId) {
      setForm((f) => ({
        ...f,
        supplierBankAccountId: '',
        bankName: '',
        swiftCode: '',
        accountNumber: '',
        bankAddress: '',
      }))
      return
    }
    const found = banks.find((b) => idOf(b._id) === accountId)
    setForm((f) => ({
      ...f,
      supplierBankAccountId: accountId,
      bankName: found?.bankName || '',
      swiftCode: found?.swiftCode || '',
      accountNumber: found?.accountNumber || '',
      bankAddress: found?.bankAddress || '',
    }))
  }

  function buildFormData() {
    const fd = new FormData()
    fd.append('indent', form.indent)
    fd.append('lcNumber', form.lcNumber.trim())
    fd.append('lcShipmentDate', form.lcShipmentDate)
    fd.append('negotiationDate', form.negotiationDate)
    fd.append('lcValue', form.lcValue.trim())
    fd.append('currency', form.currency.trim().toUpperCase())
    fd.append('openingBank', form.openingBank.trim())
    fd.append('bankName', form.bankName.trim())
    fd.append('swiftCode', form.swiftCode.trim())
    fd.append('accountNumber', form.accountNumber.trim())
    fd.append('bankAddress', form.bankAddress.trim())
    if (form.supplierBankAccountId) fd.append('supplierBankAccountId', form.supplierBankAccountId)
    fd.append(
      'supplierBank',
      formatBankLabel({
        bankName: form.bankName.trim(),
        accountNumber: form.accountNumber.trim(),
      }),
    )
    fd.append('status', form.status)
    fd.append('notes', form.notes.trim())
    for (const f of newFiles) fd.append('documents', f)
    return fd
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (!canEdit) return
    if (!form.indent) {
      toast('Please select an indent', 'error')
      return
    }
    if (!form.lcNumber.trim()) {
      toast('LC number is required', 'error')
      return
    }
    if (form.lcValue.trim() && Number.isNaN(Number(form.lcValue))) {
      toast('LC value must be a number', 'error')
      return
    }
    const hasBankName = !!form.bankName.trim()
    const hasAccount = !!form.accountNumber.trim()
    if ((hasBankName || hasAccount) && !(hasBankName && hasAccount)) {
      toast('Bank name and account number are both required to save a supplier bank.', 'error')
      return
    }
    setSaving(true)
    try {
      if (editing) {
        await apiForm(`/api/letters-of-credit/${editing._id}`, buildFormData(), 'PUT')
        toast('Letter of credit updated', 'success')
      } else {
        await apiForm('/api/letters-of-credit', buildFormData(), 'POST')
        toast('Letter of credit created', 'success')
      }
      setFormOpen(false)
      setEditing(null)
      setNewFiles([])
      await load()
    } catch (err) {
      toast(errorMessage(err, 'Failed to save letter of credit'), 'error')
    } finally {
      setSaving(false)
    }
  }

  async function onDelete(lc: LetterOfCredit) {
    if (!(await confirm({
      title: 'Delete letter of credit?',
      message: `Are you sure you want to delete “${lc.lcNumber}”? This cannot be undone.`,
      confirmLabel: 'Yes, Delete',
      tone: 'danger',
    }))) return
    try {
      await api(`/api/letters-of-credit/${lc._id}`, { method: 'DELETE' })
      toast('Letter of credit deleted', 'success')
      if (detail?._id === lc._id) setDetail(null)
      if (editing?._id === lc._id) {
        setEditing(null)
        setFormOpen(false)
      }
      await load()
    } catch (err) {
      toast(errorMessage(err, 'Delete failed'), 'error')
    }
  }

  /** Document ops from inside the edit form (applied immediately, like the detail modal). */
  async function formUploadDocs(files: FileList) {
    if (!editing) return
    setDocBusy(true)
    try {
      const fd = new FormData()
      for (const f of Array.from(files)) fd.append('documents', f)
      // PUT only updates provided fields, so sending just documents is safe.
      const res = lcFromResponse(await apiForm<unknown>(`/api/letters-of-credit/${editing._id}`, fd, 'PUT'))
      if (res) {
        const docs = res.documents || []
        setEditing((cur) => (cur ? { ...cur, documents: docs } : cur))
        setItems((prev) => prev.map((x) => (x._id === res._id ? { ...x, documents: docs } : x)))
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
      message: `Delete document “${displayFileName(filename)}”?`,
      confirmLabel: 'Yes, Delete',
      tone: 'danger',
    }))) return
    setDocBusy(true)
    try {
      const res = lcFromResponse(
        await api<unknown>(
          `/api/letters-of-credit/${editing._id}/documents/${encodeURIComponent(displayFileName(filename))}`,
          { method: 'DELETE' },
        ),
      )
      const docs = res?.documents ?? (editing.documents || []).filter((d) => d !== filename)
      setEditing((cur) => (cur ? { ...cur, documents: docs } : cur))
      setItems((prev) => prev.map((x) => (x._id === editing._id ? { ...x, documents: docs } : x)))
      toast('Document deleted', 'success')
    } catch (err) {
      toast(errorMessage(err, 'Delete failed'), 'error')
    } finally {
      setDocBusy(false)
    }
  }

  const setText =
    (key: Exclude<keyof FormState, 'indent' | 'status'>) =>
    (e: { target: { value: string } }) =>
      setForm((f) => ({ ...f, [key]: e.target.value }))

  function SortTh({ k, children }: { k: SortKey; children: string }) {
    const active = sort.key === k
    return (
      <th aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button
          type="button"
          onClick={() => sort.toggle(k)}
          style={{
            border: 'none',
            background: 'transparent',
            padding: 0,
            font: 'inherit',
            color: 'inherit',
            cursor: 'pointer',
            fontWeight: 'inherit',
            textTransform: 'inherit',
            letterSpacing: 'inherit',
          }}
        >
          {children}
          {active ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
        </button>
      </th>
    )
  }

  return (
    <>
      <header className="page-header">
        <div>
          <p className="page-eyebrow">Trade finance</p>
          <h1>Letters of Credit</h1>
          <p className="page-lede">Track LCs against indents — banks, shipment &amp; negotiation dates, and documents.</p>
        </div>
      </header>

      <div className="clients-toolbar list-toolbar">
        <div className="toolbar-row">
          <div className="toolbar-group toolbar-search">
            <label htmlFor="lcSearchInput">Search</label>
            <input
              type="search"
              id="lcSearchInput"
              placeholder="LC #, indent, customer, supplier, bank…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="toolbar-group toolbar-compact">
            <label htmlFor="filterLcStatus">Status</label>
            <SearchableSelect
              id="filterLcStatus"
              aria-label="Filter by status"
              value={statusFilter}
              onChange={setStatusFilter}
              options={statusOptions}
              placeholder="All statuses"
              searchPlaceholder="Search statuses…"
            />
          </div>
          <div className="toolbar-group toolbar-compact">
            <label htmlFor="sortLcs">Sort by</label>
            <select
              id="sortLcs"
              value={sort.key}
              onChange={(e) => {
                const k = e.target.value as SortKey
                sort.setKey(k)
                sort.setDir(k === 'createdAt' || k === 'lcValue' ? 'desc' : 'asc')
              }}
            >
              <option value="createdAt">Newest first</option>
              <option value="lcNumber">LC #</option>
              <option value="indent">Indent #</option>
              <option value="customer">Customer</option>
              <option value="supplier">Supplier</option>
              <option value="lcValue">Value</option>
              <option value="openingBank">Opening bank</option>
              <option value="lcShipmentDate">LC shipment date</option>
              <option value="negotiationDate">Negotiation date</option>
              <option value="status">Status</option>
            </select>
          </div>
        </div>
        {canEdit ? (
          <div className="toolbar-actions">
            <button
              type="button"
              className="btn toolbar-cta"
              id="toggleLcFormBtn"
              onClick={() => {
                if (formOpen && !editing) setFormOpen(false)
                else openCreate()
              }}
            >
              {formOpen && !editing ? 'Close form' : 'Add letter of credit'}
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
            const lc = filtered.find((x) => x._id === selection.selectedIds[0])
            if (lc) openEdit(lc)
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
        id="lcForm"
        className={`form-container entity-form${formOpen ? ' show' : ''}`}
        style={{ display: formOpen ? 'block' : 'none' }}
        onSubmit={onSubmit}
        noValidate
      >
        <div className="form-grid">
          <div className="field span-2">
            <label htmlFor="lcIndent">Indent</label>
            <SearchableSelect
              id="lcIndent"
              name="indent"
              value={form.indent}
              onChange={(v) => void onIndentChange(v)}
              options={indentOptions}
              placeholder="Select indent…"
              searchPlaceholder="Search indents…"
              required
            />
            <small className="form-hint">
              {metaLoading ? 'Loading indent details…' : 'Customer, supplier, bank and currency fill in from the indent.'}
            </small>
          </div>
          <div className="field">
            <label htmlFor="lcNumber">LC number</label>
            <input
              type="text"
              id="lcNumber"
              name="lcNumber"
              required
              autoComplete="off"
              value={form.lcNumber}
              onChange={setText('lcNumber')}
            />
          </div>
          <div className="field">
            <label htmlFor="lcStatus">Status</label>
            <select
              id="lcStatus"
              name="status"
              value={form.status}
              onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as LcStatus }))}
            >
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="form-section">
          <div className="form-section-title">From indent</div>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="lcCustomer">Customer</label>
              <input type="text" id="lcCustomer" readOnly value={autofill.client} placeholder="—" />
            </div>
            <div className="field">
              <label htmlFor="lcSupplier">Supplier</label>
              <input type="text" id="lcSupplier" readOnly value={autofill.supplier} placeholder="—" />
            </div>
            <div className="field">
              <label htmlFor="lcContract">Sales contract</label>
              <input type="text" id="lcContract" readOnly value={autofill.contractNumber} placeholder="—" />
            </div>
          </div>
        </div>

        <div className="form-section">
          <div className="form-section-title">Supplier bank details</div>
          <p className="form-hint">
            Saved against this supplier and reused on the next sales contract. Leave blank if no bank is on file yet —
            enter a new bank here to link it to the supplier.
          </p>
          <div className="form-grid">
            <div className="field span-2">
              <label htmlFor="lcBankAccountSelect">Saved bank accounts</label>
              <select
                id="lcBankAccountSelect"
                value={form.supplierBankAccountId}
                onChange={(e) => onBankSelect(e.target.value)}
                disabled={!form.indent || !autofill.supplierId}
              >
                <option value="">New / enter manually</option>
                {banks.map((b) => (
                  <option key={idOf(b._id)} value={idOf(b._id)}>
                    {b.bankName || 'Bank'}
                    {b.accountNumber ? ` · ${b.accountNumber}` : ''}
                  </option>
                ))}
              </select>
              {!form.indent ? (
                <small className="form-hint">Select an indent first.</small>
              ) : !autofill.supplierId ? (
                <small className="form-hint">No supplier on this indent&apos;s sales contract.</small>
              ) : banks.length === 0 ? (
                <small className="form-hint">No saved banks yet — enter details below to add one.</small>
              ) : null}
            </div>
            <div className="field">
              <label htmlFor="lcBankName">Bank name</label>
              <input
                type="text"
                id="lcBankName"
                placeholder="Bank name"
                disabled={!form.indent}
                value={form.bankName}
                onChange={setText('bankName')}
              />
            </div>
            <div className="field">
              <label htmlFor="lcSwiftCode">SWIFT code</label>
              <input
                type="text"
                id="lcSwiftCode"
                placeholder="SWIFT / BIC"
                disabled={!form.indent}
                value={form.swiftCode}
                onChange={setText('swiftCode')}
              />
            </div>
            <div className="field">
              <label htmlFor="lcAccountNumber">Account number</label>
              <input
                type="text"
                id="lcAccountNumber"
                placeholder="Account number"
                disabled={!form.indent}
                value={form.accountNumber}
                onChange={setText('accountNumber')}
              />
            </div>
            <div className="field">
              <label htmlFor="lcBankAddress">Bank address</label>
              <input
                type="text"
                id="lcBankAddress"
                placeholder="Bank address"
                disabled={!form.indent}
                value={form.bankAddress}
                onChange={setText('bankAddress')}
              />
            </div>
          </div>
        </div>

        <div className="form-section">
          <div className="form-section-title">LC details</div>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="lcValue">LC value</label>
              <input
                type="number"
                id="lcValue"
                name="lcValue"
                min="0"
                step="any"
                inputMode="decimal"
                value={form.lcValue}
                onChange={setText('lcValue')}
              />
            </div>
            <div className="field">
              <label htmlFor="lcCurrency">Currency</label>
              <input
                type="text"
                id="lcCurrency"
                name="currency"
                maxLength={3}
                autoComplete="off"
                value={form.currency}
                onChange={(e) => setForm((f) => ({ ...f, currency: e.target.value.toUpperCase() }))}
              />
            </div>
            <div className="field">
              <label htmlFor="lcOpeningBank">Opening bank</label>
              <input
                type="text"
                id="lcOpeningBank"
                name="openingBank"
                value={form.openingBank}
                onChange={setText('openingBank')}
              />
            </div>
            <div className="field">
              <label htmlFor="lcShipmentDate">LC shipment date</label>
              <input
                type="date"
                id="lcShipmentDate"
                name="lcShipmentDate"
                value={form.lcShipmentDate}
                onChange={setText('lcShipmentDate')}
              />
            </div>
            <div className="field">
              <label htmlFor="lcNegotiationDate">Negotiation date</label>
              <input
                type="date"
                id="lcNegotiationDate"
                name="negotiationDate"
                value={form.negotiationDate}
                onChange={setText('negotiationDate')}
              />
            </div>
            <div className="field span-2">
              <label htmlFor="lcNotes">Notes</label>
              <textarea
                id="lcNotes"
                name="notes"
                rows={2}
                placeholder="Optional notes"
                value={form.notes}
                onChange={setText('notes')}
              />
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
              <label htmlFor="lcDocuments">Attach documents</label>
              <input
                id="lcDocuments"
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
          <button
            type="submit"
            className="btn btn-sm"
            id="lcSubmitBtn"
            disabled={saving || docBusy || metaLoading || !canEdit}
          >
            {saving ? 'Saving…' : 'Save letter of credit'}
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
        <div className="loading-block">Loading letters of credit…</div>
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
                <SortTh k="lcNumber">LC #</SortTh>
                <SortTh k="indent">Indent #</SortTh>
                <SortTh k="customer">Customer</SortTh>
                <SortTh k="supplier">Supplier</SortTh>
                <SortTh k="lcValue">Value</SortTh>
                <SortTh k="currency">Currency</SortTh>
                <SortTh k="openingBank">Opening Bank</SortTh>
                <SortTh k="lcShipmentDate">LC Shipment Date</SortTh>
                <SortTh k="negotiationDate">Negotiation Date</SortTh>
                <SortTh k="createdAt">Created</SortTh>
                <SortTh k="status">Status</SortTh>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr className="mobile-empty-row">
                  <td colSpan={13}>
                    {items.length === 0 ? 'No letters of credit yet.' : 'No letters of credit match your filters.'}
                  </td>
                </tr>
              ) : (
                filtered.map((lc) => {
                  const ind = indentRef(lc)
                  return (
                    <tr
                      key={lc._id}
                      className={
                        highlightId === lc._id || selection.has(lc._id) ? 'is-selected is-highlight' : undefined
                      }
                    >
                      <td className="checkbox-col">
                        <input
                          type="checkbox"
                          checked={selection.has(lc._id)}
                          onChange={() => selection.toggle(lc._id)}
                        />
                      </td>
                      <td className="mobile-card-primary">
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
                          onClick={() => setDetail(lc)}
                        >
                          {lc.lcNumber || '—'}
                        </button>
                        {(lc.documents || []).length ? (
                          <div className="entity-sub">{(lc.documents || []).length} document(s)</div>
                        ) : null}
                      </td>
                      <td data-label="Indent #">
                        {ind?._id && ind.indentNumber ? (
                          <Link to={`/indents?highlight=${ind._id}`} style={{ color: 'var(--accent)' }}>
                            {ind.indentNumber}
                          </Link>
                        ) : (
                          ind?.indentNumber || '—'
                        )}
                      </td>
                      <td data-label="Customer">{customerOf(lc) || '—'}</td>
                      <td data-label="Supplier">{supplierOf(lc) || '—'}</td>
                      <td data-label="Value">
                        {lc.lcValue != null ? formatMoney(lc.lcValue, lc.currency || 'USD') : '—'}
                      </td>
                      <td data-label="Currency">{lc.currency || '—'}</td>
                      <td data-label="Opening Bank">{lc.openingBank || '—'}</td>
                      <td data-label="LC Shipment Date">{formatDate(lc.lcShipmentDate)}</td>
                      <td data-label="Negotiation Date">{formatDate(lc.negotiationDate)}</td>
                      <td data-label="Created">{formatDate(lc.createdAt)}</td>
                      <td data-label="Status">
                        <StatusBadge status={lc.status} />
                      </td>
                      <td className="table-actions-cell client-actions-cell" data-label="Actions">
                        <RowActionsMenu
                          items={[
                            { label: 'View', onClick: () => setDetail(lc) },
                            { label: 'Edit', onClick: () => openEdit(lc), hidden: !canEdit },
                            { label: 'Delete', onClick: () => void onDelete(lc), danger: true, hidden: !canDelete },
                          ]}
                        />
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {detail ? (
        <LcDetail
          lc={detail}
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

function LcDetail({
  lc: initial,
  onClose,
  onEdit,
  onChanged,
}: {
  lc: LetterOfCredit
  onClose: () => void
  onEdit: (lc: LetterOfCredit) => void
  onChanged: () => void
}) {
  const { canEdit, canDelete } = useAuth()
  const { toast } = useToast()
  const { confirm } = useConfirm()
  const [lc, setLc] = useState<LetterOfCredit>(initial)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setLc(initial)
  }, [initial])

  // Fetch the fresh, fully populated record.
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const fresh = await api<LetterOfCredit>(`/api/letters-of-credit/${initial._id}`)
        if (!cancelled && fresh?._id) setLc(fresh)
      } catch {
        /* keep list snapshot */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [initial._id])

  function applyDocs(documents: string[]) {
    setLc((cur) => ({ ...cur, documents }))
    onChanged()
  }

  async function upload(files: FileList) {
    setBusy(true)
    try {
      const fd = new FormData()
      for (const f of Array.from(files)) fd.append('documents', f)
      const res = lcFromResponse(await apiForm<unknown>(`/api/letters-of-credit/${lc._id}`, fd, 'PUT'))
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
      message: `Delete document “${displayFileName(filename)}”?`,
      confirmLabel: 'Yes, Delete',
      tone: 'danger',
    }))) return
    setBusy(true)
    try {
      const res = lcFromResponse(
        await api<unknown>(
          `/api/letters-of-credit/${lc._id}/documents/${encodeURIComponent(displayFileName(filename))}`,
          { method: 'DELETE' },
        ),
      )
      applyDocs(res?.documents ?? (lc.documents || []).filter((d) => d !== filename))
      toast('Document deleted', 'success')
    } catch (err) {
      toast(errorMessage(err, 'Delete failed'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const ind = indentRef(lc)
  const firstDoc = (lc.documents || [])[0]

  return (
    <Modal
      large
      title={`LC ${lc.lcNumber || ''}`.trim()}
      onClose={onClose}
      footer={
        canEdit ? (
          <button type="button" className="btn" onClick={() => onEdit(lc)}>
            Edit letter of credit
          </button>
        ) : undefined
      }
    >
      <div className="form-grid" style={{ marginBottom: 18 }}>
        <Info label="LC number">{lc.lcNumber || '—'}</Info>
        <Info label="Status">
          <StatusBadge status={lc.status} />
        </Info>
        <Info label="Indent">
          {ind?._id && ind.indentNumber ? (
            <Link to={`/indents?highlight=${ind._id}`} style={{ color: 'var(--accent)' }}>
              {ind.indentNumber}
            </Link>
          ) : (
            ind?.indentNumber || '—'
          )}
        </Info>
        <Info label="Sales contract">{contractOf(lc) || '—'}</Info>
        <Info label="Customer">{customerOf(lc) || '—'}</Info>
        <Info label="Supplier">{supplierOf(lc) || '—'}</Info>
        <Info label="LC value">
          {lc.lcValue != null ? formatMoney(lc.lcValue, lc.currency || 'USD') : '—'}
        </Info>
        <Info label="Currency">{lc.currency || '—'}</Info>
        <Info label="Opening bank">{lc.openingBank || '—'}</Info>
        <Info label="Supplier bank">{bankLabelDisplay(lc.supplierBank)}</Info>
        <Info label="LC shipment date">{formatDate(lc.lcShipmentDate)}</Info>
        <Info label="Negotiation date">{formatDate(lc.negotiationDate)}</Info>
        <Info label="Created">{formatDate(lc.createdAt)}</Info>
        <Info label="First document">
          {firstDoc ? (
            <a href={uploadUrl(firstDoc)} target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>
              {displayFileName(firstDoc)}
            </a>
          ) : (
            '—'
          )}
        </Info>
        <div className="span-2">
          <Info label="Notes">{lc.notes || '—'}</Info>
        </div>
      </div>

      <DocumentManager
        documents={lc.documents || []}
        canEdit={canEdit}
        canDelete={canDelete}
        uploading={busy}
        onUpload={(files) => void upload(files)}
        onDelete={(f) => void removeDoc(f)}
      />
    </Modal>
  )
}
