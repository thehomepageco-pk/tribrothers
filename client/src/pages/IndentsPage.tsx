import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useUrlSearch } from '@/hooks/useUrlSearch'
import { useSort } from '@/hooks/useSort'
import { api } from '@/api/client'
import { cachedApi, peekListCache } from '@/lib/listCache'
import { QuickCreateModal, type QuickCreateType, type QuickCreatedEntity } from '@/components/QuickCreateModal'
import { RowActionsMenu } from '@/components/RowActionsMenu'
import { SearchableSelect } from '@/components/SearchableSelect'
import { Modal } from '@/components/ui/Modal'
import { Info } from '@/components/ui/Info'
import { useSelection } from '@/hooks/useSelection'
import { useAuth } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { compareValues } from '@/lib/entity'
import {
  formatDate,
  formatMoney,
  hasDisplayName,
  idOf,
  nameOf,
  toDateInput,
} from '@/lib/utils'
import {
  asList,
  errMsg,
  fmtQty,
  newKey,
  todayInput,
  toNum,
  type CurrencyOption,
} from '@/lib/sales'

type ContractLine = {
  _id?: string | null
  product?: unknown
  productPopulated?: unknown
  quantity?: number
  quantityUnit?: string
  price?: number
  allocatedQuantity?: number
  remainingQuantity?: number
}

type ContractOption = {
  _id: string
  supplier?: unknown
  contractNumber?: string
  contractDate?: string
  originCountry?: string
  contractTerms?: string
  contractTermsCustom?: string
  paymentTerms?: string
  supplierCommissionPerMt?: number
  priceCurrency?: string
  portOfShipment?: string
  portOfDischarge?: string
  remainingQuantity?: number
  totalQuantity?: number
  productLines?: ContractLine[]
  productLinesEnriched?: ContractLine[]
}

type ClientOption = { _id: string; companyName?: string; ntnNumber?: string }
type BrokerOption = { _id: string; name?: string; companyName?: string }

type IndentLine = {
  _id?: string
  /** Legacy per-line client (server copies the header client here). */
  client?: unknown
  product?: unknown
  contractLineId?: string
  quantity?: number
  quantityUnit?: string
  ntnNumber?: string
  sellingPrice?: number
  currency?: string
}

type Indent = {
  _id: string
  salesContract?: unknown
  indentNumber?: string
  indentDate?: string
  client?: unknown
  clientNtnNumber?: string
  broker?: unknown
  brokerCommission?: number
  brokerCommissionRate?: number
  brokerCommissionBasis?: 'per_ton' | 'percentage' | string
  brokerCommissionCurrency?: string
  notes?: string
  remarks?: string
  lastDateOfShipment?: string
  lastDateOfNegotiation?: string
  portOfShipment?: string
  portOfDischarge?: string
  sellingPricePerMt?: number
  sellingPriceCurrency?: string
  lines?: IndentLine[]
  commissionTotal?: number
}

type LineForm = {
  key: string
  /** Contract line key: contract line `_id`, or `p:<productId>` for legacy contracts. */
  lineKey: string
  quantityUnit: string
  quantity: string
  sellingPrice: string
  currency: string
}

type FormState = {
  salesContractId: string
  indentNumber: string
  indentDate: string
  clientId: string
  clientNtnNumber: string
  brokerId: string
  brokerCommissionBasis: 'per_ton' | 'percentage'
  brokerCommissionRate: string
  brokerCommissionCurrency: string
  remarks: string
  notes: string
  lastDateOfShipment: string
  lastDateOfNegotiation: string
  portOfShipment: string
  portOfDischarge: string
}

function contractLinesOf(c?: ContractOption | null): ContractLine[] {
  if (!c) return []
  if (c.productLinesEnriched?.length) return c.productLinesEnriched
  return c.productLines || []
}

function lineKeyOf(cl: ContractLine) {
  return cl._id ? String(cl._id) : `p:${idOf(cl.product)}`
}

function matchLineKey(lines: ContractLine[], contractLineId?: string, productId?: string) {
  if (contractLineId) {
    const byId = lines.find((l) => l._id && String(l._id) === String(contractLineId))
    if (byId) return lineKeyOf(byId)
  }
  if (productId) {
    const matches = lines.filter((l) => idOf(l.product) === productId)
    if (matches.length >= 1) return lineKeyOf(matches[0])
  }
  return lines.length === 1 ? lineKeyOf(lines[0]) : ''
}

function blankLine(
  contractLines: ContractLine[],
  currency = 'USD',
  /** When set, auto-select the sole contract line only if it still has remaining qty. */
  hasQty?: (cl: ContractLine) => boolean,
): LineForm {
  const only = contractLines.length === 1 ? contractLines[0] : null
  const autoSelect = !!only && (!hasQty || hasQty(only))
  return {
    key: newKey(),
    lineKey: autoSelect && only ? lineKeyOf(only) : '',
    quantityUnit: only?.quantityUnit || 'MT',
    quantity: '',
    sellingPrice: '',
    currency,
  }
}

function blankForm(): FormState {
  return {
    salesContractId: '',
    indentNumber: '',
    indentDate: todayInput(),
    clientId: '',
    clientNtnNumber: '',
    brokerId: '',
    brokerCommissionBasis: 'per_ton',
    brokerCommissionRate: '',
    brokerCommissionCurrency: 'USD',
    remarks: '',
    notes: '',
    lastDateOfShipment: '',
    lastDateOfNegotiation: '',
    portOfShipment: '',
    portOfDischarge: '',
  }
}

function qtyMt(qty: unknown, unit?: string) {
  const q = toNum(qty)
  return unit === 'KGS' ? q / 1000 : q
}

function pricePerMt(price: unknown, unit?: string) {
  const p = toNum(price)
  return unit === 'KGS' ? p * 1000 : p
}

function brokerLabel(b?: BrokerOption | null) {
  if (!b) return ''
  const name = b.name || b.companyName || b._id
  return b.companyName && b.name && b.companyName !== b.name ? `${name} (${b.companyName})` : name
}

/** Header client, falling back to the legacy per-line client. */
function indentClientOf(ind: Indent): unknown {
  if (ind.client) return ind.client
  return (ind.lines || []).find((l) => l.client)?.client
}

export default function IndentsPage() {
  useEffect(() => { document.title = 'Indent' }, [])

  const { canEdit, canDelete, user } = useAuth()
  const showMargin = user?.role !== 'staff'
  const { toast } = useToast()
  const { confirm } = useConfirm()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()

  const [indents, setIndents] = useState<Indent[]>([])
  const [contracts, setContracts] = useState<ContractOption[]>([])
  const [clients, setClients] = useState<ClientOption[]>([])
  const [brokers, setBrokers] = useState<BrokerOption[]>([])
  const [currencies, setCurrencies] = useState<CurrencyOption[]>([{ code: 'USD' }])
  /** indentId → number of shipment records already saved */
  const [shipmentCountByIndent, setShipmentCountByIndent] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(true)
  const { search, setSearch, highlightId } = useUrlSearch()
  const sort = useSort<'indentDate' | 'indentNumber' | 'contract' | 'supplier'>('indentDate', 'desc')
  const [contractFilter, setContractFilter] = useState('')
  const [supplierFilter, setSupplierFilter] = useState('')

  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Indent | null>(null)
  const [form, setForm] = useState<FormState>(blankForm)
  const [lines, setLines] = useState<LineForm[]>([])
  const [saving, setSaving] = useState(false)
  const [quickCreate, setQuickCreate] = useState<QuickCreateType | null>(null)
  const [detail, setDetail] = useState<Indent | null>(null)
  const paramsHandled = useRef(false)

  const loadIndents = useCallback(async () => {
    try {
      const cached = peekListCache<unknown>('/api/indents')
      if (cached) setIndents(asList<Indent>(cached))
      setIndents(asList<Indent>(await cachedApi<unknown>('/api/indents')))
    } catch (e) {
      toast(errMsg(e, 'Failed to load indents'), 'error')
    }
  }, [toast])

  const loadContracts = useCallback(async () => {
    try {
      setContracts(asList<ContractOption>(await cachedApi<unknown>('/api/sales-contracts')))
    } catch (e) {
      toast(errMsg(e, 'Failed to load sales contracts'), 'error')
    }
  }, [toast])

  const loadShipmentLinks = useCallback(async () => {
    try {
      const list = asList<{ _id: string; indent?: unknown }>(await cachedApi<unknown>('/api/shipments'))
      const map: Record<string, number> = {}
      for (const s of list) {
        const indentId = idOf(s.indent)
        if (indentId) map[indentId] = (map[indentId] || 0) + 1
      }
      setShipmentCountByIndent(map)
    } catch {
      /* non-blocking */
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const cached = peekListCache<unknown>('/api/indents')
      if (cached) {
        setIndents(asList<Indent>(cached))
        setLoading(false)
      }
      const [cl, cur, br] = await Promise.allSettled([
        cachedApi<unknown>('/api/clients'),
        cachedApi<unknown>('/api/currencies'),
        cachedApi<unknown>('/api/brokers'),
      ])
      if (cancelled) return
      if (cl.status === 'fulfilled') {
        setClients(
          asList<ClientOption>(cl.value).sort((a, b) => (a.companyName || '').localeCompare(b.companyName || '')),
        )
      } else {
        toast(errMsg(cl.reason, 'Failed to load clients'), 'error')
      }
      if (cur.status === 'fulfilled') {
        const list = asList<CurrencyOption>(cur.value)
        if (list.length) setCurrencies(list)
      }
      if (br.status === 'fulfilled') setBrokers(asList<BrokerOption>(br.value))
      await Promise.all([loadIndents(), loadContracts(), loadShipmentLinks()])
      if (!cancelled) setLoading(false)
    })()
    return () => {
      cancelled = true
    }
  }, [loadIndents, loadContracts, loadShipmentLinks, toast])

  const contractById = useMemo(() => new Map(contracts.map((c) => [c._id, c])), [contracts])
  const selectedContract = contractById.get(form.salesContractId) || null
  const selectedContractLines = useMemo(() => contractLinesOf(selectedContract), [selectedContract])

  /** Quantity this indent already holds per contract line (so editing doesn't double count it). */
  const ownAllocation = useMemo(() => {
    const map: Record<string, number> = {}
    if (!editing || idOf(editing.salesContract) !== form.salesContractId) return map
    for (const l of editing.lines || []) {
      const key = matchLineKey(selectedContractLines, l.contractLineId, idOf(l.product))
      if (!key) continue
      map[key] = (map[key] || 0) + toNum(l.quantity)
    }
    return map
  }, [editing, form.salesContractId, selectedContractLines])

  const usage = useMemo(() => {
    const map: Record<string, number> = {}
    for (const l of lines) {
      if (!l.lineKey) continue
      map[l.lineKey] = (map[l.lineKey] || 0) + toNum(l.quantity)
    }
    return map
  }, [lines])

  const availableFor = useCallback(
    (cl: ContractLine) => {
      const key = lineKeyOf(cl)
      const remaining = cl.remainingQuantity != null ? toNum(cl.remainingQuantity) : toNum(cl.quantity)
      return remaining + (ownAllocation[key] || 0)
    },
    [ownAllocation],
  )

  const hasRemainingQty = useCallback((cl: ContractLine) => availableFor(cl) > 0.0001, [availableFor])

  const selectableContractLines = useMemo(
    () => selectedContractLines.filter(hasRemainingQty),
    [selectedContractLines, hasRemainingQty],
  )

  const noQtyLeftOnContract =
    !!selectedContract && selectedContractLines.length > 0 && selectableContractLines.length === 0

  const indentQtyMt = useMemo(() => lines.reduce((sum, l) => sum + qtyMt(l.quantity, l.quantityUnit), 0), [lines])

  const marginCurrency = lines.find((l) => l.currency)?.currency || selectedContract?.priceCurrency || 'USD'

  const estimatedMargin = useMemo(() => {
    if (!selectedContract) return null
    let total = 0
    let priced = false
    for (const l of lines) {
      if (!l.lineKey || !(toNum(l.quantity) > 0) || !(toNum(l.sellingPrice) > 0)) continue
      const cl = selectedContractLines.find((x) => lineKeyOf(x) === l.lineKey)
      const buy = pricePerMt(cl?.price, cl?.quantityUnit)
      const sell = pricePerMt(l.sellingPrice, l.quantityUnit)
      total += (sell - buy) * qtyMt(l.quantity, l.quantityUnit)
      priced = true
    }
    return priced ? Math.max(0, total) : null
  }, [selectedContract, selectedContractLines, lines])

  const remainingAfterSave = useMemo(() => {
    if (!selectedContract) return null
    const own =
      editing && idOf(editing.salesContract) === form.salesContractId
        ? Object.values(ownAllocation).reduce((a, b) => a + b, 0)
        : 0
    return Math.max(0, toNum(selectedContract.remainingQuantity) - indentQtyMt + own)
  }, [selectedContract, editing, form.salesContractId, ownAllocation, indentQtyMt])

  const qtyOver = useMemo(
    () => selectedContractLines.some((cl) => (usage[lineKeyOf(cl)] || 0) > availableFor(cl) + 0.0001),
    [selectedContractLines, usage, availableFor],
  )
  const qtySummaryClass = qtyOver ? 'ind-qty-summary is-over' : 'ind-qty-summary'

  const productNameOf = (cl: ContractLine, index = 0) => {
    const named = nameOf(cl.productPopulated || cl.product, ['name'])
    if (hasDisplayName(named)) return named
    return `Product line ${index + 1}`
  }

  const productLineOptionLabel = (cl: ContractLine, index: number) => {
    const name = productNameOf(cl, index)
    const avail = availableFor(cl)
    if (avail <= 0.0001) return `${name} · No quantity left`
    return `${name} · ${fmtQty(avail)} ${cl.quantityUnit || 'MT'} rem`
  }

  const applyContract = useCallback(
    (contractId: string, base: FormState): { form: FormState; lines: LineForm[] } => {
      const c = contractById.get(contractId)
      const cls = contractLinesOf(c)
      return {
        form: {
          ...base,
          salesContractId: contractId,
          portOfShipment: c?.portOfShipment || '',
          portOfDischarge: c?.portOfDischarge || '',
        },
        lines: [
          blankLine(cls, c?.priceCurrency || 'USD', (cl) => {
            const rem = cl.remainingQuantity != null ? toNum(cl.remainingQuantity) : toNum(cl.quantity)
            return rem > 0.0001
          }),
        ],
      }
    },
    [contractById],
  )

  const prefillIndentNumber = useCallback(() => {
    api<{ indentNumber?: string }>('/api/indents/next-number')
      .then((res) => {
        const next = res?.indentNumber
        if (next) setForm((f) => (f.indentNumber.trim() ? f : { ...f, indentNumber: next }))
      })
      .catch(() => {
        /* server still auto-generates when blank */
      })
  }, [])

  const openNew = useCallback(
    (contractId?: string) => {
      setEditing(null)
      if (contractId && contractById.has(contractId)) {
        const next = applyContract(contractId, blankForm())
        setForm(next.form)
        setLines(next.lines)
      } else {
        setForm(blankForm())
        setLines([])
      }
      setModalOpen(true)
      prefillIndentNumber()
    },
    [applyContract, contractById, prefillIndentNumber],
  )

  const openEdit = (ind: Indent) => {
    const contractId = idOf(ind.salesContract)
    const cls = contractLinesOf(contractById.get(contractId))
    const client = indentClientOf(ind)
    const legacyNtn = (ind.lines || []).find((l) => l.ntnNumber)?.ntnNumber || ''
    setEditing(ind)
    setForm({
      salesContractId: contractId,
      indentNumber: ind.indentNumber || '',
      indentDate: toDateInput(ind.indentDate) || todayInput(),
      clientId: idOf(client),
      clientNtnNumber: ind.clientNtnNumber || legacyNtn,
      brokerId: idOf(ind.broker),
      brokerCommissionBasis: ind.brokerCommissionBasis === 'percentage' ? 'percentage' : 'per_ton',
      brokerCommissionRate: ind.brokerCommissionRate
        ? String(ind.brokerCommissionRate)
        : ind.brokerCommission
          ? String(ind.brokerCommission)
          : '',
      brokerCommissionCurrency: ind.brokerCommissionCurrency || 'USD',
      remarks: ind.remarks || '',
      notes: ind.notes || '',
      lastDateOfShipment: toDateInput(ind.lastDateOfShipment),
      lastDateOfNegotiation: toDateInput(ind.lastDateOfNegotiation),
      portOfShipment: ind.portOfShipment || '',
      portOfDischarge: ind.portOfDischarge || '',
    })
    const headerPrice = toNum(ind.sellingPricePerMt)
    const mapped = (ind.lines || []).map((l) => {
      const price = toNum(l.sellingPrice) > 0 ? toNum(l.sellingPrice) : headerPrice
      return {
        key: newKey(),
        lineKey: matchLineKey(cls, l.contractLineId, idOf(l.product)),
        quantityUnit: l.quantityUnit || 'MT',
        quantity: l.quantity != null ? String(l.quantity) : '',
        sellingPrice: price > 0 ? String(price) : '',
        currency: l.currency || ind.sellingPriceCurrency || 'USD',
      }
    })
    setLines(mapped.length ? mapped : [blankLine(cls, ind.sellingPriceCurrency || 'USD')])
    setModalOpen(true)
  }

  // ?new=1 and/or ?contract=<id> open the create form once data is ready
  useEffect(() => {
    if (loading || paramsHandled.current) return
    const contractParam = searchParams.get('contract')
    const wantsNew = searchParams.get('new') === '1'
    if (!contractParam && !wantsNew) return
    paramsHandled.current = true
    if (canEdit) openNew(contractParam || undefined)
    const next = new URLSearchParams(searchParams)
    next.delete('new')
    next.delete('contract')
    setSearchParams(next, { replace: true })
  }, [loading, searchParams, setSearchParams, canEdit, openNew])

  const closeModal = () => {
    if (saving) return
    setModalOpen(false)
    setEditing(null)
  }

  const setField = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }))

  const onContractChange = (contractId: string) => {
    if (!contractId) {
      setForm((f) => ({ ...f, salesContractId: '' }))
      setLines([])
      return
    }
    const next = applyContract(contractId, form)
    setForm(next.form)
    setLines(next.lines)
  }

  const onClientChange = (clientId: string) => {
    const client = clients.find((c) => c._id === clientId)
    setForm((f) => ({ ...f, clientId, clientNtnNumber: client?.ntnNumber || '' }))
  }

  const onQuickCreated = (type: QuickCreateType, entity: QuickCreatedEntity) => {
    if (type === 'client') {
      const c = entity as ClientOption
      setClients((prev) =>
        [...prev.filter((x) => x._id !== c._id), c].sort((a, b) =>
          (a.companyName || '').localeCompare(b.companyName || ''),
        ),
      )
      setForm((f) => ({ ...f, clientId: c._id, clientNtnNumber: c.ntnNumber || f.clientNtnNumber }))
    } else if (type === 'broker') {
      const b = entity as BrokerOption
      setBrokers((prev) => [...prev.filter((x) => x._id !== b._id), b])
      setForm((f) => ({ ...f, brokerId: b._id }))
    }
  }

  const updateLine = (key: string, patch: Partial<LineForm>) =>
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)))

  const onLineProductChange = (key: string, lineKey: string) => {
    if (!lineKey) {
      updateLine(key, { lineKey: '', quantityUnit: 'MT' })
      return
    }
    const cl = selectedContractLines.find((x) => lineKeyOf(x) === lineKey)
    if (!cl) return
    if (!hasRemainingQty(cl)) {
      toast(`No quantity left for “${productNameOf(cl)}” on this sales contract.`, 'error')
      return
    }
    updateLine(key, { lineKey, quantityUnit: cl.quantityUnit || 'MT' })
  }

  const addProductLine = () => {
    if (!selectedContract) {
      toast('Select a sales contract first.', 'error')
      return
    }
    if (noQtyLeftOnContract) {
      toast('No quantity left on this sales contract — all products are fully allocated.', 'error')
      return
    }
    if (selectableContractLines.length === 0) {
      toast('No products with remaining quantity are available to add.', 'error')
      return
    }
    setLines((p) => [
      ...p,
      blankLine(
        selectedContractLines,
        p[p.length - 1]?.currency || selectedContract.priceCurrency || 'USD',
        hasRemainingQty,
      ),
    ])
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (saving) return
    if (!form.salesContractId) return toast('Select a sales contract.', 'error')
    if (!form.indentDate) return toast('Indent date is required.', 'error')
    if (!form.clientId) return toast('Select the client for this indent.', 'error')
    if (!lines.length) return toast('Add at least one product line.', 'error')
    if (noQtyLeftOnContract) {
      return toast('No quantity left on this sales contract — cannot save product lines.', 'error')
    }
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]
      const label = lines.length > 1 ? `Product line ${i + 1}` : 'Product line'
      if (!l.lineKey) return toast(`${label}: select a product from the contract.`, 'error')
      const cl = selectedContractLines.find((x) => lineKeyOf(x) === l.lineKey)
      if (cl && !hasRemainingQty(cl)) {
        return toast(`${label}: no quantity left for “${productNameOf(cl, i)}”.`, 'error')
      }
      if (!(toNum(l.quantity) > 0)) return toast(`${label}: enter a quantity greater than 0.`, 'error')
      if (l.sellingPrice === '' || toNum(l.sellingPrice) < 0) {
        return toast(`${label}: enter a selling price.`, 'error')
      }
      if (!l.currency.trim()) return toast(`${label}: select a currency.`, 'error')
    }
    const overIdx = selectedContractLines.findIndex(
      (cl) => (usage[lineKeyOf(cl)] || 0) > availableFor(cl) + 0.0001,
    )
    if (overIdx >= 0) {
      const over = selectedContractLines[overIdx]
      return toast(
        `Quantity for ${productNameOf(over, overIdx)} (${fmtQty(usage[lineKeyOf(over)])}) exceeds remaining (${fmtQty(availableFor(over))}).`,
        'error',
      )
    }
    if (form.brokerCommissionRate !== '' && toNum(form.brokerCommissionRate) < 0) {
      return toast('Broker commission cannot be negative.', 'error')
    }
    const contractDate = toDateInput(selectedContract?.contractDate)
    if (form.lastDateOfShipment && contractDate && form.lastDateOfShipment < contractDate) {
      return toast('Last date of shipment cannot be before the contract date.', 'error')
    }

    const mappedLines = lines.map((l) => {
      const cl = selectedContractLines.find((x) => lineKeyOf(x) === l.lineKey)
      const productId = cl ? idOf(cl.product) : ''
      return {
        productId: productId || undefined,
        contractLineId: cl?._id ? String(cl._id) : undefined,
        quantityUnit: l.quantityUnit,
        quantity: Number(l.quantity),
        sellingPrice: toNum(l.sellingPrice),
        currency: l.currency.trim().toUpperCase(),
      }
    })
    if (mappedLines.some((l) => !l.productId && !l.contractLineId)) {
      return toast('Each line needs a valid product line from the contract.', 'error')
    }

    const payload = {
      salesContractId: form.salesContractId,
      indentNumber: form.indentNumber.trim() || undefined,
      indentDate: form.indentDate,
      clientId: form.clientId,
      clientNtnNumber: form.clientNtnNumber.trim(),
      brokerId: form.brokerId || null,
      brokerCommissionBasis: form.brokerId ? form.brokerCommissionBasis : 'per_ton',
      brokerCommissionRate: form.brokerId ? toNum(form.brokerCommissionRate) : 0,
      brokerCommissionCurrency: form.brokerCommissionCurrency.trim().toUpperCase() || 'USD',
      notes: form.notes.trim(),
      remarks: form.remarks.trim(),
      lastDateOfShipment: form.lastDateOfShipment || null,
      lastDateOfNegotiation: form.lastDateOfNegotiation || null,
      portOfShipment: form.portOfShipment.trim(),
      portOfDischarge: form.portOfDischarge.trim(),
      lines: mappedLines,
    }

    setSaving(true)
    try {
      const result = await api<{ indent?: Indent }>(editing ? `/api/indents/${editing._id}` : '/api/indents', {
        method: editing ? 'PUT' : 'POST',
        body: JSON.stringify(payload),
      })
      const savedId = result?.indent?._id || editing?._id
      toast(editing ? 'Indent updated' : 'Indent saved', 'success')
      setModalOpen(false)
      setEditing(null)
      await Promise.all([loadIndents(), loadContracts(), loadShipmentLinks()])
      if (!editing && savedId) {
        if (
          await confirm({
            title: 'Print this indent?',
            message: 'Do you want to print the indent now?',
            confirmLabel: 'Yes, Print',
            tone: 'primary',
          })
        ) {
          printIndent(savedId)
        }
      }
    } catch (err) {
      toast(errMsg(err, 'Save failed'), 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (ind: Indent) => {
    if (!(await confirm({
      title: 'Delete indent?',
      message: `Delete indent ${ind.indentNumber || ''}? This cannot be undone.`,
      confirmLabel: 'Yes, Delete',
      tone: 'danger',
    }))) return
    try {
      await api(`/api/indents/${ind._id}`, { method: 'DELETE' })
      toast('Indent deleted', 'success')
      await Promise.all([loadIndents(), loadContracts()])
    } catch (err) {
      toast(errMsg(err, 'Delete failed'), 'error')
    }
  }

  const printIndent = (id: string) => {
    window.open(`/api/indents/${id}/print`, '_blank')
  }

  const sc = selectedContract
  const sumSupplier = sc ? nameOf(sc.supplier, ['companyName']) : '—'
  const sumOrigin = sc?.originCountry || '—'
  const sumTotal = sc ? fmtQty(sc.totalQuantity) : '—'
  const sumAllocated = sc
    ? fmtQty(Math.max(0, toNum(sc.totalQuantity) - toNum(sc.remainingQuantity)))
    : '—'
  const sumRemaining = sc ? fmtQty(sc.remainingQuantity) : '—'
  const sumTerms = !sc
    ? '—'
    : sc.contractTerms === 'Custom'
      ? sc.contractTermsCustom || 'Custom'
      : sc.contractTerms || '—'
  const supplierCommissionHint = sc?.supplierCommissionPerMt
    ? `Commission from supplier: ${sc.supplierCommissionPerMt} / MT`
    : ''

  const currencyCodes = useMemo(() => {
    const codes = new Set(currencies.map((c) => c.code))
    for (const l of lines) if (l.currency) codes.add(l.currency)
    if (form.brokerCommissionCurrency) codes.add(form.brokerCommissionCurrency)
    return [...codes]
  }, [currencies, lines, form.brokerCommissionCurrency])

  const contractOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const i of indents) {
      const id = idOf(i.salesContract)
      const label = nameOf(i.salesContract, ['contractNumber'])
      if (id && label && label !== '—') map.set(id, label)
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [indents])

  const supplierOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const i of indents) {
      const supplier = (i.salesContract as { supplier?: unknown } | undefined)?.supplier
      const id = idOf(supplier)
      const label = nameOf(supplier, ['companyName'])
      if (id && label && label !== '—') map.set(id, label)
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [indents])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = indents.filter((i) => {
      if (contractFilter && idOf(i.salesContract) !== contractFilter) return false
      const supplier = (i.salesContract as { supplier?: unknown } | undefined)?.supplier
      if (supplierFilter && idOf(supplier) !== supplierFilter) return false
      if (!q) return true
      const hay = [
        i.indentNumber,
        nameOf(i.salesContract, ['contractNumber']),
        nameOf(supplier, ['companyName']),
        nameOf(indentClientOf(i), ['companyName']),
        nameOf(i.broker, ['name', 'companyName']),
        ...(i.lines || []).map((l) => nameOf(l.product, ['name'])),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
    const accessor = (i: Indent): unknown => {
      switch (sort.key) {
        case 'indentNumber':
          return i.indentNumber
        case 'contract':
          return nameOf(i.salesContract, ['contractNumber'])
        case 'supplier':
          return nameOf((i.salesContract as { supplier?: unknown } | undefined)?.supplier, ['companyName'])
        case 'indentDate':
        default:
          return i.indentDate ? new Date(i.indentDate).getTime() : 0
      }
    }
    const mult = sort.dir === 'asc' ? 1 : -1
    return [...list].sort((a, b) => mult * compareValues(accessor(a), accessor(b)))
  }, [indents, search, contractFilter, supplierFilter, sort.key, sort.dir])

  const selection = useSelection(filtered)

  const deleteSelected = async () => {
    if (!selection.count) return
    if (!(await confirm({
      title: 'Delete indents?',
      message: `Delete ${selection.count} selected indent(s)? This cannot be undone.`,
      confirmLabel: 'Yes, Delete',
      tone: 'danger',
    }))) return
    let ok = 0
    for (const id of selection.selectedIds) {
      try {
        await api(`/api/indents/${id}`, { method: 'DELETE' })
        ok += 1
      } catch (err) {
        toast(errMsg(err, 'Delete failed'), 'error')
      }
    }
    if (ok) toast(`Deleted ${ok} indent(s)`, 'success')
    selection.clear()
    await Promise.all([loadIndents(), loadContracts(), loadShipmentLinks()])
  }

  return (
    <>
      <header className="page-header">
        <div>
          <p className="page-eyebrow">Operations</p>
          <h1>Indents</h1>
          <p className="page-lede">Purchase indents linked to sales contracts.</p>
        </div>
      </header>

      <div className="products-toolbar list-toolbar">
        <div className="toolbar-row">
          <div className="toolbar-group toolbar-search">
            <label htmlFor="indSearchInput">Search</label>
            <input
              type="search"
              id="indSearchInput"
              placeholder="Indent #, contract, client, broker…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="toolbar-group toolbar-compact">
            <label htmlFor="indFilterContract">Contract</label>
            <select id="indFilterContract" value={contractFilter} onChange={(e) => setContractFilter(e.target.value)}>
              <option value="">All contracts</option>
              {contractOptions.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="toolbar-group toolbar-compact">
            <label htmlFor="indFilterSupplier">Supplier</label>
            <select id="indFilterSupplier" value={supplierFilter} onChange={(e) => setSupplierFilter(e.target.value)}>
              <option value="">All suppliers</option>
              {supplierOptions.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="toolbar-group toolbar-compact">
            <label htmlFor="indSort">Sort by</label>
            <select
              id="indSort"
              value={`${sort.key}-${sort.dir}`}
              onChange={(e) => {
                const [key, dir] = e.target.value.split('-') as [
                  'indentDate' | 'indentNumber' | 'contract' | 'supplier',
                  'asc' | 'desc',
                ]
                sort.setKey(key)
                sort.setDir(dir)
              }}
            >
              <option value="indentDate-desc">Date newest</option>
              <option value="indentDate-asc">Date oldest</option>
              <option value="indentNumber-asc">Indent # A–Z</option>
              <option value="indentNumber-desc">Indent # Z–A</option>
              <option value="contract-asc">Contract A–Z</option>
              <option value="supplier-asc">Supplier A–Z</option>
            </select>
          </div>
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
              {modalOpen && !editing ? 'Close form' : 'New indent'}
            </button>
          </div>
        ) : null}
      </div>

      <div className={`form-container${modalOpen ? ' show' : ' is-collapsed'}`} id="indentFormWrap">
        <h2 style={{ marginBottom: 12 }} id="indFormTitle">
          {editing ? 'Edit indent' : 'Create indent'}
        </h2>
        <form id="indentForm" noValidate onSubmit={handleSubmit}>
          {/* 1) Indent number + sales contract */}
          <div className="ind-form-row">
            <div>
              <label htmlFor="indNumber">Indent number</label>
              <input
                type="text"
                id="indNumber"
                placeholder="Auto-generated if blank"
                value={form.indentNumber}
                onChange={(e) => setField('indentNumber', e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="indDate">Indent date *</label>
              <input
                type="date"
                id="indDate"
                required
                value={form.indentDate}
                onChange={(e) => setField('indentDate', e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="indSalesContract">Sales contract *</label>
              <SearchableSelect
                id="indSalesContract"
                required
                disabled={!!editing}
                placeholder="Select sales contract…"
                searchPlaceholder="Search contract or supplier…"
                value={form.salesContractId}
                onChange={onContractChange}
                options={contracts.map((c) => {
                  const supplier = nameOf(c.supplier, ['companyName'])
                  const rem = fmtQty(c.remainingQuantity ?? c.totalQuantity)
                  return {
                    value: c._id,
                    label: `${c.contractNumber || c._id}${
                      hasDisplayName(supplier) ? ` — ${supplier}` : ''
                    } (remaining: ${rem})`,
                  }
                })}
              />
            </div>
          </div>

          <div className={`ind-contract-summary${sc ? ' visible' : ''}`} id="indContractSummary">
            <dl>
              <div>
                <dt>Supplier</dt>
                <dd id="indSumSupplier">{sumSupplier}</dd>
              </div>
              <div>
                <dt>Origin</dt>
                <dd id="indSumOrigin">{sumOrigin}</dd>
              </div>
              <div>
                <dt>Contract qty</dt>
                <dd id="indSumTotal">{sumTotal}</dd>
              </div>
              <div>
                <dt>Allocated</dt>
                <dd id="indSumAllocated">{sumAllocated}</dd>
              </div>
              <div>
                <dt>Remaining</dt>
                <dd id="indSumRemaining">{sumRemaining}</dd>
              </div>
              <div>
                <dt>Terms</dt>
                <dd id="indSumTerms">{sumTerms}</dd>
              </div>
            </dl>
          </div>

          {/* 2) One client per indent */}
          <h3 className="product-form-section-title">Client</h3>
          <div className="ind-form-row">
            <div style={{ gridColumn: 'span 2' }}>
              <label htmlFor="indClient">Client *</label>
              <div className="select-with-new">
                <SearchableSelect
                  id="indClient"
                  required
                  placeholder="Select client…"
                  searchPlaceholder="Search clients…"
                  value={form.clientId}
                  onChange={onClientChange}
                  options={clients.map((c) => ({ value: c._id, label: c.companyName || c._id }))}
                />
                {canEdit ? (
                  <button type="button" className="action-btn" onClick={() => setQuickCreate('client')}>
                    + New client
                  </button>
                ) : null}
              </div>
            </div>
            <div>
              <label htmlFor="indClientNtn">NTN #</label>
              <input
                type="text"
                id="indClientNtn"
                placeholder={form.clientId ? 'Not on client record — enter manually' : 'Auto-filled from client'}
                value={form.clientNtnNumber}
                onChange={(e) => setField('clientNtnNumber', e.target.value)}
              />
            </div>
          </div>

          {/* 3) Product lines */}
          <h3 className="product-form-section-title">Products</h3>
          <div className={`ind-product-lines${selectedContract ? ' visible' : ''}`} id="indProductLinesBox">
            <strong>Contract product lines (remaining qty)</strong>
            <ul id="indProductLinesList">
              {selectedContractLines.map((cl, i) => {
                const avail = availableFor(cl)
                const depleted = avail <= 0.0001
                return (
                  <li key={lineKeyOf(cl) + i} className={depleted ? 'is-depleted' : undefined}>
                    {productNameOf(cl, i)} —{' '}
                    {depleted ? (
                      <strong>No quantity left</strong>
                    ) : (
                      <>
                        {fmtQty(avail)} {cl.quantityUnit || 'MT'} remaining
                      </>
                    )}
                    {usage[lineKeyOf(cl)] ? ` (this indent: ${fmtQty(usage[lineKeyOf(cl)])})` : ''}
                  </li>
                )
              })}
            </ul>
            {noQtyLeftOnContract ? (
              <p className="form-hint" style={{ color: 'var(--danger, #b91c1c)', marginBottom: 0 }}>
                No quantity left on this sales contract. You cannot add product lines until quantity is available.
              </p>
            ) : null}
          </div>
          <p className="form-hint">
            Choose products from the selected contract. Products with no remaining quantity cannot be selected. Each
            product&apos;s quantity cannot exceed what is left on the contract.
          </p>

          <div className="ind-lines-wrap">
            <table className="ind-lines-table">
              <thead>
                <tr>
                  <th>Product *</th>
                  <th>Quantity *</th>
                  <th>Selling price *</th>
                  <th>Currency *</th>
                  <th></th>
                </tr>
              </thead>
              <tbody id="indLinesBody">
                {lines.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="form-hint">
                      Select a sales contract to add product lines.
                    </td>
                  </tr>
                ) : (
                  lines.map((l) => {
                    const selectedCl = selectedContractLines.find((cl) => lineKeyOf(cl) === l.lineKey)
                    const lineDepleted = !!selectedCl && !hasRemainingQty(selectedCl)
                    const rowDisabled = !selectedContract || noQtyLeftOnContract || lineDepleted
                    return (
                      <tr key={l.key} className={lineDepleted ? 'is-depleted-row' : undefined}>
                        <td>
                          <SearchableSelect
                            required
                            disabled={!selectedContract || noQtyLeftOnContract}
                            placeholder={
                              noQtyLeftOnContract ? 'No quantity left…' : 'Select product…'
                            }
                            searchPlaceholder="Search product lines…"
                            value={l.lineKey}
                            onChange={(lineKey) => onLineProductChange(l.key, lineKey)}
                            options={selectedContractLines.map((cl, i) => ({
                              value: lineKeyOf(cl),
                              label: productLineOptionLabel(cl, i),
                              disabled: !hasRemainingQty(cl),
                            }))}
                          />
                          {lineDepleted ? (
                            <p className="form-hint" style={{ color: 'var(--danger, #b91c1c)', margin: '4px 0 0' }}>
                              No quantity left for this product.
                            </p>
                          ) : null}
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                            <input
                              type="number"
                              min="0.001"
                              step="any"
                              required
                              disabled={rowDisabled}
                              value={l.quantity}
                              onChange={(e) => updateLine(l.key, { quantity: e.target.value })}
                            />
                            <span className="form-hint" style={{ margin: 0 }}>
                              {l.quantityUnit}
                            </span>
                          </div>
                        </td>
                        <td>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            required
                            disabled={rowDisabled}
                            placeholder={`per ${l.quantityUnit}`}
                            value={l.sellingPrice}
                            onChange={(e) => updateLine(l.key, { sellingPrice: e.target.value })}
                          />
                        </td>
                        <td>
                          <select
                            disabled={rowDisabled}
                            value={l.currency}
                            onChange={(e) => updateLine(l.key, { currency: e.target.value })}
                          >
                            {currencyCodes.map((code) => (
                              <option key={code} value={code}>
                                {code}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="action-btn"
                            disabled={lines.length <= 1}
                            onClick={() => setLines((p) => p.filter((x) => x.key !== l.key))}
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
          <button
            type="button"
            className="action-btn"
            id="indAddLineBtn"
            disabled={!selectedContract || noQtyLeftOnContract}
            title={
              noQtyLeftOnContract
                ? 'No quantity left on this sales contract'
                : !selectedContract
                  ? 'Select a sales contract first'
                  : undefined
            }
            onClick={addProductLine}
          >
            + Add product
          </button>
          {noQtyLeftOnContract ? (
            <p className="form-hint" style={{ color: 'var(--danger, #b91c1c)' }}>
              Cannot add products — no remaining quantity on the selected sales contract.
            </p>
          ) : null}
          <p className={qtySummaryClass} id="indQtySummary">
            This indent: {fmtQty(indentQtyMt)} MT — Remaining after save:{' '}
            {remainingAfterSave != null ? fmtQty(remainingAfterSave) : '—'}
          </p>
          {showMargin ? (
            <>
              <p className="ind-qty-summary" id="indCommissionSummary">
                Estimated margin:{' '}
                {estimatedMargin != null ? formatMoney(estimatedMargin, marginCurrency) : '—'}
              </p>
              <p className="form-hint" id="indSupplierCommissionHint" style={{ marginTop: 4 }}>
                {supplierCommissionHint || 'Commission from supplier: —'}
              </p>
            </>
          ) : null}
          {/* 4) Broker */}
          <h3 className="product-form-section-title">Broker</h3>
          <div className="ind-form-row">
            <div>
              <label htmlFor="indBroker">Broker</label>
              <div className="select-with-new">
                <SearchableSelect
                  id="indBroker"
                  placeholder="No broker"
                  searchPlaceholder="Search brokers…"
                  value={form.brokerId}
                  onChange={(brokerId) => setField('brokerId', brokerId)}
                  options={[
                    { value: '', label: 'No broker' },
                    ...brokers.map((b) => ({ value: b._id, label: brokerLabel(b) })),
                  ]}
                />
                {canEdit ? (
                  <button type="button" className="action-btn" onClick={() => setQuickCreate('broker')}>
                    + New broker
                  </button>
                ) : null}
              </div>
            </div>
            <div>
              <label htmlFor="indBrokerBasis">Paid by</label>
              <select
                id="indBrokerBasis"
                disabled={!form.brokerId}
                value={form.brokerCommissionBasis}
                onChange={(e) => setField('brokerCommissionBasis', e.target.value === 'percentage' ? 'percentage' : 'per_ton')}
              >
                <option value="per_ton">Per ton</option>
                <option value="percentage">Percentage</option>
              </select>
            </div>
            <div>
              <label htmlFor="indBrokerCommission">
                {form.brokerCommissionBasis === 'percentage' ? 'Broker percent' : 'Broker rate / MT'}
              </label>
              <input
                type="number"
                id="indBrokerCommission"
                min={0}
                step="any"
                disabled={!form.brokerId}
                placeholder={form.brokerId ? (form.brokerCommissionBasis === 'percentage' ? 'Percent' : 'Rate per MT') : 'Select a broker first'}
                value={form.brokerCommissionRate}
                onChange={(e) => setField('brokerCommissionRate', e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="indBrokerCommissionCurrency">Commission currency</label>
              <select
                id="indBrokerCommissionCurrency"
                disabled={!form.brokerId}
                value={form.brokerCommissionCurrency}
                onChange={(e) => setField('brokerCommissionCurrency', e.target.value)}
              >
                {currencyCodes.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <h3 className="product-form-section-title">Indent document</h3>
          <div className="ind-form-row">
            <div>
              <label htmlFor="indLastShip">Last date of shipment</label>
              <input
                type="date"
                id="indLastShip"
                value={form.lastDateOfShipment}
                onChange={(e) => setField('lastDateOfShipment', e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="indLastNego">Last date of negotiation</label>
              <input
                type="date"
                id="indLastNego"
                value={form.lastDateOfNegotiation}
                onChange={(e) => setField('lastDateOfNegotiation', e.target.value)}
              />
            </div>
          </div>
          <div className="ind-form-row">
            <div>
              <label htmlFor="indPortShip">Port of shipment</label>
              <input
                type="text"
                id="indPortShip"
                value={form.portOfShipment}
                readOnly
              />
            </div>
            <div>
              <label htmlFor="indPortDischarge">Port of discharge</label>
              <input
                type="text"
                id="indPortDischarge"
                value={form.portOfDischarge}
                readOnly
              />
            </div>
          </div>

          <label htmlFor="indRemarks">Remarks</label>
          <textarea
            id="indRemarks"
            rows={2}
            placeholder="Leave blank to print the standard indent remarks"
            value={form.remarks}
            onChange={(e) => setField('remarks', e.target.value)}
          />

          <label htmlFor="indNotes">Notes (optional)</label>
          <textarea id="indNotes" rows={2} value={form.notes} onChange={(e) => setField('notes', e.target.value)} />

          <div className="form-actions">
            <button type="submit" className="btn" id="indSubmitBtn" disabled={saving || !canEdit}>
              {saving ? 'Saving…' : 'Save indent'}
            </button>
            {editing ? (
              <button type="button" className="action-btn" id="indCancelEditBtn" disabled={saving} onClick={closeModal}>
                Cancel edit
              </button>
            ) : null}
          </div>
        </form>
      </div>

      {quickCreate ? (
        <QuickCreateModal
          type={quickCreate}
          onClose={() => setQuickCreate(null)}
          onCreated={(entity) => onQuickCreated(quickCreate, entity)}
        />
      ) : null}

      <div className="bulk-actions">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={selection.count !== 1}
          onClick={() => {
            const ind = filtered.find((x) => x._id === selection.selectedIds[0])
            if (ind) setDetail(ind)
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
              <th>Indent #</th>
              <th>Date</th>
              <th>Contract</th>
              <th>Client</th>
              <th>Products / Qty</th>
              <th>Indent qty</th>
              <th>Broker</th>
              {showMargin ? <th>Margin</th> : null}
              <th>Contract remaining</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody id="indTableBody">
            {loading ? (
              <tr>
                <td colSpan={showMargin ? 11 : 10}>Loading…</td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={showMargin ? 11 : 10}>{indents.length ? 'No indents match your search.' : 'No indents yet.'}</td>
              </tr>
            ) : (
              filtered.map((ind) => {
                const cur = ind.sellingPriceCurrency || 'USD'
                const qty = (ind.lines || []).reduce((s, l) => s + qtyMt(l.quantity, l.quantityUnit), 0)
                const contractId = idOf(ind.salesContract)
                const rem = contractById.get(contractId)?.remainingQuantity
                const client = indentClientOf(ind)
                const ntn = ind.clientNtnNumber || (ind.lines || []).find((l) => l.ntnNumber)?.ntnNumber
                const brokerName = ind.broker ? nameOf(ind.broker, ['name', 'companyName']) : ''
                const shipCount = shipmentCountByIndent[ind._id] || 0
                return (
                  <tr
                    key={ind._id}
                    className={highlightId === ind._id || selection.has(ind._id) ? 'row-highlight' : undefined}
                    onClick={() => setDetail(ind)}
                    style={{ cursor: 'pointer' }}
                  >
                    <td className="checkbox-col" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={selection.has(ind._id)} onChange={() => selection.toggle(ind._id)} />
                    </td>
                    <td>{ind.indentNumber || '—'}</td>
                    <td>{formatDate(ind.indentDate)}</td>
                    <td>{nameOf(ind.salesContract, ['contractNumber'])}</td>
                    <td>
                      {nameOf(client, ['companyName'])}
                      {ntn ? <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>NTN {ntn}</div> : null}
                    </td>
                    <td>
                      {(ind.lines || []).map((l, i) => {
                        const price = toNum(l.sellingPrice) > 0 ? toNum(l.sellingPrice) : toNum(ind.sellingPricePerMt)
                        return (
                          <div key={l._id || i}>
                            {nameOf(l.product, ['name'])}: {fmtQty(l.quantity)} {l.quantityUnit || 'MT'}
                            {price > 0 ? (
                              <span style={{ color: 'var(--text-muted)' }}>
                                {' '}
                                @ {formatMoney(price, l.currency || cur)}
                              </span>
                            ) : null}
                          </div>
                        )
                      })}
                    </td>
                    <td>{fmtQty(qty)} MT</td>
                    <td>
                      {hasDisplayName(brokerName) ? brokerName : '—'}
                      {hasDisplayName(brokerName) && toNum(ind.brokerCommission) > 0 ? (
                        <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                          {ind.brokerCommissionBasis === 'percentage'
                            ? `${toNum(ind.brokerCommissionRate)}% · `
                            : `${toNum(ind.brokerCommissionRate)} / MT · `}
                          {formatMoney(toNum(ind.brokerCommission), ind.brokerCommissionCurrency || 'USD')}
                        </div>
                      ) : null}
                    </td>
                    {showMargin ? <td>{ind.commissionTotal ? formatMoney(ind.commissionTotal, cur) : '—'}</td> : null}
                    <td>{rem != null ? fmtQty(rem) : '—'}</td>
                    <td className="table-actions-cell" onClick={(e) => e.stopPropagation()}>
                      <RowActionsMenu
                        items={[
                          { label: 'View', onClick: () => setDetail(ind) },
                          { label: 'Print', onClick: () => printIndent(ind._id) },
                          {
                            label: shipCount ? 'Open shipment' : 'Create shipment',
                            href: `/shipments?indent=${encodeURIComponent(ind._id)}&new=1`,
                            hidden: !canEdit,
                          },
                          {
                            label: `View shipments (${shipCount})`,
                            href: `/shipments?q=${encodeURIComponent(ind.indentNumber || '')}`,
                            hidden: !shipCount,
                          },
                          { label: 'Edit', hidden: !canEdit, onClick: () => openEdit(ind) },
                          {
                            label: 'Delete',
                            danger: true,
                            hidden: !canDelete,
                            onClick: () => void handleDelete(ind),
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

      {detail ? (
        <Modal
          title={`Indent ${detail.indentNumber || ''}`}
          onClose={() => setDetail(null)}
          large
          footer={
            <>
              <button type="button" className="action-btn" onClick={() => printIndent(detail._id)}>
                Print
              </button>
              {canEdit ? (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    const ind = detail
                    setDetail(null)
                    openEdit(ind)
                  }}
                >
                  Edit indent
                </button>
              ) : null}
            </>
          }
        >
          <div className="form-grid">
            <Info label="Date">{formatDate(detail.indentDate)}</Info>
            <Info label="Sales contract">{nameOf(detail.salesContract, ['contractNumber'])}</Info>
            <Info label="Client">{nameOf(indentClientOf(detail), ['companyName'])}</Info>
            <Info label="NTN">{detail.clientNtnNumber || '—'}</Info>
            <Info label="Broker">{detail.broker ? nameOf(detail.broker, ['name', 'companyName']) : '—'}</Info>
            <Info label="Broker commission">
              {toNum(detail.brokerCommission) > 0
                ? `${detail.brokerCommissionBasis === 'percentage' ? `${toNum(detail.brokerCommissionRate)}%` : `${toNum(detail.brokerCommissionRate)} / MT`} · ${formatMoney(toNum(detail.brokerCommission), detail.brokerCommissionCurrency || 'USD')}`
                : '—'}
            </Info>
            {showMargin ? (
              <Info label="Margin">
                {detail.commissionTotal ? formatMoney(detail.commissionTotal, detail.sellingPriceCurrency || 'USD') : '—'}
              </Info>
            ) : null}
            <Info label="Last date of shipment">{formatDate(detail.lastDateOfShipment)}</Info>
            <Info label="Last date of negotiation">{formatDate(detail.lastDateOfNegotiation)}</Info>
            <Info label="Port of shipment">{detail.portOfShipment || '—'}</Info>
            <Info label="Port of discharge">{detail.portOfDischarge || '—'}</Info>
            <div className="span-2">
              <Info label="Products">
                {(detail.lines || []).map((l, i) => (
                  <div key={l._id || i}>
                    {nameOf(l.product, ['name'])}: {fmtQty(l.quantity)} {l.quantityUnit || 'MT'}
                    {toNum(l.sellingPrice) > 0 ? ` @ ${formatMoney(toNum(l.sellingPrice), l.currency || 'USD')}` : ''}
                  </div>
                ))}
              </Info>
            </div>
            <div className="span-2">
              <Info label="Remarks">{detail.remarks || '—'}</Info>
            </div>
            <div className="span-2">
              <Info label="Notes">{detail.notes || '—'}</Info>
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  )
}
