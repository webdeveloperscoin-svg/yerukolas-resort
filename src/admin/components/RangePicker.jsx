import { useEffect, useState } from 'react'
import { RESORT_TIME_ZONE } from '../format'

/* Date ranges for the dashboard and reports, in resort dates (India). */

export const RANGE_PRESETS = [
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['7d', 'Last 7 days'],
  ['30d', 'Last 30 days'],
  ['month', 'This month'],
  ['last_month', 'Last month'],
  ['year', 'This year'],
  ['custom', 'Custom'],
]

/** Today at the resort as YYYY-MM-DD. */
export function resortToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: RESORT_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

export function shiftDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

/** { from, to } for a preset (custom keeps the given dates). */
export function rangeFor(preset, today = resortToday(), custom = {}) {
  const [y, m] = today.split('-').map(Number)
  const first = `${today.slice(0, 7)}-01`
  switch (preset) {
    case 'today':
      return { from: today, to: today }
    case 'yesterday':
      return { from: shiftDays(today, -1), to: shiftDays(today, -1) }
    case '7d':
      return { from: shiftDays(today, -6), to: today }
    case '30d':
      return { from: shiftDays(today, -29), to: today }
    case 'month':
      return { from: first, to: today }
    case 'last_month': {
      const end = shiftDays(first, -1)
      return { from: `${end.slice(0, 7)}-01`, to: end }
    }
    case 'year':
      return { from: `${y}-01-01`, to: today }
    case 'custom':
      return { from: custom.from || shiftDays(today, -29), to: custom.to || today }
    default:
      return { from: shiftDays(today, -29), to: today, m }
  }
}

/** Reads/writes ?range=…&from=…&to=… */
export function rangeFromParams(params, fallback = '30d') {
  const preset = RANGE_PRESETS.some(([k]) => k === params.get('range')) ? params.get('range') : fallback
  const iso = /^\d{4}-\d{2}-\d{2}$/
  const custom = { from: iso.test(params.get('from') || '') ? params.get('from') : '', to: iso.test(params.get('to') || '') ? params.get('to') : '' }
  return { preset, ...rangeFor(preset, resortToday(), custom) }
}

const input = 'h-9 rounded-[3px] bg-paper px-2.5 text-sm text-charcoal ring-1 ring-charcoal/15 focus:ring-gold focus:outline-none'

/**
 * Preset chips + custom from/to.
 * onChange({ preset, from, to })
 */
export default function RangePicker({ value, onChange, className = '' }) {
  const [draft, setDraft] = useState({ from: value.from, to: value.to })
  useEffect(() => setDraft({ from: value.from, to: value.to }), [value.from, value.to])
  const invalid = value.preset === 'custom' && draft.from && draft.to && draft.to < draft.from
  return (
    <div className={`flex flex-col gap-3 ${className}`} data-testid="range-picker">
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Date range">
        {RANGE_PRESETS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={value.preset === key}
            data-range={key}
            onClick={() => onChange({ preset: key, ...rangeFor(key, resortToday(), draft) })}
            className={`h-8 rounded-full px-3.5 text-[0.78rem] transition-colors ${
              value.preset === key ? 'bg-charcoal text-ivory' : 'bg-paper text-stone ring-1 ring-charcoal/12 hover:text-charcoal'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {value.preset === 'custom' && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!invalid && draft.from && draft.to) onChange({ preset: 'custom', from: draft.from, to: draft.to })
          }}
        >
          <label className="text-xs text-stone">
            From
            <input id="range-from" type="date" value={draft.from} max={draft.to || undefined} onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))} className={`${input} ml-2`} />
          </label>
          <label className="text-xs text-stone">
            To
            <input id="range-to" type="date" value={draft.to} min={draft.from || undefined} onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))} className={`${input} ml-2`} />
          </label>
          <button type="submit" disabled={invalid} className="h-9 rounded-[3px] bg-charcoal px-3.5 text-[0.78rem] font-semibold text-ivory disabled:opacity-50" data-testid="range-apply">
            Apply
          </button>
          {invalid && <p role="alert" className="w-full text-xs text-danger">The end date must be on or after the start date.</p>}
        </form>
      )}
    </div>
  )
}
