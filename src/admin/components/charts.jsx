import { useId, useState } from 'react'

/* Lightweight SVG charts for the admin area — no chart library.
   Each chart also renders a visually-hidden table so screen readers get the numbers. */

const compact = (v) => {
  const n = Number(v) || 0
  if (Math.abs(n) >= 1e7) return `${(n / 1e7).toFixed(1).replace(/\.0$/, '')}Cr`
  if (Math.abs(n) >= 1e5) return `${(n / 1e5).toFixed(1).replace(/\.0$/, '')}L`
  if (Math.abs(n) >= 1e3) return `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}k`
  return String(Math.round(n * 10) / 10)
}

function niceMax(v) {
  if (!(v > 0)) return 1
  const p = 10 ** Math.floor(Math.log10(v))
  const f = v / p
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p
}

function SrTable({ caption, labels, series, format }) {
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">Period</th>
          {series.map((s) => (
            <th key={s.name} scope="col">{s.name}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {labels.map((l, i) => (
          <tr key={l + i}>
            <th scope="row">{l}</th>
            {series.map((s) => (
              <td key={s.name}>{format(s.values[i])}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/**
 * Vertical bars; several series are drawn side by side.
 *   series: [{ name, values: number[], color: 'var(--color-gold)' }]
 */
export function BarChart({ labels, series, height = 220, format = compact, caption = 'Chart', testId }) {
  const [hover, setHover] = useState(null)
  const max = niceMax(Math.max(0, ...series.flatMap((s) => s.values.map(Number))))
  const n = labels.length || 1
  const W = Math.max(320, n * (series.length > 1 ? 26 : 18))
  const H = height
  const pad = { l: 44, r: 8, t: 10, b: 26 }
  const iw = W - pad.l - pad.r
  const ih = H - pad.t - pad.b
  const slot = iw / n
  const bw = Math.max(2, Math.min(28, (slot * 0.72) / series.length))
  const every = Math.ceil(n / 12)
  return (
    <figure className="relative" data-testid={testId}>
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full min-w-[320px]" role="img" aria-label={caption}>
          {[0, 0.25, 0.5, 0.75, 1].map((f) => {
            const y = pad.t + ih - f * ih
            return (
              <g key={f}>
                <line x1={pad.l} x2={W - pad.r} y1={y} y2={y} stroke="currentColor" className="text-charcoal/8" />
                <text x={pad.l - 6} y={y + 3} textAnchor="end" className="fill-stone text-[9px]">
                  {format(max * f)}
                </text>
              </g>
            )
          })}
          {labels.map((l, i) => (
            <g key={l + i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={pad.l + i * slot} y={pad.t} width={slot} height={ih} fill="transparent" />
              {series.map((s, j) => {
                const v = Number(s.values[i]) || 0
                const h = (Math.max(0, v) / max) * ih
                return (
                  <rect
                    key={s.name}
                    x={pad.l + i * slot + (slot - bw * series.length) / 2 + j * bw}
                    y={pad.t + ih - h}
                    width={bw - 1}
                    height={h}
                    rx={1}
                    fill={s.color}
                    opacity={hover == null || hover === i ? 1 : 0.45}
                  />
                )
              })}
              {i % every === 0 && (
                <text x={pad.l + i * slot + slot / 2} y={H - 8} textAnchor="middle" className="fill-stone text-[9px]">
                  {l}
                </text>
              )}
            </g>
          ))}
        </svg>
      </div>
      {hover != null && (
        <div className="pointer-events-none absolute top-1 right-2 rounded-[3px] bg-charcoal px-2.5 py-1.5 text-[0.72rem] text-ivory shadow" aria-hidden>
          <p className="font-semibold">{labels[hover]}</p>
          {series.map((s) => (
            <p key={s.name}>
              {s.name}: {format(s.values[hover])}
            </p>
          ))}
        </div>
      )}
      {series.length > 1 && <Legend series={series} />}
      <SrTable caption={caption} labels={labels} series={series} format={format} />
    </figure>
  )
}

/** Line(s) over time with a soft area under the first series. */
export function LineChart({ labels, series, height = 200, format = compact, caption = 'Chart', maxValue, testId }) {
  const gid = useId().replace(/:/g, '')
  const [hover, setHover] = useState(null)
  const max = maxValue ?? niceMax(Math.max(0, ...series.flatMap((s) => s.values.map(Number))))
  const n = labels.length
  const W = 640
  const H = height
  const pad = { l: 44, r: 10, t: 10, b: 26 }
  const iw = W - pad.l - pad.r
  const ih = H - pad.t - pad.b
  const x = (i) => pad.l + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw)
  const y = (v) => pad.t + ih - (Math.max(0, Number(v) || 0) / max) * ih
  const every = Math.ceil(n / 10)
  return (
    <figure className="relative" data-testid={testId}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full"
        role="img"
        aria-label={caption}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          const px = ((e.clientX - r.left) / r.width) * W
          const i = Math.round(((px - pad.l) / iw) * (n - 1))
          setHover(i >= 0 && i < n ? i : null)
        }}
      >
        <defs>
          <linearGradient id={`g${gid}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={series[0]?.color} stopOpacity="0.25" />
            <stop offset="100%" stopColor={series[0]?.color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={pad.l} x2={W - pad.r} y1={pad.t + ih - f * ih} y2={pad.t + ih - f * ih} stroke="currentColor" className="text-charcoal/8" />
            <text x={pad.l - 6} y={pad.t + ih - f * ih + 3} textAnchor="end" className="fill-stone text-[9px]">
              {format(max * f)}
            </text>
          </g>
        ))}
        {n > 0 && series[0] && (
          <path
            d={`M${x(0)},${pad.t + ih} ${series[0].values.map((v, i) => `L${x(i)},${y(v)}`).join(' ')} L${x(n - 1)},${pad.t + ih} Z`}
            fill={`url(#g${gid})`}
          />
        )}
        {series.map((s) => (
          <polyline
            key={s.name}
            points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')}
            fill="none"
            stroke={s.color}
            strokeWidth="2"
            strokeDasharray={s.dashed ? '4 3' : undefined}
            strokeLinejoin="round"
          />
        ))}
        {labels.map((l, i) =>
          i % every === 0 || i === n - 1 ? (
            <text key={l + i} x={x(i)} y={H - 8} textAnchor="middle" className="fill-stone text-[9px]">
              {l}
            </text>
          ) : null,
        )}
        {hover != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} stroke="currentColor" className="text-charcoal/25" />
            {series.map((s) => (
              <circle key={s.name} cx={x(hover)} cy={y(s.values[hover])} r="3.5" fill={s.color} />
            ))}
          </g>
        )}
      </svg>
      {hover != null && (
        <div className="pointer-events-none absolute top-1 right-2 rounded-[3px] bg-charcoal px-2.5 py-1.5 text-[0.72rem] text-ivory shadow" aria-hidden>
          <p className="font-semibold">{labels[hover]}</p>
          {series.map((s) => (
            <p key={s.name}>
              {s.name}: {format(s.values[hover])}
            </p>
          ))}
        </div>
      )}
      {series.length > 1 && <Legend series={series} />}
      <SrTable caption={caption} labels={labels} series={series} format={format} />
    </figure>
  )
}

/** Ranked horizontal bars: [{ label, value, hint }] */
export function HBars({ items, format = compact, color = 'var(--color-gold)', empty = 'No data for this period.', testId }) {
  const max = Math.max(0, ...items.map((i) => Number(i.value) || 0)) || 1
  if (!items.length) return <p className="px-1 py-4 text-sm text-mist">{empty}</p>
  return (
    <ul className="space-y-3" data-testid={testId}>
      {items.map((i) => (
        <li key={i.label}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate text-charcoal">{i.label}</span>
            <span className="shrink-0 tabular-nums text-charcoal">{format(i.value)}</span>
          </div>
          <div className="mt-1 h-2 rounded-full bg-charcoal/6" aria-hidden>
            <div className="h-2 rounded-full" style={{ width: `${Math.max(1.5, ((Number(i.value) || 0) / max) * 100)}%`, background: color }} />
          </div>
          {i.hint && <p className="mt-0.5 text-[0.72rem] text-stone">{i.hint}</p>}
        </li>
      ))}
    </ul>
  )
}

/** Proportion bar, e.g. bookings by status: [{ label, value, color }] */
export function StackBar({ items, testId }) {
  const total = items.reduce((a, i) => a + (Number(i.value) || 0), 0)
  return (
    <div data-testid={testId}>
      <div className="flex h-3 overflow-hidden rounded-full bg-charcoal/6" role="img" aria-label={items.map((i) => `${i.label}: ${i.value}`).join(', ')}>
        {total > 0 && items.map((i) => (Number(i.value) > 0 ? <div key={i.label} style={{ width: `${(i.value / total) * 100}%`, background: i.color }} /> : null))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-stone">
        {items.map((i) => (
          <li key={i.label} className="flex items-center gap-1.5">
            <span aria-hidden className="h-2.5 w-2.5 rounded-sm" style={{ background: i.color }} />
            {i.label} <strong className="font-semibold text-charcoal tabular-nums">{i.value}</strong>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Legend({ series }) {
  return (
    <figcaption className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-stone">
      {series.map((s) => (
        <span key={s.name} className="flex items-center gap-1.5">
          <span aria-hidden className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />
          {s.name}
        </span>
      ))}
    </figcaption>
  )
}

export const CHART = {
  gold: 'var(--color-gold)',
  forest: 'var(--color-forest)',
  sage: 'var(--color-sage)',
  charcoal: 'var(--color-charcoal)',
  stone: 'var(--color-stone)',
  danger: 'var(--color-danger)',
  moss: 'var(--color-moss)',
}
