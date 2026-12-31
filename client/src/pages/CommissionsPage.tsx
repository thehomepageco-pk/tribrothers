import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { api } from '@/api/client'
import { cachedApi, peekListCache } from '@/lib/listCache'
import { RowActionsMenu } from '@/components/RowActionsMenu'
import { useAuth } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { Modal } from '@/components/ui/Modal'
import { Field } from '@/components/ui/Field'
import { SearchableSelect } from '@/components/SearchableSelect'
import { useSelection } from '@/hooks/useSelection'
import { apiForm } from '@/api/client'
import { formatDate, formatMoney, nameOf, toDateInput } from '@/lib/utils'
import {
  PAYMENT_METHODS,
  asList,
  badgeClassForStatus,
  errMsg,
  fmtQty,
  todayInput,
  toNum,
} from '@/lib/sales'

const COMMISSION_STATUSES = ['Unpaid', 'Partially paid', 'Paid', 'Cancelled'] as const

type CommissionPayment = {
  _id: string
  amount?: number
  paymentDate?: string
  method?: string
  reference?: string
  notes?: string
  currency?: string
  account?: string
  fxRate?: number
  amountPkr?: number
  taxDeduction?: number
  document?: string | null
  groupId?: string
}

type Commission = {
  _id: string
  commissionNumber?: string
  type?: 'client' | 'supplier' | 'broker' | string
  status?: string
  partyLabel?: string
  description?: string
  quantityMt?: number
  ratePerMt?: number
  amount?: number
  currency?: string
  paidAmount?: number
  balance?: number
  dueDate?: string
  earnedDate?: string
  notes?: string
  salesContract?: unknown
  indent?: unknown
  client?: unknown
  supplier?: unknown
  broker?: unknown
  payments?: CommissionPayment[]
}

type Summary = {
  currencies?: Array<{
    currency: string
    total: number
    paid: number
    balance: number
    count: number
    unpaid: number
    partial: number
    paidCount: number
  }>
  totalRecords?: number
}

export default function CommissionsPage() {
  useEffect(() => { document.title = 'Commissions' }, [])

  const { canEdit, canDelete } = useAuth()
  const { toast } = useToast()
  const { confirm } = useConfirm()

  const [items, setItems] = useState<Commission[]>([])
  const [summary, setSummary] = useState<Summary>({})
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)

  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [supplierFilter, setSupplierFilter] = useState('')
  const [suppliers, setSuppliers] = useState<Array<{ _id: string; companyName?: string }>>([])
  const debouncedSearch = useDebouncedValue(search, 300)

  // Edit dialog
  const [editing, setEditing] = useState<Commission | null>(null)
  const [editForm, setEditForm] = useState({ dueDate: '', notes: '', cancelled: false })
  const [editSaving, setEditSaving] = useState(false)

  // Payments dialog
  const [payId, setPayId] = useState<string | null>(null)
  const [payForm, setPayForm] = useState({
    amount: '',
    paymentDate: todayInput(),
    method: 'TT',
    reference: '',
    notes: '',
    account: '',
    fxRate: '',
    taxDeduction: '',
  })
  const [payFile, setPayFile] = useState<File | null>(null)
  const [consolidated, setConsolidated] = useState(false)
  const [paySaving, setPaySaving] = useState(false)

  const loadSummary = useCallback(async () => {
    try {
      setSummary(await api<Summary>('/api/commissions/summary'))
    } catch {
      setSummary({})
    }
  }, [])

  const loadItems = useCallback(async () => {
    const params = new URLSearchParams()
    if (typeFilter) params.set('type', typeFilter)
    if (statusFilter) params.set('status', statusFilter)
    if (supplierFilter) params.set('supplier', supplierFilter)
    if (debouncedSearch.trim()) params.set('q', debouncedSearch.trim())
    const qs = params.toString()
    try {
      const path = `/api/commissions${qs ? `?${qs}` : ''}`
      const cached = peekListCache<unknown>(path)
      if (cached) setItems(asList<Commission>(cached))
      setItems(asList<Commission>(await cachedApi<unknown>(path)))
    } catch (e) {
      toast(errMsg(e, 'Failed to load commissions'), 'error')
    }
  }, [typeFilter, statusFilter, supplierFilter, debouncedSearch, toast])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      await loadItems()
      if (!cancelled) setLoading(false)
    })()
    return () => {
      cancelled = true
    }
  }, [loadItems])

  useEffect(() => {
    void loadSummary()
  }, [loadSummary])

  useEffect(() => {
    api<unknown>('/api/suppliers')
      .then((data) => setSuppliers(asList(data)))
      .catch(() => setSuppliers([]))
  }, [])

  const refresh = useCallback(async () => {
    await Promise.all([loadItems(), loadSummary()])
  }, [loadItems, loadSummary])

  const handleSync = async () => {
    if (syncing) return
    setSyncing(true)
    try {
      const res = await api<{ message?: string }>('/api/commissions/sync', { method: 'POST' })
      toast(res?.message || 'Commissions synced', 'success')
      await refresh()
    } catch (e) {
      toast(errMsg(e, 'Sync failed'), 'error')
    } finally {
      setSyncing(false)
    }
  }

  const openEdit = (c: Commission) => {
    setEditing(c)
    setEditForm({
      dueDate: toDateInput(c.dueDate),
      notes: c.notes || '',
      cancelled: c.status === 'Cancelled',
    })
  }

  const handleEditSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!editing || editSaving) return
    setEditSaving(true)
    try {
      await api(`/api/commissions/${editing._id}`, {
        method: 'PUT',
        body: JSON.stringify({
          dueDate: editForm.dueDate,
          notes: editForm.notes.trim(),
          // Server keeps "Cancelled" as a manual state; any other value re-derives status from payments.
          status: editForm.cancelled ? 'Cancelled' : editing.status === 'Cancelled' ? 'Unpaid' : editing.status || 'Unpaid',
        }),
      })
      toast('Commission updated', 'success')
      setEditing(null)
      await refresh()
    } catch (err) {
      toast(errMsg(err, 'Update failed'), 'error')
    } finally {
      setEditSaving(false)
    }
  }

  const payCommission = useMemo(() => items.find((c) => c._id === payId) || null, [items, payId])
  const selection = useSelection(items)

  const openPayments = (c: Commission) => {
    setConsolidated(false)
    setPayId(c._id)
    setPayFile(null)
    setPayForm({
      amount: toNum(c.balance) > 0 ? String(Math.round(toNum(c.balance) * 100) / 100) : '',
      paymentDate: todayInput(),
      method: 'TT',
      reference: '',
      notes: '',
      account: '',
      fxRate: '',
      taxDeduction: '',
    })
  }

  const closePayments = () => {
    if (paySaving) return
    setPayId(null)
  }

  const handlePaymentSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (paySaving) return
    if (!consolidated && !payCommission) return
    if (!(toNum(payForm.amount) > 0)) return toast('Payment amount must be greater than 0.', 'error')
    if (!payForm.paymentDate) return toast('Select a payment date.', 'error')
    if (!payForm.account.trim()) return toast('Enter the account the commission came to or was paid from.', 'error')
    setPaySaving(true)
    try {
      const fd = new FormData()
      fd.append('amount', String(Number(payForm.amount)))
      fd.append('paymentDate', payForm.paymentDate)
      fd.append('method', payForm.method)
      fd.append('reference', payForm.reference.trim())
      fd.append('notes', payForm.notes.trim())
      fd.append('account', payForm.account.trim())
      fd.append('fxRate', payForm.fxRate)
      fd.append('taxDeduction', payForm.taxDeduction || '0')
      if (payFile) fd.append('document', payFile)
      if (consolidated) {
        fd.append('commissionIds', selection.selectedIds.join(','))
        await apiForm('/api/commissions/payments/consolidated', fd, 'POST')
        toast('Consolidated receipt recorded', 'success')
        selection.clear()
        setConsolidated(false)
        setPayId(null)
        await refresh()
        return
      }
      const res = await apiForm<{ commission?: Commission }>(`/api/commissions/${payCommission!._id}/payments`, fd, 'POST')
      toast('Payment recorded', 'success')
      await refresh()
      const bal = toNum(res?.commission?.balance)
      setPayFile(null)
      setPayForm({
        amount: bal > 0 ? String(Math.round(bal * 100) / 100) : '',
        paymentDate: todayInput(),
        method: payForm.method,
        reference: '',
        notes: '',
        account: payForm.account,
        fxRate: payForm.fxRate,
        taxDeduction: '',
      })
    } catch (err) {
      toast(errMsg(err, 'Failed to record payment'), 'error')
    } finally {
      setPaySaving(false)
    }
  }

  const deletePayment = async (payment: CommissionPayment) => {
    if (!(await confirm({
      title: 'Delete payment?',
      message: 'Are you sure you want to delete this payment? This cannot be undone.',
      confirmLabel: 'Yes, Delete',
      tone: 'danger',
    }))) return
    try {
      await api(`/api/commission-payments/${payment._id}`, { method: 'DELETE' })
      toast('Payment deleted', 'success')
      await refresh()
    } catch (err) {
      toast(errMsg(err, 'Delete failed'), 'error')
    }
  }

  const sourceLabel = (c: Commission) => {
    const parts = [
      c.salesContract ? `SC ${nameOf(c.salesContract, ['contractNumber'])}` : '',
      c.indent ? `Indent ${nameOf(c.indent, ['indentNumber'])}` : '',
    ].filter(Boolean)
    return parts.join(' · ') || '—'
  }

  const partyLabel = (c: Commission) =>
    c.partyLabel || nameOf(c.client, ['companyName']) || nameOf(c.supplier, ['companyName']) || nameOf(c.broker, ['name', 'companyName'])

  const directionLabel = (c: Commission) => (c.type === 'broker' ? 'Pay' : 'Receive')

  const selectedCommissions = items.filter((c) => selection.has(c._id))
  const canConsolidate =
    selectedCommissions.length >= 2 &&
    selectedCommissions.every((c) => c.status !== 'Cancelled' && c.status !== 'Paid') &&
    new Set(selectedCommissions.map((c) => c.type)).size === 1 &&
    new Set(selectedCommissions.map((c) => c.currency || 'USD')).size === 1 &&
    new Set(selectedCommissions.map((c) => partyLabel(c))).size === 1

  const openConsolidated = () => {
    if (!canConsolidate) return toast('Select unpaid commissions for the same party, type, and currency.', 'error')
    const balance = selectedCommissions.reduce((sum, c) => sum + toNum(c.balance), 0)
    setConsolidated(true)
    setPayId(selectedCommissions[0]._id)
    setPayFile(null)
    setPayForm({
      amount: balance > 0 ? String(Math.round(balance * 100) / 100) : '',
      paymentDate: todayInput(),
      method: 'TT',
      reference: '',
      notes: '',
      account: '',
      fxRate: '',
      taxDeduction: '',
    })
  }

  const currencies = summary.currencies || []
  const unpaidCount = currencies.reduce((s, c) => s + (c.unpaid || 0), 0)
  const partialCount = currencies.reduce((s, c) => s + (c.partial || 0), 0)

  return (
    <>
      <header className="page-header">
        <div>
          <p className="page-eyebrow">Finance</p>
          <h1>Commissions</h1>
        </div>
      </header>

      <div className="kpi-row">
        <div className="kpi-card">
          <div className="kpi-title">Total outstanding</div>
          {currencies.length ? (
            currencies.map((c) => (
              <div key={c.currency} className="kpi-number" style={{ fontSize: '1.2rem', marginTop: 6 }}>
                {formatMoney(c.balance, c.currency)}
              </div>
            ))
          ) : (
            <div className="kpi-number">—</div>
          )}
        </div>
        <div className="kpi-card">
          <div className="kpi-title">Total received</div>
          {currencies.length ? (
            currencies.map((c) => (
              <div key={c.currency} className="kpi-number" style={{ fontSize: '1.2rem', marginTop: 6 }}>
                {formatMoney(c.paid, c.currency)}
              </div>
            ))
          ) : (
            <div className="kpi-number">—</div>
          )}
        </div>
        <div className="kpi-card">
          <div className="kpi-title">Unpaid records</div>
          <div className="kpi-number">{unpaidCount}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-title">Partially paid</div>
          <div className="kpi-number">{partialCount}</div>
          <div className="kpi-sub">{summary.totalRecords ?? 0} active records</div>
        </div>
      </div>

      <div className="products-toolbar list-toolbar">
        <div className="toolbar-row">
          <div className="toolbar-group toolbar-search">
            <label htmlFor="comSearchInput">Search</label>
            <input
              id="comSearchInput"
              type="search"
              placeholder="Commission #, party, contract, indent…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="toolbar-group toolbar-compact">
            <label htmlFor="comTypeFilter">Commission</label>
            <SearchableSelect
              id="comTypeFilter"
              value={typeFilter}
              onChange={setTypeFilter}
              placeholder="All commissions"
              searchPlaceholder="Search commission type…"
              options={[
                { value: '', label: 'All commissions' },
                { value: 'client', label: 'Client commission' },
                { value: 'supplier', label: 'Supplier commission' },
                { value: 'broker', label: 'Broker commission' },
              ]}
            />
          </div>
          <div className="toolbar-group toolbar-compact">
            <label htmlFor="comSupplierFilter">Supplier</label>
            <SearchableSelect
              id="comSupplierFilter"
              value={supplierFilter}
              onChange={setSupplierFilter}
              placeholder="All suppliers"
              searchPlaceholder="Search suppliers…"
              options={[
                { value: '', label: 'All suppliers' },
                ...suppliers.map((s) => ({ value: s._id, label: s.companyName || s._id })),
              ]}
            />
          </div>
          <div className="toolbar-group toolbar-compact">
            <label htmlFor="comStatusFilter">Status</label>
            <select
              id="comStatusFilter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter by status"
            >
              <option value="">All statuses</option>
              {COMMISSION_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          {canEdit ? (
            <div className="toolbar-actions">
              <button type="button" className="btn btn-sm" onClick={handleSync} disabled={syncing}>
                {syncing ? 'Syncing…' : 'Sync'}
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <div className="bulk-actions">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={selection.count === 0}
          onClick={() => window.open(`/api/commissions/letter?ids=${selection.selectedIds.join(',')}`, '_blank')}
        >
          Commission letter
        </button>
        {canEdit ? (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={!canConsolidate}
            onClick={openConsolidated}
          >
            Consolidated receipt
          </button>
        ) : null}
        <div className={`selected-count${selection.count ? ' has-selection' : ''}`}>Selected: {selection.count}</div>
      </div>

      {loading ? (
        <div className="loading-block">Loading commissions…</div>
      ) : (
        <div className="table-wrap">
          <table>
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
                <th>#</th>
                <th>Type</th>
                <th>From</th>
                <th>Party</th>
                <th>Qty (MT)</th>
                <th>Rate / MT</th>
                <th>Amount</th>
                <th>Paid</th>
                <th>Balance</th>
                <th>Due</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={13}>
                    <div className="empty-state">
                      No commissions found.
                      {canEdit ? ' Use Sync to generate them from contracts & indents.' : ''}
                    </div>
                  </td>
                </tr>
              ) : (
                items.map((c) => {
                  const cur = c.currency || 'USD'
                  const dir = directionLabel(c)
                  return (
                    <tr key={c._id}>
                      <td className="checkbox-col">
                        <input type="checkbox" checked={selection.has(c._id)} onChange={() => selection.toggle(c._id)} />
                      </td>
                      <td>
                        <strong>{c.commissionNumber || '—'}</strong>
                      </td>
                      <td>
                        <span className="badge badge-success">{dir}</span>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                          {c.type === 'supplier' ? 'Supplier' : c.type === 'broker' ? 'Broker' : 'Client'}
                        </div>
                      </td>
                      <td>{sourceLabel(c)}</td>
                      <td>{partyLabel(c)}</td>
                      <td>{fmtQty(c.quantityMt)}</td>
                      <td>{formatMoney(c.ratePerMt, cur)}</td>
                      <td>{formatMoney(c.amount, cur)}</td>
                      <td>{formatMoney(c.paidAmount, cur)}</td>
                      <td>{formatMoney(c.balance, cur)}</td>
                      <td>{formatDate(c.dueDate)}</td>
                      <td>
                        <span className={badgeClassForStatus(c.status)}>{c.status || 'Unpaid'}</span>
                      </td>
                      <td className="table-actions-cell">
                        <RowActionsMenu
                          items={[
                            {
                              label:
                                canEdit && c.status !== 'Cancelled'
                                  ? 'Record receipt'
                                  : 'View receipts',
                              onClick: () => openPayments(c),
                            },
                            { label: 'Letter', onClick: () => window.open(`/api/commissions/${c._id}/letter`, '_blank') },
                            { label: 'Edit', hidden: !canEdit, onClick: () => openEdit(c) },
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

      {editing && (
        <Modal
          title={`Edit commission — ${editing.commissionNumber || ''}`}
          onClose={() => !editSaving && setEditing(null)}
          footer={
            <>
              <button type="button" className="action-btn" onClick={() => setEditing(null)} disabled={editSaving}>
                Cancel
              </button>
              <button type="submit" form="commission-edit-form" className="btn" disabled={editSaving}>
                {editSaving ? 'Saving…' : 'Save changes'}
              </button>
            </>
          }
        >
          <form id="commission-edit-form" onSubmit={handleEditSubmit}>
            <p style={{ color: 'var(--text-secondary)', marginBottom: 14 }}>
              {partyLabel(editing)} · {formatMoney(editing.amount, editing.currency || 'USD')} · {sourceLabel(editing)}
            </p>
            <div className="form-grid">
              <Field label="Due date" htmlFor="com-due">
                <input
                  id="com-due"
                  type="date"
                  value={editForm.dueDate}
                  onChange={(e) => setEditForm((f) => ({ ...f, dueDate: e.target.value }))}
                />
              </Field>
              <Field
                label="Status"
                htmlFor="com-status"
                hint="Status follows recorded payments. Mark as cancelled to exclude this commission."
              >
                <select
                  id="com-status"
                  value={editForm.cancelled ? 'Cancelled' : 'auto'}
                  onChange={(e) => setEditForm((f) => ({ ...f, cancelled: e.target.value === 'Cancelled' }))}
                >
                  <option value="auto">Active (from payments)</option>
                  <option value="Cancelled">Cancelled</option>
                </select>
              </Field>
              <Field label="Notes" htmlFor="com-notes" className="span-2">
                <textarea
                  id="com-notes"
                  rows={3}
                  value={editForm.notes}
                  onChange={(e) => setEditForm((f) => ({ ...f, notes: e.target.value }))}
                />
              </Field>
            </div>
          </form>
        </Modal>
      )}

      {payCommission && (
        <Modal
          title={consolidated ? 'Consolidated receipt' : `Receipts — ${payCommission.commissionNumber || ''}`}
          onClose={closePayments}
          footer={
            <>
              <button type="button" className="action-btn" onClick={closePayments} disabled={paySaving}>
                Close
              </button>
              {canEdit && payCommission.status !== 'Cancelled' && (
                <button type="submit" form="commission-pay-form" className="btn" disabled={paySaving}>
                  {paySaving ? 'Saving…' : 'Record receipt'}
                </button>
              )}
            </>
          }
        >
          {(() => {
            const cur = payCommission.currency || 'USD'
            return (
              <>
                <p style={{ color: 'var(--text-secondary)', marginBottom: 12 }}>
                  {consolidated
                    ? `${selectedCommissions.length} commissions for ${partyLabel(payCommission)}`
                    : `${partyLabel(payCommission)} · ${sourceLabel(payCommission)}`}{' '}
                  <span className={badgeClassForStatus(payCommission.status)}>{payCommission.status}</span>
                </p>
                <div className="kpi-row" style={{ marginBottom: 14 }}>
                  <div className="kpi-card">
                    <div className="kpi-title">Amount</div>
                    <div className="kpi-number" style={{ fontSize: '1.25rem' }}>
                      {formatMoney(payCommission.amount, cur)}
                    </div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-title">Received</div>
                    <div className="kpi-number" style={{ fontSize: '1.25rem' }}>
                      {formatMoney(payCommission.paidAmount, cur)}
                    </div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-title">Balance</div>
                    <div className="kpi-number" style={{ fontSize: '1.25rem' }}>
                      {formatMoney(payCommission.balance, cur)}
                    </div>
                  </div>
                </div>

                {(payCommission.payments || []).length > 0 ? (
                  <div className="table-wrap" style={{ marginBottom: 16 }}>
                    <table>
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Method</th>
                          <th>Reference</th>
                          <th>Amount</th>
                          <th>Account</th>
                          <th>PKR</th>
                          <th>Tax</th>
                          {canDelete && <th />}
                        </tr>
                      </thead>
                      <tbody>
                        {(payCommission.payments || []).map((p) => (
                          <tr key={p._id}>
                            <td>{formatDate(p.paymentDate)}</td>
                            <td>{p.method || '—'}</td>
                            <td>{p.reference || '—'}</td>
                            <td>{formatMoney(p.amount, p.currency || cur)}</td>
                            <td>{p.account || '—'}</td>
                            <td>{p.amountPkr ? formatMoney(p.amountPkr, 'PKR') : '—'}</td>
                            <td>{p.taxDeduction ? formatMoney(p.taxDeduction, p.currency || cur) : '—'}</td>
                            {canDelete && (
                              <td>
                                <button
                                  type="button"
                                  className="action-btn delete-btn"
                                  onClick={() => deletePayment(p)}
                                >
                                  Delete
                                </button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p style={{ color: 'var(--text-muted)', marginBottom: 16 }}>No receipts recorded yet.</p>
                )}

                {canEdit && payCommission.status !== 'Cancelled' && (
                  <form id="commission-pay-form" onSubmit={handlePaymentSubmit}>
                    <div className="form-grid">
                      <Field label={`Amount (${cur})`} htmlFor="cpay-amount" required>
                        <input
                          id="cpay-amount"
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={payForm.amount}
                          onChange={(e) => setPayForm((f) => ({ ...f, amount: e.target.value }))}
                          required
                        />
                      </Field>
                      <Field label="Receipt date" htmlFor="cpay-date" required>
                        <input
                          id="cpay-date"
                          type="date"
                          value={payForm.paymentDate}
                          onChange={(e) => setPayForm((f) => ({ ...f, paymentDate: e.target.value }))}
                          required
                        />
                      </Field>
                      <Field label="Method" htmlFor="cpay-method">
                        <select
                          id="cpay-method"
                          value={payForm.method}
                          onChange={(e) => setPayForm((f) => ({ ...f, method: e.target.value }))}
                        >
                          {PAYMENT_METHODS.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Reference" htmlFor="cpay-ref">
                        <input
                          id="cpay-ref"
                          value={payForm.reference}
                          onChange={(e) => setPayForm((f) => ({ ...f, reference: e.target.value }))}
                          placeholder="Optional"
                        />
                      </Field>
                      <Field label="Account" htmlFor="cpay-account" required>
                        <input
                          id="cpay-account"
                          value={payForm.account}
                          onChange={(e) => setPayForm((f) => ({ ...f, account: e.target.value }))}
                          placeholder="Account the commission came to or was paid from"
                          required
                        />
                      </Field>
                      <Field label="Dollar to PKR" htmlFor="cpay-fx">
                        <input
                          id="cpay-fx"
                          type="number"
                          min="0"
                          step="any"
                          value={payForm.fxRate}
                          onChange={(e) => setPayForm((f) => ({ ...f, fxRate: e.target.value }))}
                          placeholder="PKR per 1 unit"
                        />
                      </Field>
                      <Field label="Tax deduction" htmlFor="cpay-tax">
                        <input
                          id="cpay-tax"
                          type="number"
                          min="0"
                          step="0.01"
                          value={payForm.taxDeduction}
                          onChange={(e) => setPayForm((f) => ({ ...f, taxDeduction: e.target.value }))}
                        />
                      </Field>
                      <Field label="Commission document" htmlFor="cpay-doc">
                        <input id="cpay-doc" type="file" onChange={(e) => setPayFile(e.target.files?.[0] || null)} />
                        {payFile ? (
                          <button type="button" className="action-btn" onClick={() => setPayFile(null)}>
                            Remove {payFile.name}
                          </button>
                        ) : null}
                      </Field>
                      <Field label="Notes" htmlFor="cpay-notes" className="span-2">
                        <input
                          id="cpay-notes"
                          value={payForm.notes}
                          onChange={(e) => setPayForm((f) => ({ ...f, notes: e.target.value }))}
                          placeholder="Optional"
                        />
                      </Field>
                    </div>
                  </form>
                )}
              </>
            )
          })()}
        </Modal>
      )}
    </>
  )
}
