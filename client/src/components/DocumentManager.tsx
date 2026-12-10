import { useRef } from 'react'
import { displayFileName, uploadUrl } from '@/lib/entity'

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
                            className="action-btn delete-btn"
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
            disabled={uploading}
            onChange={(e) => {
              const files = e.target.files
              if (files && files.length) {
                // Clone so clearing the input below can't empty the list we hand off.
                const dt = new DataTransfer()
                for (const f of Array.from(files)) dt.items.add(f)
                onUpload(dt.files)
              }
              // allow re-selecting the same file afterwards
              e.target.value = ''
            }}
          />
          {uploading ? <span className="form-hint">Uploading…</span> : null}
        </div>
      ) : null}
    </div>
  )
}

export default DocumentManager
