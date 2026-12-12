import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useUrlSearch } from '@/hooks/useUrlSearch'
import { useSort } from '@/hooks/useSort'
import { api, apiForm } from '@/api/client'
import { RowActionsMenu } from '@/components/RowActionsMenu'
import { useAuth } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { SearchableSelect } from '@/components/SearchableSelect'
import { compareValues } from '@/lib/entity'
import { formatDate, hasDisplayName, idOf, nameOf, toDateInput } from '@/lib/utils'
import {
  QUANTITY_UNITS,
  SHIPMENT_TYPES,
  asList,
  badgeClassForStatus,
  errMsg,
  fmtQty,
  suggestNumber,
  toNum,
  uploadUrl,
} from '@/lib/sales'

const STATUSES = ['Draft', 'Booked', 'In transit', 'Arrived', 'Delivered'] as const

type IndentLineOption = {
  _id?: string
  client?: unknown
  product?: unknown
  quantity?: number
  quantityUnit?: string
}

type IndentOption = {
  _id: string
  indentNumber?: string
  indentDate?: string
  portOfShipment?: string
  portOfDischarge?: string
  salesContract?: {
    _id?: string
    contractNumber?: string
    shipmentType?: string
    portOfShipment?: string
    portOfDischarge?: string
    supplier?: unknown
  } | string
  lines?: IndentLineOption[]
}

type ShipmentLine = {
  indent?: unknown
  indentLineId?: string
  client?: unknown
  product?: unknown
  quantity?: number
  quantityUnit?: string
}

type LcOption = {
  _id: string
  lcNumber?: string
  status?: string
  indent?: { _id?: string; indentNumber?: string } | string | null
}

type Shipment = {
  _id: string
  salesContract?: unknown
  indent?: unknown
  letterOfCredit?: LcOption | string | null
  shipmentNumber?: string
  status?: string
  shipmentType?: string
  vesselName?: string
  blNumber?: string
  shipmentDate?: string
  etd?: string
  eta?: string
  portOfLoading?: string
  portOfDischarge?: string
  shippedQuantity?: number
  shippedQuantityUnit?: string
  freeDays?: number
  notes?: string
  blFile?: string | null
  shippingDocsFile?: string | null
  packingListFile?: string | null
  containerNumbers?: string
  lines?: ShipmentLine[]
}

type FormState = {
  indentId: string
  letterOfCreditId: string
  shipmentNumber: string
  status: string
  shipmentType: string
  vesselName: string
  blNumber: string
  containerNumbers: string
  shipmentDate: string
  eta: string
  portOfLoading: string
  portOfDischarge: string
  shippedQuantity: string
  shippedQuantityUnit: string
  freeDays: string
  notes: string
}

type LineBalance = {
  id: string
  line: IndentLineOption
  unit: string
  quantity: number
  shipped: number
  remaining: number
}

type IndentBalance = {
  lines: LineBalance[]
  totalMt: number
  shippedMt: number
  remainingMt: number
  previousCount: number
}

const EPS = 0.0001

function blankForm(shipmentNumber = ''): FormState {
  return {
    indentId: '',
    letterOfCreditId: '',
    shipmentNumber,
    status: 'Draft',
    shipmentType: '',
    vesselName: '',
    blNumber: '',
    containerNumbers: '',
    shipmentDate: '',
    eta: '',
    portOfLoading: '',
    portOfDischarge: '',
    shippedQuantity: '',
    shippedQuantityUnit: 'MT',
    freeDays: '',
    notes: '',
  }
}

function lcIdOf(s: Shipment) {
  return idOf(s.letterOfCredit)
}

function lcNumberOf(s: Shipment) {
  return nameOf(s.letterOfCredit, ['lcNumber'])
}

function contractOf(ind?: IndentOption | null) {
  return ind && typeof ind.salesContract === 'object' ? ind.salesContract : undefined
}

function qtyMt(qty: unknown, unit?: string) {
  const q = toNum(qty)
  return unit === 'KGS' ? q / 1000 : q
}

/** Default each line to what's still left to ship on the indent. */
function remainingLineQty(balance: IndentBalance | null) {
  const map: Record<string, string> = {}
  for (const b of balance?.lines || []) map[b.id] = b.remaining > EPS ? fmtQty(b.remaining) : ''
  return map
}

/** Sum of per-line quantities for the shipment header (single unit when possible, else MT). */
function shippedTotalFromLines(balance: IndentBalance | null, lineQty: Record<string, string>) {
  const included = (balance?.lines || []).filter((b) => toNum(lineQty[b.id]) > 0)
  if (!included.length) return { quantity: '', unit: balance?.lines[0]?.unit || 'MT' }
  const units = new Set(included.map((b) => b.unit))
  if (units.size === 1) {
    const unit = included[0].unit
    return { quantity: fmtQty(included.reduce((s, b) => s + toNum(lineQty[b.id]), 0)), unit }
  }
  return { quantity: fmtQty(included.reduce((s, b) => s + qtyMt(lineQty[b.id], b.unit), 0)), unit: 'MT' }
}

export default function ShipmentsPage() {
  useEffect(() => { document.title = 'Shipment' }, [])

  const { canEdit, canDelete } = useAuth()
  const { toast } = useToast()
  const { confirm } = useConfirm()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()

  const [shipments, setShipments] = useState<Shipment[]>([])
  const [indents, setIndents] = useState<IndentOption[]>([])
  const [lettersOfCredit, setLettersOfCredit] = useState<LcOption[]>([])
  const [loading, setLoading] = useState(true)
  const { search, setSearch, highlightId } = useUrlSearch()
  const [statusFilter, setStatusFilter] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const sort = useSort<'shipmentDate' | 'shipmentNumber' | 'status' | 'eta'>('shipmentDate', 'desc')

  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Shipment | null>(null)
  const [form, setForm] = useState<FormState>(blankForm)
  /** indentLineId → quantity on this shipment (blank/0 = not on this shipment) */
  const [lineQty, setLineQty] = useState<Record<string, string>>({})
  const [blFile, setBlFile] = useState<File | null>(null)
  const [docsFile, setDocsFile] = useState<File | null>(null)
  const [saving, setSaving] = useState(false)
  const paramsHandled = useRef(false)

  const loadShipments = useCallback(async () => {
    try {
      setShipments(asList<Shipment>(await api<unknown>('/api/shipments')))
    } catch (e) {
      toast(errMsg(e, 'Failed to load shipments'), 'error')
    }
  }, [toast])

  const loadIndents = useCallback(async () => {
    try {
      setIndents(asList<IndentOption>(await api<unknown>('/api/indents')))
    } catch (e) {
      toast(errMsg(e, 'Failed to load indents'), 'error')
    }
  }, [toast])

  const loadLcs = useCallback(async () => {
    try {
      setLettersOfCredit(asList<LcOption>(await api<unknown>('/api/letters-of-credit')))
    } catch {
      setLettersOfCredit([])
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      await Promise.all([loadShipments(), loadIndents(), loadLcs()])
      if (!cancelled) setLoading(false)
    })()
    return () => {
      cancelled = true
    }
  }, [loadShipments, loadIndents, loadLcs])

  const indentById = useMemo(() => new Map(indents.map((i) => [i._id, i])), [indents])
  const selectedIndent = indentById.get(form.indentId) || null

  const nextNumber = useCallback(
    () =>
      suggestNumber(
        'SH',
        shipments.map((s) => s.shipmentNumber),
      ),
    [shipments],
  )

  /** Indent qty vs what other shipments (lots) already carry, per indent line. */
  const computeBalance = useCallback(
    (indentId: string, excludeShipmentId?: string | null): IndentBalance | null => {
      const ind = indentById.get(indentId)
      if (!ind) return null
      const lineShippedMt: Record<string, number> = {}
      let untrackedMt = 0
      let previousCount = 0
      for (const s of shipments) {
        if (s._id === excludeShipmentId || idOf(s.indent) !== indentId) continue
        previousCount += 1
        const tracked = (s.lines || []).filter((l) => l.indentLineId && toNum(l.quantity) > 0)
        if (tracked.length) {
          for (const l of tracked) {
            const key = String(l.indentLineId)
            lineShippedMt[key] = (lineShippedMt[key] || 0) + qtyMt(l.quantity, l.quantityUnit)
          }
        } else {
          untrackedMt += qtyMt(s.shippedQuantity, s.shippedQuantityUnit)
        }
      }
      const lines = (ind.lines || [])
        .filter((l) => l._id)
        .map((l) => {
          const id = String(l._id)
          const unit = l.quantityUnit || 'MT'
          const shippedMt = lineShippedMt[id] || 0
          const shipped = unit === 'KGS' ? shippedMt * 1000 : shippedMt
          const quantity = toNum(l.quantity)
          return { id, line: l, unit, quantity, shipped, remaining: Math.max(0, quantity - shipped) }
        })
      const totalMt = (ind.lines || []).reduce((s, l) => s + qtyMt(l.quantity, l.quantityUnit), 0)
      const shippedMt = Object.values(lineShippedMt).reduce((a, b) => a + b, 0) + untrackedMt
      return { lines, totalMt, shippedMt, remainingMt: Math.max(0, totalMt - shippedMt), previousCount }
    },
    [indentById, shipments],
  )

  const indentBalance = useMemo(
    () => (form.indentId ? computeBalance(form.indentId, editing?._id) : null),
    [form.indentId, editing, computeBalance],
  )

  /** Fill empty fields from the chosen indent / contract (same defaults as the legacy page). */
  const applyIndent = useCallback(
    (indentId: string, base: FormState, quantities: Record<string, string>, balance: IndentBalance | null): FormState => {
      const ind = indentById.get(indentId)
      if (!ind) return { ...base, indentId }
      const contract = contractOf(ind)
      const total = shippedTotalFromLines(balance, quantities)
      return {
        ...base,
        indentId,
        shipmentType: base.shipmentType || contract?.shipmentType || '',
        portOfLoading: base.portOfLoading || contract?.portOfShipment || ind.portOfShipment || '',
        portOfDischarge: base.portOfDischarge || contract?.portOfDischarge || ind.portOfDischarge || '',
        shippedQuantity: total.quantity,
        shippedQuantityUnit: total.unit,
      }
    },
    [indentById],
  )

  const lcsForIndent = useCallback(
    (indentId: string) =>
      lettersOfCredit.filter((lc) => {
        if (!indentId) return true
        return idOf(lc.indent) === indentId
      }),
    [lettersOfCredit],
  )

  const openEdit = useCallback((s: Shipment) => {
    setEditing(s)
    setForm({
      indentId: idOf(s.indent),
      letterOfCreditId: lcIdOf(s),
      shipmentNumber: s.shipmentNumber || '',
      status: s.status || 'Draft',
      shipmentType: s.shipmentType || '',
      vesselName: s.vesselName || '',
      blNumber: s.blNumber || '',
      containerNumbers: s.containerNumbers || '',
      shipmentDate: toDateInput(s.shipmentDate || s.etd),
      eta: toDateInput(s.eta),
      portOfLoading: s.portOfLoading || '',
      portOfDischarge: s.portOfDischarge || '',
      shippedQuantity: s.shippedQuantity != null ? String(s.shippedQuantity) : '',
      shippedQuantityUnit: s.shippedQuantityUnit || 'MT',
      freeDays: s.freeDays != null ? String(s.freeDays) : '',
      notes: s.notes || '',
    })
    const quantities: Record<string, string> = {}
    for (const l of s.lines || []) {
      if (l.indentLineId) quantities[String(l.indentLineId)] = l.quantity != null ? fmtQty(l.quantity) : ''
    }
    setLineQty(quantities)
    setBlFile(null)
    setDocsFile(null)
    setModalOpen(true)
  }, [])

  /**
   * Start a new shipment. For a follow-up lot on the same indent, pass the indent id —
   * quantities default to what is still left; vessel / B/L / dates stay blank so details
   * are entered again for this lot.
   */
  const openNew = useCallback(
    (indentId?: string, opts?: { keepLcId?: string }) => {
      const balance = indentId ? computeBalance(indentId) : null
      if (indentId && balance && balance.previousCount > 0 && balance.remainingMt <= EPS) {
        const ind = indentById.get(indentId)
        toast('This indent is already fully shipped — no more quantity left to ship.', 'error')
        if (ind?.indentNumber) setSearch(ind.indentNumber)
        return
      }
      setEditing(null)
      let next = blankForm(nextNumber())
      let quantities: Record<string, string> = {}
      if (indentId && indentById.has(indentId)) {
        quantities = remainingLineQty(balance)
        next = applyIndent(indentId, next, quantities, balance)
        const matching = lcsForIndent(indentId)
        if (opts?.keepLcId && matching.some((lc) => lc._id === opts.keepLcId)) {
          next.letterOfCreditId = opts.keepLcId
        } else if (matching.length === 1) {
          next.letterOfCreditId = matching[0]._id
        }
        // Explicit blank lot details (do not carry vessel / B/L / dates from a prior lot).
        next.vesselName = ''
        next.blNumber = ''
        next.containerNumbers = ''
        next.shipmentDate = ''
        next.eta = ''
        next.freeDays = ''
        next.notes =
          balance && balance.previousCount > 0
            ? `Lot ${balance.previousCount + 1} — remaining after earlier shipment(s).`
            : ''
      }
      setForm(next)
      setLineQty(quantities)
      setBlFile(null)
      setDocsFile(null)
      setModalOpen(true)
    },
    [applyIndent, computeBalance, indentById, lcsForIndent, nextNumber, setSearch, toast],
  )

  // ?new=1 and/or ?indent=<id> — start a new shipment (lot) for the indent
  useEffect(() => {
    if (loading || paramsHandled.current) return
    const indentParam = searchParams.get('indent')
    const wantsNew = searchParams.get('new') === '1'
    if (!indentParam && !wantsNew) return
    paramsHandled.current = true
    if (canEdit) openNew(indentParam || undefined)
    const next = new URLSearchParams(searchParams)
    next.delete('new')
    next.delete('indent')
    setSearchParams(next, { replace: true })
  }, [loading, searchParams, setSearchParams, canEdit, openNew])

  const closeModal = () => {
    if (saving) return
    setModalOpen(false)
    setEditing(null)
  }

  const setField = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }))

  const onIndentChange = (indentId: string) => {
    if (!indentId) {
      setForm((f) => ({ ...f, indentId: '', letterOfCreditId: '' }))
      setLineQty({})
      return
    }
    const balance = computeBalance(indentId, editing?._id)
    if (!editing && balance && balance.previousCount > 0 && balance.remainingMt <= EPS) {
      toast('This indent is already fully shipped — no quantity left.', 'error')
      return
    }
    const quantities = remainingLineQty(balance)
    const matching = lcsForIndent(indentId)
    setForm((f) => {
      const next = applyIndent(indentId, f, quantities, balance)
      const keepLc = matching.some((lc) => lc._id === f.letterOfCreditId)
      next.letterOfCreditId = keepLc ? f.letterOfCreditId : matching.length === 1 ? matching[0]._id : ''
      return next
    })
    setLineQty(quantities)
  }

  const onLineQtyChange = (id: string, value: string) => {
    const next = { ...lineQty, [id]: value }
    setLineQty(next)
    const total = shippedTotalFromLines(indentBalance, next)
    setForm((f) => ({ ...f, shippedQuantity: total.quantity, shippedQuantityUnit: total.unit }))
  }

  const indentRemaining = useMemo(() => {
    const map = new Map<string, IndentBalance>()
    for (const i of indents) {
      const b = computeBalance(i._id, editing?._id)
      if (b) map.set(i._id, b)
    }
    return map
  }, [indents, computeBalance, editing])

  const thisShipmentMt = useMemo(
    () => (indentBalance?.lines || []).reduce((s, b) => s + qtyMt(lineQty[b.id], b.unit), 0),
    [indentBalance, lineQty],
  )
  const hasLineBalances = (indentBalance?.lines.length || 0) > 0
  const effectiveShipmentMt = hasLineBalances
    ? thisShipmentMt
    : qtyMt(form.shippedQuantity, form.shippedQuantityUnit)
  const isPartial =
    !!indentBalance && effectiveShipmentMt > EPS && effectiveShipmentMt < indentBalance.remainingMt - EPS
  const lotNumber = (indentBalance?.previousCount || 0) + 1
  const leftAfterMt = indentBalance ? Math.max(0, indentBalance.remainingMt - effectiveShipmentMt) : 0
  const lcOptionsForForm = form.indentId ? lcsForIndent(form.indentId) : lettersOfCredit

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (saving) return
    if (!form.indentId) return toast('Select an indent.', 'error')
    if (!form.shipmentNumber.trim()) return toast('Enter a shipment number.', 'error')
    if (!form.status) return toast('Select a status.', 'error')

    if (hasLineBalances && indentBalance) {
      if (!(thisShipmentMt > EPS)) return toast('Enter a quantity for at least one indent line.', 'error')
      for (const b of indentBalance.lines) {
        const q = toNum(lineQty[b.id])
        if (q < 0) return toast('Quantities cannot be negative.', 'error')
        if (q > b.remaining + EPS) {
          return toast(
            `${nameOf(b.line.product, ['name'])}: ${fmtQty(q)} ${b.unit} exceeds what is left on the indent (${fmtQty(b.remaining)} ${b.unit}).`,
            'error',
          )
        }
      }
    } else if (indentBalance && effectiveShipmentMt > indentBalance.remainingMt + EPS) {
      return toast(
        `Shipped quantity exceeds the remaining indent quantity (${fmtQty(indentBalance.remainingMt)} MT).`,
        'error',
      )
    }

    const contract = contractOf(selectedIndent)
    const salesContractId = contract?._id || (selectedIndent ? idOf(selectedIndent.salesContract) : '')

    const lineChoices = (indentBalance?.lines || [])
      .filter((b) => toNum(lineQty[b.id]) > 0)
      .map((b) => ({
        indent: selectedIndent?._id,
        indentLineId: b.id,
        client: idOf(b.line.client) || undefined,
        product: idOf(b.line.product) || undefined,
        quantity: toNum(lineQty[b.id]),
        quantityUnit: b.unit,
      }))

    const notes = form.notes.trim()
    const indentIdSaved = form.indentId
    const lcKept = form.letterOfCreditId
    const wasCreate = !editing
    const willLeaveRemaining = wasCreate && isPartial

    const fd = new FormData()
    fd.append('indentId', form.indentId)
    if (salesContractId) fd.append('salesContractId', salesContractId)
    fd.append('letterOfCreditId', form.letterOfCreditId || '')
    fd.append('shipmentNumber', form.shipmentNumber.trim())
    fd.append('status', form.status)
    fd.append('shipmentType', form.shipmentType)
    fd.append('vesselName', form.vesselName.trim())
    fd.append('blNumber', form.blNumber.trim())
    fd.append('containerNumbers', form.containerNumbers.trim())
    fd.append('shipmentDate', form.shipmentDate)
    fd.append('etd', form.shipmentDate)
    fd.append('eta', form.eta)
    fd.append('portOfLoading', form.portOfLoading.trim())
    fd.append('portOfDischarge', form.portOfDischarge.trim())
    fd.append('shippedQuantity', form.shippedQuantity)
    fd.append('shippedQuantityUnit', form.shippedQuantityUnit)
    fd.append('freeDays', form.freeDays)
    fd.append('notes', notes)
    if (hasLineBalances || editing) fd.append('lines', JSON.stringify(lineChoices))

    if (editing) {
      fd.append('keepBlFile', blFile ? 'false' : editing.blFile ? 'true' : 'false')
      fd.append(
        'keepShippingDocsFile',
        docsFile ? 'false' : editing.shippingDocsFile || editing.packingListFile ? 'true' : 'false',
      )
    }
    if (blFile) fd.append('blFile', blFile)
    if (docsFile) fd.append('shippingDocsFile', docsFile)

    setSaving(true)
    try {
      const result = await apiForm<Shipment & { shipment?: Shipment }>(
        editing ? `/api/shipments/${editing._id}` : '/api/shipments',
        fd,
        editing ? 'PUT' : 'POST',
      )
      const savedId = result?.shipment?._id || result?._id || editing?._id
      toast(editing ? 'Shipment updated' : 'Shipment saved', 'success')
      setModalOpen(false)
      setEditing(null)
      await loadShipments()

      if (willLeaveRemaining && indentIdSaved) {
        const makeNext = await confirm({
          title: 'Create another shipment?',
          message: `This shipment leaves ${fmtQty(leftAfterMt)} MT on indent ${selectedIndent?.indentNumber || ''}.`,
          detail: 'Create another shipment now for the remaining quantity? You will enter vessel, B/L, dates and other details again for that lot.',
          confirmLabel: 'Yes, Continue',
          tone: 'primary',
        })
        if (makeNext) {
          openNew(indentIdSaved, { keepLcId: lcKept || undefined })
          return
        }
      }

      if (
        wasCreate &&
        savedId &&
        (await confirm({
          title: 'Create an invoice?',
          message: 'Create an invoice for this shipment?',
          confirmLabel: 'Yes, Continue',
          tone: 'primary',
        }))
      ) {
        navigate(`/invoices?shipment=${encodeURIComponent(savedId)}&new=1`)
      }
    } catch (err) {
      toast(errMsg(err, 'Save failed'), 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (s: Shipment) => {
    if (!(await confirm({
      title: 'Delete shipment?',
      message: `Delete shipment ${s.shipmentNumber || ''}? This cannot be undone.`,
      confirmLabel: 'Yes, Delete',
      tone: 'danger',
    }))) return
    try {
      await api(`/api/shipments/${s._id}`, { method: 'DELETE' })
      toast('Shipment deleted', 'success')
      await loadShipments()
    } catch (err) {
      toast(errMsg(err, 'Delete failed'), 'error')
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = shipments.filter((s) => {
      if (statusFilter && (s.status || 'Draft') !== statusFilter) return false
      if (typeFilter && (s.shipmentType || '') !== typeFilter) return false
      if (!q) return true
      const hay = [
        s.shipmentNumber,
        nameOf(s.indent, ['indentNumber']),
        nameOf(s.salesContract, ['contractNumber']),
        lcNumberOf(s),
        s.vesselName,
        s.blNumber,
        s.containerNumbers,
        s.status,
        s.shipmentType,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
    const accessor = (s: Shipment): unknown => {
      switch (sort.key) {
        case 'shipmentNumber':
          return s.shipmentNumber
        case 'status':
          return s.status || 'Draft'
        case 'eta':
          return s.eta ? new Date(s.eta).getTime() : 0
        case 'shipmentDate':
        default:
          return s.shipmentDate ? new Date(s.shipmentDate).getTime() : 0
      }
    }
    const mult = sort.dir === 'asc' ? 1 : -1
    return [...list].sort((a, b) => mult * compareValues(accessor(a), accessor(b)))
  }, [shipments, search, statusFilter, typeFilter, sort.key, sort.dir])

  const editingDocs = editing ? editing.shippingDocsFile || editing.packingListFile : null

  return (
    <>
      <header className="page-header">
        <div>
          <p className="page-eyebrow">Operations</p>
          <h1>Shipments</h1>
        </div>
      </header>

      <div className="pipeline">
        <span className="pipeline-label">Status</span>
        {STATUSES.map((st, i) => (
          <span key={st} style={{ display: 'contents' }}>
            {i > 0 && <span className="pipeline-arrow">→</span>}
            <button
              type="button"
              className="pipeline-step"
              style={statusFilter === st ? { background: 'var(--accent)', color: '#fff' } : undefined}
              onClick={() => setStatusFilter(statusFilter === st ? '' : st)}
            >
              {st} ({shipments.filter((s) => (s.status || 'Draft') === st).length})
            </button>
          </span>
        ))}
      </div>

      <div className="products-toolbar list-toolbar">
        <div className="toolbar-row">
          <div className="toolbar-group toolbar-search">
            <label htmlFor="shipSearchInput">Search</label>
            <input
              id="shipSearchInput"
              type="search"
              placeholder="Shipment #, indent, contract, vessel, B/L…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="toolbar-group toolbar-compact">
            <label htmlFor="shipFilterType">Type</label>
            <select id="shipFilterType" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
              <option value="">All types</option>
              {SHIPMENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div className="toolbar-group toolbar-compact">
            <label htmlFor="shipSort">Sort by</label>
            <select
              id="shipSort"
              value={`${sort.key}-${sort.dir}`}
              onChange={(e) => {
                const [key, dir] = e.target.value.split('-') as [
                  'shipmentDate' | 'shipmentNumber' | 'status' | 'eta',
                  'asc' | 'desc',
                ]
                sort.setKey(key)
                sort.setDir(dir)
              }}
            >
              <option value="shipmentDate-desc">Date newest</option>
              <option value="shipmentDate-asc">Date oldest</option>
              <option value="eta-asc">ETA soonest</option>
              <option value="eta-desc">ETA latest</option>
              <option value="shipmentNumber-asc">Shipment # A–Z</option>
              <option value="status-asc">Status</option>
            </select>
          </div>
          {statusFilter ? (
            <div className="toolbar-group toolbar-compact">
              <label>&nbsp;</label>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setStatusFilter('')}>
                Clear status
              </button>
            </div>
          ) : null}
        </div>
        {canEdit ? (
          <div className="toolbar-actions">
            <button
              type="button"
              className="btn toolbar-cta"
              id="toggleFormBtn"
              onClick={() => {
                if (modalOpen && !editing) closeModal()
                else openNew()
              }}
            >
              {modalOpen && !editing ? 'Close form' : 'New shipment'}
            </button>
          </div>
        ) : null}
      </div>

      <div className={`form-container${modalOpen ? ' show' : ' is-collapsed'}`} id="shipmentFormWrap">
        <h2 style={{ marginBottom: 12 }} id="shFormTitle">
          {editing ? 'Edit shipment' : 'Create shipment'}
        </h2>
        <form id="shipmentForm" onSubmit={handleSubmit}>
          <div className="sh-form-row">
            <div style={{ gridColumn: '1 / -1' }}>
              <label htmlFor="sh-indent">Indent *</label>
              <SearchableSelect
                id="sh-indent"
                required
                disabled={!!editing}
                placeholder="Select indent…"
                searchPlaceholder="Search indent, contract, supplier…"
                value={form.indentId}
                onChange={onIndentChange}
                options={indents.map((i) => {
                  const c = contractOf(i)
                  const supplier = nameOf(c?.supplier, ['companyName'])
                  const contractNo = c?.contractNumber || ''
                  const parts = [i.indentNumber, contractNo].filter(Boolean)
                  const bal = indentRemaining.get(i._id)
                  const fullyShipped = !editing && !!bal && bal.previousCount > 0 && bal.remainingMt <= EPS
                  const lotHint = bal && bal.previousCount > 0 && !fullyShipped
                    ? ` — ${fmtQty(bal.remainingMt)} MT left (lot ${bal.previousCount + 1})`
                    : ''
                  return {
                    value: i._id,
                    disabled: fullyShipped,
                    label: `${parts.join(' — ')}${hasDisplayName(supplier) ? ` (${supplier})` : ''}${
                      fullyShipped ? ' — fully shipped' : lotHint
                    }`,
                  }
                })}
              />
              <p className="form-hint" style={{ marginBottom: 0 }}>
                You can create multiple shipments for the same indent while remaining quantity is greater than zero.
                Each shipment needs its own vessel, B/L, dates and documents.
              </p>
            </div>
          </div>

          <div className="sh-form-row">
            <div style={{ gridColumn: '1 / -1' }}>
              <label htmlFor="sh-lc">Letter of credit</label>
              <SearchableSelect
                id="sh-lc"
                disabled={!form.indentId}
                placeholder={form.indentId ? 'Optional — select LC…' : 'Select an indent first…'}
                searchPlaceholder="Search LC number…"
                value={form.letterOfCreditId}
                onChange={(letterOfCreditId) => setField('letterOfCreditId', letterOfCreditId)}
                options={[
                  { value: '', label: 'No LC' },
                  ...lcOptionsForForm.map((lc) => ({
                    value: lc._id,
                    label: `${lc.lcNumber || lc._id}${lc.status ? ` (${lc.status})` : ''}`,
                  })),
                ]}
              />
              <p className="form-hint" style={{ marginBottom: 0 }}>
                Several shipments of this indent can share the same LC.
              </p>
            </div>
          </div>

          <div className="sh-form-row">
            <div>
              <label htmlFor="sh-number">Shipment number *</label>
              <input
                id="sh-number"
                value={form.shipmentNumber}
                onChange={(e) => setField('shipmentNumber', e.target.value)}
                required
              />
            </div>
            <div>
              <label htmlFor="sh-status">Status *</label>
              <select
                id="sh-status"
                value={form.status}
                onChange={(e) => setField('status', e.target.value)}
                required
              >
                {STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="sh-type">Shipment type</label>
              <select
                id="sh-type"
                value={form.shipmentType}
                onChange={(e) => setField('shipmentType', e.target.value)}
              >
                <option value="">—</option>
                {SHIPMENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="sh-form-row">
            <div>
              <label htmlFor="sh-vessel">Vessel name</label>
              <input id="sh-vessel" value={form.vesselName} onChange={(e) => setField('vesselName', e.target.value)} />
            </div>
            <div>
              <label htmlFor="sh-bl">B/L number</label>
              <input id="sh-bl" value={form.blNumber} onChange={(e) => setField('blNumber', e.target.value)} />
            </div>
            <div>
              <label htmlFor="sh-container">Container number</label>
              <input
                id="sh-container"
                placeholder="e.g. MSCU1234567 (comma-separate several)"
                value={form.containerNumbers}
                onChange={(e) => setField('containerNumbers', e.target.value)}
              />
            </div>
          </div>

          <div className="sh-form-row">
            <div>
              <label htmlFor="sh-free">Free days</label>
              <input
                id="sh-free"
                type="number"
                min="0"
                step="1"
                value={form.freeDays}
                onChange={(e) => setField('freeDays', e.target.value)}
              />
            </div>
          </div>

          <div className="sh-form-row">
            <div>
              <label htmlFor="sh-date">Shipment date</label>
              <input
                id="sh-date"
                type="date"
                value={form.shipmentDate}
                onChange={(e) => setField('shipmentDate', e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="sh-eta">ETA</label>
              <input id="sh-eta" type="date" value={form.eta} onChange={(e) => setField('eta', e.target.value)} />
            </div>
            <div>
              <label htmlFor="sh-qty">Shipped quantity</label>
              <input
                id="sh-qty"
                type="number"
                min="0"
                step="any"
                readOnly={hasLineBalances}
                className={hasLineBalances ? 'input-readonly' : undefined}
                title={hasLineBalances ? 'Sum of the per-line quantities below' : undefined}
                value={form.shippedQuantity}
                onChange={(e) => setField('shippedQuantity', e.target.value)}
              />
            </div>
          </div>

          <div className="sh-form-row">
            <div>
              <label htmlFor="sh-pol">Port of loading</label>
              <input
                id="sh-pol"
                value={form.portOfLoading}
                onChange={(e) => setField('portOfLoading', e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="sh-pod">Port of discharge</label>
              <input
                id="sh-pod"
                value={form.portOfDischarge}
                onChange={(e) => setField('portOfDischarge', e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="sh-unit">Quantity unit</label>
              <select
                id="sh-unit"
                disabled={hasLineBalances}
                value={form.shippedQuantityUnit}
                onChange={(e) => setField('shippedQuantityUnit', e.target.value)}
              >
                {QUANTITY_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {selectedIndent && indentBalance ? (
            <div className="panel" style={{ marginTop: 8, marginBottom: 16 }}>
              <div className="panel-title">
                Indent {selectedIndent.indentNumber || ''} — shipment balance
                {indentBalance.previousCount > 0
                  ? ` (${indentBalance.previousCount} earlier shipment${indentBalance.previousCount > 1 ? 's' : ''})`
                  : ''}
              </div>
              {hasLineBalances ? (
                <div className="table-wrap">
                  <table className="sh-balance-table">
                    <thead>
                      <tr>
                        <th>Product</th>
                        <th>Client</th>
                        <th>Indent qty</th>
                        <th>Previously shipped</th>
                        <th>Remaining</th>
                        <th>This shipment</th>
                      </tr>
                    </thead>
                    <tbody>
                      {indentBalance.lines.map((b) => {
                        const q = toNum(lineQty[b.id])
                        const over = q > b.remaining + EPS
                        return (
                          <tr key={b.id}>
                            <td>{nameOf(b.line.product, ['name'])}</td>
                            <td>{nameOf(b.line.client, ['companyName'])}</td>
                            <td>
                              {fmtQty(b.quantity)} {b.unit}
                            </td>
                            <td>
                              {fmtQty(b.shipped)} {b.unit}
                            </td>
                            <td>
                              {fmtQty(b.remaining)} {b.unit}
                            </td>
                            <td>
                              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  aria-label={`Quantity on this shipment for ${nameOf(b.line.product, ['name'])}`}
                                  value={lineQty[b.id] ?? ''}
                                  onChange={(e) => onLineQtyChange(b.id, e.target.value)}
                                />
                                <span className={over ? 'sh-balance-over' : 'form-hint'} style={{ margin: 0 }}>
                                  {b.unit}
                                </span>
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              ) : null}
              <p className="form-hint" style={{ marginBottom: 0 }}>
                Indent total {fmtQty(indentBalance.totalMt)} MT · previously shipped{' '}
                {fmtQty(indentBalance.shippedMt)} MT · remaining {fmtQty(indentBalance.remainingMt)} MT · this
                shipment {fmtQty(effectiveShipmentMt)} MT
                {indentBalance.previousCount > 0 ? ` · lot ${lotNumber}` : ''}
              </p>
              {isPartial ? (
                <p className="form-hint" style={{ marginTop: 8, marginBottom: 0 }}>
                  Partial shipment: after save, {fmtQty(leftAfterMt)} MT stays open on this indent. You can add another
                  shipment for the balance and enter that lot&apos;s details separately (same or different LC).
                </p>
              ) : indentBalance.remainingMt <= EPS && indentBalance.previousCount > 0 && !editing ? (
                <p className="form-hint" style={{ marginTop: 8, marginBottom: 0, color: 'var(--danger, #b91c1c)' }}>
                  No quantity left on this indent.
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="sh-form-row">
            <div>
              <label htmlFor="sh-blfile">Bill of lading file</label>
              <input id="sh-blfile" type="file" onChange={(e) => setBlFile(e.target.files?.[0] || null)} />
              {editing?.blFile ? (
                <small style={{ color: 'var(--text-muted)' }}>
                  Current:{' '}
                  <a href={uploadUrl(editing.blFile)} target="_blank" rel="noopener noreferrer">
                    {editing.blFile}
                  </a>
                  {blFile ? ' (will be replaced)' : ''}
                </small>
              ) : null}
            </div>
            <div>
              <label htmlFor="sh-docsfile">Shipping documents file</label>
              <input id="sh-docsfile" type="file" onChange={(e) => setDocsFile(e.target.files?.[0] || null)} />
              {editingDocs ? (
                <small style={{ color: 'var(--text-muted)' }}>
                  Current:{' '}
                  <a href={uploadUrl(editingDocs)} target="_blank" rel="noopener noreferrer">
                    {editingDocs}
                  </a>
                  {docsFile ? ' (will be replaced)' : ''}
                </small>
              ) : null}
            </div>
            <div>
              <label htmlFor="sh-notes">Notes</label>
              <textarea
                id="sh-notes"
                rows={3}
                value={form.notes}
                onChange={(e) => setField('notes', e.target.value)}
              />
            </div>
          </div>

          <div className="form-actions">
            <button type="submit" className="btn" id="shSubmitBtn" disabled={saving || !canEdit}>
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Save shipment'}
            </button>
            {editing ? (
              <button type="button" className="action-btn" id="shCancelEditBtn" disabled={saving} onClick={closeModal}>
                Cancel edit
              </button>
            ) : null}
          </div>
        </form>
      </div>

      {loading ? (
        <div className="loading-block">Loading shipments…</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Shipment #</th>
                <th>Indent</th>
                <th>LC</th>
                <th>Status</th>
                <th>Vessel</th>
                <th>B/L</th>
                <th>Shipment date</th>
                <th>ETA</th>
                <th>Type</th>
                <th>Quantity</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={11}>
                    <div className="empty-state">
                      {shipments.length ? 'No shipments match your filters.' : 'No shipments yet.'}
                    </div>
                  </td>
                </tr>
              ) : (
                filtered.map((s) => {
                  const docs = s.shippingDocsFile || s.packingListFile
                  const indentId = idOf(s.indent)
                  const bal = indentId ? indentRemaining.get(indentId) : null
                  const canShipMore = !!bal && bal.remainingMt > EPS
                  return (
                    <tr key={s._id}>
                      <td>
                        <strong>{s.shipmentNumber || '—'}</strong>
                        <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                          {nameOf(s.salesContract, ['contractNumber'])}
                        </div>
                      </td>
                      <td>{nameOf(s.indent, ['indentNumber'])}</td>
                      <td>{lcNumberOf(s) || '—'}</td>
                      <td>
                        <span className={badgeClassForStatus(s.status)}>{s.status || 'Draft'}</span>
                      </td>
                      <td>{s.vesselName || '—'}</td>
                      <td>
                        {s.blNumber || '—'}
                        {s.containerNumbers ? (
                          <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>Ctr: {s.containerNumbers}</div>
                        ) : null}
                      </td>
                      <td>{formatDate(s.shipmentDate || s.etd)}</td>
                      <td>{formatDate(s.eta)}</td>
                      <td>{s.shipmentType || '—'}</td>
                      <td>
                        {s.shippedQuantity != null
                          ? `${fmtQty(s.shippedQuantity)} ${s.shippedQuantityUnit || 'MT'}`
                          : '—'}
                      </td>
                      <td className="table-actions-cell">
                        <RowActionsMenu
                          items={[
                            {
                              label: 'B/L',
                              hidden: !s.blFile,
                              onClick: () => window.open(uploadUrl(s.blFile!), '_blank'),
                            },
                            {
                              label: 'Docs',
                              hidden: !docs,
                              onClick: () => window.open(uploadUrl(docs!), '_blank'),
                            },
                            {
                              label: 'Ship remaining',
                              hidden: !canEdit || !canShipMore || !indentId,
                              onClick: () =>
                                openNew(indentId, { keepLcId: lcIdOf(s) || undefined }),
                            },
                            {
                              label: 'Invoice',
                              href: `/invoices?shipment=${encodeURIComponent(s._id)}`,
                              hidden: !canEdit,
                            },
                            { label: 'Edit', hidden: !canEdit, onClick: () => openEdit(s) },
                            {
                              label: 'Delete',
                              danger: true,
                              hidden: !canDelete,
                              onClick: () => handleDelete(s),
                            },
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
    </>
  )
}
