/** Turn wide data tables into labeled cards on small screens. */

function headerText(th: Element) {
  return (th.textContent || '').replace(/\s+/g, ' ').trim()
}

function isBlankCell(td: HTMLElement) {
  if (td.querySelector('button, a, input, select, textarea, .badge, img, svg')) return false
  const text = (td.textContent || '').replace(/\s+/g, ' ').trim()
  return !text || text === '—' || text === '-'
}

export function labelMobileTables(root: ParentNode = document) {
  root.querySelectorAll('table').forEach((table) => {
    const headers = [...table.querySelectorAll('thead th')].map(headerText)
    table.querySelectorAll('tbody tr').forEach((row) => {
      const cells = [...row.children].filter((el): el is HTMLTableCellElement => el instanceof HTMLTableCellElement)
      if (!cells.length) return
      if (cells.length === 1 && (cells[0].colSpan > 1 || cells[0].classList.contains('empty-state'))) {
        row.classList.add('mobile-empty-row')
        return
      }

      cells.forEach((td, index) => {
        const label = headers[index] || ''
        if (td.classList.contains('checkbox-col') || (td.querySelector('input[type="checkbox"]') && index === 0)) {
          td.classList.add('checkbox-col')
          return
        }
        if (!td.getAttribute('data-label') && label) td.setAttribute('data-label', label)
      })

      const primary =
        cells.find((td) => td.classList.contains('mobile-card-primary')) ||
        cells.find((td) => !td.classList.contains('checkbox-col'))
      if (primary) primary.classList.add('mobile-card-primary')

      const last = cells[cells.length - 1]
      const lastLabel = headers[headers.length - 1] || ''
      if (
        last &&
        (last.classList.contains('table-actions-cell') ||
          /action/i.test(lastLabel) ||
          !!last.querySelector('button, .row-actions-menu, a.btn, a.action-btn'))
      ) {
        last.classList.add('table-actions-cell')
        if (!last.getAttribute('data-label')) last.setAttribute('data-label', lastLabel || 'Actions')
      }

      cells.forEach((td) => {
        if (
          td.classList.contains('mobile-card-primary') ||
          td.classList.contains('checkbox-col') ||
          td.classList.contains('table-actions-cell')
        ) {
          td.classList.remove('mobile-blank')
          return
        }
        td.classList.toggle('mobile-blank', isBlankCell(td))
      })
    })
  })

  root.querySelectorAll('.bulk-actions').forEach((bar) => {
    const selected = bar.querySelector('.selected-count.has-selection')
    bar.classList.toggle('is-idle', !selected)
  })

  prepareMobileFilters(root)
}

function compactFilterActive(group: Element) {
  const select = group.querySelector('select')
  if (select instanceof HTMLSelectElement) {
    if (!select.value) return false
    const first = select.options[0]
    return !(first && select.value === first.value)
  }
  const input = group.querySelector('input')
  if (input instanceof HTMLInputElement) return Boolean(input.value.trim())
  return false
}

function syncFilterToggle(toolbar: HTMLElement, toggle: HTMLButtonElement) {
  const compact = [...toolbar.querySelectorAll('.toolbar-compact')]
  const active = compact.filter(compactFilterActive).length
  const open = toolbar.dataset.filtersOpen === '1'
  toolbar.classList.toggle('mobile-filters-collapsed', !open)
  toggle.setAttribute('aria-expanded', open ? 'true' : 'false')
  toggle.textContent = open ? 'Hide filters' : active ? `Filters · ${active}` : 'Filters'
  toggle.classList.toggle('has-active', active > 0)
}

/** Keep list pages scannable: search and the primary action stay visible, secondary filters tuck away. */
function prepareMobileFilters(root: ParentNode) {
  const mobile = window.matchMedia('(max-width: 960px)').matches
  root.querySelectorAll('.list-toolbar').forEach((node) => {
    if (!(node instanceof HTMLElement)) return
    const toolbar = node
    const hasSearch = Boolean(toolbar.querySelector('.toolbar-search, input[type="search"]'))
    const compact = toolbar.querySelectorAll('.toolbar-compact')
    const existingToggle = toolbar.querySelector('.mobile-filter-toggle')
    let toggle = existingToggle instanceof HTMLButtonElement ? existingToggle : null

    if (!mobile || !hasSearch || compact.length < 2) {
      toolbar.classList.remove('mobile-filters-ready', 'mobile-filters-collapsed')
      if (toggle) toggle.remove()
      return
    }

    toolbar.classList.add('mobile-filters-ready')
    if (!toggle) {
      toggle = document.createElement('button')
      toggle.type = 'button'
      toggle.className = 'mobile-filter-toggle'
      toggle.addEventListener('click', () => {
        const nextOpen = toolbar.dataset.filtersOpen !== '1'
        toolbar.dataset.filtersOpen = nextOpen ? '1' : '0'
        const button = toolbar.querySelector('.mobile-filter-toggle')
        if (button instanceof HTMLButtonElement) syncFilterToggle(toolbar, button)
      })
      const row = toolbar.querySelector('.toolbar-row')
      const search = toolbar.querySelector('.toolbar-search') || toolbar.querySelector('.toolbar-group:has(input[type="search"]), .toolbar-group:has(input:not([type]))')
      if (search?.parentElement) search.insertAdjacentElement('afterend', toggle)
      else if (row) row.appendChild(toggle)
      else toolbar.appendChild(toggle)
    }

    if (toolbar.dataset.filtersOpen !== '1' && toolbar.dataset.filtersOpen !== '0') {
      toolbar.dataset.filtersOpen = '0'
    }
    if (toggle instanceof HTMLButtonElement) syncFilterToggle(toolbar, toggle)
  })
}
