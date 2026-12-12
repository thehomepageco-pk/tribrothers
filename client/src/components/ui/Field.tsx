import type { ReactNode } from 'react'

export function Field({
  label,
  htmlFor,
  required,
  hint,
  error,
  className,
  children,
}: {
  label: string
  htmlFor?: string
  required?: boolean
  hint?: ReactNode
  error?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <div className={`field${error ? ' is-invalid' : ''}${className ? ` ${className}` : ''}`.trim()}>
      <label htmlFor={htmlFor}>
        {label}
        {required ? ' *' : ''}
      </label>
      {children}
      {error ? <span className="field-error">{error}</span> : null}
      {!error && hint ? <small className="form-hint">{hint}</small> : null}
    </div>
  )
}
