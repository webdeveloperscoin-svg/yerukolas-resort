import { Link, useNavigate } from 'react-router-dom'
import { StatusBadge } from './ui'
import { day, dayOf, money, phone, shortDay } from '../format'

export const bookingPath = (reference) => `/admin/bookings/${encodeURIComponent(reference)}`

const th = 'py-3 text-left font-semibold text-stone uppercase whitespace-nowrap'
const td = 'py-3.5 align-top'
const nights = (n) => `${n} night${n === 1 ? '' : 's'}`

/**
 * Column sets:
 *   compact (dashboard): reference, guest, room, check-in, check-out, guests, status, amount
 *   full (bookings page): + phone, room type and assigned room separately, created date
 */
const COLUMNS = {
  reference: {
    label: 'Reference',
    first: true,
    cell: (b) => (
      <Link
        to={bookingPath(b.reference)}
        className="font-medium tracking-[0.02em] whitespace-nowrap text-charcoal tabular-nums underline-offset-4 hover:text-gold-deep hover:underline"
      >
        {b.reference}
      </Link>
    ),
  },
  guest: { label: 'Guest', cell: (b) => <p className="max-w-[11rem] truncate text-charcoal">{b.guest_name}</p> },
  phone: { label: 'Phone', cell: (b) => <span className="whitespace-nowrap tabular-nums">{phone(b.guest_phone)}</span> },
  room: {
    label: 'Room',
    cell: (b) => (
      <>
        <p className="whitespace-nowrap text-charcoal">{b.room_name}</p>
        <p className="mt-0.5 text-xs whitespace-nowrap text-stone">{b.room_type_name}</p>
      </>
    ),
  },
  roomType: { label: 'Room type', cell: (b) => <span className="block max-w-[6.5rem]">{b.room_type_name}</span> },
  assigned: { label: 'Room', cell: (b) => <span className="whitespace-nowrap text-charcoal">{b.room_name}</span> },
  checkIn: { label: 'Check-in', cell: (b, short) => <span className="whitespace-nowrap tabular-nums">{short ? shortDay(b.check_in) : day(b.check_in)}</span> },
  checkOut: {
    label: 'Check-out',
    cell: (b, short) => (
      <span className="whitespace-nowrap tabular-nums">
        {short ? shortDay(b.check_out) : day(b.check_out)}
        <span className="mt-0.5 block text-xs text-stone">{nights(b.nights)}</span>
      </span>
    ),
  },
  guests: { label: 'Guests', right: true, cell: (b) => <span className="tabular-nums">{b.guests}</span> },
  status: { label: 'Status', cell: (b) => <StatusBadge status={b.status} /> },
  amount: {
    label: 'Amount',
    right: true,
    cell: (b) => <span className="font-medium whitespace-nowrap text-charcoal tabular-nums">{money(b.estimated_total, b.currency)}</span>,
  },
  created: { label: 'Created', last: true, cell: (b) => <span className="whitespace-nowrap text-stone tabular-nums">{dayOf(b.created_at, { short: true })}</span> },
}

const SETS = {
  compact: ['reference', 'guest', 'room', 'checkIn', 'checkOut', 'guests', 'status', 'amount'],
  full: ['reference', 'guest', 'phone', 'roomType', 'assigned', 'checkIn', 'checkOut', 'guests', 'status', 'amount', 'created'],
}

/** A whole row opens the booking; the reference is also a real link for keyboards. */
export default function BookingsTable({ rows, compact = false }) {
  const navigate = useNavigate()
  const keys = SETS[compact ? 'compact' : 'full']
  const pad = compact ? 'px-4' : 'px-2.5' // the full table has 11 columns: keep it within a laptop screen
  const head = compact ? 'text-[0.68rem] tracking-[0.12em]' : 'text-[0.64rem] tracking-[0.07em]'

  return (
    <div className="overflow-x-auto">
      <table className={`w-full border-collapse ${compact ? 'min-w-[860px] text-sm' : 'min-w-[960px] text-[0.83rem]'}`} data-testid="bookings-table">
        <thead className="border-b border-charcoal/8 bg-cream/60">
          <tr>
            {keys.map((k, i) => (
              <th
                key={k}
                scope="col"
                data-col={k}
                className={`${th} ${head} ${pad} ${COLUMNS[k].right ? 'text-right' : ''} ${i === 0 ? 'pl-5' : ''} ${i === keys.length - 1 ? 'pr-5' : ''}`}
              >
                {COLUMNS[k].label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-charcoal/6">
          {rows.map((b) => (
            <tr
              key={b.id}
              onClick={(e) => {
                if (e.target.closest('a')) return
                navigate(bookingPath(b.reference))
              }}
              className="cursor-pointer transition-colors hover:bg-cream/70"
            >
              {keys.map((k, i) => (
                <td
                  key={k}
                  data-col={k}
                  className={`${td} ${pad} ${COLUMNS[k].right ? 'text-right' : ''} ${i === 0 ? 'pl-5' : ''} ${i === keys.length - 1 ? 'pr-5' : ''}`}
                >
                  {COLUMNS[k].cell(b, !compact)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
