import { site } from '../config/site'
import { formatDate, formatPrice } from '../lib/format'

/** Display helpers for the admin area (resort time zone, Indian formats). */

export const RESORT_TIME_ZONE = 'Asia/Kolkata'

export const STATUS_META = {
  pending: { label: 'Pending', badge: 'bg-gold/15 text-gold-deep', dot: 'bg-gold' },
  confirmed: { label: 'Confirmed', badge: 'bg-sage/20 text-forest', dot: 'bg-moss' },
  checked_in: { label: 'Checked in', badge: 'bg-forest text-ivory', dot: 'bg-gold-soft' },
  checked_out: { label: 'Checked out', badge: 'bg-charcoal/6 text-stone', dot: 'bg-mist' },
  cancelled: { label: 'Cancelled', badge: 'bg-danger/10 text-danger', dot: 'bg-danger' },
  no_show: { label: 'No-show', badge: 'bg-danger/6 text-danger/80', dot: 'bg-danger/50' },
}

export const statusLabel = (status) => STATUS_META[status]?.label ?? status

export const SOURCE_LABEL = { website: 'Website', phone: 'Phone', walk_in: 'Walk-in' }

export const FACILITY_LABEL = { active: 'Active', maintenance: 'Maintenance', inactive: 'Inactive' }

export const money = (amount, currency = 'INR') => formatPrice(amount, currency) ?? '—'

export const day = (iso) => formatDate(iso, { day: 'numeric', month: 'short', year: 'numeric' })
export const dayLong = (iso) => formatDate(iso, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

/** Timestamp (timestamptz) shown in resort time, e.g. "5 Oct 2026, 1:14 am". */
export function dateTime(value) {
  if (!value) return null
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return null
  return new Intl.DateTimeFormat(site.locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: RESORT_TIME_ZONE,
  }).format(d)
}

/** '2026-10-25' → '25 Oct' (year added when it isn't the current year). */
export function shortDay(iso) {
  if (!iso) return '—'
  const sameYear = iso.slice(0, 4) === String(new Date().getFullYear())
  return formatDate(iso, sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' })
}

/** Calendar day of a timestamp in resort time, e.g. "5 Oct 2026". */
export function dayOf(value, { short = false } = {}) {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return '—'
  const year = short && d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric'
  return new Intl.DateTimeFormat(site.locale, { day: 'numeric', month: 'short', year, timeZone: RESORT_TIME_ZONE }).format(d)
}

/** '+919876543210' → '+91 98765 43210' */
export function phone(value) {
  const m = /^\+91(\d{5})(\d{5})$/.exec(value || '')
  return m ? `+91 ${m[1]} ${m[2]}` : value || '—'
}

/** '14:00:00' → '2:00 pm' */
export function clockTime(value) {
  if (!value) return null
  const [h, m] = value.split(':').map(Number)
  if (Number.isNaN(h)) return value
  const d = new Date(2000, 0, 1, h, m || 0)
  return new Intl.DateTimeFormat(site.locale, { hour: 'numeric', minute: '2-digit' }).format(d)
}

export const initials = (name) =>
  (name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('')

/** Greeting by the resort's clock. */
export function greeting() {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: RESORT_TIME_ZONE }).format(new Date()))
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
}

/** Current time at the resort as 'HH:MM' (24h), for comparing with settings times. */
export function resortClock() {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: RESORT_TIME_ZONE }).format(new Date())
}

/** Whole nights between two ISO dates (b − a). */
export function nightsBetweenISO(a, b) {
  const [y1, m1, d1] = a.split('-').map(Number)
  const [y2, m2, d2] = b.split('-').map(Number)
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000)
}

/** Money with paise, for bills and invoices: ₹1,234.50 */
export function money2(amount) {
  if (amount == null || Number.isNaN(Number(amount))) return '—'
  return new Intl.NumberFormat(site.locale, { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(amount))
}

/** '12.00' → '12%', '2.5' → '2.5%' */
export const percent = (v) => (v == null ? '—' : `${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}%`)
