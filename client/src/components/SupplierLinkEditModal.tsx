import { useMemo, useState } from 'react'
import { api, apiForm } from '@/api/client'
import { DocumentManager } from '@/components/DocumentManager'
import { Modal } from '@/components/ui/Modal'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { displayFileName, errorMessage, uploadUrl } from '@/lib/entity'
import { formatDate, formatMoney } from '@/lib/utils'

export type PriceHistoryEntry = {
  _id?: string
  price: number
  currency?: string
  effectiveDate?: string
  note?: string
}

export type EditableSupplierLink = {
  _id: string
  supplierPrice?: number
  currency?: string
  MOQ?: string
  leadTime?: string
  notes?: string
  productInfoFile?: string
  documents?: string[]
  lastUpdated?: string
  priceHistory?: PriceHistoryEntry[]
}

function todayInput() {
  return new Date().toISOString().slice(0, 10)
}

/** Edit a supplier↔product link; a changed price is stored as a new dated history entry. */
export function SupplierLinkEditModal({
  link,
  title,
  allowInfoFile = true,
  onClose,
  onSaved,
}: {
  link: EditableSupplierLink
  title: string
  allowInfoFile?: boolean
  onClose: () => void
  onSaved: () => void | Promise<void>
}) {
  const { toast } = useToast()
  const { confirm } = useConfirm()
  const [newPrice, setNewPrice] = useState('')
  const [priceDate, setPriceDate] = useState(todayInput())
  const [currency, setCurrency] = useState(link.currency || 'USD')
  const [MOQ, setMOQ] = useState(link.MOQ || '')
  const [leadTime, setLeadTime] = useState(link.leadTime || '')
  const [notes, setNotes] = useState(link.notes || '')
  const [infoFile, setInfoFile] = useState<File | null>(null)
  const [removeInfoFile, setRemoveInfoFile] = useState(false)
  const [extraDocs, setExtraDocs] = useState<string[]>(link.documents || [])
  const [docsBusy, setDocsBusy] = useState(false)
  const [busy, setBusy] = useState(false)

  const history = useMemo(
    () =>
      [...(link.priceHistory || [])].sort(
        (a, b) => new Date(b.effectiveDate || 0).getTime() - new Date(a.effectiveDate || 0).getTime(),
      ),
    [link.priceHistory],
  )
  const currentSince = history[0]?.effectiveDate || link.lastUpdated

  async function save() {
    if (busy) return
    if (newPrice !== '' && !(Number(newPrice) >= 0)) {
      toast('Enter a valid price.', 'error')
      return
    }
    if (newPrice !== '' && !priceDate) {
      toast('Choose the date the new price takes effect.', 'error')
      return
    }
    const fd = new FormData()
    fd.append('notes', notes.trim())
    fd.append('MOQ', MOQ.trim())
    fd.append('leadTime', leadTime.trim())
    fd.append('currency', currency.trim().toUpperCase() || 'USD')
    if (newPrice !== '') {
      fd.append('supplierPrice', newPrice)
      fd.append('priceDate', priceDate)
    }
    if (allowInfoFile && infoFile) fd.append('productInfoFile', infoFile)
    if (allowInfoFile && removeInfoFile && !infoFile) fd.append('removeProductInfoFile', '1')
    setBusy(true)
    try {
      await apiForm(`/api/supplier-products/${link._id}`, fd, 'PUT')
      toast(newPrice !== '' ? 'Link updated — new price recorded' : 'Link updated', 'success')
      await onSaved()
      onClose()
    } catch (err) {
      toast(errorMessage(err, 'Could not update link'), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function uploadExtraDocs(files: FileList) {
    setDocsBusy(true)
    try {
      const fd = new FormData()
      for (const f of Array.from(files)) fd.append('documents', f)
      const res = await apiForm<{ link?: EditableSupplierLink }>(`/api/supplier-products/${link._id}`, fd, 'PUT')
      setExtraDocs(res?.link?.documents || [])
      toast('Specification document uploaded', 'success')
      await onSaved()
    } catch (err) {
      toast(errorMessage(err, 'Upload failed'), 'error')
    } finally {
      setDocsBusy(false)
    }
  }

  async function deleteExtraDoc(filename: string) {
    if (!(await confirm({
      title: 'Delete document?',
      message: `Delete ${displayFileName(filename)}?`,
      confirmLabel: 'Yes, Delete',
      tone: 'danger',
    }))) return
    setDocsBusy(true)
    try {
      const res = await api<{ link?: EditableSupplierLink }>(
        `/api/supplier-products/${link._id}/documents/${encodeURIComponent(displayFileName(filename))}`,
        { method: 'DELETE' },
      )
      setExtraDocs(res?.link?.documents || extraDocs.filter((f) => f !== filename))
      toast('Document deleted', 'success')
      await onSaved()
    } catch (err) {
      toast(errorMessage(err, 'Delete failed'), 'error')
    } finally {
      setDocsBusy(false)
    }
  }

  return (
    <Modal
      title={title}
      onClose={() => !busy && onClose()}
      footer={
        <>
          <button type="button" className="action-btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save link'}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <div className="field span-2">
          <label>Current price</label>
          <div>
            {link.supplierPrice != null ? (
              <strong>{formatMoney(link.supplierPrice, link.currency || 'USD')}</strong>
            ) : (
              <span className="form-hint">No price recorded yet</span>
            )}
            {link.supplierPrice != null && currentSince ? (
              <span className="form-hint"> · since {formatDate(currentSince)}</span>
            ) : null}
          </div>
        </div>
        <div className="field">
          <label htmlFor="spl-new-price">New price</label>
          <input
            id="spl-new-price"
            type="number"
            step="any"
            min="0"
            placeholder="Leave blank to keep current"
            value={newPrice}
            onChange={(e) => setNewPrice(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="spl-price-date">Price effective date</label>
          <input
            id="spl-price-date"
            type="date"
            disabled={newPrice === ''}
            value={priceDate}
            onChange={(e) => setPriceDate(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="spl-currency">Currency</label>
          <input id="spl-currency" value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
        </div>
        <div className="field">
          <label htmlFor="spl-moq">MOQ</label>
          <input id="spl-moq" value={MOQ} onChange={(e) => setMOQ(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="spl-lead">Lead time</label>
          <input id="spl-lead" value={leadTime} onChange={(e) => setLeadTime(e.target.value)} />
        </div>
        <div className="field span-2">
          <label htmlFor="spl-notes">Notes</label>
          <textarea id="spl-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        {allowInfoFile ? (
          <div className="field span-2">
            <label htmlFor="spl-info-file">Product specification document</label>
            <input
              id="spl-info-file"
              type="file"
              accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg"
              onChange={(e) => {
                setInfoFile(e.target.files?.[0] || null)
                if (e.target.files?.[0]) setRemoveInfoFile(false)
              }}
            />
            <small className="form-hint">Saved as ProductName-SupplierName</small>
            {link.productInfoFile ? (
              <label className="checkbox-row" style={{ marginTop: 8 }}>
                <input
                  type="checkbox"
                  checked={removeInfoFile}
                  disabled={!!infoFile}
                  onChange={(e) => setRemoveInfoFile(e.target.checked)}
                />
                Remove current:{' '}
                <a href={uploadUrl(link.productInfoFile)} target="_blank" rel="noreferrer">
                  {displayFileName(link.productInfoFile)}
                </a>
              </label>
            ) : null}
          </div>
        ) : null}
        {allowInfoFile ? (
          <div className="span-2">
            <DocumentManager
              title="Additional specification documents"
              documents={extraDocs}
              canEdit
              canDelete
              uploading={docsBusy}
              onUpload={(files) => void uploadExtraDocs(files)}
              onDelete={(filename) => void deleteExtraDoc(filename)}
            />
            <p className="form-hint" style={{ marginTop: 6 }}>
              Extra specs are saved as ProductName-SupplierName-Spec-N
            </p>
          </div>
        ) : null}
        <div className="field span-2">
          <label>Price history ({history.length})</label>
          {history.length === 0 ? (
            <span className="form-hint">No earlier prices recorded.</span>
          ) : (
            <ul className="price-history-list">
              {history.map((h, i) => (
                <li key={h._id || i}>
                  <span>{formatDate(h.effectiveDate)}</span>
                  <span>{formatMoney(h.price, h.currency || 'USD')}</span>
                  {h.note ? <span className="form-hint">{h.note}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  )
}

export default SupplierLinkEditModal
