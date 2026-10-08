import { STATUS_META } from './format'

/** Function Hall booking statuses (hall_booking_status). */
export const HALL_STATUS_META = {
  pending: STATUS_META.pending,
  confirmed: STATUS_META.confirmed,
  in_progress: { label: 'In progress', badge: 'bg-forest text-ivory', dot: 'bg-gold-soft' },
  completed: { label: 'Completed', badge: 'bg-charcoal/6 text-stone', dot: 'bg-mist' },
  cancelled: STATUS_META.cancelled,
  no_show: STATUS_META.no_show,
}

export const hallStatusLabel = (s) => HALL_STATUS_META[s]?.label ?? s

export const PRICING_LABEL = { per_hour: 'Per hour', per_event: 'Per event' }

/** '14:00:00' → '14:00' */
export const hhmm = (t) => (t ? String(t).slice(0, 5) : '')
