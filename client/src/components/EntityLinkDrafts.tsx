import { useMemo, useState } from 'react'
import { QuickCreateModal, type QuickCreateType } from '@/components/QuickCreateModal'
import { SearchableSelect } from '@/components/SearchableSelect'

function todayInput() {
  return new Date().toISOString().slice(0, 10)
}

export type DraftSupplierLink = {
  supplierId: string
  notes: string
  supplierPrice: string
  currency: string
  MOQ: string
  leadTime: string
  priceDate: string
  /** Supplier-specific product specification document */
  infoFile?: File | null
}

export type DraftClientLink = {
  clientId: string
  notes: string
}

export type DraftProductLink = {
  productId: string
  notes: string
  supplierPrice: string
  currency: string
  MOQ: string
  leadTime: string
  priceDate: string
  /** Supplier-specific product specification document */
  infoFile?: File | null
}

type Named = { _id: string; name?: string; companyName?: string }

function labelOf(item: Named) {
  return item.name || item.companyName || item._id
}

/** Parent list plus records quick-created from this panel (parent lists may not refresh). */
function useWithCreated(list: Named[]) {
  const [created, setCreated] = useState<Named[]>([])
  const merged = useMemo(() => {
    const ids = new Set(list.map((x) => x._id))
    return [...list, ...created.filter((x) => !ids.has(x._id))]
  }, [list, created])
  const add = (item: Named) => setCreated((prev) => [...prev.filter((x) => x._id !== item._id), item])
  return [merged, add] as const
}

function QuickNewButton({ label, disabled, onClick }: { label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="btn btn-secondary btn-sm" disabled={disabled} onClick={onClick}>
      + New {label}
    </button>
  )
}

/** Draft product↔supplier and product↔client links while creating a product. */
export function ProductLinkDrafts({
  suppliers: supplierList,
  clients: clientList,
  supplierDrafts,
  clientDrafts,
  onSupplierDrafts,
  onClientDrafts,
  disabled,
}: {
  suppliers: Named[]
  clients: Named[]
  supplierDrafts: DraftSupplierLink[]
  clientDrafts: DraftClientLink[]
  onSupplierDrafts: (next: DraftSupplierLink[]) => void
  onClientDrafts: (next: DraftClientLink[]) => void
  disabled?: boolean
}) {
  const [supplierId, setSupplierId] = useState('')
  const [clientId, setClientId] = useState('')
  const [suppliers, addSupplier] = useWithCreated(supplierList)
  const [clients, addClient] = useWithCreated(clientList)
  const [quick, setQuick] = useState<Extract<QuickCreateType, 'supplier' | 'client'> | null>(null)

  const usedSuppliers = useMemo(() => new Set(supplierDrafts.map((d) => d.supplierId)), [supplierDrafts])
  const usedClients = useMemo(() => new Set(clientDrafts.map((d) => d.clientId)), [clientDrafts])

  return (
    <div className="form-section entity-link-drafts">
      <div className="form-section-title">Links (optional)</div>
      <p className="form-hint">Attach suppliers and clients now — saved after the product is created.</p>

      <div className="link-draft-block">
        <strong>Suppliers</strong>
        <div className="link-draft-add">
          <SearchableSelect
            aria-label="Add supplier link"
            disabled={disabled}
            placeholder="Select supplier…"
            searchPlaceholder="Search suppliers…"
            value={supplierId}
            onChange={setSupplierId}
            options={suppliers
              .filter((s) => !usedSuppliers.has(s._id))
              .map((s) => ({ value: s._id, label: labelOf(s) }))}
          />
          <QuickNewButton label="supplier" disabled={disabled} onClick={() => setQuick('supplier')} />
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={disabled || !supplierId}
            onClick={() => {
              if (!supplierId) return
              onSupplierDrafts([
                ...supplierDrafts,
                {
                  supplierId,
                  notes: '',
                  supplierPrice: '',
                  currency: 'USD',
                  MOQ: '',
                  leadTime: '',
                  priceDate: todayInput(),
                  infoFile: null,
                },
              ])
              setSupplierId('')
            }}
          >
            Add supplier
          </button>
        </div>
        {supplierDrafts.length ? (
          <ul className="link-draft-list">
            {supplierDrafts.map((d) => {
              const s = suppliers.find((x) => x._id === d.supplierId)
              return (
                <li key={d.supplierId}>
                  <div className="link-draft-row">
                    <span>{s ? labelOf(s) : d.supplierId}</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={disabled}
                      onClick={() => onSupplierDrafts(supplierDrafts.filter((x) => x.supplierId !== d.supplierId))}
                    >
                      Remove
                    </button>
                  </div>
                  <div className="link-draft-fields">
                    <input
                      type="number"
                      step="0.01"
                      placeholder="Price"
                      value={d.supplierPrice}
                      disabled={disabled}
                      onChange={(e) =>
                        onSupplierDrafts(
                          supplierDrafts.map((x) =>
                            x.supplierId === d.supplierId ? { ...x, supplierPrice: e.target.value } : x,
                          ),
                        )
                      }
                    />
                    <input
                      type="date"
                      title="Price effective date"
                      aria-label="Price effective date"
                      value={d.priceDate}
                      disabled={disabled || d.supplierPrice === ''}
                      onChange={(e) =>
                        onSupplierDrafts(
                          supplierDrafts.map((x) =>
                            x.supplierId === d.supplierId ? { ...x, priceDate: e.target.value } : x,
                          ),
                        )
                      }
                    />
                    <input
                      type="text"
                      placeholder="Currency"
                      value={d.currency}
                      disabled={disabled}
                      onChange={(e) =>
                        onSupplierDrafts(
                          supplierDrafts.map((x) =>
                            x.supplierId === d.supplierId ? { ...x, currency: e.target.value } : x,
                          ),
                        )
                      }
                    />
                    <input
                      type="text"
                      placeholder="MOQ"
                      value={d.MOQ}
                      disabled={disabled}
                      onChange={(e) =>
                        onSupplierDrafts(
                          supplierDrafts.map((x) => (x.supplierId === d.supplierId ? { ...x, MOQ: e.target.value } : x)),
                        )
                      }
                    />
                    <input
                      type="text"
                      placeholder="Notes"
                      value={d.notes}
                      disabled={disabled}
                      onChange={(e) =>
                        onSupplierDrafts(
                          supplierDrafts.map((x) =>
                            x.supplierId === d.supplierId ? { ...x, notes: e.target.value } : x,
                          ),
                        )
                      }
                    />
                    <label className="form-hint" style={{ display: 'block', gridColumn: '1 / -1' }}>
                      Product specification
                      <input
                        type="file"
                        accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg"
                        disabled={disabled}
                        style={{ display: 'block', marginTop: 4 }}
                        onChange={(e) =>
                          onSupplierDrafts(
                            supplierDrafts.map((x) =>
                              x.supplierId === d.supplierId
                                ? { ...x, infoFile: e.target.files?.[0] || null }
                                : x,
                            ),
                          )
                        }
                      />
                      {d.infoFile ? <span>Selected: {d.infoFile.name}</span> : null}
                    </label>
                  </div>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="form-hint">No supplier links yet. Add a product specification when linking a supplier.</p>
        )}
      </div>

      <div className="link-draft-block">
        <strong>Clients</strong>
        <div className="link-draft-add">
          <SearchableSelect
            aria-label="Add client link"
            disabled={disabled}
            placeholder="Select client…"
            searchPlaceholder="Search clients…"
            value={clientId}
            onChange={setClientId}
            options={clients
              .filter((c) => !usedClients.has(c._id))
              .map((c) => ({ value: c._id, label: labelOf(c) }))}
          />
          <QuickNewButton label="client" disabled={disabled} onClick={() => setQuick('client')} />
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={disabled || !clientId}
            onClick={() => {
              if (!clientId) return
              onClientDrafts([...clientDrafts, { clientId, notes: '' }])
              setClientId('')
            }}
          >
            Add client
          </button>
        </div>
        {clientDrafts.length ? (
          <ul className="link-draft-list">
            {clientDrafts.map((d) => {
              const c = clients.find((x) => x._id === d.clientId)
              return (
                <li key={d.clientId}>
                  <div className="link-draft-row">
                    <span>{c ? labelOf(c) : d.clientId}</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={disabled}
                      onClick={() => onClientDrafts(clientDrafts.filter((x) => x.clientId !== d.clientId))}
                    >
                      Remove
                    </button>
                  </div>
                  <input
                    type="text"
                    placeholder="Notes (optional)"
                    value={d.notes}
                    disabled={disabled}
                    onChange={(e) =>
                      onClientDrafts(
                        clientDrafts.map((x) => (x.clientId === d.clientId ? { ...x, notes: e.target.value } : x)),
                      )
                    }
                  />
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="form-hint">No client links yet.</p>
        )}
      </div>

      {quick ? (
        <QuickCreateModal
          type={quick}
          onClose={() => setQuick(null)}
          onCreated={(entity) => {
            const item = entity as Named
            if (quick === 'supplier') {
              addSupplier(item)
              setSupplierId(item._id)
            } else {
              addClient(item)
              setClientId(item._id)
            }
          }}
        />
      ) : null}
    </div>
  )
}

/** Draft product links while creating a supplier or client. */
export function ProductAttachmentDrafts({
  products: productList,
  drafts,
  onChange,
  showPricing = false,
  disabled,
  title = 'Linked products (optional)',
}: {
  products: Named[]
  drafts: DraftProductLink[]
  onChange: (next: DraftProductLink[]) => void
  showPricing?: boolean
  disabled?: boolean
  title?: string
}) {
  const [productId, setProductId] = useState('')
  const [products, addProduct] = useWithCreated(productList)
  const [quickOpen, setQuickOpen] = useState(false)
  const used = useMemo(() => new Set(drafts.map((d) => d.productId)), [drafts])

  return (
    <div className="form-section entity-link-drafts">
      <div className="form-section-title">{title}</div>
      <p className="form-hint">Choose products to link after save.</p>
      <div className="link-draft-add">
        <SearchableSelect
          aria-label="Add product link"
          disabled={disabled}
          placeholder="Select product…"
          searchPlaceholder="Search products…"
          value={productId}
          onChange={setProductId}
          options={products
            .filter((p) => !used.has(p._id))
            .map((p) => ({ value: p._id, label: labelOf(p) }))}
        />
        <QuickNewButton label="product" disabled={disabled} onClick={() => setQuickOpen(true)} />
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={disabled || !productId}
          onClick={() => {
            if (!productId) return
            onChange([
              ...drafts,
              {
                productId,
                notes: '',
                supplierPrice: '',
                currency: 'USD',
                MOQ: '',
                leadTime: '',
                priceDate: todayInput(),
                infoFile: null,
              },
            ])
            setProductId('')
          }}
        >
          Add product
        </button>
      </div>
      {drafts.length ? (
        <ul className="link-draft-list">
          {drafts.map((d) => {
            const p = products.find((x) => x._id === d.productId)
            return (
              <li key={d.productId}>
                <div className="link-draft-row">
                  <span>{p ? labelOf(p) : d.productId}</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={disabled}
                    onClick={() => onChange(drafts.filter((x) => x.productId !== d.productId))}
                  >
                    Remove
                  </button>
                </div>
                <div className="link-draft-fields">
                  {showPricing ? (
                    <>
                      <input
                        type="number"
                        step="0.01"
                        placeholder="Price"
                        value={d.supplierPrice}
                        disabled={disabled}
                        onChange={(e) =>
                          onChange(
                            drafts.map((x) =>
                              x.productId === d.productId ? { ...x, supplierPrice: e.target.value } : x,
                            ),
                          )
                        }
                      />
                      <input
                        type="date"
                        title="Price effective date"
                        aria-label="Price effective date"
                        value={d.priceDate}
                        disabled={disabled || d.supplierPrice === ''}
                        onChange={(e) =>
                          onChange(
                            drafts.map((x) =>
                              x.productId === d.productId ? { ...x, priceDate: e.target.value } : x,
                            ),
                          )
                        }
                      />
                      <input
                        type="text"
                        placeholder="Currency"
                        value={d.currency}
                        disabled={disabled}
                        onChange={(e) =>
                          onChange(
                            drafts.map((x) =>
                              x.productId === d.productId ? { ...x, currency: e.target.value } : x,
                            ),
                          )
                        }
                      />
                      <input
                        type="text"
                        placeholder="MOQ"
                        value={d.MOQ}
                        disabled={disabled}
                        onChange={(e) =>
                          onChange(drafts.map((x) => (x.productId === d.productId ? { ...x, MOQ: e.target.value } : x)))
                        }
                      />
                    </>
                  ) : null}
                  <input
                    type="text"
                    placeholder="Notes (optional)"
                    value={d.notes}
                    disabled={disabled}
                    onChange={(e) =>
                      onChange(drafts.map((x) => (x.productId === d.productId ? { ...x, notes: e.target.value } : x)))
                    }
                  />
                  {showPricing ? (
                    <label className="form-hint" style={{ display: 'block', gridColumn: '1 / -1' }}>
                      Product specification
                      <input
                        type="file"
                        accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg"
                        disabled={disabled}
                        style={{ display: 'block', marginTop: 4 }}
                        onChange={(e) =>
                          onChange(
                            drafts.map((x) =>
                              x.productId === d.productId ? { ...x, infoFile: e.target.files?.[0] || null } : x,
                            ),
                          )
                        }
                      />
                      {d.infoFile ? <span>Selected: {d.infoFile.name}</span> : null}
                    </label>
                  ) : null}
                </div>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="form-hint">
          {showPricing
            ? 'No product links yet. Add a product specification when linking.'
            : 'No product links yet.'}
        </p>
      )}

      {quickOpen ? (
        <QuickCreateModal
          type="product"
          onClose={() => setQuickOpen(false)}
          onCreated={(entity) => {
            const item = entity as Named
            addProduct(item)
            setProductId(item._id)
          }}
        />
      ) : null}
    </div>
  )
}
