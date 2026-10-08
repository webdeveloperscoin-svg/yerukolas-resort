import { History } from 'lucide-react'
import { listActivity } from '../api'
import { useAdminQuery } from '../useAdminQuery'
import { Card, ErrorState, Spinner } from './ui'
import { dateTime, money2, statusLabel } from '../format'

const HALL_STATUS = { in_progress: 'In progress', completed: 'Completed' }
const st = (s) => HALL_STATUS[s] ?? statusLabel(s) ?? s

/** Plain-language line for one activity_log entry. */
export function describeActivity(a) {
  const d = a.details || {}
  const amt = (v) => (v == null ? '' : money2(v))
  switch (a.action) {
    case 'booking_created':
    case 'hall_booking_created':
      return `Created (${st(d.status)}${d.source ? `, ${String(d.source).replace('_', '-')}` : ''})`
    case 'room_assigned':
      return `Room changed ${d.from ? `from ${d.from} ` : ''}to ${d.to}`
    case 'charge_added':
      return `Charge added: ${d.description} ${amt(d.amount)}`
    case 'discount_added':
      return `Discount added: ${d.description} ${amt(d.amount)}`
    case 'charge_removed':
      return `Charge removed: ${d.description} ${amt(d.amount)}`
    case 'payment_recorded':
      return `Cash payment ${amt(d.amount)} recorded`
    case 'refund_recorded':
      return `Refund ${amt(d.amount)} recorded`
    case 'payment_voided':
      return `Payment ${amt(d.amount)} voided${d.reason ? ` — ${d.reason}` : ''}`
    case 'invoice_issued':
      return `Invoice ${d.invoice_number} issued (${amt(d.total)})`
    case 'invoice_voided':
      return `Invoice ${d.invoice_number} voided${d.reason ? ` — ${d.reason}` : ''}`
    case 'hall_amount_set':
      return d.to == null ? 'Agreed amount cleared (hall rate applies)' : `Agreed amount set to ${amt(d.to)}`
    case 'price_changed':
      return `Price changed from ${amt(d.from)} to ${amt(d.to)}`
    case 'settings_changed':
      return `Settings changed: ${(d.fields || []).join(', ')}`
    case 'guest_created':
      return 'Guest created'
    case 'guest_archived':
      return 'Guest archived'
    case 'guest_restored':
      return 'Guest restored from archive'
    case 'guest_anonymized':
      return 'Personal details removed (anonymised)'
    case 'guest_deleted':
      return 'Guest deleted'
    default:
      if (/^(booking|hall)_/.test(a.action) && d.to) return `${st(d.from)} → ${st(d.to)}${d.reason ? ` — ${d.reason}` : ''}`
      return a.action.replace(/_/g, ' ')
  }
}

export function ActivityItems({ items }) {
  if (!items.length) return <p className="px-5 py-4 text-sm text-mist">No recorded activity yet.</p>
  return (
    <ol className="divide-y divide-charcoal/6" data-testid="activity-list">
      {items.map((a, i) => (
        <li key={a.id ?? i} className="px-5 py-3">
          <p className="text-sm text-charcoal">
            {describeActivity(a)}
            {a.reference && a.showReference && <span className="ml-1 text-stone">· {a.reference}</span>}
          </p>
          <p className="text-xs text-stone">
            {dateTime(a.at)} · {a.actor_name || 'Website / system'}
          </p>
        </li>
      ))}
    </ol>
  )
}

/** "Activity" card for a booking / hall booking: who did what, when. */
export default function ActivityList({ entityId, reloadKey }) {
  const q = useAdminQuery(() => listActivity(entityId), [entityId, reloadKey])
  return (
    <Card title="Activity" action={<History aria-hidden size={15} className="text-mist" />}>
      {q.error ? <ErrorState error={q.error} onRetry={q.reload} /> : !q.data ? <Spinner className="py-6" /> : <ActivityItems items={q.data} />}
      <p className="border-t border-charcoal/6 px-5 py-2.5 text-[0.72rem] text-mist">Recorded automatically by the database.</p>
    </Card>
  )
}
