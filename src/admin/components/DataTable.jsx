import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'

/**
 * Sortable table for reports.
 *   columns: [{ key, label, align: 'right', format(v, row), value(row), sortValue(row) }]
 *   footer:  optional row object rendered as a totals row (same keys)
 */
export default function DataTable({ columns, rows, footer, empty = 'Nothing for this period.', testId, initialSort }) {
  const [sort, setSort] = useState(initialSort ?? null) // { key, dir: 1 | -1 }
  const get = (c, r) => (c.value ? c.value(r) : r[c.key])
  const sorted = useMemo(() => {
    if (!sort) return rows
    const c = columns.find((x) => x.key === sort.key)
    if (!c) return rows
    const sv = (r) => (c.sortValue ? c.sortValue(r) : get(c, r))
    return [...rows].sort((a, b) => {
      const x = sv(a)
      const y = sv(b)
      if (x == null && y == null) return 0
      if (x == null) return 1
      if (y == null) return -1
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * sort.dir
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort, columns])
  const th = 'px-3 py-2.5 text-[0.66rem] font-semibold tracking-[0.1em] text-stone uppercase whitespace-nowrap'
  if (!rows.length) return <p className="px-5 py-6 text-sm text-mist">{empty}</p>
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" data-testid={testId}>
        <thead className="border-b border-charcoal/8 bg-cream/60">
          <tr>
            {columns.map((c, i) => (
              <th key={c.key} scope="col" className={`${th} ${c.align === 'right' ? 'text-right' : 'text-left'} ${i === 0 ? 'pl-5' : ''}`} aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 uppercase hover:text-charcoal print:pointer-events-none"
                  onClick={() => setSort((s) => (s?.key === c.key ? { key: c.key, dir: -s.dir } : { key: c.key, dir: c.align === 'right' ? -1 : 1 }))}
                >
                  {c.label}
                  {sort?.key === c.key && (sort.dir === 1 ? <ArrowUp aria-hidden size={11} /> : <ArrowDown aria-hidden size={11} />)}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-charcoal/6">
          {sorted.map((r, ri) => (
            <tr key={r.id ?? r.key ?? ri} className={r._muted ? 'text-mist' : ''}>
              {columns.map((c, i) => {
                const v = get(c, r)
                return (
                  <td key={c.key} className={`px-3 py-2.5 ${c.align === 'right' ? 'text-right tabular-nums' : ''} ${i === 0 ? 'pl-5' : ''} ${c.nowrap !== false ? 'whitespace-nowrap' : ''}`}>
                    {c.format ? c.format(v, r) : v ?? '—'}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
        {footer && (
          <tfoot className="border-t-2 border-charcoal/15 font-semibold">
            <tr>
              {columns.map((c, i) => {
                const v = footer[c.key]
                return (
                  <td key={c.key} className={`px-3 py-2.5 ${c.align === 'right' ? 'text-right tabular-nums' : ''} ${i === 0 ? 'pl-5' : ''}`}>
                    {v == null ? '' : c.format && typeof v === 'number' ? c.format(v, footer) : v}
                  </td>
                )
              })}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  )
}
