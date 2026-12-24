import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useUrlSearch } from '@/hooks/useUrlSearch'
import { api, ApiError } from '@/api/client'
import { cachedApi, peekListCache } from '@/lib/listCache'
import { CountryPicker } from '@/components/CountryPicker'
import { RowActionsMenu } from '@/components/RowActionsMenu'
import { useAuth } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { applyDialCode } from '@/lib/countries'
import { errorMessage, includesText, toNumber, unwrapList } from '@/lib/entity'
import { formatDate, idOf, nameOf } from '@/lib/utils'
import type { Client, Product, Supplier } from '@/types'

type Tab = 'quotations' | 'offers'

type SupplierProductLink = {
  _id: string
  productId?: Product | string | null
  supplierId?: Supplier | string | null
  supplierPrice?: number
  currency?: string
}

type OfferRow = {
  _id: string
  product?: Product | string | null
  supplier?: Supplier | string | null
  supplierProduct?: SupplierProductLink | string | null
  notes?: string
  receivedPrice?: number | null
  createdAt?: string
}

type QuotationRow = {
  _id: string
  product?: Product | string | null
  client?: Client | string | null
  supplierProduct?: SupplierProductLink | string | null
  offer?: OfferRow | string | null
  finalPrice?: number | null
  price?: number | null
  hsCode?: string
  duties?: string
  importDuty?: number | null
  incomeTax?: number | null
  salesTax?: number | null
  notes?: string
  createdAt?: string
}

type QForm = {
  productId: string
  clientIds: string[]
  offerId: string
  finalPrice: string
  hsCode: string
  importDuty: string
  incomeTax: string
  salesTax: string
  notes: string
  sendEmail: boolean
}

type TaxKey = 'importDuty' | 'incomeTax' | 'salesTax'

const TAX_FIELDS: Array<{ key: TaxKey; label: string }> = [
  { key: 'importDuty', label: 'Import Duty (%)' },
  { key: 'incomeTax', label: 'Income Tax (%)' },
  { key: 'salesTax', label: 'Sales Tax (%)' },
]

function taxInput(value: unknown): string {
  return value == null || value === '' ? '' : String(value)
}

function taxesFromProduct(product?: Product): Pick<QForm, TaxKey> {
  return {
    importDuty: taxInput(product?.importDuty),
    incomeTax: taxInput(product?.incomeTax),
    salesTax: taxInput(product?.salesTax),
  }
}

function taxPayload(value: string): number | null {
  const n = toNumber(value)
  return n == null ? null : n
}

type OForm = {
  productId: string
  supplierId: string
  notes: string
}

type NcForm = {
  companyName: string
  contactPersons: string
  address: string
  postCode: string
  city: string
  province: string
  country: string
  tel: string
  mobile: string
  email: string
  web: string
  wechat: string
  facebook: string
  whatsapp: string
  others: string
}

const EMPTY_Q: QForm = {
  productId: '',
  clientIds: [],
  offerId: '',
  finalPrice: '',
  hsCode: '',
  importDuty: '',
  incomeTax: '',
  salesTax: '',
  notes: '',
  sendEmail: true,
}

const EMPTY_O: OForm = { productId: '', supplierId: '', notes: '' }

const EMPTY_NC: NcForm = {
  companyName: '',
  contactPersons: '',
  address: '',
  postCode: '',
  city: '',
  province: '',
  country: '',
  tel: '',
  mobile: '',
  email: '',
  web: '',
  wechat: '',
  facebook: '',
  whatsapp: '',
  others: '',
}

const IconPlus = () => (
  <span className="icon" aria-hidden="true">
    <svg viewBox="0 0 24 24">
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </svg>
  </span>
)

const IconClose = () => (
  <span className="icon" aria-hidden="true">
    <svg viewBox="0 0 24 24">
      <path d="M6 6l12 12" />
      <path d="M18 6 6 18" />
    </svg>
  </span>
)

export default function QuotesPage() {
  useEffect(() => {
    document.title = 'Quotations & Offers | TRI Dashboard'
  }, [])

  const { canEdit, canDelete, canEmail } = useAuth()
  const { toast } = useToast()
  const { confirm } = useConfirm()
  const [searchParams, setSearchParams] = useSearchParams()

  const [tab, setTab] = useState<Tab>(searchParams.get('tab') === 'offers' ? 'offers' : 'quotations')

  const [quotations, setQuotations] = useState<QuotationRow[]>([])
  const [offers, setOffers] = useState<OfferRow[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [clients, setClients] = useState<Client[]>([])
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [loading, setLoading] = useState(true)

  const { search, setSearch } = useUrlSearch()
  const [offerSearch, setOfferSearch] = useState('')

  const [qOpen, setQOpen] = useState(false)
  const [qForm, setQForm] = useState<QForm>(EMPTY_Q)
  const [clientSearch, setClientSearch] = useState('')
  const [qSaving, setQSaving] = useState(false)
  /** Client IDs linked to the quotation product — shown first and auto-selected. */
  const [quoteLinkedClientIds, setQuoteLinkedClientIds] = useState<string[]>([])
  /** Supplier IDs linked to the quotation product — used to prefer matching offers. */
  const [quoteLinkedSupplierIds, setQuoteLinkedSupplierIds] = useState<string[]>([])

  const [oOpen, setOOpen] = useState(false)
  const [oForm, setOForm] = useState<OForm>(EMPTY_O)
  const [oSaving, setOSaving] = useState(false)
  /** Supplier IDs linked to the offer product — shown first and auto-selected. */
  const [offerLinkedSupplierIds, setOfferLinkedSupplierIds] = useState<string[]>([])

  const [ncOpen, setNcOpen] = useState(false)
  const [ncForm, setNcForm] = useState<NcForm>(EMPTY_NC)
  const [ncSaving, setNcSaving] = useState(false)

  // inline row edit state
  const [qEditId, setQEditId] = useState<string | null>(null)
  const [qEditDraft, setQEditDraft] = useState({
    finalPrice: '',
    hsCode: '',
    importDuty: '',
    incomeTax: '',
    salesTax: '',
    notes: '',
  })
  const [oEditId, setOEditId] = useState<string | null>(null)
  const [oEditDraft, setOEditDraft] = useState({ notes: '', receivedPrice: '' })

  const loadAll = useCallback(async () => {
    const cachedQuotes = peekListCache<unknown>('/api/quotations')
    if (cachedQuotes) {
      setQuotations(unwrapList<QuotationRow>(cachedQuotes))
      setOffers(unwrapList<OfferRow>(peekListCache<unknown>('/api/offers')))
      setProducts(unwrapList<Product>(peekListCache<unknown>('/api/products')))
      setClients(unwrapList<Client>(peekListCache<unknown>('/api/clients')))
      setSuppliers(unwrapList<Supplier>(peekListCache<unknown>('/api/suppliers')))
      setLoading(false)
    } else {
      setLoading(true)
    }
    try {
      const [q, o, p, c, s] = await Promise.all([
        cachedApi<unknown>('/api/quotations'),
        cachedApi<unknown>('/api/offers'),
        cachedApi<unknown>('/api/products'),
        cachedApi<unknown>('/api/clients'),
        cachedApi<unknown>('/api/suppliers'),
      ])
      setQuotations(unwrapList<QuotationRow>(q))
      setOffers(unwrapList<OfferRow>(o))
      setProducts(unwrapList<Product>(p))
      setClients(unwrapList<Client>(c))
      setSuppliers(unwrapList<Supplier>(s))
    } catch (err) {
      toast(errorMessage(err, 'Failed to load quotes'), 'error')
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  function switchTab(next: Tab) {
    setTab(next)
    setSearch('')
    setOfferSearch('')
    if (next === 'quotations') setOOpen(false)
    else setQOpen(false)
    const params = new URLSearchParams(searchParams)
    if (next === 'offers') params.set('tab', 'offers')
    else params.delete('tab')
    setSearchParams(params, { replace: true })
  }

  const productMap = useMemo(() => new Map(products.map((p) => [p._id, p])), [products])

  const quoteLinkedClientSet = useMemo(() => new Set(quoteLinkedClientIds), [quoteLinkedClientIds])
  const quoteLinkedSupplierSet = useMemo(() => new Set(quoteLinkedSupplierIds), [quoteLinkedSupplierIds])
  const offerLinkedSupplierSet = useMemo(() => new Set(offerLinkedSupplierIds), [offerLinkedSupplierIds])

  /** Offers for the selected product; linked-supplier offers listed first. */
  const offersForProduct = useMemo(() => {
    const list = offers.filter((o) => !qForm.productId || idOf(o.product) === qForm.productId)
    if (!quoteLinkedSupplierIds.length) return list
    return [...list].sort((a, b) => {
      const aLinked = quoteLinkedSupplierSet.has(idOf(a.supplier)) ? 0 : 1
      const bLinked = quoteLinkedSupplierSet.has(idOf(b.supplier)) ? 0 : 1
      if (aLinked !== bLinked) return aLinked - bLinked
      return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    })
  }, [offers, qForm.productId, quoteLinkedSupplierIds.length, quoteLinkedSupplierSet])

  /** Clients sorted with product-linked ones first. */
  const clientsForQuote = useMemo(() => {
    return [...clients].sort((a, b) => {
      const aLinked = quoteLinkedClientSet.has(a._id) ? 0 : 1
      const bLinked = quoteLinkedClientSet.has(b._id) ? 0 : 1
      if (aLinked !== bLinked) return aLinked - bLinked
      return (a.companyName || '').localeCompare(b.companyName || '', undefined, { sensitivity: 'base' })
    })
  }, [clients, quoteLinkedClientSet])

  /** Suppliers sorted with product-linked ones first (offer form). */
  const suppliersForOffer = useMemo(() => {
    return [...suppliers].sort((a, b) => {
      const aLinked = offerLinkedSupplierSet.has(a._id) ? 0 : 1
      const bLinked = offerLinkedSupplierSet.has(b._id) ? 0 : 1
      if (aLinked !== bLinked) return aLinked - bLinked
      return (a.companyName || '').localeCompare(b.companyName || '', undefined, { sensitivity: 'base' })
    })
  }, [suppliers, offerLinkedSupplierSet])

  type ClientLinkRow = { clientId?: Client | string | null }
  type SupplierLinkRow = { supplierId?: Supplier | string | null }

  const applyQuoteProductLinks = useCallback(
    async (productId: string, opts?: { keepClientIds?: boolean; keepOfferId?: boolean }) => {
      if (!productId) {
        setQuoteLinkedClientIds([])
        setQuoteLinkedSupplierIds([])
        return
      }
      try {
        const [clientLinks, supplierLinks] = await Promise.all([
          api<ClientLinkRow[]>(`/api/products/${productId}/linked-clients`),
          api<SupplierLinkRow[]>(`/api/products/${productId}/linked-suppliers`),
        ])
        const clientIds = (clientLinks || []).map((l) => idOf(l.clientId)).filter(Boolean)
        const supplierIds = (supplierLinks || []).map((l) => idOf(l.supplierId)).filter(Boolean)
        setQuoteLinkedClientIds(clientIds)
        setQuoteLinkedSupplierIds(supplierIds)

        const preferredOffer =
          offers.find(
            (o) => idOf(o.product) === productId && supplierIds.includes(idOf(o.supplier)),
          ) || offers.find((o) => idOf(o.product) === productId)

        setQForm((f) => ({
          ...f,
          clientIds: opts?.keepClientIds ? f.clientIds : clientIds,
          offerId: opts?.keepOfferId ? f.offerId : preferredOffer?._id || '',
        }))
      } catch {
        setQuoteLinkedClientIds([])
        setQuoteLinkedSupplierIds([])
      }
    },
    [offers],
  )

  const applyOfferProductLinks = useCallback(async (productId: string, keepSupplierId?: string) => {
    if (!productId) {
      setOfferLinkedSupplierIds([])
      return [] as string[]
    }
    try {
      const supplierLinks = await api<SupplierLinkRow[]>(`/api/products/${productId}/linked-suppliers`)
      const supplierIds = (supplierLinks || []).map((l) => idOf(l.supplierId)).filter(Boolean)
      setOfferLinkedSupplierIds(supplierIds)
      const nextSupplier =
        (keepSupplierId && supplierIds.includes(keepSupplierId) && keepSupplierId) ||
        supplierIds[0] ||
        keepSupplierId ||
        ''
      setOForm((f) => ({ ...f, productId, supplierId: nextSupplier }))
      return supplierIds
    } catch {
      setOfferLinkedSupplierIds([])
      return [] as string[]
    }
  }, [])

  const openQuoteCreate = useCallback(
    (prefill: Partial<QForm> = {}) => {
      const product = prefill.productId ? productMap.get(prefill.productId) : undefined
      setQForm({
        ...EMPTY_Q,
        hsCode: product?.hsCode || '',
        ...taxesFromProduct(product),
        sendEmail: canEmail,
        ...prefill,
      })
      setClientSearch('')
      setQuoteLinkedClientIds([])
      setQuoteLinkedSupplierIds([])
      setQOpen(true)
      setOOpen(false)
      setTab('quotations')
      if (prefill.productId) {
        void applyQuoteProductLinks(prefill.productId, {
          keepClientIds: Array.isArray(prefill.clientIds) && prefill.clientIds.length > 0,
          keepOfferId: Boolean(prefill.offerId),
        })
      }
    },
    [productMap, canEmail, applyQuoteProductLinks],
  )

  useEffect(() => {
    if (loading || searchParams.get('new') !== '1') return
    if (canEdit) {
      const prefill: Partial<QForm> = {}
      const productId = searchParams.get('productId')
      const clientId = searchParams.get('clientId')
      const offerId = searchParams.get('offerId')
      if (productId) prefill.productId = productId
      if (clientId) prefill.clientIds = [clientId]
      if (offerId) {
        const offer = offers.find((o) => o._id === offerId)
        if (offer) {
          prefill.offerId = offerId
          prefill.productId = idOf(offer.product)
        }
      }
      openQuoteCreate(prefill)
    }
    const next = new URLSearchParams(searchParams)
    ;['new', 'productId', 'clientId', 'offerId'].forEach((k) => next.delete(k))
    setSearchParams(next, { replace: true })
  }, [loading, searchParams, canEdit, offers, openQuoteCreate, setSearchParams])

  function onProductChange(productId: string) {
    const product = productMap.get(productId)
    setQForm((f) => ({
      ...f,
      productId,
      offerId: '',
      clientIds: [],
      hsCode: product?.hsCode || f.hsCode,
      ...taxesFromProduct(product),
    }))
    void applyQuoteProductLinks(productId)
  }

  function onOfferChange(id: string) {
    setQForm((f) => ({ ...f, offerId: id }))
  }

  function toggleClient(id: string) {
    setQForm((f) => ({
      ...f,
      clientIds: f.clientIds.includes(id) ? f.clientIds.filter((x) => x !== id) : [...f.clientIds, id],
    }))
  }

  const visibleClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase()
    return clientsForQuote.filter((c) => !q || (c.companyName || '').toLowerCase().includes(q))
  }, [clientsForQuote, clientSearch])

  const allVisibleSelected =
    visibleClients.length > 0 && visibleClients.every((c) => qForm.clientIds.includes(c._id))
  const someVisibleSelected = visibleClients.some((c) => qForm.clientIds.includes(c._id))

  function toggleSelectAllClients() {
    const ids = visibleClients.map((c) => c._id)
    setQForm((f) => ({
      ...f,
      clientIds: allVisibleSelected
        ? f.clientIds.filter((id) => !ids.includes(id))
        : [...new Set([...f.clientIds, ...ids])],
    }))
  }

  async function onQuoteSubmit(e: FormEvent) {
    e.preventDefault()
    if (!canEdit) return
    const finalPrice = toNumber(qForm.finalPrice)
    if (!qForm.productId) return toast('Select a product', 'error')
    if (!qForm.clientIds.length) return toast('Select at least one client', 'error')
    if (finalPrice == null) return toast('Final price is required', 'error')
    if (finalPrice < 0) return toast('Final price cannot be negative', 'error')

    const linkedOffer = qForm.offerId ? offers.find((o) => o._id === qForm.offerId) : undefined

    setQSaving(true)
    try {
      const res = await api<{ message?: string }>('/api/quotations', {
        method: 'POST',
        body: JSON.stringify({
          productId: qForm.productId,
          clientIds: qForm.clientIds,
          supplierProductId: (linkedOffer && idOf(linkedOffer.supplierProduct)) || undefined,
          offerId: qForm.offerId || undefined,
          finalPrice,
          hsCode: qForm.hsCode.trim() || undefined,
          importDuty: taxPayload(qForm.importDuty),
          incomeTax: taxPayload(qForm.incomeTax),
          salesTax: taxPayload(qForm.salesTax),
          notes: qForm.notes.trim() || undefined,
          sendEmail: canEmail && qForm.sendEmail,
        }),
      })
      toast(res?.message?.replace(/^✅\s*/, '') || 'Quotation(s) created', 'success')
      setQForm({ ...EMPTY_Q, sendEmail: canEmail })
      setClientSearch('')
      setQOpen(false)
      await loadAll()
    } catch (err) {
      toast(errorMessage(err, 'Failed to save quotation'), 'error')
    } finally {
      setQSaving(false)
    }
  }

  async function saveQuoteInline(id: string) {
    try {
      await api(`/api/quotations/${id}`, {
        method: 'PUT',
        body: JSON.stringify({
          finalPrice: parseFloat(qEditDraft.finalPrice) || 0,
          hsCode: qEditDraft.hsCode || undefined,
          importDuty: taxPayload(qEditDraft.importDuty.replace('%', '')),
          incomeTax: taxPayload(qEditDraft.incomeTax.replace('%', '')),
          salesTax: taxPayload(qEditDraft.salesTax.replace('%', '')),
          notes: qEditDraft.notes.trim(),
        }),
      })
      toast('Quotation updated', 'success')
      setQEditId(null)
      await loadAll()
    } catch (err) {
      toast(errorMessage(err, 'Failed to update quotation'), 'error')
    }
  }

  async function onQuoteDelete(q: QuotationRow) {
    if (!(await confirm({
      title: 'Delete quotation?',
      message: 'Are you sure you want to delete this quotation? This cannot be undone.',
      confirmLabel: 'Yes, Delete',
      tone: 'danger',
    }))) return
    try {
      await api(`/api/quotations/${q._id}`, { method: 'DELETE' })
      toast('Quotation deleted', 'success')
      await loadAll()
    } catch (err) {
      toast(errorMessage(err, 'Delete failed'), 'error')
    }
  }

  function openOfferCreate() {
    setOForm(EMPTY_O)
    setOfferLinkedSupplierIds([])
    setOOpen(true)
    setTab('offers')
    setQOpen(false)
  }

  function onOfferProductChange(productId: string) {
    if (!productId) {
      setOForm((f) => ({ ...f, productId: '', supplierId: '' }))
      setOfferLinkedSupplierIds([])
      return
    }
    setOForm((f) => ({ ...f, productId }))
    void applyOfferProductLinks(productId)
  }

  async function onOfferSubmit(e: FormEvent) {
    e.preventDefault()
    if (!canEdit) return
    if (!oForm.productId || !oForm.supplierId) return toast('Product and supplier are required', 'error')
    setOSaving(true)
    try {
      const res = await api<{ message?: string }>('/api/offers', {
        method: 'POST',
        body: JSON.stringify({
          productId: oForm.productId,
          supplierId: oForm.supplierId,
          notes: oForm.notes.trim() || undefined,
        }),
      })
      toast(res?.message?.replace(/^✅\s*/, '') || 'Offer request created', 'success')
      setOForm(EMPTY_O)
      setOOpen(false)
      await loadAll()
    } catch (err) {
      toast(errorMessage(err, 'Failed to save offer'), 'error')
    } finally {
      setOSaving(false)
    }
  }

  async function saveOfferInline(id: string) {
    try {
      await api(`/api/offers/${id}`, {
        method: 'PUT',
        body: JSON.stringify({
          notes: oEditDraft.notes,
          receivedPrice: oEditDraft.receivedPrice === '' ? '' : parseFloat(oEditDraft.receivedPrice),
        }),
      })
      toast('Offer updated', 'success')
      setOEditId(null)
      await loadAll()
    } catch (err) {
      toast(errorMessage(err, 'Failed to update offer'), 'error')
    }
  }

  async function onOfferDelete(o: OfferRow) {
    if (!(await confirm({
      title: 'Delete offer?',
      message: 'Are you sure you want to delete this offer? This cannot be undone.',
      confirmLabel: 'Yes, Delete',
      tone: 'danger',
    }))) return
    try {
      await api(`/api/offers/${o._id}`, { method: 'DELETE' })
      toast('Offer deleted', 'success')
      await loadAll()
    } catch (err) {
      toast(errorMessage(err, 'Delete failed'), 'error')
    }
  }

  async function addQuickSupplier() {
    const companyName = window.prompt('New supplier – Company name:')
    if (!companyName?.trim()) return
    const email = window.prompt('Contact email (optional):') || ''
    try {
      const data = await api<{ supplier?: Supplier; existingId?: string; error?: string }>(
        '/api/suppliers',
        {
          method: 'POST',
          body: JSON.stringify({
            companyName: companyName.trim(),
            contactPersons: JSON.stringify([{ name: '', email: email.trim() }]),
            skipDuplicateCheck: false,
          }),
        },
      )
      if (data.supplier) {
        setSuppliers((prev) => [...prev, data.supplier!])
        setOForm((f) => ({ ...f, supplierId: data.supplier!._id }))
        toast('Supplier added and selected.', 'success')
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const existingId = (err.data as { existingId?: string } | undefined)?.existingId
        toast('A supplier with this name already exists. Select it from the list.', 'error')
        if (existingId) setOForm((f) => ({ ...f, supplierId: existingId }))
        return
      }
      toast(errorMessage(err, 'Failed to add supplier'), 'error')
    }
  }

  async function onNewClientSubmit(e: FormEvent) {
    e.preventDefault()
    if (!ncForm.companyName.trim() || !ncForm.email.trim()) {
      return toast('Company name and email are required', 'error')
    }
    setNcSaving(true)
    const contactPersons = ncForm.contactPersons
      .split(/\n/)
      .map((s) => s.trim())
      .filter(Boolean)
    const payload = {
      companyName: ncForm.companyName.trim(),
      contactPersons: JSON.stringify(contactPersons),
      address: ncForm.address.trim(),
      postCode: ncForm.postCode.trim(),
      city: ncForm.city.trim(),
      province: ncForm.province.trim(),
      country: ncForm.country.trim(),
      tel: ncForm.tel.trim(),
      mobile: ncForm.mobile.trim(),
      email: ncForm.email.trim(),
      web: ncForm.web.trim(),
      wechat: ncForm.wechat.trim(),
      facebook: ncForm.facebook.trim(),
      whatsapp: ncForm.whatsapp.trim(),
      others: ncForm.others.trim(),
      skipDuplicateCheck: false,
    }
    try {
      const data = await api<{ client?: Client; existingId?: string }>('/api/clients', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
      if (data.client) {
        setClients((prev) => [...prev, data.client!])
        setQForm((f) => ({ ...f, clientIds: [...new Set([...f.clientIds, data.client!._id])] }))
        toast('Client added and selected.', 'success')
      }
      setNcOpen(false)
      setNcForm(EMPTY_NC)
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const existingId = (err.data as { existingId?: string } | undefined)?.existingId
        toast('A client with this company name already exists. Select it from the list.', 'error')
        if (existingId) {
          setQForm((f) => ({ ...f, clientIds: [...new Set([...f.clientIds, existingId])] }))
          if (!clients.some((c) => c._id === existingId)) {
            setClients((prev) => [...prev, { _id: existingId, companyName: payload.companyName } as Client])
          }
        }
        setNcOpen(false)
        return
      }
      toast(errorMessage(err, 'Failed to add client'), 'error')
    } finally {
      setNcSaving(false)
    }
  }

  const filteredQuotes = useMemo(
    () =>
      quotations.filter((q) =>
        includesText(
          [
            nameOf(q.product),
            nameOf(q.client),
            q.hsCode,
            q.duties,
            q.notes,
            nameOf(typeof q.offer === 'object' ? q.offer?.supplier : null),
          ],
          search,
        ),
      ),
    [quotations, search],
  )

  const filteredOffers = useMemo(
    () =>
      offers.filter((o) => includesText([nameOf(o.product), nameOf(o.supplier), o.notes], offerSearch)),
    [offers, offerSearch],
  )

  return (
    <>
      <header className="page-header">
        <div>
          <p className="page-eyebrow">Sales</p>
          <h1>Quotations &amp; Offers</h1>
        </div>
      </header>

      <div className="tabs">
        <button
          type="button"
          className={`tab tab-btn${tab === 'quotations' ? ' active' : ''}`}
          onClick={() => switchTab('quotations')}
        >
          Quotations
        </button>
        <button
          type="button"
          className={`tab tab-btn${tab === 'offers' ? ' active' : ''}`}
          onClick={() => switchTab('offers')}
        >
          Offers
        </button>
      </div>

      {/* QUOTATIONS SECTION */}
      <div id="quotationsSection" className={`section${tab === 'quotations' ? ' active' : ''}`}>
        <div className="products-toolbar list-toolbar">
          <div className="toolbar-row">
            <div className="toolbar-group toolbar-search">
              <label htmlFor="quotationSearch">Search</label>
              <input
                type="search"
                id="quotationSearch"
                placeholder="Product, client, HS code, duties…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            {canEdit ? (
              <div className="toolbar-actions">
                <button
                  type="button"
                  className="btn toolbar-cta"
                  id="toggleQuoteFormBtn"
                  onClick={() => {
                    if (qOpen) setQOpen(false)
                    else openQuoteCreate()
                  }}
                >
                  {qOpen ? 'Close form' : 'New quotation'}
                </button>
              </div>
            ) : null}
          </div>
        </div>

        <div
          className={`form-container${qOpen ? ' show' : ' is-collapsed'}`}
          id="quotationFormWrap"
        >
          <h2 style={{ marginBottom: 12 }}>Create Quotation</h2>
          <form id="quotationForm" onSubmit={onQuoteSubmit}>
            <div className="form-row quote-row-main">
              <div>
                <label>Product</label>
                <select
                  id="quotationProduct"
                  required
                  value={qForm.productId}
                  onChange={(e) => onProductChange(e.target.value)}
                >
                  <option value="">Select product</option>
                  {products.map((p) => (
                    <option key={p._id} value={p._id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="quotation-client-box">
                <label>Client(s) – select one or more</label>
                <small className="form-hint" style={{ display: 'block', marginBottom: 6 }}>
                  Linked clients for the product are listed first and selected automatically
                </small>
                <input
                  type="text"
                  id="quotationClientSearch"
                  className="quotation-client-search"
                  placeholder="Search clients…"
                  value={clientSearch}
                  onChange={(e) => setClientSearch(e.target.value)}
                />
                <div className="client-select-wrap" id="quotationClientWrap">
                  <div className="select-all-row">
                    <input
                      type="checkbox"
                      id="quotationSelectAllClients"
                      checked={allVisibleSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = someVisibleSelected && !allVisibleSelected
                      }}
                      onChange={toggleSelectAllClients}
                    />
                    <label htmlFor="quotationSelectAllClients">Select all clients</label>
                  </div>
                  <div id="quotationClientCheckboxes">
                    {clientsForQuote.map((c) => {
                      const linked = quoteLinkedClientSet.has(c._id)
                      const hidden =
                        clientSearch.trim() !== '' &&
                        !(c.companyName || '').toLowerCase().includes(clientSearch.trim().toLowerCase())
                      return (
                        <div
                          key={c._id}
                          className={`client-checkbox-item${hidden ? ' quotation-client-hidden' : ''}${linked ? ' is-linked' : ''}`}
                        >
                          <input
                            type="checkbox"
                            id={`client-cb-${c._id}`}
                            className="quotation-client-cb"
                            checked={qForm.clientIds.includes(c._id)}
                            onChange={() => toggleClient(c._id)}
                          />
                          <label htmlFor={`client-cb-${c._id}`}>
                            {c.companyName}
                            {linked ? <span className="form-hint"> · linked</span> : null}
                          </label>
                        </div>
                      )
                    })}
                  </div>
                </div>
                <div className="client-actions">
                  {canEdit ? (
                    <button
                      type="button"
                      className="action-btn"
                      id="addNewClientBtn"
                      title="Add new client (full details)"
                      onClick={() => {
                        setNcForm(EMPTY_NC)
                        setNcOpen(true)
                      }}
                    >
                      <IconPlus />
                      New client
                    </button>
                  ) : null}
                </div>
              </div>
              <div>
                <label>Link to Offer (optional)</label>
                <select
                  id="quotationOffer"
                  value={qForm.offerId}
                  onChange={(e) => onOfferChange(e.target.value)}
                >
                  <option value="">None</option>
                  {offersForProduct.map((o) => {
                    const linked = quoteLinkedSupplierSet.has(idOf(o.supplier))
                    return (
                      <option key={o._id} value={o._id}>
                        {linked ? '★ ' : ''}
                        {nameOf(o.supplier)} – {nameOf(o.product)} ({formatDate(o.createdAt)})
                      </option>
                    )
                  })}
                </select>
                <small style={{ color: '#888', display: 'block', marginTop: 4 }}>
                  Linked-supplier offers appear first when a product is selected
                </small>
              </div>
            </div>
            <div className="form-row quote-row-pricing">
              {TAX_FIELDS.map((t) => (
                <div key={t.key}>
                  <label htmlFor={`quotation-${t.key}`}>{t.label}</label>
                  <input
                    type="number"
                    id={`quotation-${t.key}`}
                    step="any"
                    min={0}
                    placeholder={qForm.productId ? 'Not set on product' : 'Select a product'}
                    value={qForm[t.key]}
                    onChange={(e) => setQForm({ ...qForm, [t.key]: e.target.value })}
                  />
                </div>
              ))}
              <div>
                <label htmlFor="quotationFinalPrice">Final price</label>
                <input
                  type="number"
                  id="quotationFinalPrice"
                  required
                  step="0.01"
                  value={qForm.finalPrice}
                  onChange={(e) => setQForm({ ...qForm, finalPrice: e.target.value })}
                />
              </div>
            </div>
            <small style={{ color: '#888', display: 'block', margin: '-4px 0 12px' }}>
              Duty and tax rates are pre-filled from the product record — adjust if needed for this quotation.
            </small>
            <div className="form-row quote-row-meta">
              <div>
                <label htmlFor="quotationHsCode">HS Code</label>
                <input
                  type="text"
                  id="quotationHsCode"
                  placeholder="Auto-filled from product if empty"
                  value={qForm.hsCode}
                  onChange={(e) => setQForm({ ...qForm, hsCode: e.target.value })}
                />
              </div>
              <div style={{ gridColumn: 'span 2' }}>
                <label htmlFor="quotationNotes">Notes</label>
                <textarea
                  id="quotationNotes"
                  rows={2}
                  placeholder="Optional notes for this quotation"
                  value={qForm.notes}
                  onChange={(e) => setQForm({ ...qForm, notes: e.target.value })}
                />
              </div>
            </div>
            {canEmail ? (
              <div className="email-check-row">
                <input
                  type="checkbox"
                  id="quotationSendEmail"
                  checked={qForm.sendEmail}
                  onChange={(e) => setQForm({ ...qForm, sendEmail: e.target.checked })}
                />
                <label htmlFor="quotationSendEmail">Email quotation to selected client(s)</label>
              </div>
            ) : null}
            <button type="submit" className="btn" id="sendQuotationBtn" disabled={qSaving || !canEdit}>
              {qSaving ? 'Saving…' : 'Save Quotation'}
            </button>
          </form>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th>Client</th>
                <th>Final price</th>
                <th>Import duty</th>
                <th>Income tax</th>
                <th>Sales tax</th>
                <th>HS Code</th>
                <th>Notes</th>
                <th>Linked offer</th>
                <th>Created At</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody id="quotationsTableBody">
              {loading ? (
                <tr>
                  <td colSpan={11}>Loading…</td>
                </tr>
              ) : filteredQuotes.length === 0 ? (
                <tr>
                  <td colSpan={11}>{quotations.length === 0 ? 'No quotations yet.' : 'No match.'}</td>
                </tr>
              ) : (
                filteredQuotes.map((q) => {
                  const editing = qEditId === q._id
                  const offer = typeof q.offer === 'object' ? q.offer : null
                  const fp = q.finalPrice ?? q.price
                  const editableCell = (field: keyof typeof qEditDraft, display: string) => (
                    <td
                      contentEditable={editing}
                      suppressContentEditableWarning
                      style={
                        editing
                          ? { backgroundColor: 'var(--bg-input)', color: 'var(--text-primary)' }
                          : undefined
                      }
                      onBlur={(e) =>
                        editing &&
                        setQEditDraft((d) => ({ ...d, [field]: e.currentTarget.textContent || '' }))
                      }
                    >
                      {editing ? qEditDraft[field] : display}
                    </td>
                  )
                  const pct = (v?: number | null) => (v != null ? `${v}%` : '')
                  return (
                    <tr key={q._id}>
                      <td>{nameOf(q.product)}</td>
                      <td>{nameOf(q.client)}</td>
                      {editableCell('finalPrice', fp != null ? String(fp) : '')}
                      {editableCell('importDuty', pct(q.importDuty))}
                      {editableCell('incomeTax', pct(q.incomeTax))}
                      {editableCell('salesTax', pct(q.salesTax))}
                      {editableCell('hsCode', q.hsCode || '')}
                      {editableCell('notes', q.notes || q.duties || '')}
                      <td>{offer ? nameOf(offer.supplier) || 'Offer' : ''}</td>
                      <td>{q.createdAt ? new Date(q.createdAt).toLocaleString() : ''}</td>
                      <td className="table-actions-cell">
                        {editing ? (
                          <button
                            type="button"
                            className="action-btn quotation-save"
                            onClick={() => void saveQuoteInline(q._id)}
                          >
                            Save
                          </button>
                        ) : (
                          <RowActionsMenu
                            items={[
                              {
                                label: 'PDF',
                                onClick: () => window.open(`/api/quotations/${q._id}/pdf`, '_blank'),
                              },
                              {
                                label: 'Edit',
                                hidden: !canEdit,
                                onClick: () => {
                                  setQEditId(q._id)
                                  setQEditDraft({
                                    finalPrice: fp != null ? String(fp) : '',
                                    hsCode: q.hsCode || '',
                                    importDuty: taxInput(q.importDuty),
                                    incomeTax: taxInput(q.incomeTax),
                                    salesTax: taxInput(q.salesTax),
                                    notes: q.notes || '',
                                  })
                                },
                              },
                              {
                                label: 'Delete',
                                danger: true,
                                hidden: !canDelete,
                                onClick: () => void onQuoteDelete(q),
                              },
                            ]}
                          />
                        )}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add new client modal */}
      {ncOpen ? (
        <div id="newClientModal" className="view-modal-overlay" style={{ display: 'flex' }}>
          <div className="view-modal-box">
            <div className="view-modal-header">
              <h3>Add new client</h3>
              <button
                type="button"
                className="btn"
                id="newClientModalClose"
                onClick={() => !ncSaving && setNcOpen(false)}
              >
                <IconClose />
                Close
              </button>
            </div>
            <form id="newClientForm" className="view-modal-body" onSubmit={onNewClientSubmit}>
              <label>Company name *</label>
              <input
                type="text"
                id="ncCompanyName"
                required
                value={ncForm.companyName}
                onChange={(e) => setNcForm({ ...ncForm, companyName: e.target.value })}
              />
              <label>Contact person(s) – one per line</label>
              <textarea
                id="ncContactPersons"
                style={{ minHeight: 50 }}
                value={ncForm.contactPersons}
                onChange={(e) => setNcForm({ ...ncForm, contactPersons: e.target.value })}
              />
              <label>Address</label>
              <input
                type="text"
                id="ncAddress"
                value={ncForm.address}
                onChange={(e) => setNcForm({ ...ncForm, address: e.target.value })}
              />
              <div className="form-row">
                <div>
                  <label>Post code</label>
                  <input
                    type="text"
                    id="ncPostCode"
                    value={ncForm.postCode}
                    onChange={(e) => setNcForm({ ...ncForm, postCode: e.target.value })}
                  />
                </div>
                <div>
                  <label>City</label>
                  <input
                    type="text"
                    id="ncCity"
                    value={ncForm.city}
                    onChange={(e) => setNcForm({ ...ncForm, city: e.target.value })}
                  />
                </div>
                <div>
                  <label>Province</label>
                  <input
                    type="text"
                    id="ncProvince"
                    value={ncForm.province}
                    onChange={(e) => setNcForm({ ...ncForm, province: e.target.value })}
                  />
                </div>
                <div>
                  <label>Country</label>
                  <CountryPicker
                    id="ncCountry"
                    value={ncForm.country}
                    onChange={(country) => setNcForm({ ...ncForm, country })}
                    onSelect={(country, dial) =>
                      setNcForm((f) => ({
                        ...f,
                        country,
                        tel: applyDialCode(f.tel, dial),
                        mobile: applyDialCode(f.mobile, dial),
                        whatsapp: f.whatsapp ? applyDialCode(f.whatsapp, dial) : f.whatsapp,
                      }))
                    }
                  />
                </div>
              </div>
              <label>Tel</label>
              <input
                type="text"
                id="ncTel"
                value={ncForm.tel}
                onChange={(e) => setNcForm({ ...ncForm, tel: e.target.value })}
              />
              <label>Mobile</label>
              <input
                type="text"
                id="ncMobile"
                value={ncForm.mobile}
                onChange={(e) => setNcForm({ ...ncForm, mobile: e.target.value })}
              />
              <label>Email *</label>
              <input
                type="email"
                id="ncEmail"
                required
                value={ncForm.email}
                onChange={(e) => setNcForm({ ...ncForm, email: e.target.value })}
              />
              <label>Web</label>
              <input
                type="text"
                id="ncWeb"
                value={ncForm.web}
                onChange={(e) => setNcForm({ ...ncForm, web: e.target.value })}
              />
              <label>WeChat / Facebook / Whatsapp / Others</label>
              <input
                type="text"
                id="ncWechat"
                placeholder="WeChat"
                value={ncForm.wechat}
                onChange={(e) => setNcForm({ ...ncForm, wechat: e.target.value })}
              />
              <input
                type="text"
                id="ncFacebook"
                placeholder="Facebook"
                value={ncForm.facebook}
                onChange={(e) => setNcForm({ ...ncForm, facebook: e.target.value })}
              />
              <input
                type="text"
                id="ncWhatsapp"
                placeholder="Whatsapp"
                value={ncForm.whatsapp}
                onChange={(e) => setNcForm({ ...ncForm, whatsapp: e.target.value })}
              />
              <textarea
                id="ncOthers"
                placeholder="Others"
                style={{ minHeight: 40 }}
                value={ncForm.others}
                onChange={(e) => setNcForm({ ...ncForm, others: e.target.value })}
              />
              <div className="view-modal-btn-group" style={{ marginTop: 12 }}>
                <button type="submit" className="btn" disabled={ncSaving}>
                  {ncSaving ? 'Saving…' : 'Add client & select'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* OFFERS SECTION */}
      <div id="offersSection" className={`section${tab === 'offers' ? ' active' : ''}`}>
        <div className="products-toolbar list-toolbar">
          <div className="toolbar-row">
            <div className="toolbar-group toolbar-search">
              <label htmlFor="offerSearch">Search</label>
              <input
                type="search"
                id="offerSearch"
                placeholder="Product, supplier, notes…"
                value={offerSearch}
                onChange={(e) => setOfferSearch(e.target.value)}
              />
            </div>
            {canEdit ? (
              <div className="toolbar-actions">
                <button
                  type="button"
                  className="btn toolbar-cta"
                  id="toggleOfferFormBtn"
                  onClick={() => {
                    if (oOpen) setOOpen(false)
                    else openOfferCreate()
                  }}
                >
                  {oOpen ? 'Close form' : 'New offer'}
                </button>
              </div>
            ) : null}
          </div>
        </div>

        <div className={`form-container${oOpen ? ' show' : ' is-collapsed'}`} id="offerFormWrap">
          <h2 style={{ marginBottom: 12 }}>Request Offer</h2>
          <form id="offerForm" onSubmit={onOfferSubmit}>
            <div className="form-row">
              <div>
                <label>Product</label>
                <select
                  id="offerProduct"
                  required
                  value={oForm.productId}
                  onChange={(e) => onOfferProductChange(e.target.value)}
                >
                  <option value="">Select product</option>
                  {products.map((p) => (
                    <option key={p._id} value={p._id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label>Supplier</label>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <select
                    id="offerSupplier"
                    required
                    style={{ flex: 1 }}
                    value={oForm.supplierId}
                    onChange={(e) => setOForm({ ...oForm, supplierId: e.target.value })}
                  >
                    <option value="">Select supplier</option>
                    {suppliersForOffer.map((s) => {
                      const linked = offerLinkedSupplierSet.has(s._id)
                      return (
                        <option key={s._id} value={s._id}>
                          {linked ? '★ ' : ''}
                          {s.companyName}
                          {linked ? ' (linked)' : ''}
                        </option>
                      )
                    })}
                  </select>
                  <button
                    type="button"
                    className="action-btn"
                    id="addNewSupplierBtn"
                    title="Add new supplier"
                    onClick={() => void addQuickSupplier()}
                  >
                    <IconPlus />
                    New
                  </button>
                </div>
                {oForm.productId ? (
                  <small className="form-hint" style={{ display: 'block', marginTop: 4 }}>
                    Linked suppliers appear first and are selected automatically
                  </small>
                ) : null}
              </div>
            </div>
            <div className="form-row" style={{ marginTop: 16 }}>
              <div>
                <label>Notes / Requirements</label>
                <textarea
                  id="offerNotes"
                  placeholder="Add any specific requirements or notes for this offer request"
                  value={oForm.notes}
                  onChange={(e) => setOForm({ ...oForm, notes: e.target.value })}
                />
              </div>
            </div>
            <button type="submit" className="btn" id="sendOfferBtn" disabled={oSaving || !canEdit}>
              {oSaving ? 'Saving…' : 'Request Offer'}
            </button>
          </form>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th>Supplier</th>
                <th>Notes</th>
                <th>Received price</th>
                <th>Created At</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody id="offersTableBody">
              {loading ? (
                <tr>
                  <td colSpan={6}>Loading…</td>
                </tr>
              ) : filteredOffers.length === 0 ? (
                <tr>
                  <td colSpan={6}>{offers.length === 0 ? 'No offers yet.' : 'No match.'}</td>
                </tr>
              ) : (
                filteredOffers.map((o) => {
                  const editing = oEditId === o._id
                  return (
                    <tr key={o._id}>
                      <td>{nameOf(o.product)}</td>
                      <td>{nameOf(o.supplier)}</td>
                      <td
                        contentEditable={editing}
                        suppressContentEditableWarning
                        style={
                          editing
                            ? { backgroundColor: 'var(--bg-input)', color: 'var(--text-primary)' }
                            : undefined
                        }
                        onBlur={(e) =>
                          editing &&
                          setOEditDraft((d) => ({ ...d, notes: e.currentTarget.textContent || '' }))
                        }
                      >
                        {editing ? oEditDraft.notes : o.notes || ''}
                      </td>
                      <td
                        contentEditable={editing}
                        suppressContentEditableWarning
                        style={
                          editing
                            ? { backgroundColor: 'var(--bg-input)', color: 'var(--text-primary)' }
                            : undefined
                        }
                        onBlur={(e) =>
                          editing &&
                          setOEditDraft((d) => ({
                            ...d,
                            receivedPrice: e.currentTarget.textContent || '',
                          }))
                        }
                      >
                        {editing
                          ? oEditDraft.receivedPrice
                          : o.receivedPrice != null
                            ? String(o.receivedPrice)
                            : ''}
                      </td>
                      <td>{o.createdAt ? new Date(o.createdAt).toLocaleString() : ''}</td>
                      <td className="table-actions-cell">
                        {editing ? (
                          <button
                            type="button"
                            className="action-btn offer-save"
                            onClick={() => void saveOfferInline(o._id)}
                          >
                            Save
                          </button>
                        ) : (
                          <RowActionsMenu
                            items={[
                              {
                                label: 'Edit',
                                hidden: !canEdit,
                                onClick: () => {
                                  setOEditId(o._id)
                                  setOEditDraft({
                                    notes: o.notes || '',
                                    receivedPrice:
                                      o.receivedPrice != null ? String(o.receivedPrice) : '',
                                  })
                                },
                              },
                              {
                                label: 'Delete',
                                danger: true,
                                hidden: !canDelete,
                                onClick: () => void onOfferDelete(o),
                              },
                            ]}
                          />
                        )}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  )
}
