import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { api, apiForm, ApiError } from '@/api/client'
import { ContactsEditor, emptyContact } from '@/components/ContactsEditor'
import { CountryPicker } from '@/components/CountryPicker'
import { Modal } from '@/components/ui/Modal'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { cleanContacts, errorMessage, unwrapList } from '@/lib/entity'
import type { Broker, Client, ContactPerson, Product, Supplier } from '@/types'

export type QuickCreateType = 'client' | 'supplier' | 'product' | 'broker'

export type QuickCreatedEntity = Client | Supplier | Product | Broker

type ClientFields = {
  companyName: string
  country: string
  address: string
  postCode: string
  city: string
  province: string
  tel: string
  mobile: string
  email: string
  web: string
  wechat: string
  facebook: string
  whatsapp: string
  others: string
  notes: string
  ntnNumber: string
  contacts: ContactPerson[]
}

type SupplierFields = {
  companyName: string
  country: string
  address: string
  postCode: string
  city: string
  province: string
  web: string
  notes: string
  contacts: ContactPerson[]
}

type ProductFields = {
  name: string
  hsCode: string
  packing: string
  productNote: string
  importDuty: string
  incomeTax: string
  salesTax: string
  categories: string[]
}

type BrokerFields = {
  name: string
  companyName: string
  contactPerson: string
  phone: string
  email: string
  address: string
  notes: string
}

const EMPTY_CLIENT: ClientFields = {
  companyName: '',
  country: '',
  address: '',
  postCode: '',
  city: '',
  province: '',
  tel: '',
  mobile: '',
  email: '',
  web: '',
  wechat: '',
  facebook: '',
  whatsapp: '',
  others: '',
  notes: '',
  ntnNumber: '',
  contacts: [emptyContact()],
}

const EMPTY_SUPPLIER: SupplierFields = {
  companyName: '',
  country: '',
  address: '',
  postCode: '',
  city: '',
  province: '',
  web: '',
  notes: '',
  contacts: [emptyContact()],
}

const EMPTY_PRODUCT: ProductFields = {
  name: '',
  hsCode: '',
  packing: '',
  productNote: '',
  importDuty: '0',
  incomeTax: '0',
  salesTax: '0',
  categories: [],
}

const EMPTY_BROKER: BrokerFields = {
  name: '',
  companyName: '',
  contactPerson: '',
  phone: '',
  email: '',
  address: '',
  notes: '',
}

const TITLES: Record<QuickCreateType, string> = {
  client: 'Add client',
  supplier: 'Add supplier',
  product: 'Add product',
  broker: 'Add broker',
}

function unwrapCreated(type: QuickCreateType, data: unknown): QuickCreatedEntity | null {
  if (!data || typeof data !== 'object') return null
  const obj = data as Record<string, unknown>
  const wrapKey = type === 'client' ? 'client' : type === 'supplier' ? 'supplier' : type === 'product' ? 'product' : 'broker'
  const inner = obj[wrapKey]
  const candidate = inner && typeof inner === 'object' ? inner : obj
  return (candidate as { _id?: string })._id ? (candidate as QuickCreatedEntity) : null
}

/** Display label for any quick-created entity (handy for SearchableSelect options). */
export function quickEntityLabel(type: QuickCreateType, entity: QuickCreatedEntity): string {
  const e = entity as Record<string, unknown>
  const key = type === 'product' || type === 'broker' ? 'name' : 'companyName'
  const v = e[key]
  return typeof v === 'string' && v.trim() ? v : entity._id
}

function todayDialFill(contacts: ContactPerson[], dial: string): ContactPerson[] {
  if (!dial) return contacts
  return contacts.map((c, i) => {
    if (i !== 0) return c
    const next = { ...c }
    if (!next.tel) next.tel = dial
    if (!next.mobile) next.mobile = dial
    return next
  })
}

export function QuickCreateModal({
  type,
  onClose,
  onCreated,
  initialName = '',
}: {
  type: QuickCreateType
  onClose: () => void
  onCreated: (entity: QuickCreatedEntity) => void
  /** Optional prefill for the primary name field. */
  initialName?: string
}) {
  const { toast } = useToast()
  const { confirm } = useConfirm()
  const [saving, setSaving] = useState(false)

  const [client, setClient] = useState<ClientFields>(() =>
    initialName ? { ...EMPTY_CLIENT, companyName: initialName } : { ...EMPTY_CLIENT, contacts: [emptyContact()] },
  )
  const [ntnFile, setNtnFile] = useState<File | null>(null)

  const [supplier, setSupplier] = useState<SupplierFields>(() =>
    initialName ? { ...EMPTY_SUPPLIER, companyName: initialName } : { ...EMPTY_SUPPLIER, contacts: [emptyContact()] },
  )
  const [specsFile, setSpecsFile] = useState<File | null>(null)

  const [product, setProduct] = useState<ProductFields>(() =>
    initialName ? { ...EMPTY_PRODUCT, name: initialName } : { ...EMPTY_PRODUCT },
  )
  const [allCategories, setAllCategories] = useState<string[]>([])
  const [newCategory, setNewCategory] = useState('')
  const [hsCodes, setHsCodes] = useState<string[]>([])
  const [productDocs, setProductDocs] = useState<File[]>([])

  const [broker, setBroker] = useState<BrokerFields>(() =>
    initialName ? { ...EMPTY_BROKER, name: initialName } : { ...EMPTY_BROKER },
  )

  useEffect(() => {
    if (type !== 'product') return
    let cancelled = false
    ;(async () => {
      try {
        const [cats, hs] = await Promise.all([
          api<string[]>('/api/product-categories').catch(() => [] as string[]),
          api<string[]>('/api/products/hs-codes/list').catch(() => [] as string[]),
        ])
        if (!cancelled) {
          setAllCategories(Array.isArray(cats) ? cats : [])
          setHsCodes(Array.isArray(hs) ? hs : [])
        }
      } catch {
        /* ignore */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [type])

  const categoryOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const c of [...allCategories, ...product.categories]) {
      const key = c.trim().toLowerCase()
      if (key && !map.has(key)) map.set(key, c.trim())
    }
    return [...map.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
  }, [allCategories, product.categories])

  function toggleCategory(name: string) {
    setProduct((f) => {
      const has = f.categories.some((c) => c.toLowerCase() === name.toLowerCase())
      return {
        ...f,
        categories: has
          ? f.categories.filter((c) => c.toLowerCase() !== name.toLowerCase())
          : [...f.categories, name],
      }
    })
  }

  function addCategory() {
    const name = newCategory.trim()
    if (!name) return
    setAllCategories((prev) => (prev.some((c) => c.toLowerCase() === name.toLowerCase()) ? prev : [...prev, name]))
    setProduct((f) =>
      f.categories.some((c) => c.toLowerCase() === name.toLowerCase())
        ? f
        : { ...f, categories: [...f.categories, name] },
    )
    setNewCategory('')
  }

  function buildClientFd(skipDuplicateCheck: boolean) {
    const fd = new FormData()
    fd.append('companyName', client.companyName.trim())
    fd.append('country', client.country.trim())
    fd.append('address', client.address.trim())
    fd.append('postCode', client.postCode.trim())
    fd.append('city', client.city.trim())
    fd.append('province', client.province.trim())
    fd.append('tel', client.tel.trim())
    fd.append('mobile', client.mobile.trim())
    fd.append('email', client.email.trim())
    fd.append('web', client.web.trim())
    fd.append('wechat', client.wechat.trim())
    fd.append('facebook', client.facebook.trim())
    fd.append('whatsapp', client.whatsapp.trim())
    fd.append('others', client.others.trim())
    fd.append('notes', client.notes.trim())
    fd.append('ntnNumber', client.ntnNumber.trim())
    fd.append('contactPersons', JSON.stringify(cleanContacts(client.contacts)))
    if (ntnFile) fd.append('ntnFile', ntnFile)
    if (skipDuplicateCheck) fd.append('skipDuplicateCheck', 'true')
    return fd
  }

  function buildSupplierFd(skipDuplicateCheck: boolean) {
    const fd = new FormData()
    fd.append('companyName', supplier.companyName.trim())
    fd.append('country', supplier.country.trim())
    fd.append('address', supplier.address.trim())
    fd.append('postCode', supplier.postCode.trim())
    fd.append('city', supplier.city.trim())
    fd.append('province', supplier.province.trim())
    fd.append('web', supplier.web.trim())
    fd.append('notes', supplier.notes.trim())
    fd.append('contactPersons', JSON.stringify(cleanContacts(supplier.contacts)))
    if (specsFile) fd.append('productSpecsFile', specsFile)
    if (skipDuplicateCheck) fd.append('skipDuplicateCheck', 'true')
    return fd
  }

  function buildProductFd(skipDuplicateCheck: boolean) {
    const fd = new FormData()
    fd.append('name', product.name.trim())
    fd.append('categories', JSON.stringify(product.categories))
    fd.append('hsCode', product.hsCode.trim())
    fd.append('packing', product.packing.trim())
    fd.append('productNote', product.productNote.trim())
    fd.append('importDuty', product.importDuty || '0')
    fd.append('incomeTax', product.incomeTax || '0')
    fd.append('salesTax', product.salesTax || '0')
    for (const file of productDocs) fd.append('otherDocuments', file)
    if (skipDuplicateCheck) fd.append('skipDuplicateCheck', 'true')
    return fd
  }

  function buildBrokerFd() {
    const fd = new FormData()
    fd.append('name', broker.name.trim())
    fd.append('companyName', broker.companyName.trim())
    fd.append('contactPerson', broker.contactPerson.trim())
    fd.append('phone', broker.phone.trim())
    fd.append('email', broker.email.trim())
    fd.append('address', broker.address.trim())
    fd.append('notes', broker.notes.trim())
    return fd
  }

  async function postWithDupRetry(endpoint: string, build: (skip: boolean) => FormData) {
    try {
      return await apiForm<unknown>(endpoint, build(false), 'POST')
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const createAnyway = await confirm({
          title: 'Duplicate found?',
          message: err.message,
          confirmLabel: 'Create anyway',
          tone: 'primary',
        })
        if (!createAnyway) throw err
        return await apiForm<unknown>(endpoint, build(true), 'POST')
      }
      throw err
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    e.stopPropagation()
    if (saving) return

    if (type === 'client' && !client.companyName.trim()) {
      toast('Company name is required', 'error')
      return
    }
    if (type === 'supplier' && !supplier.companyName.trim()) {
      toast('Company name is required', 'error')
      return
    }
    if (type === 'product') {
      if (!product.name.trim()) {
        toast('Product name is required', 'error')
        return
      }
      if (!product.categories.length) {
        toast('Select at least one category', 'error')
        return
      }
      if (!product.hsCode.trim() || !product.packing.trim()) {
        toast('HS code and packing are required', 'error')
        return
      }
    }
    if (type === 'broker' && !broker.name.trim()) {
      toast('Broker name is required', 'error')
      return
    }

    setSaving(true)
    try {
      let data: unknown
      if (type === 'client') data = await postWithDupRetry('/api/clients', buildClientFd)
      else if (type === 'supplier') data = await postWithDupRetry('/api/suppliers', buildSupplierFd)
      else if (type === 'product') data = await postWithDupRetry('/api/products', buildProductFd)
      else data = await apiForm<unknown>('/api/brokers', buildBrokerFd(), 'POST')

      let entity = unwrapCreated(type, data)
      if (!entity) {
        const endpoint =
          type === 'client'
            ? '/api/clients'
            : type === 'supplier'
              ? '/api/suppliers'
              : type === 'product'
                ? '/api/products'
                : '/api/brokers'
        const list = await api<unknown>(endpoint)
        const arr = unwrapList<Record<string, unknown>>(list)
        const nameKey = type === 'product' || type === 'broker' ? 'name' : 'companyName'
        const wanted = (
          type === 'client'
            ? client.companyName
            : type === 'supplier'
              ? supplier.companyName
              : type === 'product'
                ? product.name
                : broker.name
        )
          .trim()
          .toLowerCase()
        entity =
          (arr.find((x) => String(x[nameKey] || '').trim().toLowerCase() === wanted) as QuickCreatedEntity | undefined) ??
          null
      }
      if (!entity) throw new Error('Created, but could not read the new record')
      toast(`${type[0].toUpperCase()}${type.slice(1)} created`, 'success')
      onCreated(entity)
      onClose()
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        /* user cancelled duplicate confirm */
      } else {
        toast(errorMessage(err, `Failed to create ${type}`), 'error')
      }
    } finally {
      setSaving(false)
    }
  }

  const formId = `quickCreate-${type}`

  return (
    <Modal
      large
      title={TITLES[type]}
      onClose={() => !saving && onClose()}
      footer={
        <>
          <button type="button" className="btn btn-secondary" disabled={saving} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={formId} className="btn" disabled={saving}>
            {saving ? 'Saving…' : 'Create'}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate>
        {type === 'client' ? (
          <>
            <div className="form-grid">
              <div className="field">
                <label htmlFor={`${formId}-company`}>Company Name</label>
                <input
                  id={`${formId}-company`}
                  autoFocus
                  required
                  value={client.companyName}
                  onChange={(e) => setClient({ ...client, companyName: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor={`${formId}-country`}>Country</label>
                <CountryPicker
                  id={`${formId}-country`}
                  name="country"
                  value={client.country}
                  onChange={(country) => setClient({ ...client, country })}
                  onSelect={(country, dial) =>
                    setClient((c) => ({
                      ...c,
                      country,
                      contacts: todayDialFill(c.contacts, dial),
                    }))
                  }
                />
              </div>
            </div>
            <p className="form-hint">Selecting a country fills the phone dial code automatically.</p>

            <div className="form-section">
              <div className="form-section-title">Contact person(s)</div>
              <ContactsEditor
                value={client.contacts}
                onChange={(contacts) => setClient({ ...client, contacts })}
                disabled={saving}
              />
            </div>

            <div className="form-section">
              <div className="form-section-title">Address &amp; details</div>
              <div className="form-grid">
                <div className="field span-2">
                  <label htmlFor={`${formId}-address`}>Address</label>
                  <textarea
                    id={`${formId}-address`}
                    rows={2}
                    value={client.address}
                    onChange={(e) => setClient({ ...client, address: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`${formId}-post`}>Post Code</label>
                  <input
                    id={`${formId}-post`}
                    value={client.postCode}
                    onChange={(e) => setClient({ ...client, postCode: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`${formId}-city`}>City</label>
                  <input
                    id={`${formId}-city`}
                    value={client.city}
                    onChange={(e) => setClient({ ...client, city: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`${formId}-province`}>Province</label>
                  <input
                    id={`${formId}-province`}
                    value={client.province}
                    onChange={(e) => setClient({ ...client, province: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`${formId}-tel`}>Tel</label>
                  <input
                    id={`${formId}-tel`}
                    value={client.tel}
                    onChange={(e) => setClient({ ...client, tel: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`${formId}-mobile`}>Mobile</label>
                  <input
                    id={`${formId}-mobile`}
                    value={client.mobile}
                    onChange={(e) => setClient({ ...client, mobile: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`${formId}-web`}>Web</label>
                  <input
                    id={`${formId}-web`}
                    value={client.web}
                    onChange={(e) => setClient({ ...client, web: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`${formId}-wechat`}>WeChat</label>
                  <input
                    id={`${formId}-wechat`}
                    value={client.wechat}
                    onChange={(e) => setClient({ ...client, wechat: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`${formId}-facebook`}>Facebook</label>
                  <input
                    id={`${formId}-facebook`}
                    value={client.facebook}
                    onChange={(e) => setClient({ ...client, facebook: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`${formId}-whatsapp`}>WhatsApp</label>
                  <input
                    id={`${formId}-whatsapp`}
                    value={client.whatsapp}
                    onChange={(e) => setClient({ ...client, whatsapp: e.target.value })}
                  />
                </div>
                <div className="field span-2">
                  <label htmlFor={`${formId}-others`}>Other social</label>
                  <textarea
                    id={`${formId}-others`}
                    rows={2}
                    value={client.others}
                    onChange={(e) => setClient({ ...client, others: e.target.value })}
                  />
                </div>
                <div className="field span-2">
                  <label htmlFor={`${formId}-notes`}>Notes</label>
                  <textarea
                    id={`${formId}-notes`}
                    rows={2}
                    value={client.notes}
                    onChange={(e) => setClient({ ...client, notes: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`${formId}-ntn`}>NTN #</label>
                  <input
                    id={`${formId}-ntn`}
                    value={client.ntnNumber}
                    onChange={(e) => setClient({ ...client, ntnNumber: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`${formId}-ntnfile`}>NTN file</label>
                  <input
                    id={`${formId}-ntnfile`}
                    type="file"
                    onChange={(e) => setNtnFile(e.target.files?.[0] || null)}
                  />
                  <small className="form-hint">Saved as ClientName-NTN</small>
                </div>
              </div>
            </div>
          </>
        ) : null}

        {type === 'supplier' ? (
          <>
            <div className="form-grid">
              <div className="field">
                <label htmlFor={`${formId}-company`}>Company Name</label>
                <input
                  id={`${formId}-company`}
                  autoFocus
                  required
                  value={supplier.companyName}
                  onChange={(e) => setSupplier({ ...supplier, companyName: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor={`${formId}-country`}>Country</label>
                <CountryPicker
                  id={`${formId}-country`}
                  name="country"
                  value={supplier.country}
                  onChange={(country) => setSupplier({ ...supplier, country })}
                  onSelect={(country, dial) =>
                    setSupplier((s) => ({
                      ...s,
                      country,
                      contacts: todayDialFill(s.contacts, dial),
                    }))
                  }
                />
              </div>
            </div>
            <p className="form-hint">Selecting a country fills the phone dial code automatically.</p>

            <div className="form-section">
              <div className="form-section-title">Contact person(s)</div>
              <ContactsEditor
                value={supplier.contacts}
                onChange={(contacts) => setSupplier({ ...supplier, contacts })}
                disabled={saving}
              />
            </div>

            <div className="form-section">
              <div className="form-section-title">Address &amp; details</div>
              <div className="form-grid">
                <div className="field span-2">
                  <label htmlFor={`${formId}-address`}>Address</label>
                  <textarea
                    id={`${formId}-address`}
                    rows={2}
                    value={supplier.address}
                    onChange={(e) => setSupplier({ ...supplier, address: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`${formId}-post`}>Post Code</label>
                  <input
                    id={`${formId}-post`}
                    value={supplier.postCode}
                    onChange={(e) => setSupplier({ ...supplier, postCode: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`${formId}-city`}>City</label>
                  <input
                    id={`${formId}-city`}
                    value={supplier.city}
                    onChange={(e) => setSupplier({ ...supplier, city: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`${formId}-province`}>Province</label>
                  <input
                    id={`${formId}-province`}
                    value={supplier.province}
                    onChange={(e) => setSupplier({ ...supplier, province: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`${formId}-web`}>Web</label>
                  <input
                    id={`${formId}-web`}
                    value={supplier.web}
                    onChange={(e) => setSupplier({ ...supplier, web: e.target.value })}
                  />
                </div>
                <div className="field span-2">
                  <label htmlFor={`${formId}-notes`}>Notes</label>
                  <textarea
                    id={`${formId}-notes`}
                    rows={2}
                    value={supplier.notes}
                    onChange={(e) => setSupplier({ ...supplier, notes: e.target.value })}
                  />
                </div>
                <div className="field span-2">
                  <label htmlFor={`${formId}-specs`}>Visiting card</label>
                  <input
                    id={`${formId}-specs`}
                    type="file"
                    accept="image/*,.pdf"
                    onChange={(e) => setSpecsFile(e.target.files?.[0] || null)}
                  />
                  <small className="form-hint">Saved as SupplierName-VisitingCard</small>
                </div>
              </div>
            </div>
          </>
        ) : null}

        {type === 'product' ? (
          <>
            <div className="form-section" style={{ borderTop: 'none', paddingTop: 0, marginTop: 0 }}>
              <div className="form-section-title">
                Categories <span className="form-hint">(select any number)</span>
              </div>
              <div className="category-checkboxes">
                {categoryOptions.length === 0 ? (
                  <span className="form-hint">No categories yet — add one below.</span>
                ) : (
                  categoryOptions.map((c) => (
                    <label key={c}>
                      <input
                        type="checkbox"
                        checked={product.categories.some((x) => x.toLowerCase() === c.toLowerCase())}
                        onChange={() => toggleCategory(c)}
                      />
                      {c}
                    </label>
                  ))
                )}
              </div>
              <div className="category-new-row">
                <input
                  type="text"
                  placeholder="New category name"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      addCategory()
                    }
                  }}
                />
                <button type="button" className="action-btn" onClick={addCategory}>
                  Add to list
                </button>
              </div>
            </div>

            <div className="form-section">
              <div className="form-section-title">Details</div>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor={`${formId}-hs`}>HS Code</label>
                  <input
                    id={`${formId}-hs`}
                    list={`${formId}-hsList`}
                    required
                    value={product.hsCode}
                    onChange={(e) => setProduct({ ...product, hsCode: e.target.value })}
                  />
                  <datalist id={`${formId}-hsList`}>
                    {hsCodes.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>
                <div className="field">
                  <label htmlFor={`${formId}-name`}>Product Name</label>
                  <input
                    id={`${formId}-name`}
                    autoFocus
                    required
                    value={product.name}
                    onChange={(e) => setProduct({ ...product, name: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`${formId}-packing`}>Packing</label>
                  <input
                    id={`${formId}-packing`}
                    required
                    value={product.packing}
                    onChange={(e) => setProduct({ ...product, packing: e.target.value })}
                  />
                </div>
                <div className="field span-2">
                  <label htmlFor={`${formId}-note`}>Product note</label>
                  <textarea
                    id={`${formId}-note`}
                    rows={2}
                    value={product.productNote}
                    onChange={(e) => setProduct({ ...product, productNote: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`${formId}-duty`}>Import Duty (%)</label>
                  <input
                    id={`${formId}-duty`}
                    type="number"
                    step="0.01"
                    required
                    value={product.importDuty}
                    onChange={(e) => setProduct({ ...product, importDuty: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`${formId}-income`}>Income Tax (%)</label>
                  <input
                    id={`${formId}-income`}
                    type="number"
                    step="0.01"
                    required
                    value={product.incomeTax}
                    onChange={(e) => setProduct({ ...product, incomeTax: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`${formId}-sales`}>Sales Tax (%)</label>
                  <input
                    id={`${formId}-sales`}
                    type="number"
                    step="0.01"
                    required
                    value={product.salesTax}
                    onChange={(e) => setProduct({ ...product, salesTax: e.target.value })}
                  />
                </div>
                <div className="field span-2">
                  <label htmlFor={`${formId}-docs`}>Other documents</label>
                  <input
                    id={`${formId}-docs`}
                    type="file"
                    multiple
                    accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg"
                    onChange={(e) => {
                      const files = Array.from(e.target.files || [])
                      if (files.length) setProductDocs((prev) => [...prev, ...files])
                      e.target.value = ''
                    }}
                  />
                  {productDocs.length ? (
                    <ul className="pending-files-list">
                      {productDocs.map((f, i) => (
                        <li key={`${f.name}-${i}`}>
                          <span>{f.name}</span>
                          <button
                            type="button"
                            className="action-btn delete-btn"
                            onClick={() => setProductDocs((prev) => prev.filter((_, idx) => idx !== i))}
                          >
                            Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <small className="form-hint">
                      Optional general files (saved as ProductName-Other-N). Supplier-specific specs are added when
                      linking a supplier.
                    </small>
                  )}
                </div>
              </div>
            </div>
          </>
        ) : null}

        {type === 'broker' ? (
          <div className="form-grid">
            <div className="field">
              <label htmlFor={`${formId}-name`}>Broker name</label>
              <input
                id={`${formId}-name`}
                autoFocus
                required
                value={broker.name}
                onChange={(e) => setBroker({ ...broker, name: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor={`${formId}-company`}>Company name</label>
              <input
                id={`${formId}-company`}
                value={broker.companyName}
                onChange={(e) => setBroker({ ...broker, companyName: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor={`${formId}-contact`}>Contact person</label>
              <input
                id={`${formId}-contact`}
                value={broker.contactPerson}
                onChange={(e) => setBroker({ ...broker, contactPerson: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor={`${formId}-phone`}>Phone</label>
              <input
                id={`${formId}-phone`}
                value={broker.phone}
                onChange={(e) => setBroker({ ...broker, phone: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor={`${formId}-email`}>Email</label>
              <input
                id={`${formId}-email`}
                type="email"
                value={broker.email}
                onChange={(e) => setBroker({ ...broker, email: e.target.value })}
              />
            </div>
            <div className="field span-2">
              <label htmlFor={`${formId}-address`}>Address</label>
              <textarea
                id={`${formId}-address`}
                rows={2}
                value={broker.address}
                onChange={(e) => setBroker({ ...broker, address: e.target.value })}
              />
            </div>
            <div className="field span-2">
              <label htmlFor={`${formId}-notes`}>Notes</label>
              <textarea
                id={`${formId}-notes`}
                rows={2}
                value={broker.notes}
                onChange={(e) => setBroker({ ...broker, notes: e.target.value })}
              />
            </div>
          </div>
        ) : null}
      </form>
    </Modal>
  )
}

export default QuickCreateModal
