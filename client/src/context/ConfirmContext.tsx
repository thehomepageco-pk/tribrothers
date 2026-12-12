import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'

export type ConfirmTone = 'danger' | 'primary' | 'default'

export type ConfirmOptions = {
  title: string
  message: string
  /** Extra detail under the message */
  detail?: string
  confirmLabel?: string
  cancelLabel?: string
  tone?: ConfirmTone
}

type ConfirmContextValue = {
  confirm: (options: ConfirmOptions) => Promise<boolean>
}

type Pending = ConfirmOptions & {
  resolve: (value: boolean) => void
}

const ConfirmContext = createContext<ConfirmContextValue | null>(null)

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<Pending | null>(null)
  const busyRef = useRef(false)

  const confirm = useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      setPending({
        title: options.title,
        message: options.message,
        detail: options.detail,
        confirmLabel: options.confirmLabel || 'Confirm',
        cancelLabel: options.cancelLabel || 'Cancel',
        tone: options.tone || 'danger',
        resolve,
      })
    })
  }, [])

  const close = useCallback((result: boolean) => {
    if (busyRef.current) return
    busyRef.current = true
    setPending((current) => {
      current?.resolve(result)
      return null
    })
    // Allow the next confirm after React flushes state
    queueMicrotask(() => {
      busyRef.current = false
    })
  }, [])

  useEffect(() => {
    if (!pending) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close(false)
      }
    }
    document.addEventListener('keydown', onKey, true)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.body.style.overflow = prev
    }
  }, [pending, close])

  const value = useMemo(() => ({ confirm }), [confirm])

  return (
    <ConfirmContext.Provider value={value}>
      {children}
      {pending && typeof document !== 'undefined'
        ? createPortal(
            <div
              className="modal-backdrop confirm-backdrop"
              role="presentation"
              onClick={() => close(false)}
            >
              <div
                className="modal confirm-modal"
                role="alertdialog"
                aria-modal="true"
                aria-labelledby="tri-confirm-title"
                aria-describedby="tri-confirm-message"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="modal-header">
                  <h2 id="tri-confirm-title">{pending.title}</h2>
                  <button
                    type="button"
                    className="modal-close-btn"
                    onClick={() => close(false)}
                    aria-label="Close"
                  >
                    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                      <path
                        d="M6 6l12 12"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                      />
                      <path
                        d="M18 6L6 18"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                      />
                    </svg>
                  </button>
                </div>
                <div className="modal-body">
                  <p id="tri-confirm-message" className="confirm-message">
                    {pending.message}
                  </p>
                  {pending.detail ? <p className="confirm-detail">{pending.detail}</p> : null}
                </div>
                <div className="modal-footer confirm-footer">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => close(false)}
                    autoFocus
                  >
                    {pending.cancelLabel}
                  </button>
                  <button
                    type="button"
                    className={`btn${pending.tone === 'danger' ? ' btn-danger' : pending.tone === 'primary' ? ' btn-confirm-primary' : ''}`}
                    onClick={() => close(true)}
                  >
                    {pending.confirmLabel}
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </ConfirmContext.Provider>
  )
}

export function useConfirm() {
  const ctx = useContext(ConfirmContext)
  if (!ctx) throw new Error('useConfirm must be used within ConfirmProvider')
  return ctx
}
