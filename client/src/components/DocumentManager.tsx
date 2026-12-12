import { useRef } from 'react'
import { useToast } from '@/context/ToastContext'
import { displayFileName, uploadUrl } from '@/lib/entity'
import { validateUploadFiles } from '@/lib/uploads'

export function DocumentManager({
  documents,
  canEdit,
  canDelete,
  uploading = false,
  onUpload,
  onDelete,
  title = 'Documents',
}: {
  documents: string[]
  canEdit: boolean
  canDelete: boolean
  uploading?: boolean
  onUpload: (files: FileList) => void
  onDelete: (filename: string) => void
  title?: string
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const { toast } = useToast()
  const docs = (documents || []).filter(Boolean)

  return (
    <div className="panel" style={{ marginBottom: 0 }}>
      <div className="panel-title">
        {title} ({docs.length})
      </div>

      {docs.length === 0 ? (
        <div className="empty-state" style={{ padding: 16 }}>
          No documents uploaded.
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>File</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {docs.map((file) => {
                const name = displayFileName(file)
                const href = uploadUrl(file)
                return (
                  <tr key={file}>
                    <td style={{ wordBreak: 'break-all' }}>{name}</td>
                    <td>
                      <div className="row-actions">
                        <a className="action-btn" href={href} target="_blank" rel="noreferrer">
                          View
                        </a>
                        <a className="action-btn" href={href} download={name}>
                          Download
                        </a>
                        {canDelete ? (
                          <button
                            type="button"
                            className="action-btn btn-danger"
                            disabled={uploading}
                            onClick={() => onDelete(file)}
                          >
                            Delete
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {canEdit ? (
        <div className="link-attach-row">
          <input
            ref={inputRef}
            type="file"
            multiple
            accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg,.gif,.webp,.txt,.csv,image/*,application/pdf"
            disabled={uploading}
            onChange={(e) => {
              const files = e.target.files
              const checked = validateUploadFiles(files)
              if (!checked.ok) {
                toast(checked.error, 'error')
                e.target.value = ''
                return
              }
              if (files && files.length) {
                const dt = new DataTransfer()
                for (const f of Array.from(files)) dt.items.add(f)
                onUpload(dt.files)
              }
              e.target.value = ''
            }}
          />
          {uploading ? <span className="form-hint">Uploading…</span> : (
            <span className="form-hint">Max 10 MB per file · PDF, Office, images, CSV</span>
          )}
        </div>
      ) : null}
    </div>
  )
}

export default DocumentManager
