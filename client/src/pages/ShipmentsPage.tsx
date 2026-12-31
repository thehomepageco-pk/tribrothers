import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useUrlSearch } from '@/hooks/useUrlSearch'
import { useSort } from '@/hooks/useSort'
import { ApiError, api, apiForm } from '@/api/client'
import { cachedApi, peekListCache } from '@/lib/listCache'
import { RowActionsMenu } from '@/components/RowActionsMenu'
import { useAuth } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { SearchableSelect } from '@/components/SearchableSelect'
import { Modal } from '@/components/ui/Modal'
import { Info } from '@/components/ui/Info'
import { useSelection } from '@/hooks/useSelection'
import { compareValues } from '@/lib/entity'
import { formatDate, hasDisplayName, idOf, nameOf, toDateInput } from '@/lib/utils'
import {
  SHIPMENT_TYPES,
  asList,
  badgeClassForStatus,
  errMsg,
  fmtQty,
  newKey,
  suggestNumber,
  toNum,
  uploadUrl,
} from '@/lib/sales'

const STATUSES = ['Draft', 'Booked', 'In transit', 'Arrived', 'Delivered'] as const
const OBJECT_ID = /^[a-f0-9]{24}$/i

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
  client?: unknown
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

type ShipmentLot = {
  _id?: string
  vesselName?: string
  blNumber?: string
  containerNumbers?: string
  shipmentDate?: string
  eta?: string
  notes?: string
  shippedQuantity?: number
  shippedQuantityUnit?: string
  lines?: ShipmentLine[]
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
  lots?: ShipmentLot[]
}

type FormState = {
  indentId: string
  letterOfCreditId: string
  shipmentNumber: string
  status: string
  shipmentType: string
  portOfLoading: string
  portOfDischarge: string
  freeDays: string
  notes: string
}

type LotForm = {
  key: string
  vesselName: string
  blNumber: string
  containerNumbers: string
  shipmentDate: string
  eta: string
  notes: string
  lineQty: Record<string, string>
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
    portOfLoading: '',
    portOfDischarge: '',
    freeDays: '',
    notes: '',
  }
}

function blankLot(lineQty: Record<string, string> = {}): LotForm {
  return {
    key: newKey(),
    vesselName: '',
    blNumber: '',
    containerNumbers: '',
    shipmentDate: '',
    eta: '',
    notes: '',
    lineQty: { ...lineQty },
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

function roundQty(n: number) {
  return Math.round(n * 1000) / 1000
}

function lineQtyMap(lines?: ShipmentLine[]) {
  const map: Record<string, string> = {}
  for (const line of lines || []) {
    const id = idOf(line.indentLineId)
    if (!id || !(toNum(line.quantity) > 0)) continue
    map[id] = fmtQty(toNum(map[id]) + toNum(line.quantity))
  }
  return map
}

/** When an older record stored only a header quantity, put it on the indent's single product line. */
function qtyOnSingleIndentLine(shipped: unknown, shippedUnit: string | undefined, ind?: IndentOption | null) {
  const lines = (ind?.lines || []).filter((l) => l._id)
  if (lines.length !== 1 || !(toNum(shipped) > 0)) return null
  const line = lines[0]
  const unit = line.quantityUnit || 'MT'
  const qty =
    !shippedUnit || shippedUnit === unit
      ? toNum(shipped)
      : unit === 'KGS'
        ? qtyMt(shipped, shippedUnit) * 1000
        : qtyMt(shipped, shippedUnit)
  return { id: String(line._id), qty: fmtQty(qty) }
}

function lotsFromShipment(s: Shipment, ind?: IndentOption | null): LotForm[] {
  if (s.lots && s.lots.length) {
    return s.lots.map((lot) => {
      const lineQty = lineQtyMap(lot.lines)
      if (!Object.keys(lineQty).length) {
        const single = qtyOnSingleIndentLine(lot.shippedQuantity, lot.shippedQuantityUnit, ind)
        if (single) lineQty[single.id] = single.qty
      }
      return {
        key: lot._id || newKey(),
        vesselName: lot.vesselName || '',
        blNumber: lot.blNumber || '',
        containerNumbers: lot.containerNumbers || '',
        shipmentDate: toDateInput(lot.shipmentDate),
        eta: toDateInput(lot.eta),
        notes: lot.notes || '',
        lineQty,
      }
    })
  }
  const lineQty = lineQtyMap(s.lines)
  if (!Object.keys(lineQty).length) {
    const single = qtyOnSingleIndentLine(s.shippedQuantity, s.shippedQuantityUnit, ind)
    if (single) lineQty[single.id] = single.qty
  }
  return [
    {
      key: newKey(),
      vesselName: s.vesselName || '',
      blNumber: s.blNumber || '',
      containerNumbers: s.containerNumbers || '',
      shipmentDate: toDateInput(s.shipmentDate || s.etd),
      eta: toDateInput(s.eta),
      notes: '',
      lineQty,
    },
  ]
}

function lotIsBlank(lot: LotForm) {
  const hasQty = Object.values(lot.lineQty).some((v) => toNum(v) > 0)
  return (
    !hasQty &&
    !lot.vesselName.trim() &&
    !lot.blNumber.trim() &&
    !lot.containerNumbers.trim() &&
    !lot.shipmentDate &&
    !lot.eta &&
    !lot.notes.trim()
  )
}

function lotMt(lot: LotForm, balance: IndentBalance | null) {
  return (balance?.lines || []).reduce((sum, b) => sum + qtyMt(lot.lineQty[b.id], b.unit), 0)
}

function sumLotLine(lots: LotForm[], lineId: string) {
  return lots.reduce((sum, lot) => sum + toNum(lot.lineQty[lineId]), 0)
}

/** Default each line to what's still left to ship on the indent. */
function remainingLineQty(balance: IndentBalance | null) {
  const map: Record<string, string> = {}
  for (const b of balance?.lines || []) map[b.id] = b.remaining > EPS ? fmtQty(b.remaining) : ''
  return map
}

function shipmentForIndent(list: Shipment[], indentId: string, exceptId?: string | null) {
  if (!indentId) return null
  return list.find((s) => idOf(s.indent) === indentId && s._id !== exceptId) || null
}

function contributedMt(s: Shipment) {
  const byLine: Record<string, number> = {}
  let untrackedMt = 0
  if (s.lots && s.lots.length) {
    for (const lot of s.lots) {
      const lines = lot.lines || []
      const tracked = lines.filter((l) => idOf(l.indentLineId) && toNum(l.quantity) > 0)
      if (tracked.length) {
        for (const l of tracked) {
          const key = idOf(l.indentLineId)
          byLine[key] = (byLine[key] || 0) + qtyMt(l.quantity, l.quantityUnit)
        }
      } else {
        const lineMt = lines.reduce(
          (sum, l) => sum + (toNum(l.quantity) > 0 ? qtyMt(l.quantity, l.quantityUnit) : 0),
          0,
        )
        untrackedMt += lineMt > 0 ? lineMt : qtyMt(lot.shippedQuantity, lot.shippedQuantityUnit)
      }
    }
    return { byLine, untrackedMt }
  }
  const tracked = (s.lines || []).filter((l) => idOf(l.indentLineId) && toNum(l.quantity) > 0)
  if (tracked.length) {
    for (const l of tracked) {
      const key = idOf(l.indentLineId)
      byLine[key] = (byLine[key] || 0) + qtyMt(l.quantity, l.quantityUnit)
    }
  } else {
    untrackedMt += qtyMt(s.shippedQuantity, s.shippedQuantityUnit)
  }
  return { byLine, untrackedMt }
}

function summarizeValues(values: string[], fallback = '') {
  const unique = [...new Set(values.map((v) => v.trim()).filter(Boolean))]
  if (unique.length > 1) return `${unique[0]} +${unique.length - 1}`
  if (unique.length === 1) return unique[0]
  return fallback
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
  const [lots, setLots] = useState<LotForm[]>(() => [blankLot()])
  const [shipQty, setShipQty] = useState<Record<string, string>>({})
  const [lotCount, setLotCount] = useState(1)
  const [blFile, setBlFile] = useState<File | null>(null)
  const [docsFile, setDocsFile] = useState<File | null>(null)
  const [removeBl, setRemoveBl] = useState(false)
  const [removeDocs, setRemoveDocs] = useState(false)
  const [saving, setSaving] = useState(false)
  const [detail, setDetail] = useState<Shipment | null>(null)
  const paramsHandled = useRef(false)

  const loadShipments = useCallback(async () => {
    try {
      const cached = peekListCache<unknown>('/api/shipments')
      if (cached) setShipments(asList<Shipment>(cached))
      setShipments(asList<Shipment>(await cachedApi<unknown>('/api/shipments')))
    } catch (e) {
      toast(errMsg(e, 'Failed to load shipments'), 'error')
    }
  }, [toast])

  const loadIndents = useCallback(async () => {
    try {
      setIndents(asList<IndentOption>(await cachedApi<unknown>('/api/indents')))
    } catch (e) {
      toast(errMsg(e, 'Failed to load indents'), 'error')
    }
  }, [toast])

  const loadLcs = useCallback(async () => {
    try {
      setLettersOfCredit(asList<LcOption>(await cachedApi<unknown>('/api/letters-of-credit')))
    } catch {
      setLettersOfCredit([])
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const cached = peekListCache<unknown>('/api/shipments')
      if (cached) {
        setShipments(asList<Shipment>(cached))
        setLoading(false)
      }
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

  /** Indent qty vs other shipment records only. Lots on the shipment being edited are not included. */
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
        const contrib = contributedMt(s)
        for (const [key, mt] of Object.entries(contrib.byLine)) {
          lineShippedMt[key] = (lineShippedMt[key] || 0) + mt
        }
        untrackedMt += contrib.untrackedMt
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

  const applyIndent = useCallback(
    (indentId: string, base: FormState): FormState => {
      const ind = indentById.get(indentId)
      if (!ind) return { ...base, indentId }
      const contract = contractOf(ind)
      return {
        ...base,
        indentId,
        shipmentType: base.shipmentType || contract?.shipmentType || '',
        portOfLoading: base.portOfLoading || contract?.portOfShipment || ind.portOfShipment || '',
        portOfDischarge: base.portOfDischarge || contract?.portOfDischarge || ind.portOfDischarge || '',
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

  const openEdit = useCallback(
    (s: Shipment) => {
      const indentId = idOf(s.indent)
      setEditing(s)
      setForm({
        indentId,
        letterOfCreditId: lcIdOf(s),
        shipmentNumber: s.shipmentNumber || '',
        status: s.status || 'Draft',
        shipmentType: s.shipmentType || '',
        portOfLoading: s.portOfLoading || '',
        portOfDischarge: s.portOfDischarge || '',
        freeDays: s.freeDays != null ? String(s.freeDays) : '',
        notes: s.notes || '',
      })
      const loadedLots = lotsFromShipment(s, indentById.get(indentId))
      setLots(loadedLots)
      setShipQty({ ...(loadedLots[0]?.lineQty || {}) })
      setLotCount(Math.max(1, loadedLots.length))
      setBlFile(null)
      setDocsFile(null)
      setRemoveBl(false)
      setRemoveDocs(false)
      setModalOpen(true)
    },
    [indentById],
  )

  /** Start a new shipment. The same indent can have another shipment while quantity remains. */
  const openNew = useCallback(
    (indentId?: string) => {
      setEditing(null)
      let next = blankForm(nextNumber())
      if (indentId && indentById.has(indentId)) {
        next = applyIndent(indentId, next)
        const matching = lcsForIndent(indentId)
        if (matching.length === 1) next.letterOfCreditId = matching[0]._id
      }
      setForm(next)
      setLots([blankLot()])
      setShipQty({})
      setLotCount(1)
      setBlFile(null)
      setDocsFile(null)
      setRemoveBl(false)
      setRemoveDocs(false)
      setModalOpen(true)
    },
    [applyIndent, indentById, lcsForIndent, nextNumber],
  )

  // ?new=1 and/or ?indent=<id> — open the indent's shipment (create, or edit if one exists)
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

  const patchLot = (key: string, patch: Partial<Omit<LotForm, 'key' | 'lineQty'>>) =>
    setLots((prev) => prev.map((lot) => (lot.key === key ? { ...lot, ...patch } : lot)))

  const patchLotQty = (key: string, lineId: string, value: string) =>
    setLots((prev) =>
      prev.map((lot) => (lot.key === key ? { ...lot, lineQty: { ...lot.lineQty, [lineId]: value } } : lot)),
    )

  const applyLotCount = (count: number, qty: Record<string, string>) => {
    const nextCount = Math.max(1, Math.min(20, Math.floor(count) || 1))
    setLotCount(nextCount)
    setLots((prev) => {
      const next: LotForm[] = []
      for (let i = 0; i < nextCount; i++) {
        const existing = prev[i] || blankLot()
        next.push({
          ...existing,
          lineQty: i === 0 ? { ...qty } : { ...existing.lineQty },
        })
      }
      return next
    })
  }

  const onIndentChange = (indentId: string) => {
    setShipQty({})
    setLotCount(1)
    setLots([blankLot()])
    if (!indentId) {
      setForm((f) => ({ ...f, indentId: '', letterOfCreditId: '' }))
      return
    }
    const matching = lcsForIndent(indentId)
    setForm((f) => {
      const next = applyIndent(indentId, f)
      const keepLc = matching.some((lc) => lc._id === f.letterOfCreditId)
      next.letterOfCreditId = keepLc ? f.letterOfCreditId : matching.length === 1 ? matching[0]._id : ''
      return next
    })
  }

  const onShipQtyChange = (lineId: string, value: string) => {
    setShipQty((prev) => {
      const next = { ...prev, [lineId]: value }
      setLots((lotsPrev) => {
        const base = lotsPrev.length ? lotsPrev : [blankLot()]
        return base.map((lot, index) => (index === 0 ? { ...lot, lineQty: { ...next } } : lot))
      })
      return next
    })
  }

  const indentRemaining = useMemo(() => {
    const map = new Map<string, IndentBalance>()
    for (const i of indents) {
      const b = computeBalance(i._id, editing?._id)
      if (b) map.set(i._id, b)
    }
    return map
  }, [indents, computeBalance, editing])

  const lotsToSave = useMemo(() => lots.filter((lot) => !lotIsBlank(lot)), [lots])
  const enteredMt = useMemo(() => {
    if (!indentBalance) return 0
    return indentBalance.lines.reduce((sum, b) => sum + qtyMt(shipQty[b.id], b.unit), 0)
  }, [indentBalance, shipQty])
  const thisShipmentMt = useMemo(
    () => lotsToSave.reduce((sum, lot) => sum + lotMt(lot, indentBalance), 0),
    [lotsToSave, indentBalance],
  )
  const hasLineBalances = (indentBalance?.lines.length || 0) > 0
  const leftAfterMt = indentBalance ? Math.max(0, indentBalance.remainingMt - thisShipmentMt) : 0
  const overIndent = !!indentBalance && (enteredMt > indentBalance.totalMt + EPS || thisShipmentMt > indentBalance.totalMt + EPS)
  const overRemaining = !!indentBalance && (enteredMt > indentBalance.remainingMt + EPS || thisShipmentMt > indentBalance.remainingMt + EPS)
  const overTotal = overIndent || overRemaining
  const lotsAllowed =
    !!indentBalance &&
    enteredMt > EPS &&
    enteredMt < indentBalance.totalMt - EPS &&
    enteredMt <= indentBalance.remainingMt + EPS
  const isPartial = !!indentBalance && thisShipmentMt > EPS && leftAfterMt > EPS
  const lcOptionsForForm = form.indentId ? lcsForIndent(form.indentId) : lettersOfCredit

  useEffect(() => {
    if (!editing && !lotsAllowed && lotCount !== 1) applyLotCount(1, shipQty)
  }, [editing, lotsAllowed, lotCount, shipQty])

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (saving) return
    if (!form.indentId) return toast('Select an indent.', 'error')
    if (!lotsToSave.length) return toast('Add the shipment details.', 'error')

    if (hasLineBalances && indentBalance) {
      if (!(enteredMt > EPS)) return toast('Enter the quantity for this shipment.', 'error')
      if (enteredMt > indentBalance.totalMt + EPS || thisShipmentMt > indentBalance.totalMt + EPS) {
        return toast(
          `Shipment quantity cannot be more than the indent quantity (${fmtQty(indentBalance.totalMt)} MT).`,
          'error',
        )
      }
      if (enteredMt > indentBalance.remainingMt + EPS || thisShipmentMt > indentBalance.remainingMt + EPS) {
        return toast(
          `Shipment quantity cannot be more than the remaining indent quantity (${fmtQty(indentBalance.remainingMt)} MT).`,
          'error',
        )
      }
      if (lotsToSave.length > 1 && thisShipmentMt + EPS >= indentBalance.totalMt) {
        return toast('Multiple lots are only available when the shipment quantity is less than the indent quantity.', 'error')
      }
      if (!lotsAllowed && lotsToSave.length > 1) {
        return toast('Multiple lots are only available when the shipment quantity is less than the indent quantity.', 'error')
      }
      if (lotsAllowed && lotsToSave.length !== lotCount) {
        return toast(`Enter details for all ${lotCount} lots.`, 'error')
      }
      for (let i = 0; i < lots.length; i++) {
        const lot = lots[i]
        if (lotIsBlank(lot)) continue
        for (const b of indentBalance.lines) {
          if (toNum(lot.lineQty[b.id]) < 0) return toast('Quantities cannot be negative.', 'error')
        }
        if (!(lotMt(lot, indentBalance) > EPS)) {
          return toast(`Enter a quantity on shipment lot ${i + 1}.`, 'error')
        }
      }
      for (const b of indentBalance.lines) {
        const sum = sumLotLine(lotsToSave, b.id)
        if (sum > b.remaining + EPS) {
          return toast(
            `${nameOf(b.line.product, ['name'])}: ${fmtQty(sum)} ${b.unit} across lots exceeds what is left on the indent (${fmtQty(b.remaining)} ${b.unit}).`,
            'error',
          )
        }
        if (sum > b.quantity + EPS) {
          return toast(
            `${nameOf(b.line.product, ['name'])}: ${fmtQty(sum)} ${b.unit} is more than the indent quantity (${fmtQty(b.quantity)} ${b.unit}).`,
            'error',
          )
        }
      }
    }

    const contract = contractOf(selectedIndent)
    const salesContractId = contract?._id || (selectedIndent ? idOf(selectedIndent.salesContract) : '')

    const lotsPayload = lotsToSave.map((lot) => {
      const lines = (indentBalance?.lines || [])
        .filter((b) => toNum(lot.lineQty[b.id]) > 0)
        .map((b) => ({
          indent: selectedIndent?._id,
          indentLineId: b.id,
          client: idOf(b.line.client) || undefined,
          product: idOf(b.line.product) || undefined,
          quantity: toNum(lot.lineQty[b.id]),
          quantityUnit: b.unit,
        }))
      const units = new Set(lines.map((l) => l.quantityUnit))
      const shippedQuantity = lines.length
        ? units.size === 1
          ? lines.reduce((sum, l) => sum + l.quantity, 0)
          : lines.reduce((sum, l) => sum + qtyMt(l.quantity, l.quantityUnit), 0)
        : 0
      const shippedQuantityUnit = lines.length && units.size === 1 ? lines[0].quantityUnit : 'MT'
      const payload: Record<string, unknown> = {
        vesselName: lot.vesselName.trim(),
        blNumber: lot.blNumber.trim(),
        containerNumbers: lot.containerNumbers.trim(),
        shipmentDate: lot.shipmentDate,
        eta: lot.eta,
        notes: lot.notes.trim(),
        shippedQuantity: roundQty(shippedQuantity),
        shippedQuantityUnit,
        lines,
      }
      if (OBJECT_ID.test(lot.key)) payload._id = lot.key
      return payload
    })

    const aggregatedLines: Array<Record<string, unknown>> = []
    for (const b of indentBalance?.lines || []) {
      const quantity = sumLotLine(lotsToSave, b.id)
      if (!(quantity > 0)) continue
      aggregatedLines.push({
        indent: selectedIndent?._id,
        indentLineId: b.id,
        client: idOf(b.line.client) || undefined,
        product: idOf(b.line.product) || undefined,
        quantity: roundQty(quantity),
        quantityUnit: b.unit,
      })
    }

    const wasCreate = !editing
    const fd = new FormData()
    fd.append('indentId', form.indentId)
    if (salesContractId) fd.append('salesContractId', salesContractId)
    fd.append('letterOfCreditId', form.letterOfCreditId || '')
    fd.append('shipmentType', form.shipmentType)
    fd.append('portOfLoading', form.portOfLoading.trim())
    fd.append('portOfDischarge', form.portOfDischarge.trim())
    fd.append('shippedQuantity', String(roundQty(thisShipmentMt)))
    fd.append('shippedQuantityUnit', 'MT')
    fd.append('freeDays', form.freeDays)
    fd.append('notes', form.notes.trim())
    fd.append('lots', JSON.stringify(lotsPayload))
    fd.append('lines', JSON.stringify(aggregatedLines))

    if (editing) {
      fd.append('keepBlFile', blFile || removeBl ? 'false' : editing.blFile ? 'true' : 'false')
      fd.append(
        'keepShippingDocsFile',
        docsFile || removeDocs ? 'false' : editing.shippingDocsFile || editing.packingListFile ? 'true' : 'false',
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
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const existingId =
          err.data && typeof err.data === 'object' && 'existingId' in err.data
            ? String((err.data as { existingId?: unknown }).existingId || '')
            : ''
        toast(errMsg(err, 'This indent already has a shipment.'), 'error')
        try {
          const fresh = asList<Shipment>(await api<unknown>('/api/shipments'))
          setShipments(fresh)
          const existing =
            fresh.find((s) => s._id === existingId) || shipmentForIndent(fresh, form.indentId)
          if (existing) openEdit(existing)
        } catch {
          /* the list refresh is best-effort; the error toast already explains the conflict */
        }
        return
      }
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
      if (typeFilter && (s.shipmentType || '') !== typeFilter) return false
      if (!q) return true
      const hay = [
        nameOf(s.indent, ['indentNumber']),
        nameOf(s.salesContract, ['contractNumber']),
        nameOf((s.indent as IndentOption | undefined)?.client, ['companyName']),
        nameOf((s.salesContract as { supplier?: unknown } | undefined)?.supplier, ['companyName']),
        lcNumberOf(s),
        s.vesselName,
        s.blNumber,
        s.containerNumbers,
        s.status,
        s.shipmentType,
        ...(s.lots || []).flatMap((lot) => [lot.vesselName, lot.blNumber, lot.containerNumbers, lot.notes]),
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

  const selection = useSelection(filtered)

  const deleteSelected = async () => {
    if (!selection.count) return
    if (!(await confirm({
      title: 'Delete shipments?',
      message: `Delete ${selection.count} selected shipment(s)? This cannot be undone.`,
      confirmLabel: 'Yes, Delete',
      tone: 'danger',
    }))) return
    let ok = 0
    for (const id of selection.selectedIds) {
      try {
        await api(`/api/shipments/${id}`, { method: 'DELETE' })
        ok += 1
      } catch (err) {
        toast(errMsg(err, 'Delete failed'), 'error')
      }
    }
    if (ok) toast(`Deleted ${ok} shipment(s)`, 'success')
    selection.clear()
    await loadShipments()
  }

  const editingDocs = editing ? editing.shippingDocsFile || editing.packingListFile : null

  return (
    <>
      <header className="page-header">
        <div>
          <p className="page-eyebrow">Operations</p>
          <h1>Shipments</h1>
        </div>
      </header>

      <div className="products-toolbar list-toolbar">
        <div className="toolbar-row">
          <div className="toolbar-group toolbar-search">
            <label htmlFor="shipSearchInput">Search</label>
            <input
              id="shipSearchInput"
              type="search"
              placeholder="Indent, customer, product, shipper, vessel, B/L…"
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
                  const remaining = indentRemaining.get(i._id)?.remainingMt
                  const fullyShipped = remaining != null && remaining <= EPS && idOf(editing?.indent) !== i._id
                  return {
                    value: i._id,
                    disabled: fullyShipped,
                    label: `${parts.join(' — ')}${hasDisplayName(supplier) ? ` (${supplier})` : ''}${
                      remaining != null ? ` — ${fmtQty(remaining)} MT left` : ''
                    }`,
                  }
                })}
              />
              <p className="form-hint" style={{ marginBottom: 0 }}>
                Enter this shipment’s quantity after you choose the indent. A smaller quantity can be split into lots, and the indent can have another shipment later.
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
                Optional. Every lot on this shipment uses this letter of credit.
              </p>
            </div>
          </div>

          <div className="sh-form-row">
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
              <label htmlFor="sh-pol">Port of loading</label>
              <input
                id="sh-pol"
                value={form.portOfLoading}
                readOnly
              />
            </div>
            <div>
              <label htmlFor="sh-pod">Port of discharge</label>
              <input
                id="sh-pod"
                value={form.portOfDischarge}
                readOnly
              />
            </div>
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
              <label htmlFor="sh-blfile">Bill of lading file</label>
              <input id="sh-blfile" type="file" onChange={(e) => setBlFile(e.target.files?.[0] || null)} />
              {blFile ? (
                <small className="form-hint">
                  Selected: {blFile.name}{' '}
                  <button type="button" className="action-btn" onClick={() => setBlFile(null)}>
                    Remove
                  </button>
                </small>
              ) : null}
              {editing?.blFile && !removeBl ? (
                <small style={{ color: 'var(--text-muted)' }}>
                  Current:{' '}
                  <a href={uploadUrl(editing.blFile)} target="_blank" rel="noopener noreferrer">
                    {editing.blFile}
                  </a>
                  {blFile ? ' (will be replaced)' : ''}{' '}
                  {!blFile ? (
                    <button type="button" className="action-btn" onClick={() => setRemoveBl(true)}>
                      Remove
                    </button>
                  ) : null}
                </small>
              ) : null}
              {removeBl ? <small className="form-hint">Bill of lading file will be removed on save.</small> : null}
            </div>
            <div>
              <label htmlFor="sh-docsfile">Shipping documents file</label>
              <input id="sh-docsfile" type="file" onChange={(e) => setDocsFile(e.target.files?.[0] || null)} />
              {docsFile ? (
                <small className="form-hint">
                  Selected: {docsFile.name}{' '}
                  <button type="button" className="action-btn" onClick={() => setDocsFile(null)}>
                    Remove
                  </button>
                </small>
              ) : null}
              {editingDocs && !removeDocs ? (
                <small style={{ color: 'var(--text-muted)' }}>
                  Current:{' '}
                  <a href={uploadUrl(editingDocs)} target="_blank" rel="noopener noreferrer">
                    {editingDocs}
                  </a>
                  {docsFile ? ' (will be replaced)' : ''}{' '}
                  {!docsFile ? (
                    <button type="button" className="action-btn" onClick={() => setRemoveDocs(true)}>
                      Remove
                    </button>
                  ) : null}
                </small>
              ) : null}
              {removeDocs ? <small className="form-hint">Shipping documents file will be removed on save.</small> : null}
            </div>
            <div>
              <label htmlFor="sh-notes">Notes (optional)</label>
              <textarea
                id="sh-notes"
                rows={3}
                value={form.notes}
                onChange={(e) => setField('notes', e.target.value)}
              />
            </div>
          </div>

          {selectedIndent && indentBalance ? (
            <div className="panel" style={{ marginTop: 8, marginBottom: 16 }}>
              <div className="panel-title">
                Indent {selectedIndent.indentNumber || ''} — quantity
                {indentBalance.previousCount > 0
                  ? ` (${indentBalance.previousCount} other shipment${indentBalance.previousCount > 1 ? 's' : ''})`
                  : ''}
              </div>
              {hasLineBalances ? (
                <div className="table-wrap">
                  <table className="sh-balance-table">
                    <thead>
                      <tr>
                        <th>Product</th>
                        <th>Indent qty</th>
                        <th>Other shipments</th>
                        <th>Remaining</th>
                        <th>This shipment</th>
                      </tr>
                    </thead>
                    <tbody>
                      {indentBalance.lines.map((b) => {
                        const sum = sumLotLine(lotsToSave, b.id)
                        const over = sum > b.remaining + EPS
                        return (
                          <tr key={b.id}>
                            <td>{nameOf(b.line.product, ['name'])}</td>
                            <td>
                              {fmtQty(b.quantity)} {b.unit}
                            </td>
                            <td>
                              {fmtQty(b.shipped)} {b.unit}
                            </td>
                            <td>
                              {fmtQty(b.remaining)} {b.unit}
                            </td>
                            <td className={over ? 'sh-balance-over' : undefined}>
                              {fmtQty(sum)} {b.unit}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              ) : null}
              <p className="form-hint" style={{ marginBottom: 0 }}>
                Indent total {fmtQty(indentBalance.totalMt)} MT · other shipments {fmtQty(indentBalance.shippedMt)} MT
                · remaining {fmtQty(indentBalance.remainingMt)} MT · this shipment{' '}
                {fmtQty(thisShipmentMt)} MT
              </p>
              {overIndent ? (
                <p className="form-hint" style={{ marginTop: 8, marginBottom: 0, color: 'var(--danger, #b91c1c)' }}>
                  Shipment quantity is more than the indent quantity. This shipment cannot be saved.
                </p>
              ) : overRemaining ? (
                <p className="form-hint" style={{ marginTop: 8, marginBottom: 0, color: 'var(--danger, #b91c1c)' }}>
                  Shipment quantity is more than the quantity left on this indent.
                </p>
              ) : isPartial ? (
                <p className="form-hint" style={{ marginTop: 8, marginBottom: 0 }}>
                  {fmtQty(leftAfterMt)} MT will remain on the indent for a later shipment.
                </p>
              ) : indentBalance.remainingMt <= EPS && indentBalance.previousCount > 0 ? (
                <p className="form-hint" style={{ marginTop: 8, marginBottom: 0, color: 'var(--danger, #b91c1c)' }}>
                  No quantity left on this indent.
                </p>
              ) : null}
            </div>
          ) : null}

          {selectedIndent && indentBalance && hasLineBalances ? (
            <div className="panel" style={{ marginBottom: 16 }}>
              <div className="panel-title">Shipment quantity</div>
              <p className="form-hint">
                Enter how much of this indent goes on this shipment. Indent quantity is {fmtQty(indentBalance.totalMt)} MT.
                {indentBalance.remainingMt + EPS < indentBalance.totalMt
                  ? ` ${fmtQty(indentBalance.remainingMt)} MT is still left.`
                  : ''}
              </p>
              <div className="table-wrap">
                <table className="sh-balance-table">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th>Indent qty</th>
                      <th>Remaining</th>
                      <th>This shipment</th>
                    </tr>
                  </thead>
                  <tbody>
                    {indentBalance.lines.map((b) => (
                      <tr key={b.id}>
                        <td>{nameOf(b.line.product, ['name'])}</td>
                        <td>
                          {fmtQty(b.quantity)} {b.unit}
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
                              aria-label={`Shipment quantity for ${nameOf(b.line.product, ['name'])}`}
                              value={shipQty[b.id] ?? ''}
                              onChange={(e) => onShipQtyChange(b.id, e.target.value)}
                            />
                            <span className="form-hint" style={{ margin: 0 }}>
                              {b.unit}
                            </span>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="form-hint" style={{ marginBottom: lotsAllowed ? 8 : 0 }}>
                {lotCount > 1
                  ? `First lot: ${fmtQty(enteredMt)} MT · all lots: ${fmtQty(thisShipmentMt)} MT`
                  : `This shipment: ${fmtQty(enteredMt)} MT`}
                {enteredMt > EPS && Math.abs(enteredMt - indentBalance.totalMt) <= EPS
                  ? ' — same as the indent, so this shipment stays one lot.'
                  : ''}
              </p>
              {lotsAllowed ? (
                <div className="sh-form-row" style={{ marginBottom: 0 }}>
                  <div>
                    <label htmlFor="sh-lot-count">How many lots?</label>
                    <input
                      id="sh-lot-count"
                      type="number"
                      min="1"
                      max="20"
                      step="1"
                      value={lotCount}
                      onChange={(e) => applyLotCount(Number(e.target.value), shipQty)}
                    />
                    <p className="form-hint" style={{ marginBottom: 0 }}>
                      The first lot uses the quantity entered above. Each extra lot gets the same shipment fields.
                    </p>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          <h3 className="product-form-section-title">{lotCount > 1 ? 'Shipment lots' : 'Shipment details'}</h3>
          <p className="form-hint">
            {lotCount > 1
              ? 'Each lot has its own vessel, B/L, containers, dates, and quantity.'
              : 'Enter the vessel, B/L, containers, and dates for this shipment.'}
          </p>

          {lots.map((lot, index) => (
            <div key={lot.key} className="panel" style={{ marginBottom: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div className="panel-title" style={{ margin: 0 }}>
                  {lotCount > 1 ? `Lot ${index + 1}` : 'Shipment details'}
                </div>
                {null}
              </div>
              <div className="sh-form-row">
                <div>
                  <label htmlFor={`sh-vessel-${lot.key}`}>Vessel name</label>
                  <input
                    id={`sh-vessel-${lot.key}`}
                    value={lot.vesselName}
                    onChange={(e) => patchLot(lot.key, { vesselName: e.target.value })}
                  />
                </div>
                <div>
                  <label htmlFor={`sh-bl-${lot.key}`}>B/L number</label>
                  <input
                    id={`sh-bl-${lot.key}`}
                    value={lot.blNumber}
                    onChange={(e) => patchLot(lot.key, { blNumber: e.target.value })}
                  />
                </div>
                <div>
                  <label htmlFor={`sh-container-${lot.key}`}>Container numbers</label>
                  <input
                    id={`sh-container-${lot.key}`}
                    placeholder="e.g. MSCU1234567 (comma-separate several)"
                    value={lot.containerNumbers}
                    onChange={(e) => patchLot(lot.key, { containerNumbers: e.target.value })}
                  />
                </div>
              </div>
              <div className="sh-form-row">
                <div>
                  <label htmlFor={`sh-date-${lot.key}`}>Shipment date</label>
                  <input
                    id={`sh-date-${lot.key}`}
                    type="date"
                    value={lot.shipmentDate}
                    onChange={(e) => patchLot(lot.key, { shipmentDate: e.target.value })}
                  />
                </div>
                <div>
                  <label htmlFor={`sh-eta-${lot.key}`}>ETA</label>
                  <input
                    id={`sh-eta-${lot.key}`}
                    type="date"
                    value={lot.eta}
                    onChange={(e) => patchLot(lot.key, { eta: e.target.value })}
                  />
                </div>
                <div>
                  <label htmlFor={`sh-lot-notes-${lot.key}`}>Lot notes</label>
                  <textarea
                    id={`sh-lot-notes-${lot.key}`}
                    rows={2}
                    value={lot.notes}
                    onChange={(e) => patchLot(lot.key, { notes: e.target.value })}
                  />
                </div>
              </div>
              {hasLineBalances && indentBalance ? (
                <div className="table-wrap">
                  <table className="sh-balance-table">
                    <thead>
                      <tr>
                        <th>Product</th>
                        <th>Remaining</th>
                        <th>This lot</th>
                      </tr>
                    </thead>
                    <tbody>
                      {indentBalance.lines.map((b) => {
                        const q = toNum(lot.lineQty[b.id])
                        const running = sumLotLine(lotsToSave, b.id)
                        const over = running > b.remaining + EPS
                        return (
                          <tr key={b.id}>
                            <td>{nameOf(b.line.product, ['name'])}</td>
                            <td>
                              {fmtQty(b.remaining)} {b.unit}
                            </td>
                            <td>
                              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                                {index === 0 ? (
                                  <span>
                                    {lot.lineQty[b.id] ? fmtQty(toNum(lot.lineQty[b.id])) : '—'}
                                  </span>
                                ) : (
                                  <input
                                    type="number"
                                    min="0"
                                    step="any"
                                    aria-label={`Lot ${index + 1} quantity for ${nameOf(b.line.product, ['name'])}`}
                                    value={lot.lineQty[b.id] ?? ''}
                                    onChange={(e) => patchLotQty(lot.key, b.id, e.target.value)}
                                  />
                                )}
                                <span className={over && q > 0 ? 'sh-balance-over' : 'form-hint'} style={{ margin: 0 }}>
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
              ) : (
                <p className="form-hint">Select an indent to enter quantities for each product.</p>
              )}
              {indentBalance ? (
                <p className="form-hint" style={{ marginBottom: 0 }}>
                  Lot {index + 1} total: {fmtQty(lotMt(lot, indentBalance))} MT
                </p>
              ) : null}
            </div>
          ))}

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

      <div className="bulk-actions">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={selection.count !== 1}
          onClick={() => {
            const s = filtered.find((x) => x._id === selection.selectedIds[0])
            if (s) setDetail(s)
          }}
        >
          View
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={!canDelete || selection.count === 0}
          onClick={() => void deleteSelected()}
        >
          Delete
        </button>
        <div className={`selected-count${selection.count ? ' has-selection' : ''}`}>Selected: {selection.count}</div>
      </div>

      {loading ? (
        <div className="loading-block">Loading shipments…</div>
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
                <th>Indent</th>
                <th>Customer</th>
                <th>Product</th>
                <th>Shipper</th>
                <th>LC</th>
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
                  <td colSpan={13}>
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
                  const lotCount = s.lots?.length || 0
                  const vessel = summarizeValues(
                    (s.lots || []).map((lot) => lot.vesselName || ''),
                    s.vesselName || '—',
                  )
                  const bl = summarizeValues((s.lots || []).map((lot) => lot.blNumber || ''), s.blNumber || '—')
                  const containers = summarizeValues(
                    (s.lots || []).map((lot) => lot.containerNumbers || ''),
                    s.containerNumbers || '',
                  )
                  const indent = s.indent && typeof s.indent === 'object' ? (s.indent as IndentOption) : null
                  const customer = nameOf(indent?.client, ['companyName']) || nameOf(s.lines?.[0]?.client, ['companyName'])
                  const products = [
                    ...new Set(
                      [
                        ...(s.lines || []).map((line) => nameOf(line.product, ['name'])),
                        ...(indent?.lines || []).map((line) => nameOf(line.product, ['name'])),
                      ].filter((name) => name && name !== '—'),
                    ),
                  ].join(', ')
                  const shipper = nameOf(
                    s.salesContract && typeof s.salesContract === 'object'
                      ? (s.salesContract as { supplier?: unknown }).supplier
                      : null,
                    ['companyName'],
                  )
                  return (
                    <tr
                      key={s._id}
                      className={highlightId === s._id || selection.has(s._id) ? 'row-highlight' : undefined}
                      onClick={() => setDetail(s)}
                      style={{ cursor: 'pointer' }}
                    >
                      <td className="checkbox-col" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" checked={selection.has(s._id)} onChange={() => selection.toggle(s._id)} />
                      </td>
                      <td>
                        <strong>{nameOf(s.indent, ['indentNumber']) || '—'}</strong>
                        <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                          {nameOf(s.salesContract, ['contractNumber'])}
                        </div>
                        {lotCount > 1 ? (
                          <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                            {lotCount} lots
                          </div>
                        ) : null}
                      </td>
                      <td>{customer || '—'}</td>
                      <td>{products || '—'}</td>
                      <td>{shipper || '—'}</td>
                      <td>{lcNumberOf(s) || '—'}</td>
                      <td>{vessel || '—'}</td>
                      <td>
                        {bl || '—'}
                        {containers ? (
                          <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>Ctr: {containers}</div>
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
                      <td className="table-actions-cell" onClick={(e) => e.stopPropagation()}>
                        <RowActionsMenu
                          items={[
                            { label: 'View', onClick: () => setDetail(s) },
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
                              label: 'New shipment',
                              hidden: !canEdit || !canShipMore || !indentId,
                              onClick: () => openNew(indentId),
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

      {detail ? (
        <Modal title="Shipment details" onClose={() => setDetail(null)} large>
          <div className="form-grid">
            <Info label="Indent">{nameOf(detail.indent, ['indentNumber'])}</Info>
            <Info label="Sales contract">{nameOf(detail.salesContract, ['contractNumber'])}</Info>
            <Info label="Customer">
              {nameOf(
                detail.indent && typeof detail.indent === 'object' ? (detail.indent as IndentOption).client : null,
                ['companyName'],
              ) || '—'}
            </Info>
            <Info label="Shipper">
              {nameOf(
                detail.salesContract && typeof detail.salesContract === 'object'
                  ? (detail.salesContract as { supplier?: unknown }).supplier
                  : null,
                ['companyName'],
              ) || '—'}
            </Info>
            <Info label="Product">
              {[
                ...new Set(
                  [
                    ...(detail.lines || []).map((line) => nameOf(line.product, ['name'])),
                    ...((detail.indent && typeof detail.indent === 'object'
                      ? (detail.indent as IndentOption).lines
                      : []) || []
                    ).map((line) => nameOf(line.product, ['name'])),
                  ].filter((name) => name && name !== '—'),
                ),
              ].join(', ') || '—'}
            </Info>
            <Info label="LC">{lcNumberOf(detail) || '—'}</Info>
            <Info label="Vessel">{detail.vesselName || '—'}</Info>
            <Info label="B/L">{detail.blNumber || '—'}</Info>
            <Info label="Shipment date">{formatDate(detail.shipmentDate || detail.etd)}</Info>
            <Info label="ETA">{formatDate(detail.eta)}</Info>
            <Info label="Port of loading">{detail.portOfLoading || '—'}</Info>
            <Info label="Port of discharge">{detail.portOfDischarge || '—'}</Info>
            <Info label="Quantity">
              {detail.shippedQuantity != null
                ? `${fmtQty(detail.shippedQuantity)} ${detail.shippedQuantityUnit || 'MT'}`
                : '—'}
            </Info>
            <div className="span-2">
              <Info label="Notes">{detail.notes || '—'}</Info>
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  )
}
