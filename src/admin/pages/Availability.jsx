import { Fragment, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, CalendarDays } from 'lucide-react'
import { listCalendarBookings, listCalendarHall, listCalendarRoomBlocks, listRoomNames } from '../api'
import { useAdminQuery, useAdminTitle } from '../useAdminQuery'
import { AdminButton, Card, ErrorState, PageHeader, RefreshButton, Spinner } from '../components/ui'
import { resortToday, shiftDays } from '../components/RangePicker'
import { HALL_STATUS_META } from '../hallFormat'
import { clockTime, statusLabel } from '../format'

/* -----------------------------------------------------------------------------
   /admin/availability — who is in which room, and when the hall is taken.
   Rooms 1–7 down the side, dates across; the Function Hall has its own calendar
   (it is never one of the guest rooms). Read-only: open a booking to change it.
----------------------------------------------------------------------------- */

const ISO = /^\d{4}-\d{2}-\d{2}$/
const SPANS = [7, 14, 30]

const CELL = {
  available: { label: 'Available', cls: 'bg-paper', swatch: 'bg-paper ring-1 ring-charcoal/15' },
  pending: { label: 'Requested (pending)', cls: 'bg-gold/20 text-gold-deep', swatch: 'bg-gold/30' },
  booked: { label: 'Booked', cls: 'bg-sage/35 text-forest', swatch: 'bg-sage/50' },
  checked_in: { label: 'Checked in', cls: 'bg-forest text-ivory', swatch: 'bg-forest' },
  checked_out: { label: 'Checked out', cls: 'bg-charcoal/10 text-stone', swatch: 'bg-charcoal/15' },
  maintenance: { label: 'Maintenance', cls: 'bg-danger/12 text-danger [background-image:repeating-linear-gradient(135deg,transparent_0_5px,rgba(166,61,49,0.12)_5px_10px)]', swatch: 'bg-danger/25' },
  inactive: { label: 'Inactive room', cls: 'bg-charcoal/[0.06] text-mist', swatch: 'bg-charcoal/10' },
}

function days(start, n) {
  return Array.from({ length: n }, (_, i) => shiftDays(start, i))
}

const dow = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' })
const dnum = (iso) => Number(iso.slice(8, 10))
const mon = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' })

/** Merges consecutive days with the same occupant into cells with colSpan. */
function roomSegments(room, dates, bookings, blocks, today) {
  const out = []
  for (const d of dates) {
    const b = bookings.find((x) => x.room_id === room.id && x.check_in <= d && x.check_out > d)
    const blk = !b && blocks.find((x) => x.room_id === room.id && x.start_date <= d && x.end_date > d)
    let kind
    let key
    if (b) {
      kind = b.status === 'confirmed' ? 'booked' : b.status
      key = `b:${b.id}`
    } else if (blk) {
      kind = 'maintenance'
      key = `k:${blk.id}`
    } else if (room.status === 'inactive') {
      kind = 'inactive'
      key = 'inactive'
    } else if (room.status === 'maintenance' && d >= today) {
      kind = 'maintenance'
      key = 'room-maint'
    } else {
      kind = 'available'
      key = `a:${d}`
    }
    const last = out[out.length - 1]
    if (last && last.key === key && kind !== 'available') last.span += 1
    else out.push({ key, kind, span: 1, booking: b || null, block: blk || null, date: d })
  }
  return out
}

function RoomGrid({ start, span }) {
  const end = shiftDays(start, span)
  const dates = useMemo(() => days(start, span), [start, span])
  const today = resortToday()
  const rooms = useAdminQuery(listRoomNames, [])
  const bookings = useAdminQuery(() => listCalendarBookings(start, end), [start, end])
  const blocks = useAdminQuery(() => listCalendarRoomBlocks(start, end), [start, end])
  const err = rooms.error || bookings.error || blocks.error
  const reload = () => (rooms.reload(), bookings.reload(), blocks.reload())
  if (err) return <ErrorState error={err} onRetry={reload} />
  if (!rooms.data || !bookings.data || !blocks.data) return <Spinner label="Loading the room calendar…" className="py-14" />
  const freeTonight = (d) =>
    rooms.data.filter((r) => roomSegments(r, [d], bookings.data, blocks.data, today)[0].kind === 'available').length
  return (
    <div className="overflow-x-auto" data-testid="room-grid">
      <table className="w-full border-separate border-spacing-0 text-[0.72rem]" style={{ minWidth: 150 + span * 46 }}>
        <thead>
          <tr>
            <th scope="col" className="sticky left-0 z-10 w-36 bg-cream px-3 py-2 text-left text-[0.66rem] font-semibold tracking-[0.12em] text-stone uppercase">Room</th>
            {dates.map((d) => (
              <th
                key={d}
                scope="col"
                className={`min-w-[44px] border-l border-charcoal/6 px-1 py-1.5 text-center font-normal ${d === today ? 'bg-gold/15 text-charcoal' : 'bg-cream text-stone'}`}
                data-date={d}
              >
                <span className="block text-[0.6rem] uppercase">{dow(d)}</span>
                <span className="block text-sm font-semibold text-charcoal">{dnum(d)}</span>
                {(dnum(d) === 1 || d === start) && <span className="block text-[0.58rem] uppercase">{mon(d)}</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rooms.data.map((r) => (
            <tr key={r.id} data-testid="grid-room" data-room={r.name}>
              <th scope="row" className="sticky left-0 z-10 border-t border-charcoal/6 bg-paper px-3 py-2 text-left font-normal">
                <Link to={`/admin/rooms/${r.id}`} className="block text-sm font-medium text-charcoal hover:text-gold-deep">{r.name}</Link>
                <span className="block truncate text-[0.66rem] text-stone">{r.room_type_name}</span>
              </th>
              {roomSegments(r, dates, bookings.data, blocks.data, today).map((s) => {
                const meta = CELL[s.kind]
                const title = s.booking
                  ? `${s.booking.reference} · ${s.booking.guest_name} · ${statusLabel(s.booking.status)} · ${s.booking.check_in} → ${s.booking.check_out}`
                  : s.block
                    ? `Maintenance${s.block.reason ? `: ${s.block.reason}` : ''} (${s.block.start_date} → ${s.block.end_date})`
                    : meta.label
                return (
                  <td key={s.key + s.date} colSpan={s.span} title={title} data-kind={s.kind} data-date={s.date} className="border-t border-l border-charcoal/6 p-0.5 align-middle">
                    {s.booking ? (
                      <Link
                        to={`/admin/bookings/${encodeURIComponent(s.booking.reference)}`}
                        className={`block h-9 truncate rounded-[3px] px-1.5 py-1 leading-tight ${meta.cls}`}
                        data-testid="grid-booking"
                        data-ref={s.booking.reference}
                      >
                        <span className="block truncate font-semibold">{s.booking.guest_name}</span>
                        <span className="block truncate text-[0.6rem] opacity-80">{s.booking.reference}</span>
                      </Link>
                    ) : (
                      <div className={`h-9 rounded-[3px] px-1.5 py-1 leading-tight ${meta.cls}`}>
                        {s.kind === 'maintenance' && s.span > 1 && <span className="block truncate text-[0.62rem] font-semibold">{s.block?.reason || 'Maintenance'}</span>}
                        {s.kind === 'inactive' && s.span > 2 && <span className="block truncate text-[0.62rem]">Inactive</span>}
                      </div>
                    )}
                  </td>
                )
              })}
            </tr>
          ))}
          <tr>
            <th scope="row" className="sticky left-0 z-10 border-t border-charcoal/12 bg-cream px-3 py-2 text-left text-[0.66rem] font-semibold tracking-[0.1em] text-stone uppercase">Free rooms</th>
            {dates.map((d) => (
              <td key={d} className="border-t border-l border-charcoal/12 bg-cream py-2 text-center text-sm font-semibold tabular-nums text-charcoal" data-testid="free-count" data-date={d}>
                {freeTonight(d)}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  )
}

// --- Function Hall -----------------------------------------------------------------
const H0 = 0 // each day row is 00:00 → 24:00; events past midnight continue on the next row
const pct = (mins) => `${(Math.max(0, Math.min(24 * 60, mins)) / (24 * 60)) * 100}%`
/** minutes since 06:00 of `day` for a resort-local timestamp string */
function minutesFrom(day, ts) {
  const [d, t] = String(ts).slice(0, 16).split('T')
  const [h, m] = t.split(':').map(Number)
  const dayDiff = Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000)
  return dayDiff * 1440 + h * 60 + m - H0 * 60
}

function HallCalendar({ start, span }) {
  const end = shiftDays(start, span)
  const dates = useMemo(() => days(start, span), [start, span])
  const today = resortToday()
  const q = useAdminQuery(() => listCalendarHall(start, end), [start, end])
  if (q.error) return <ErrorState error={q.error} onRetry={q.reload} />
  if (!q.data) return <Spinner label="Loading the hall calendar…" className="py-14" />
  const { events, blocks } = q.data
  return (
    <div className="overflow-x-auto" data-testid="hall-calendar">
      <div className="min-w-[720px]">
        <div className="ml-28 flex text-[0.6rem] text-stone">
          {Array.from({ length: 8 }, (_, i) => (
            <span key={i} className="flex-1 border-l border-charcoal/8 pl-1">{String((H0 + i * 3) % 24).padStart(2, '0')}:00</span>
          ))}
        </div>
        {dates.map((d) => {
          const items = events
            .map((e) => ({ e, s: minutesFrom(d, e.starts_at), f: minutesFrom(d, e.ends_at), b: minutesFrom(d, e.buffer_ends_at) }))
            .filter((x) => x.b > 0 && x.s < 1440)
          const closed = blocks.map((k) => ({ k, s: minutesFrom(d, k.starts_at), f: minutesFrom(d, k.ends_at) })).filter((x) => x.f > 0 && x.s < 1440)
          return (
            <div key={d} className="flex items-stretch border-t border-charcoal/6" data-testid="hall-day" data-date={d}>
              <div className={`w-28 shrink-0 px-2 py-2 text-xs ${d === today ? 'bg-gold/15 font-semibold text-charcoal' : 'text-stone'}`}>
                {dow(d)} {dnum(d)} {mon(d)}
              </div>
              <div className="relative h-12 flex-1 bg-paper">
                {Array.from({ length: 8 }, (_, i) => (
                  <span key={i} aria-hidden className="absolute top-0 bottom-0 border-l border-charcoal/6" style={{ left: `${(i / 8) * 100}%` }} />
                ))}
                {closed.map(({ k, s, f }) => (
                  <div
                    key={k.id}
                    title={`Closed${k.reason ? `: ${k.reason}` : ''}`}
                    data-testid="hall-closed"
                    className="absolute top-0 bottom-0 bg-danger/12 [background-image:repeating-linear-gradient(135deg,transparent_0_5px,rgba(166,61,49,0.14)_5px_10px)]"
                    style={{ left: pct(s), width: `calc(${pct(f)} - ${pct(s)})` }}
                  >
                    <span className="block truncate px-1 pt-0.5 text-[0.6rem] font-semibold text-danger">Closed{k.reason ? ` · ${k.reason}` : ''}</span>
                  </div>
                ))}
                {items.map(({ e, s, f, b }) => (
                  <Fragment key={e.id + d}>
                    <div
                      aria-hidden
                      title={`${e.buffer_minutes}-minute setup/cleaning gap`}
                      className="absolute top-2 bottom-2 rounded-r-[3px] bg-charcoal/10 [background-image:repeating-linear-gradient(90deg,transparent_0_3px,rgba(29,28,26,0.08)_3px_6px)]"
                      style={{ left: pct(f), width: `calc(${pct(b)} - ${pct(f)})` }}
                      data-testid="hall-buffer"
                    />
                    <Link
                      to={`/admin/function-hall/bookings/${e.id}`}
                      title={`${e.reference} · ${e.guest_name} · ${clockTime(e.start_time)}–${clockTime(e.end_time)} · ${HALL_STATUS_META[e.status]?.label}`}
                      className={`absolute top-1.5 bottom-1.5 overflow-hidden rounded-[3px] px-1.5 text-[0.62rem] leading-tight ${
                        e.status === 'pending' ? 'bg-gold/30 text-gold-deep' : e.status === 'completed' ? 'bg-charcoal/15 text-stone' : 'bg-forest text-ivory'
                      }`}
                      style={{ left: pct(s), width: `calc(${pct(f)} - ${pct(s)})` }}
                      data-testid="hall-event"
                      data-ref={e.reference}
                    >
                      <span className="block truncate pt-0.5 font-semibold">{e.guest_name}</span>
                      <span className="block truncate opacity-85">{clockTime(e.start_time)}–{clockTime(e.end_time)}{e.event_type ? ` · ${e.event_type}` : ''}</span>
                    </Link>
                  </Fragment>
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default function Availability() {
  useAdminTitle('Availability')
  const [params, setParams] = useSearchParams()
  const today = resortToday()
  const start = ISO.test(params.get('start') || '') ? params.get('start') : today
  const span = SPANS.includes(Number(params.get('days'))) ? Number(params.get('days')) : 14
  const view = params.get('view') === 'hall' ? 'hall' : 'rooms'
  const set = (change) => {
    const next = { start, days: span, view, ...change }
    const p = new URLSearchParams()
    if (next.start !== today) p.set('start', next.start)
    if (next.days !== 14) p.set('days', String(next.days))
    if (next.view !== 'rooms') p.set('view', next.view)
    setParams(p, { replace: true })
  }
  const step = span === 30 ? 30 : 7
  const [nonce, setNonce] = useState(0)
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Calendar"
        title="Availability"
        description="Rooms 1–7 by night, and the Function Hall by time. Open a booking to change it."
        actions={<RefreshButton onClick={() => setNonce((n) => n + 1)} loading={false} />}
      />
      <div className="flex flex-wrap items-center gap-2" data-testid="calendar-nav">
        <div role="tablist" aria-label="Calendar" className="mr-2 flex gap-1.5">
          {[
            ['rooms', 'Rooms'],
            ['hall', 'Function Hall'],
          ].map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={view === k} data-view={k} onClick={() => set({ view: k })} className={`h-9 rounded-full px-4 text-sm ${view === k ? 'bg-charcoal text-ivory' : 'bg-paper text-stone ring-1 ring-charcoal/12'}`}>
              {l}
            </button>
          ))}
        </div>
        <AdminButton icon={ChevronLeft} onClick={() => set({ start: shiftDays(start, -step) })} data-testid="cal-prev">Previous</AdminButton>
        <AdminButton icon={CalendarDays} onClick={() => set({ start: today })} data-testid="cal-today">Today</AdminButton>
        <AdminButton onClick={() => set({ start: shiftDays(start, step) })} data-testid="cal-next">
          Next <ChevronRight aria-hidden size={15} />
        </AdminButton>
        <label className="text-xs text-stone">
          <span className="sr-only">Start date</span>
          <input id="cal-start" type="date" value={start} onChange={(e) => ISO.test(e.target.value) && set({ start: e.target.value })} className="h-9 rounded-[3px] bg-paper px-2.5 text-sm text-charcoal ring-1 ring-charcoal/12" />
        </label>
        <select id="cal-days" aria-label="Days shown" value={span} onChange={(e) => set({ days: Number(e.target.value) })} className="h-9 rounded-[3px] bg-paper px-2.5 text-sm ring-1 ring-charcoal/12">
          {SPANS.map((n) => (
            <option key={n} value={n}>{n} days</option>
          ))}
        </select>
      </div>
      {view === 'rooms' ? (
        <Card>
          <RoomGrid key={nonce} start={start} span={span} />
          <ul className="flex flex-wrap gap-x-5 gap-y-2 border-t border-charcoal/8 px-5 py-3 text-xs text-stone" data-testid="grid-legend">
            {['available', 'pending', 'booked', 'checked_in', 'checked_out', 'maintenance', 'inactive'].map((k) => (
              <li key={k} className="flex items-center gap-1.5">
                <span aria-hidden className={`h-3 w-4 rounded-sm ${CELL[k].swatch}`} />
                {CELL[k].label}
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        <Card>
          <HallCalendar key={nonce} start={start} span={span} />
          <ul className="flex flex-wrap gap-x-5 gap-y-2 border-t border-charcoal/8 px-5 py-3 text-xs text-stone">
            <li className="flex items-center gap-1.5"><span aria-hidden className="h-3 w-4 rounded-sm bg-forest" />Confirmed / in progress</li>
            <li className="flex items-center gap-1.5"><span aria-hidden className="h-3 w-4 rounded-sm bg-gold/40" />Requested (pending)</li>
            <li className="flex items-center gap-1.5"><span aria-hidden className="h-3 w-4 rounded-sm bg-charcoal/15" />Completed</li>
            <li className="flex items-center gap-1.5"><span aria-hidden className="h-3 w-4 rounded-sm bg-charcoal/10" />Setup / cleaning gap</li>
            <li className="flex items-center gap-1.5"><span aria-hidden className="h-3 w-4 rounded-sm bg-danger/25" />Closed period</li>
          </ul>
        </Card>
      )}
    </div>
  )
}
