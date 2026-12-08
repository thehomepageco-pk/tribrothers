import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'

export type OpsRingSlice = {
  key: string
  label: string
  value: number
  color: string
  href?: string
}

function polar(cx: number, cy: number, r: number, angleDeg: number) {
  const a = ((angleDeg - 90) * Math.PI) / 180
  return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) }
}

function donutSlice(
  cx: number,
  cy: number,
  inner: number,
  outer: number,
  start: number,
  end: number,
) {
  const sweep = Math.max(0.01, end - start)
  const e = start + sweep
  const large = sweep > 180 ? 1 : 0
  const o1 = polar(cx, cy, outer, start)
  const o2 = polar(cx, cy, outer, e)
  const i1 = polar(cx, cy, inner, e)
  const i2 = polar(cx, cy, inner, start)
  return [
    `M ${o1.x} ${o1.y}`,
    `A ${outer} ${outer} 0 ${large} 1 ${o2.x} ${o2.y}`,
    `L ${i1.x} ${i1.y}`,
    `A ${inner} ${inner} 0 ${large} 0 ${i2.x} ${i2.y}`,
    'Z',
  ].join(' ')
}

export function OpsRingChart({
  title,
  subtitle,
  slices,
  size = 220,
}: {
  title: string
  subtitle?: string
  slices: OpsRingSlice[]
  size?: number
}) {
  const navigate = useNavigate()
  const [active, setActive] = useState<string | null>(null)
  const [paused, setPaused] = useState(false)

  const total = useMemo(() => slices.reduce((s, x) => s + Math.max(0, x.value), 0), [slices])
  const cx = size / 2
  const cy = size / 2
  const outer = size * 0.42
  const inner = size * 0.26

  const arcs = useMemo(() => {
    if (total <= 0) {
      return [
        {
          key: 'empty',
          label: 'No data',
          value: 0,
          color: '#d1d5db',
          href: undefined as string | undefined,
          d: donutSlice(cx, cy, inner, outer, 0, 359.9),
          pct: 0,
        },
      ]
    }
    let angle = 0
    return slices
      .filter((s) => s.value > 0)
      .map((s) => {
        const sweep = (s.value / total) * 360
        const start = angle
        const end = angle + sweep
        angle = end
        return {
          ...s,
          d: donutSlice(cx, cy, inner, outer, start, end),
          pct: Math.round((s.value / total) * 100),
        }
      })
  }, [slices, total, cx, cy, inner, outer])

  const focus = arcs.find((a) => a.key === active) || null
  const centerLabel = focus ? focus.label : title
  const centerValue = focus ? String(focus.value) : total > 0 ? String(total) : '0'
  const centerMeta = focus ? `${focus.pct}% of total` : subtitle || 'Total'

  function go(href?: string) {
    if (href) navigate(href)
  }

  return (
    <div
      className={`ops-ring${paused ? ' is-paused' : ''}`}
      onMouseLeave={() => {
        setActive(null)
        setPaused(false)
      }}
    >
      <div className="ops-ring-visual" style={{ width: size, height: size }}>
        <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} role="img" aria-label={title}>
          <g className="ops-ring-orbit" aria-hidden="true">
            <circle
              cx={cx}
              cy={cy}
              r={outer + 10}
              fill="none"
              stroke="rgba(17, 24, 39, 0.08)"
              strokeWidth="1.5"
              strokeDasharray="3 7"
            />
            <circle cx={cx} cy={cy - (outer + 10)} r="3.5" fill="#111827" />
          </g>
          {arcs.map((a) => (
            <path
              key={a.key}
              d={a.d}
              fill={a.color}
              className={`ops-ring-slice${active === a.key ? ' is-active' : ''}${
                active && active !== a.key ? ' is-dim' : ''
              }`}
              style={{ cursor: a.href ? 'pointer' : 'default' }}
              onMouseEnter={() => {
                if (a.key === 'empty') return
                setActive(a.key)
                setPaused(true)
              }}
              onClick={() => go(a.href)}
            />
          ))}
          <circle cx={cx} cy={cy} r={inner - 2} fill="#fff" />
        </svg>
        <div className="ops-ring-center">
          <strong>{centerValue}</strong>
          <span>{centerLabel}</span>
          <small>{centerMeta}</small>
        </div>
      </div>

      <ul className="ops-ring-legend">
        {slices.map((s) => {
          const pct = total > 0 ? Math.round((s.value / total) * 100) : 0
          return (
            <li key={s.key}>
              <button
                type="button"
                className={`ops-ring-legend-btn${active === s.key ? ' is-active' : ''}`}
                onMouseEnter={() => {
                  setActive(s.key)
                  setPaused(true)
                }}
                onClick={() => go(s.href)}
              >
                <span className="ops-ring-swatch" style={{ background: s.color }} />
                <span className="ops-ring-legend-label">{s.label}</span>
                <span className="ops-ring-legend-value">
                  {s.value}
                  <em>{pct}%</em>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
