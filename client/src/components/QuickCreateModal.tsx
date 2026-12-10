import { useState, type FormEvent } from 'react'
import { api, apiForm, ApiError } from '@/api/client'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/context/ToastContext'
import { errorMessage } from '@/lib/entity'
import type { Broker, Client, Product, Supplier } from '@/types'

export type QuickCreateType = 'client' | 'supplier' | 'product' | 'broker'

export type QuickCreatedEntity = Client | Supplier | Product | Broker

type Fields = Record<string, string>

type FieldDef = {
  key: string
  label: string
  required?: boolean
  placeholder?: string
  type?: 'text' | 'email'
}

const CONFIG: Record<
  QuickCreateType,
  {
    title: string
    endpoint: string
    /** Key the API wraps the created record in (falls back to the body itself). */
    wrapKey: string
    nameKey: string
    fields: FieldDef[]
  }
> = {
  client: {
    title: 'Quick add client',
    endpoint: '/api/clients',
    wrapKey: 'client',
    nameKey: 'companyName',
    fields: [
      { key: 'companyName', label: 'Company name', required: true },
      { key: 'country', label: 'Country' },
      { key: 'email', label: 'Email', type: 'email' },
      { key: 'tel', label: 'Telephone' },
    ],
  },
  supplier: {
    title: 'Quick add supplier',
    endpoint: '/api/suppliers',
    wrapKey: 'supplier',
    nameKey: 'companyName',
    fields: [
      { key: 'companyName', label: 'Company name', required: true },
      { key: 'country', label: 'Country' },
      { key: 'contactName', label: 'Contact name' },
      { key: 'contactEmail', label: 'Contact email', type: 'email' },
    ],
  },
  product: {
    title: 'Quick add product',
    endpoint: '/api/products',
    wrapKey: 'product',
    nameKey: 'name',
    fields: [
      { key: 'name', label: 'Product name', required: true },
      { key: 'hsCode', label: 'HS code' },
      { key: 'packing', label: 'Packing' },
    ],
  },
  broker: {
    title: 'Quick add broker',
    endpoint: '/api/brokers',
    wrapKey: 'broker',
    nameKey: 'name',
    fields: [
      { key: 'name', label: 'Broker name', required: true },
      { key: 'companyName', label: 'Company name' },
      { key: 'phone', label: 'Phone' },
      { key: 'email', label: 'Email', type: 'email' },
    ],
  },
}

function buildFormData(type: QuickCreateType, values: Fields, skipDuplicateCheck: boolean) {
  const fd = new FormData()
  for (const f of CONFIG[type].fields) {
    const v = (values[f.key] || '').trim()
    if (type === 'supplier' && (f.key === 'contactName' || f.key === 'contactEmail')) continue
    fd.append(f.key, v)
  }
  if (type === 'supplier') {
    const name = (values.contactName || '').trim()
    const email = (values.contactEmail || '').trim()
    fd.append('contactPersons', JSON.stringify(name || email ? [{ name, email }] : []))
  }
  if (skipDuplicateCheck && type !== 'broker') fd.append('skipDuplicateCheck', 'true')
  return fd
}

function unwrapCreated(type: QuickCreateType, data: unknown): QuickCreatedEntity | null {
  if (!data || typeof data !== 'object') return null
  const obj = data as Record<string, unknown>
  const inner = obj[CONFIG[type].wrapKey]
  const candidate = inner && typeof inner === 'object' ? inner : obj
  return (candidate as { _id?: string })._id ? (candidate as QuickCreatedEntity) : null
}

/** Display label for any quick-created entity (handy for SearchableSelect options). */
export function quickEntityLabel(type: QuickCreateType, entity: QuickCreatedEntity): string {
  const e = entity as Record<string, unknown>
  const v = e[CONFIG[type].nameKey]
  return typeof v === 'string' && v.trim() ? v : entity._id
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
  const cfg = CONFIG[type]
  const [values, setValues] = useState<Fields>(() => (initialName ? { [cfg.nameKey]: initialName } : {}))
  const [saving, setSaving] = useState(false)

  const set = (key: string) => (e: { target: { value: string } }) =>
    setValues((v) => ({ ...v, [key]: e.target.value }))

  async function submit(e: FormEvent) {
    e.preventDefault()
    // React bubbles submit through the portal to any enclosing parent <form>.
    e.stopPropagation()
    if (saving) return
    const missing = cfg.fields.find((f) => f.required && !(values[f.key] || '').trim())
    if (missing) {
      toast(`${missing.label} is required`, 'error')
      return
    }
    setSaving(true)
    try {
      let data: unknown
      try {
        data = await apiForm<unknown>(cfg.endpoint, buildFormData(type, values, false), 'POST')
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          if (!window.confirm(`${err.message}. Create it anyway?`)) {
            setSaving(false)
            return
          }
          data = await apiForm<unknown>(cfg.endpoint, buildFormData(type, values, true), 'POST')
        } else {
          throw err
        }
      }
      let entity = unwrapCreated(type, data)
      if (!entity) {
        // Unexpected shape — refetch the list and find by name as a last resort.
        const list = await api<unknown>(cfg.endpoint)
        const arr = Array.isArray(list)
          ? list
          : Array.isArray((list as { items?: unknown[] })?.items)
            ? (list as { items: unknown[] }).items
            : []
        const wanted = (values[cfg.nameKey] || '').trim().toLowerCase()
        entity =
          (arr as Record<string, unknown>[]).find(
            (x) => String(x[cfg.nameKey] || '').trim().toLowerCase() === wanted,
          ) as QuickCreatedEntity | undefined ?? null
      }
      if (!entity) throw new Error('Created, but could not read the new record')
      toast(`${type[0].toUpperCase()}${type.slice(1)} created`, 'success')
      onCreated(entity)
      onClose()
    } catch (err) {
      toast(errorMessage(err, `Failed to create ${type}`), 'error')
    } finally {
      setSaving(false)
    }
  }

  const formId = `quickCreate-${type}`

  return (
    <Modal
      title={cfg.title}
      onClose={() => !saving && onClose()}
      footer={
        <>
          <button type="button" className="action-btn" disabled={saving} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={formId} className="btn" disabled={saving}>
            {saving ? 'Saving…' : 'Create'}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate>
        <div className="form-grid">
          {cfg.fields.map((f, i) => (
            <div className="field" key={f.key}>
              <label htmlFor={`${formId}-${f.key}`}>{f.label}</label>
              <input
                id={`${formId}-${f.key}`}
                type={f.type || 'text'}
                autoFocus={i === 0}
                required={f.required}
                placeholder={f.placeholder}
                value={values[f.key] || ''}
                onChange={set(f.key)}
              />
            </div>
          ))}
        </div>
        <p className="form-hint">You can add more details later from the {type}s page.</p>
      </form>
    </Modal>
  )
}

export default QuickCreateModal
