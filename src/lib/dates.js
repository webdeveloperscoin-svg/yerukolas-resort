/** Date helpers that work on local calendar dates in YYYY-MM-DD form (no timezone drift). */

export function toISODate(date) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function parseISODate(iso) {
  if (!iso || typeof iso !== 'string') return null
  const [y, m, d] = iso.split('-').map(Number)
  if (!y || !m || !d) return null
  const date = new Date(y, m - 1, d)
  return Number.isNaN(date.getTime()) ? null : date
}

export const todayISO = () => toISODate(new Date())

export function addDaysISO(iso, days) {
  const d = parseISODate(iso)
  if (!d) return ''
  d.setDate(d.getDate() + days)
  return toISODate(d)
}

export function nightsBetween(checkIn, checkOut) {
  const a = parseISODate(checkIn)
  const b = parseISODate(checkOut)
  if (!a || !b) return 0
  return Math.max(0, Math.round((b - a) / 86_400_000))
}
