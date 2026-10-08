import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Check, Download, Flag, Play, Plus, SearchX, X } from 'lucide-react'
import { HALL_STATUSES, PAGE_SIZE, cancelHallBooking, completeHallEvent, confirmHallBooking, listHallBookingsAdmin, startHallEvent } from '../api'
import { useAdminQuery } from '../useAdminQuery'
import { AdminButton, Card, Dialog, EmptyState, ErrorState, LoadMore, Notice, SearchInput, Spinner, StatusBadge } from './ui'
import { HALL_STATUS_META, hallStatusLabel } from '../hallFormat'
import { clockTime, day, money2 } from '../format'
import { resortToday } from './RangePicker'
import { downloadCSV } from '../csv'

const ISO = /^\d{4}-\d{2}-\d{2}$/
const selectCls = 'h-10 rounded-[3px] bg-paper px-2.5 text-sm text-charcoal ring-1 ring-charcoal/12 focus:ring-gold focus:outline-none'
const HALL_CANCEL_REASONS = ['Customer cancelled', 'Could not reach the customer', 'Date not available', 'Duplicate request']

/** Which workflow buttons a row offers (the database decides in the end). */
export function hallActions(b, today = resortToday()) {
  return {
    confirm: b.status === 'pending',
    cancel: b.status === 'pending' || b.status === 'confirmed',
    start: b.status === 'confirmed' && today >= b.event_date,
    complete: b.status === 'in_progress',
  }
}

/** Shared dialogs + runner for the hall workflow actions. */
export function useHallWorkflow(onDone) {
  const [dialog, setDialog] = useState(null) // { type, booking }
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const open = (type, booking) => {
    setReason('')
    setError('')
    setDialog({ type, booking })
  }
  const run = async () => {
    if (inFlight.current || !dialog) return
    inFlight.current = true
    setBusy(true)
    setError('')
    const { type, booking: b } = dialog
    try {
      if (type === 'confirm') await confirmHallBooking(b.id)
      if (type === 'cancel') await cancelHallBooking(b.id, reason.trim())
      if (type === 'start') await startHallEvent(b.id)
      if (type === 'complete') await completeHallEvent(b.id)
      setDialog(null)
      onDone({ tone: 'success', text: `${b.reference}: ${{ confirm: 'confirmed', cancel: 'cancelled', start: 'event started', complete: 'event completed' }[type]}.` })
    } catch (err) {
      setError(err.message || 'Something went wrong.')
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }
  const b = dialog?.booking
  const meta = {
    confirm: { title: 'Confirm this hall booking?', text: 'The hall is held for this time (plus the setup/cleaning gap). The database checks capacity, closures and other events first.', button: 'Confirm booking', variant: 'dark' },
    cancel: { title: 'Cancel this hall booking?', text: 'The booking is kept in the records as cancelled and the time is freed. Bookings with cash received can’t be cancelled until those payments are voided.', button: 'Cancel booking', variant: 'danger' },
    start: { title: 'Start the event?', text: 'Marks the event as in progress (the time is recorded). Billing stays open.', button: 'Start event', variant: 'dark' },
    complete: { title: 'Complete the event?', text: 'Only possible when the bill is fully paid. After completing, issue the invoice from the event page.', button: 'Complete event', variant: 'dark' },
  }[dialog?.type] ?? {}
  const element = (
    <Dialog
      open={Boolean(dialog)}
      title={meta.title}
      description={b ? `${b.reference} · ${b.guest_name} · ${day(b.event_date)}, ${clockTime(b.start_time)}–${clockTime(b.end_time)}. ${meta.text}` : ''}
      onClose={() => setDialog(null)}
      busy={busy}
      footer={
        <>
          <AdminButton size="md" onClick={() => setDialog(null)} disabled={busy}>Not now</AdminButton>
          <AdminButton
            size="md"
            variant={meta.variant}
            data-autofocus={dialog?.type !== 'cancel' || undefined}
            disabled={busy || (dialog?.type === 'cancel' && reason.trim().length < 3)}
            onClick={run}
            data-testid="hall-action-confirm"
          >
            {busy ? 'Saving…' : meta.button}
          </AdminButton>
        </>
      }
    >
      {dialog?.type === 'cancel' && (
        <>
          <label htmlFor="hall-cancel-reason" className="text-[0.8rem] font-semibold text-charcoal">
            Reason <span className="font-normal text-stone">(required)</span>
          </label>
          <textarea
            id="hall-cancel-reason"
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="mt-2 w-full rounded-[3px] bg-ivory px-3 py-2 text-sm text-charcoal ring-1 ring-charcoal/15 focus:ring-gold focus:outline-none"
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {HALL_CANCEL_REASONS.map((r) => (
              <button key={r} type="button" onClick={() => setReason(r)} className="rounded-full bg-cream px-2.5 py-1 text-xs text-stone ring-1 ring-charcoal/8 hover:text-charcoal">
                {r}
              </button>
            ))}
          </div>
        </>
      )}
      {error && <p role="alert" className="mt-3 rounded-[3px] bg-danger/8 px-3 py-2 text-sm text-danger" data-testid="hall-action-error">{error}</p>}
    </Dialog>
  )
  return { open, element }
}

/** /admin/function-hall — list of hall bookings with filters and the workflow actions. */
export default function HallBookingsList() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const status = HALL_STATUSES.includes(params.get('status')) ? params.get('status') : ''
  const from = ISO.test(params.get('from') || '') ? params.get('from') : params.has('from') ? '' : params.get('when') === 'all' ? '' : resortToday()
  const to = ISO.test(params.get('to') || '') ? params.get('to') : ''
  const eventType = params.get('event') || ''
  const search = params.get('q') || ''
  const sort = params.get('sort') === 'newest' ? 'newest' : 'upcoming'
  const [input, setInput] = useState(search)
  const [notice, setNotice] = useState(null)

  const setFilter = (change) => {
    const next = { q: search, status, from, to, event: eventType, sort, ...change }
    const p = new URLSearchParams()
    if (next.q) p.set('q', next.q)
    if (next.status) p.set('status', next.status)
    p.set('from', next.from || '')
    if (next.to) p.set('to', next.to)
    if (next.event) p.set('event', next.event)
    if (next.sort === 'newest') p.set('sort', 'newest')
    setParams(p, { replace: true })
  }
  useEffect(() => {
    if (input.trim() === search) return undefined
    const t = setTimeout(() => setFilter({ q: input.trim() }), 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input])

  const filters = { search, status, from, to, eventType, sort }
  const first = useAdminQuery(() => listHallBookingsAdmin(filters), [filters])
  const [more, setMore] = useState({ rows: [], hasMore: null, loading: false })
  useEffect(() => setMore({ rows: [], hasMore: null, loading: false }), [first.data])
  const rows = first.data ? [...first.data.rows, ...more.rows] : null
  const hasMore = more.hasMore ?? first.data?.hasMore ?? false
  const loadMore = async () => {
    setMore((m) => ({ ...m, loading: true }))
    try {
      const page = await listHallBookingsAdmin({ ...filters, offset: rows.length, limit: PAGE_SIZE })
      setMore((m) => ({ rows: [...m.rows, ...page.rows], hasMore: page.hasMore, loading: false }))
    } catch {
      setMore((m) => ({ ...m, loading: false }))
    }
  }
  const flow = useHallWorkflow((n) => {
    setNotice(n)
    first.reload()
  })
  const today = resortToday()
  const th = 'px-3 py-3 text-left text-[0.66rem] font-semibold tracking-[0.12em] text-stone uppercase whitespace-nowrap'

  const exportCsv = async () => {
    const all = await listHallBookingsAdmin({ ...filters, limit: 5000 })
    downloadCSV(`hall-bookings-${today}.csv`, all.rows, [
      { label: 'Reference', key: 'reference' },
      { label: 'Customer', key: 'guest_name' },
      { label: 'Phone', key: 'guest_phone' },
      { label: 'Event type', key: 'event_type' },
      { label: 'Date', key: 'event_date' },
      { label: 'Start', key: 'start_time' },
      { label: 'End', key: 'end_time' },
      { label: 'Hours', key: 'booked_hours' },
      { label: 'Attendees', key: 'expected_attendees' },
      { label: 'Amount', value: (r) => r.total ?? r.estimated_charge },
      { label: 'Paid', key: 'amount_paid' },
      { label: 'Balance', key: 'balance_due' },
      { label: 'Status', value: (r) => hallStatusLabel(r.status) },
      { label: 'Source', key: 'source' },
    ])
  }

  return (
    <Card
      title="Hall bookings"
      action={
        <div className="flex items-center gap-2">
          <AdminButton icon={Download} onClick={exportCsv} data-testid="hall-csv">CSV</AdminButton>
          <AdminButton variant="dark" icon={Plus} to="/admin/bookings/new?type=hall" data-testid="new-hall-booking">New hall booking</AdminButton>
        </div>
      }
    >
      <div className="space-y-3 border-b border-charcoal/8 px-5 py-4">
        <div role="tablist" aria-label="Filter by status" className="flex flex-wrap gap-1.5">
          {['', ...HALL_STATUSES].map((s) => (
            <button
              key={s || 'all'}
              type="button"
              role="tab"
              aria-selected={status === s}
              onClick={() => setFilter({ status: s })}
              className={`h-8 rounded-full px-3.5 text-[0.78rem] ${status === s ? 'bg-charcoal text-ivory' : 'bg-paper text-stone ring-1 ring-charcoal/10 hover:text-charcoal'}`}
            >
              {s ? hallStatusLabel(s) : 'All'}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-2" data-testid="hall-filters">
          <SearchInput id="hall-search" value={input} onChange={setInput} placeholder="Reference, customer, phone, organisation" className="w-full sm:w-72" />
          <label className="text-xs text-stone">
            From
            <input id="hall-from" type="date" value={from} onChange={(e) => setFilter({ from: e.target.value })} className={`${selectCls} ml-2`} />
          </label>
          <label className="text-xs text-stone">
            To
            <input id="hall-to" type="date" value={to} onChange={(e) => setFilter({ to: e.target.value })} className={`${selectCls} ml-2`} />
          </label>
          <label className="text-xs text-stone">
            <span className="sr-only">Event type</span>
            <input id="hall-event" value={eventType} onChange={(e) => setFilter({ event: e.target.value })} placeholder="Event type" className={`${selectCls} w-36`} />
          </label>
          <select id="hall-sort" aria-label="Sort" value={sort} onChange={(e) => setFilter({ sort: e.target.value })} className={selectCls}>
            <option value="upcoming">By event date</option>
            <option value="newest">Newest requests</option>
          </select>
          {from !== '' && <AdminButton variant="ghost" onClick={() => setFilter({ from: '' })} data-testid="hall-show-past">Include past events</AdminButton>}
        </div>
      </div>
      {notice && (
        <div className="px-5 pt-4">
          <Notice tone={notice.tone} onDismiss={() => setNotice(null)}>{notice.text}</Notice>
        </div>
      )}
      {first.error ? (
        <ErrorState error={first.error} onRetry={first.reload} />
      ) : !rows ? (
        <Spinner className="py-12" />
      ) : rows.length === 0 ? (
        <EmptyState icon={SearchX} title="No hall bookings" message={search || status || eventType ? 'Nothing matches these filters.' : 'No upcoming hall bookings. Requests from the website and staff bookings appear here.'} />
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1080px] text-sm" data-testid="hall-requests">
              <thead className="border-b border-charcoal/8 bg-cream/60">
                <tr>
                  {['Reference', 'Customer', 'Event', 'Date', 'Start', 'End', 'Guests', 'Amount', 'Paid', 'Balance', 'Status', ''].map((h, i) => (
                    <th key={h + i} scope="col" className={`${th} ${i === 0 ? 'pl-5' : ''} ${[6, 7, 8, 9].includes(i) ? 'text-right' : ''}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-charcoal/6">
                {rows.map((b) => {
                  const can = hallActions(b, today)
                  const amount = b.total ?? b.estimated_charge
                  return (
                    <tr key={b.id} className="hover:bg-cream/40" data-testid="hall-row" data-ref={b.reference}>
                      <td className="px-3 py-3 pl-5 font-medium whitespace-nowrap">
                        <Link to={`/admin/function-hall/bookings/${b.id}`} className="hover:text-gold-deep">{b.reference}</Link>
                      </td>
                      <td className="max-w-[12rem] px-3 py-3">
                        <span className="block truncate text-charcoal">{b.guest_name}</span>
                        {b.organisation && <span className="block truncate text-xs text-stone">{b.organisation}</span>}
                      </td>
                      <td className="px-3 py-3 text-stone">{b.event_type || '—'}</td>
                      <td className="px-3 py-3 whitespace-nowrap">{day(b.event_date)}</td>
                      <td className="px-3 py-3 whitespace-nowrap tabular-nums">{clockTime(b.start_time)}</td>
                      <td className="px-3 py-3 whitespace-nowrap tabular-nums">{clockTime(b.end_time)}{b.ends_next_day && <span className="text-xs text-stone"> +1</span>}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{b.expected_attendees}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{amount == null ? <span className="text-mist">Not set</span> : money2(amount)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{b.amount_paid ? money2(b.amount_paid) : '—'}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{b.balance_due != null && ['confirmed', 'in_progress', 'completed'].includes(b.status) ? money2(Math.max(0, b.balance_due)) : '—'}</td>
                      <td className="px-3 py-3"><StatusBadge status={b.status} meta={HALL_STATUS_META} /></td>
                      <td className="px-3 py-3 pr-5">
                        <div className="flex justify-end gap-1">
                          {can.confirm && <AdminButton icon={Check} onClick={() => flow.open('confirm', b)} data-testid="hall-confirm">Confirm</AdminButton>}
                          {can.start && <AdminButton icon={Play} onClick={() => flow.open('start', b)} data-testid="hall-start">Start</AdminButton>}
                          {can.complete && <AdminButton icon={Flag} onClick={() => flow.open('complete', b)} data-testid="hall-complete">Complete</AdminButton>}
                          {can.cancel && <AdminButton variant="ghost" icon={X} onClick={() => flow.open('cancel', b)} aria-label={`Cancel ${b.reference}`} data-testid="hall-cancel" />}
                          <AdminButton variant="ghost" onClick={() => navigate(`/admin/function-hall/bookings/${b.id}`)}>Open</AdminButton>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <LoadMore hasMore={hasMore} loading={more.loading} onClick={loadMore} shown={`${rows.length} hall bookings`} />
        </>
      )}
      {flow.element}
    </Card>
  )
}
