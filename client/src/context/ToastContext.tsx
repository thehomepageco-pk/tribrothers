import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react'

export type ToastTone = 'default' | 'success' | 'error' | 'info'

type ToastItem = {
  id: number
  message: string
  tone: ToastTone
  title?: string
}

type ToastContextValue = {
  toast: (message: string, tone?: ToastTone) => void
  /** Richer toast with optional title (useful for errors with guidance). */
  notify: (opts: { message: string; tone?: ToastTone; title?: string; durationMs?: number }) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

function toneClass(tone: ToastTone) {
  if (tone === 'success') return 'tri-toast-success'
  if (tone === 'error') return 'tri-toast-error'
  if (tone === 'default') return 'tri-toast-info'
  return 'tri-toast-info'
}

function toneTitle(tone: ToastTone) {
  if (tone === 'success') return 'Success'
  if (tone === 'error') return 'Something went wrong'
  return 'Notice'
}

function ToneIcon({ tone }: { tone: ToastTone }) {
  if (tone === 'success') {
    return (
      <span className="tri-toast-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="18" height="18">
          <circle cx="12" cy="12" r="10" fill="currentColor" opacity="0.15" />
          <path
            d="M7.5 12.5l3 3 6-7"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
    )
  }
  if (tone === 'error') {
    return (
      <span className="tri-toast-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="18" height="18">
          <circle cx="12" cy="12" r="10" fill="currentColor" opacity="0.15" />
          <path d="M12 7v6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          <circle cx="12" cy="16.5" r="1.2" fill="currentColor" />
        </svg>
      </span>
    )
  }
  return (
    <span className="tri-toast-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="18" height="18">
        <circle cx="12" cy="12" r="10" fill="currentColor" opacity="0.15" />
        <path d="M12 11v6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        <circle cx="12" cy="8" r="1.2" fill="currentColor" />
      </svg>
    </span>
  )
}

const MAX_TOASTS = 4

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])

  const dismiss = useCallback((id: number) => {
    setItems((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const notify = useCallback(
    (opts: { message: string; tone?: ToastTone; title?: string; durationMs?: number }) => {
      const tone = opts.tone || 'info'
      const message = String(opts.message || '').trim()
      if (!message) return
      const id = Date.now() + Math.random()
      const item: ToastItem = {
        id,
        message,
        tone,
        title: opts.title || toneTitle(tone),
      }
      setItems((prev) => [...prev, item].slice(-MAX_TOASTS))
      const duration =
        opts.durationMs ?? (tone === 'error' ? 6500 : tone === 'success' ? 3500 : 4500)
      window.setTimeout(() => dismiss(id), duration)
    },
    [dismiss],
  )

  const toast = useCallback(
    (message: string, tone: ToastTone = 'info') => {
      notify({ message, tone })
    },
    [notify],
  )

  const value = useMemo(() => ({ toast, notify }), [toast, notify])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div id="triToastContainer" aria-live="polite" aria-relevant="additions">
        {items.map((item) => (
          <div
            key={item.id}
            className={`tri-toast tri-toast-show ${toneClass(item.tone)}`}
            role={item.tone === 'error' ? 'alert' : 'status'}
          >
            <ToneIcon tone={item.tone} />
            <div className="tri-toast-body">
              {item.title ? <div className="tri-toast-title">{item.title}</div> : null}
              <div className="tri-toast-message">{item.message}</div>
            </div>
            <button
              type="button"
              className="tri-toast-dismiss"
              aria-label="Dismiss"
              onClick={() => dismiss(item.id)}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used within ToastProvider')
  return ctx
}
