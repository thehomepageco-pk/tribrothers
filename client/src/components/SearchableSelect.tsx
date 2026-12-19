import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'

export type SearchableOption = {
  value: string
  label: string
  disabled?: boolean
}

export function SearchableSelect({
  id,
  name,
  value,
  options,
  onChange,
  placeholder = 'Select…',
  searchPlaceholder = 'Search…',
  required,
  disabled,
  className,
  'aria-label': ariaLabel,
}: {
  id?: string
  name?: string
  value: string
  options: SearchableOption[]
  onChange: (value: string) => void
  placeholder?: string
  searchPlaceholder?: string
  required?: boolean
  disabled?: boolean
  className?: string
  'aria-label'?: string
}) {
  const autoId = useId()
  const fieldId = id || autoId
  const wrapRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [highlight, setHighlight] = useState(-1)
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({})

  const selected = useMemo(() => options.find((o) => o.value === value) || null, [options, value])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter(
      (o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q),
    )
  }, [options, query])

  function positionMenu() {
    const el = triggerRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const view = window.visualViewport
    const viewWidth = view?.width ?? window.innerWidth
    const viewHeight = view?.height ?? window.innerHeight
    const viewLeft = view?.offsetLeft ?? 0
    const viewTop = view?.offsetTop ?? 0
    const gutter = 12
    const width = Math.min(Math.max(rect.width, Math.min(220, viewWidth - gutter * 2)), viewWidth - gutter * 2)
    const tabReserve = window.matchMedia('(max-width: 960px)').matches ? 76 : 8
    const spaceBelow = viewTop + viewHeight - rect.bottom - 8 - tabReserve
    const spaceAbove = rect.top - viewTop - gutter
    const openUp = spaceBelow < 220 && spaceAbove > spaceBelow
    const available = Math.max(140, openUp ? spaceAbove : spaceBelow)
    const maxHeight = Math.min(320, available)
    const left = Math.max(viewLeft + gutter, Math.min(rect.left, viewLeft + viewWidth - width - gutter))
    const top = openUp
      ? Math.max(viewTop + gutter, rect.top - 4 - maxHeight)
      : Math.min(rect.bottom + 4, viewTop + viewHeight - tabReserve - maxHeight)
    setMenuStyle({
      position: 'fixed',
      left,
      width,
      maxWidth: viewWidth - gutter * 2,
      maxHeight,
      top,
      bottom: 'auto',
      // Above .modal-backdrop (10000) / .modal (10001)
      zIndex: 20050,
    })
  }

  function close() {
    setOpen(false)
    setQuery('')
    setHighlight(-1)
  }

  function pick(next: string) {
    onChange(next)
    close()
  }

  useEffect(() => {
    if (!open) return
    positionMenu()
    const t = window.setTimeout(() => searchRef.current?.focus(), 0)
    const menuId = `${fieldId}-menu`
    function onDoc(e: MouseEvent) {
      const node = e.target as Node
      if (wrapRef.current?.contains(node)) return
      const menu = document.getElementById(menuId)
      if (menu?.contains(node)) return
      close()
    }
    function onScroll() {
      positionMenu()
    }
    // Capture phase so we still see outside clicks even if modal stops bubbling.
    document.addEventListener('mousedown', onDoc, true)
    window.addEventListener('resize', onScroll)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      window.clearTimeout(t)
      document.removeEventListener('mousedown', onDoc, true)
      window.removeEventListener('resize', onScroll)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open, fieldId])

  return (
    <div className={`searchable-select-wrap${open ? ' open' : ''}${className ? ` ${className}` : ''}`} ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        id={fieldId}
        className={`searchable-select-trigger${!selected ? ' is-placeholder' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        onMouseDown={(e) => {
          // Keep focus/open ahead of any outside mousedown handlers (e.g. modal).
          e.stopPropagation()
        }}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          if (disabled) return
          if (open) close()
          else {
            positionMenu()
            setOpen(true)
            setHighlight(-1)
          }
        }}
        onKeyDown={(e) => {
          if (disabled) return
          if (!open && (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault()
            setOpen(true)
          }
        }}
      >
        {selected ? selected.label : placeholder}
      </button>
      {required ? (
        <input
          className="searchable-select-native"
          tabIndex={-1}
          required
          value={value}
          onChange={() => undefined}
          name={name}
          aria-hidden
        />
      ) : name ? (
        <input type="hidden" name={name} value={value} />
      ) : null}

      {open
        ? createPortal(
            <div
              id={`${fieldId}-menu`}
              className="searchable-select-dropdown open"
              style={menuStyle}
              role="listbox"
              onMouseDown={(e) => e.stopPropagation()}
            >
              <input
                ref={searchRef}
                type="search"
                className="searchable-select-search"
                placeholder={searchPlaceholder}
                autoComplete="off"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setHighlight(0)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault()
                    setHighlight((i) => Math.min(i + 1, filtered.length - 1))
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault()
                    setHighlight((i) => Math.max(i - 1, 0))
                  } else if (e.key === 'Enter') {
                    e.preventDefault()
                    const opt = filtered[highlight >= 0 ? highlight : 0]
                    if (opt && !opt.disabled) pick(opt.value)
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    close()
                    triggerRef.current?.focus()
                  }
                }}
              />
              <div className="searchable-select-options">
                {filtered.length === 0 ? (
                  <div className="searchable-select-empty">No results</div>
                ) : (
                  filtered.map((o, i) => (
                    <div
                      key={o.value}
                      role="option"
                      aria-selected={value === o.value}
                      aria-disabled={o.disabled || undefined}
                      className={`searchable-select-option${value === o.value ? ' selected' : ''}${
                        i === highlight ? ' highlighted' : ''
                      }${o.disabled ? ' is-disabled' : ''}`}
                      onMouseEnter={() => setHighlight(i)}
                      onMouseDown={(e) => {
                        e.preventDefault()
                        if (!o.disabled) pick(o.value)
                      }}
                    >
                      {o.label}
                    </div>
                  ))
                )}
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  )
}
