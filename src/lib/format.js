import { site } from '../config/site'
import { parseISODate } from './dates'

export function formatPrice(amount, currency = site.currency) {
  if (amount == null || Number.isNaN(Number(amount))) return null
  return new Intl.NumberFormat(site.locale, {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  }).format(Number(amount))
}

export function formatDate(iso, options = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) {
  const d = parseISODate(iso)
  if (!d) return '—'
  return new Intl.DateTimeFormat(site.locale, options).format(d)
}

export const formatDateShort = (iso) => formatDate(iso, { day: 'numeric', month: 'short' })

export const pluralize = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
