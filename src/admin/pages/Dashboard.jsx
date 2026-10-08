import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowRight,
  Banknote,
  ChartColumn,
  BedDouble,
  Building2,
  CalendarCheck,
  CalendarDays,
  CalendarPlus,
  Clock,
  FileText,
  Inbox,
  LogIn,
  LogOut,
  PartyPopper,
  UserPlus,
} from 'lucide-react'
import { getAnalytics, getDashboard, getKpis, listBookings } from '../api'
import { useAdminQuery, useAdminTitle } from '../useAdminQuery'
import { useAuth } from '../auth/AuthProvider'
import BookingsTable from '../components/BookingsTable'
import { AdminButton, Card, EmptyState, ErrorState, PageHeader, RefreshButton, Spinner, StatusBadge } from '../components/ui'
import RangePicker, { rangeFromParams } from '../components/RangePicker'
import { BarChart, CHART, HBars, LineChart, StackBar } from '../components/charts'
import { HALL_STATUS_META } from '../hallFormat'
import { clockTime, dayLong, greeting, money, shortDay, statusLabel } from '../format'

const RECENT = 8

export function StatCard({ label, value, detail, icon: Icon, to, highlight, loading, className = '', testId }) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <p className="text-[0.68rem] font-semibold tracking-[0.08em] whitespace-nowrap text-stone uppercase">{label}</p>
        <Icon aria-hidden size={18} strokeWidth={1.5} className={highlight ? 'text-gold-deep' : 'text-mist'} />
      </div>
      <p className={`mt-4 font-display text-[2.6rem] leading-none tabular-nums ${loading ? 'text-mist' : 'text-charcoal'}`}>
        {loading ? '—' : value}
      </p>
      <p className="mt-2.5 min-h-[1.25rem] text-xs text-stone">{loading ? '' : detail}</p>
    </>
  )
  const cls = `block rounded-[4px] bg-paper p-5 ring-1 transition-shadow ${className} ${
    highlight ? 'ring-gold/50 shadow-[inset_3px_0_0_var(--color-gold)]' : 'ring-charcoal/8'
  }`
  return to ? (
    <Link to={to} className={`${cls} hover:ring-charcoal/25`} data-testid={testId ?? `stat-${label}`}>
      {body}
    </Link>
  ) : (
    <div className={cls} data-testid={testId ?? `stat-${label}`}>
      {body}
    </div>
  )
}

/** Compact KPI tile (smaller number) for the second row. */
function Kpi({ label, value, detail, to, testId, tone }) {
  const cls = `block rounded-[4px] bg-paper px-4 py-3.5 ring-1 ring-charcoal/8 ${to ? 'hover:ring-charcoal/25' : ''}`
  const body = (
    <>
      <p className="text-[0.66rem] font-semibold tracking-[0.08em] text-stone uppercase">{label}</p>
      <p className={`mt-1.5 text-[1.35rem] leading-tight font-semibold tabular-nums ${tone === 'warn' ? 'text-gold-deep' : 'text-charcoal'}`}>{value ?? '—'}</p>
      {detail && <p className="mt-0.5 text-[0.72rem] text-stone">{detail}</p>}
    </>
  )
  return to ? (
    <Link to={to} className={cls} data-testid={testId}>
      {body}
    </Link>
  ) : (
    <div className={cls} data-testid={testId}>
      {body}
    </div>
  )
}

const QUICK = [
  { to: '/admin/bookings/new', label: 'New room booking', icon: CalendarPlus, id: 'new-room' },
  { to: '/admin/bookings/new?type=hall', label: 'New hall booking', icon: PartyPopper, id: 'new-hall' },
  { to: '/admin/bookings?status=pending', label: 'Pending requests', icon: Inbox, id: 'pending' },
  { to: '/admin/bookings?arrivals=today', label: 'Today’s arrivals', icon: LogIn, id: 'arrivals' },
  { to: '/admin/bookings?departures=today', label: 'Today’s departures', icon: LogOut, id: 'departures' },
  { to: '/admin/bookings?arrivals=today&status=confirmed', label: 'Check in', icon: CalendarCheck, id: 'check-in' },
  { to: '/admin/bookings?status=checked_in', label: 'Check out', icon: LogOut, id: 'check-out' },
  { to: '/admin/invoices', label: 'Billing', icon: FileText, id: 'billing' },
  { to: '/admin/guests?new=1', label: 'New guest', icon: UserPlus, id: 'new-guest' },
  { to: '/admin/availability', label: 'Availability', icon: CalendarDays, id: 'availability' },
  { to: '/admin/rooms', label: 'Rooms', icon: BedDouble, id: 'rooms' },
  { to: '/admin/function-hall', label: 'Function Hall', icon: Building2, id: 'hall' },
  { to: '/admin/reports', label: 'Reports', icon: ChartColumn, id: 'reports' },
]

function QuickActions() {
  return (
    <nav aria-label="Quick actions" data-testid="quick-actions">
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {QUICK.map(({ to, label, icon: Icon, id }) => (
          <li key={id}>
            <Link
              to={to}
              data-testid={`quick-${id}`}
              className="flex h-full items-center gap-2.5 rounded-[4px] bg-paper px-3 py-3 text-[0.8rem] font-medium text-charcoal ring-1 ring-charcoal/8 transition-colors hover:bg-cream hover:ring-gold/50"
            >
              <Icon aria-hidden size={16} strokeWidth={1.6} className="shrink-0 text-gold-deep" />
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}

const label = (iso, days) => (days > 62 ? iso.slice(0, 7) : shortDay(iso))

function Analytics() {
  const [params, setParams] = useSearchParams()
  const range = rangeFromParams(params, '30d')
  const q = useAdminQuery(() => getAnalytics(range.from, range.to), [range.from, range.to])
  const a = q.data
  const setRange = (r) => {
    const p = new URLSearchParams(params)
    p.set('range', r.preset)
    if (r.preset === 'custom') {
      p.set('from', r.from)
      p.set('to', r.to)
    } else {
      p.delete('from')
      p.delete('to')
    }
    setParams(p, { replace: true })
  }
  const monthly = a && a.days > 62
  const rev = a && (monthly ? a.monthly.map((m) => ({ l: m.month, r: Number(m.revenue), c: Number(m.cash) })) : a.daily.map((d) => ({ l: label(d.date, a.days), r: Number(d.revenue), c: Number(d.cash) })))
  const s = a?.summary
  const by = a?.bookings?.by_status ?? {}
  return (
    <section className="space-y-4" aria-labelledby="analytics-title" data-testid="analytics">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 id="analytics-title" className="text-[1.7rem] leading-tight font-normal">Performance</h2>
          <p className="text-sm text-stone">
            {shortDay(range.from)} – {shortDay(range.to)} · revenue = issued invoices, cash = payments received
          </p>
        </div>
        <AdminButton to={`/admin/reports?${params.toString()}`} variant="ghost">
          Full reports <ArrowRight aria-hidden size={14} />
        </AdminButton>
      </div>
      <RangePicker value={range} onChange={setRange} />
      {q.error ? (
        <Card>
          <ErrorState error={q.error} onRetry={q.reload} />
        </Card>
      ) : !a ? (
        <Card>
          <Spinner label="Calculating…" className="py-16" />
        </Card>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6" data-testid="analytics-summary">
            <Kpi label="Revenue" value={money(s.revenue)} detail={`${s.invoices} invoice${s.invoices === 1 ? '' : 's'}`} testId="an-revenue" />
            <Kpi label="Cash collected" value={money(s.cash)} detail={`Rooms ${money(s.room_cash)} · Hall ${money(s.hall_cash)}`} testId="an-cash" />
            <Kpi label="Occupancy" value={`${a.occupancy.average}%`} detail={`${a.occupancy.room_nights_sold} of ${a.occupancy.room_nights_available} room-nights`} testId="an-occupancy" />
            <Kpi label="GST" value={money(s.gst)} detail={`on ${money(s.taxable)} taxable`} testId="an-gst" />
            <Kpi label="Discounts" value={money(s.discounts)} testId="an-discounts" />
            <Kpi label="Outstanding now" value={money(s.outstanding)} detail={`${s.open_bills} open bill${s.open_bills === 1 ? '' : 's'}`} tone={s.outstanding > 0 ? 'warn' : undefined} testId="an-outstanding" />
          </div>
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <Card title={monthly ? 'Revenue & cash by month' : 'Revenue & cash by day'}>
              <div className="px-4 py-4">
                <BarChart
                  testId="chart-revenue"
                  caption="Revenue and cash"
                  labels={rev.map((x) => x.l)}
                  series={[
                    { name: 'Revenue', values: rev.map((x) => x.r), color: CHART.gold },
                    { name: 'Cash', values: rev.map((x) => x.c), color: CHART.forest },
                  ]}
                />
              </div>
            </Card>
            <Card title="Revenue by room type">
              <div className="px-5 py-4">
                <HBars
                  testId="chart-room-types"
                  format={money}
                  items={[
                    ...a.room_types.filter((t) => Number(t.revenue) > 0 || t.nights > 0).map((t) => ({ label: t.name, value: Number(t.revenue), hint: `${t.nights} night${t.nights === 1 ? '' : 's'} sold` })),
                    ...(Number(a.hall.revenue) > 0 ? [{ label: 'Function Hall', value: Number(a.hall.revenue), hint: `${a.hall.confirmed_events} event(s)` }] : []),
                  ]}
                />
              </div>
            </Card>
          </div>
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <Card title="Room occupancy (7 guest rooms; hall not included)">
              <div className="px-4 py-4">
                <LineChart
                  testId="chart-occupancy"
                  caption="Occupancy %"
                  maxValue={100}
                  format={(v) => `${Math.round(v)}%`}
                  labels={a.occupancy.daily.map((d) => label(d.date, 0))}
                  series={[{ name: 'Occupancy', values: a.occupancy.daily.map((d) => Number(d.pct)), color: CHART.forest }]}
                />
              </div>
            </Card>
            <Card title="Bookings made">
              <div className="space-y-5 px-5 py-4">
                <p className="text-sm text-stone">
                  <strong className="font-display text-3xl font-normal text-charcoal tabular-nums">{a.bookings.created}</strong> room bookings ·{' '}
                  {a.bookings.nights_sold} nights sold
                </p>
                <StackBar
                  testId="chart-status"
                  items={[
                    ['pending', CHART.gold],
                    ['confirmed', CHART.sage],
                    ['checked_in', CHART.forest],
                    ['checked_out', CHART.stone],
                    ['cancelled', CHART.danger],
                    ['no_show', 'color-mix(in srgb, var(--color-danger) 45%, transparent)'],
                  ].map(([k, color]) => ({ label: statusLabel(k), value: Number(by[k] ?? 0), color }))}
                />
                <p className="text-xs text-stone">
                  Website {a.bookings.by_source.website ?? 0} · Walk-in {a.bookings.by_source.walk_in ?? 0} · Phone {a.bookings.by_source.phone ?? 0}
                </p>
                <div className="border-t border-charcoal/8 pt-3 text-sm text-stone" data-testid="hall-analytics">
                  <p className="font-semibold text-charcoal">Function Hall</p>
                  <p>
                    {a.hall.bookings} booking(s) · {a.hall.confirmed_events} held/confirmed · {a.hall.cancelled} cancelled · {Number(a.hall.hours)} h ·{' '}
                    {money(a.hall.revenue)} revenue
                  </p>
                </div>
              </div>
            </Card>
          </div>
        </>
      )}
    </section>
  )
}

function HallToday({ k }) {
  const items = [...(k?.hall_today ?? []).map((e) => ({ ...e, when: 'Today' })), ...(k?.hall_upcoming ?? []).map((e) => ({ ...e, when: shortDay(e.event_date) }))]
  return (
    <Card
      title="Function Hall — today & next 14 days"
      action={
        <AdminButton to="/admin/function-hall" variant="ghost">
          All events <ArrowRight aria-hidden size={14} />
        </AdminButton>
      }
    >
      {!k ? (
        <Spinner className="py-8" />
      ) : items.length === 0 ? (
        <p className="px-5 py-4 text-sm text-mist">No hall events today or in the next two weeks.</p>
      ) : (
        <ul className="divide-y divide-charcoal/6" data-testid="dashboard-hall">
          {items.map((e) => (
            <li key={e.id}>
              <Link to={`/admin/function-hall/bookings/${e.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-cream/60">
                <span className="w-16 shrink-0 text-xs font-semibold text-gold-deep">{e.when}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-charcoal">
                    {e.guest_name}
                    {e.event_type ? ` · ${e.event_type}` : ''}
                  </span>
                  <span className="text-xs text-stone">
                    {clockTime(e.start_time)}–{clockTime(e.end_time)} · {e.reference}
                  </span>
                </span>
                <StatusBadge status={e.status} meta={HALL_STATUS_META} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

export default function Dashboard() {
  useAdminTitle('Dashboard')
  const { staff } = useAuth()
  const stats = useAdminQuery(getDashboard, [])
  const kpis = useAdminQuery(getKpis, [])
  const recent = useAdminQuery(() => listBookings({ limit: RECENT }), [])
  const s = stats.data
  const k = kpis.data
  const firstName = (staff?.full_name || '').split(' ')[0]

  const refresh = () => {
    stats.reload()
    kpis.reload()
    recent.reload()
  }

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={s?.today ? dayLong(s.today) : 'Today'}
        title={`${greeting()}${firstName ? `, ${firstName}` : ''}`}
        description="Today at the resort, live from the booking system."
        actions={<RefreshButton onClick={refresh} loading={stats.loading || recent.loading || kpis.loading} />}
      />

      <QuickActions />

      {stats.error ? (
        <Card>
          <ErrorState error={stats.error} onRetry={stats.reload} />
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <StatCard
            label="Arrivals today"
            icon={LogIn}
            loading={!s}
            value={s?.arrivalsToday}
            to="/admin/bookings?arrivals=today"
            detail={s && (s.arrivalsToday ? `${s.arrivalsCheckedIn} checked in so far` : 'No arrivals expected')}
          />
          <StatCard
            label="Departures today"
            icon={LogOut}
            loading={!s}
            value={s?.departuresToday}
            to="/admin/bookings?departures=today"
            detail={s && (s.departuresToday ? `${s.departuresCheckedOut} checked out so far` : 'No departures due')}
          />
          <StatCard
            label="Guests staying"
            icon={BedDouble}
            loading={!s}
            value={s?.inHouseGuests}
            to="/admin/bookings?status=checked_in"
            detail={s && (s.inHouseRooms ? `In ${s.inHouseRooms} of ${s.roomsActive} rooms` : 'No guests checked in')}
          />
          <StatCard
            label="Pending requests"
            icon={Inbox}
            loading={!s}
            value={s?.pendingRequests}
            highlight={s?.pendingRequests > 0}
            to="/admin/bookings?status=pending"
            detail={s && (s.pendingRequests ? 'Awaiting confirmation' : 'All requests handled')}
          />
          <StatCard
            label="Cash today"
            icon={Banknote}
            className="sm:col-span-2 xl:col-span-1"
            loading={!s}
            value={s && money(s.cashToday)}
            detail={
              s && (s.cashTodayCount ? `${s.cashTodayCount} cash entr${s.cashTodayCount === 1 ? 'y' : 'ies'}` : 'No cash recorded yet')
            }
          />
        </div>
      )}

      {kpis.error ? (
        <Card>
          <ErrorState error={kpis.error} onRetry={kpis.reload} />
        </Card>
      ) : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8" data-testid="kpis">
          <Kpi label="Revenue today" value={k && money(k.revenue_today)} detail="Invoices issued" testId="kpi-revenue-today" />
          <Kpi label="Revenue this month" value={k && money(k.revenue_month)} testId="kpi-revenue-month" />
          <Kpi label="Cash this month" value={k && money(k.cash_month)} testId="kpi-cash-month" />
          <Kpi label="Bookings today" value={k?.bookings_today} detail={k && `${k.bookings_month} this month`} testId="kpi-bookings" />
          <Kpi
            label="Rooms available"
            value={k && `${k.rooms_available} / ${k.rooms_total}`}
            detail={k && `${k.rooms_occupied} occupied · ${k.rooms_reserved_tonight} reserved`}
            to="/admin/availability"
            testId="kpi-rooms"
          />
          <Kpi
            label="Maintenance"
            value={k?.rooms_maintenance}
            detail="Rooms out of service today"
            to="/admin/rooms"
            tone={k?.rooms_maintenance ? 'warn' : undefined}
            testId="kpi-maintenance"
          />
          <Kpi
            label="Hall requests"
            value={k?.pending_hall}
            detail={k && `${k.hall_today.length} event(s) today`}
            to="/admin/function-hall?status=pending"
            tone={k?.pending_hall ? 'warn' : undefined}
            testId="kpi-hall"
          />
          <Kpi
            label="Outstanding"
            value={k && money(k.outstanding)}
            detail={k && `${k.open_bills} open bill${k.open_bills === 1 ? '' : 's'}`}
            to="/admin/reports?tab=cash"
            tone={k?.outstanding > 0 ? 'warn' : undefined}
            testId="kpi-outstanding"
          />
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card
          title="Recent bookings"
          action={
            <AdminButton to="/admin/bookings" variant="ghost" icon={undefined}>
              View all <ArrowRight aria-hidden size={14} />
            </AdminButton>
          }
        >
          {recent.error ? (
            <ErrorState error={recent.error} onRetry={recent.reload} />
          ) : !recent.data ? (
            <Spinner label="Loading bookings…" className="py-14" />
          ) : recent.data.rows.length === 0 ? (
            <EmptyState
              icon={CalendarCheck}
              title="No bookings yet"
              message="Booking requests made on the website will appear here as soon as they arrive."
            />
          ) : (
            <BookingsTable rows={recent.data.rows} compact />
          )}
        </Card>
        <HallToday k={k} />
      </div>

      <Analytics />

      <p className="flex items-center gap-2 text-xs text-mist">
        <Clock aria-hidden size={13} />
        “Today” follows the resort’s time zone (India). All figures are calculated by the database from bookings, payments and invoices.
      </p>
    </div>
  )
}
