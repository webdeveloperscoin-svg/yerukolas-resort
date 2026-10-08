import { Link, useSearchParams } from 'react-router-dom'
import { Download, Printer } from 'lucide-react'
import { getAnalytics, listHallBookingsAdmin, listInvoicesInRange, listPayments } from '../api'
import { useAdminQuery, useAdminTitle } from '../useAdminQuery'
import { AdminButton, Card, ErrorState, PageHeader, RefreshButton, Spinner } from '../components/ui'
import RangePicker, { rangeFromParams } from '../components/RangePicker'
import { BarChart, CHART, HBars, LineChart, StackBar } from '../components/charts'
import DataTable from '../components/DataTable'
import { downloadCSV } from '../csv'
import { hallStatusLabel } from '../hallFormat'
import { SOURCE_LABEL, clockTime, dateTime, day, dayOf, money2, percent, shortDay, statusLabel } from '../format'

/* -----------------------------------------------------------------------------
   /admin/reports — Revenue, Bookings, Occupancy, Cash collections, GST,
   Room performance, Function Hall. Every figure is aggregated in the database
   (admin_analytics) or read from the admin views; CSV export and a print view.
----------------------------------------------------------------------------- */

const TABS = [
  ['revenue', 'Revenue'],
  ['bookings', 'Bookings'],
  ['occupancy', 'Occupancy'],
  ['cash', 'Cash collections'],
  ['gst', 'GST'],
  ['rooms', 'Room performance'],
  ['hall', 'Function Hall'],
]

const n = (v) => Number(v ?? 0)
const m2 = (v) => money2(v)
const sum = (rows, k) => rows.reduce((a, r) => a + n(typeof k === 'function' ? k(r) : r[k]), 0)

function Summary({ items }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" data-testid="report-summary">
      {items.map(([label, value, detail]) => (
        <div key={label} className="rounded-[4px] bg-paper px-4 py-3.5 ring-1 ring-charcoal/8 print:ring-charcoal/30" data-testid="report-card" data-label={label}>
          <p className="text-[0.66rem] font-semibold tracking-[0.08em] text-stone uppercase">{label}</p>
          <p className="mt-1.5 text-[1.3rem] leading-tight font-semibold text-charcoal tabular-nums">{value}</p>
          {detail && <p className="mt-0.5 text-[0.72rem] text-stone">{detail}</p>}
        </div>
      ))}
    </div>
  )
}

function TableCard({ title, columns, rows, footer, csv, testId, initialSort, note }) {
  return (
    <Card
      title={title}
      action={
        csv && (
          <AdminButton icon={Download} onClick={() => downloadCSV(csv, rows, columns.map((c) => ({ label: c.label, value: c.csv ?? c.value ?? ((r) => r[c.key]) })))} className="print:hidden" data-testid="csv-export">
            CSV
          </AdminButton>
        )
      }
    >
      <DataTable columns={columns} rows={rows} footer={footer} testId={testId} initialSort={initialSort} />
      {note && <p className="border-t border-charcoal/6 px-5 py-2.5 text-[0.72rem] text-mist">{note}</p>}
    </Card>
  )
}

function useRange() {
  const [params, setParams] = useSearchParams()
  const range = rangeFromParams(params, '30d')
  const tab = TABS.some(([k]) => k === params.get('tab')) ? params.get('tab') : 'revenue'
  const update = (change) => {
    const p = new URLSearchParams(params)
    for (const [k, v] of Object.entries(change)) (v ? p.set(k, v) : p.delete(k))
    setParams(p, { replace: true })
  }
  const setRange = (r) => update({ range: r.preset, from: r.preset === 'custom' ? r.from : '', to: r.preset === 'custom' ? r.to : '' })
  return { range, tab, setTab: (t) => update({ tab: t }), setRange }
}

const lbl = (iso, a) => (a.days > 62 ? iso.slice(0, 7) : shortDay(iso))

// --- tabs ----------------------------------------------------------------------------
function RevenueReport({ a, range }) {
  const inv = useAdminQuery(() => listInvoicesInRange(range.from, range.to), [range.from, range.to])
  const s = a.summary
  const series = a.days > 62 ? a.monthly.map((x) => ({ l: x.month, r: n(x.revenue) })) : a.daily.map((x) => ({ l: lbl(x.date, a), r: n(x.revenue), room: n(x.room_revenue), hall: n(x.hall_revenue) }))
  const rows = (inv.data ?? []).filter((i) => !i.is_void)
  return (
    <>
      <Summary
        items={[
          ['Revenue', m2(s.revenue), `${s.invoices} active invoices`],
          ['Rooms', m2(s.room_revenue)],
          ['Function Hall', m2(s.hall_revenue)],
          ['Taxable value', m2(s.taxable)],
          ['GST', m2(s.gst)],
          ['Discounts given', m2(s.discounts)],
        ]}
      />
      <Card title="Revenue over time">
        <div className="px-4 py-4">
          <BarChart
            testId="report-chart"
            caption="Revenue"
            labels={series.map((x) => x.l)}
            series={a.days > 62 ? [{ name: 'Revenue', values: series.map((x) => x.r), color: CHART.gold }] : [
              { name: 'Rooms', values: series.map((x) => x.room), color: CHART.gold },
              { name: 'Function Hall', values: series.map((x) => x.hall), color: CHART.forest },
            ]}
          />
        </div>
      </Card>
      {inv.error ? <Card><ErrorState error={inv.error} onRetry={inv.reload} /></Card> : !inv.data ? <Card><Spinner className="py-8" /></Card> : (
        <TableCard
          title="Invoices issued (void invoices excluded)"
          testId="report-table"
          csv={`revenue-${range.from}-to-${range.to}.csv`}
          columns={[
            { key: 'invoice_number', label: 'Invoice', format: (v, r) => <Link to={`/admin/invoices/${r.id}`} className="hover:text-gold-deep">{v}</Link>, csv: (r) => r.invoice_number },
            { key: 'issued_at', label: 'Date', format: (v) => dayOf(v), csv: (r) => dayOf(r.issued_at) },
            { key: 'subject', label: 'For', format: (v) => (v === 'hall' ? 'Function Hall' : 'Room') },
            { key: 'guest_name', label: 'Guest' },
            { key: 'booking_reference', label: 'Booking' },
            { key: 'taxable_amount', label: 'Taxable', align: 'right', format: m2 },
            { key: 'gst_amount', label: 'GST', align: 'right', format: m2 },
            { key: 'total', label: 'Total', align: 'right', format: m2 },
          ]}
          rows={rows}
          footer={{ invoice_number: `${rows.length} invoices`, taxable_amount: sum(rows, 'taxable_amount'), gst_amount: sum(rows, 'gst_amount'), total: sum(rows, 'total') }}
          note="Revenue is counted on the day the invoice is issued. Void invoices are not counted."
        />
      )}
    </>
  )
}

function BookingsReport({ a, range }) {
  const b = a.bookings
  const statuses = ['pending', 'confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show']
  const created = n(b.created)
  return (
    <>
      <Summary
        items={[
          ['Bookings made', created],
          ['Arrivals in range', b.arrivals],
          ['Nights sold', b.nights_sold],
          ['Cancelled', n(b.by_status.cancelled), created ? percent(Math.round((100 * n(b.by_status.cancelled)) / created)) + ' of bookings' : undefined],
          ['No-shows', n(b.by_status.no_show)],
          ['Website / staff', `${n(b.by_source.website)} / ${n(b.by_source.walk_in) + n(b.by_source.phone)}`],
        ]}
      />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card title="Bookings made per day">
          <div className="px-4 py-4">
            <LineChart
              testId="report-chart"
              caption="Bookings per day"
              labels={b.trend.map((x) => shortDay(x.date))}
              series={[
                { name: 'Bookings', values: b.trend.map((x) => n(x.bookings)), color: CHART.gold },
                { name: 'Later cancelled', values: b.trend.map((x) => n(x.cancelled)), color: CHART.danger, dashed: true },
              ]}
            />
          </div>
        </Card>
        <Card title="Current status of these bookings">
          <div className="space-y-5 px-5 py-4">
            <StackBar items={statuses.map((s, i) => ({ label: statusLabel(s), value: n(b.by_status[s]), color: [CHART.gold, CHART.sage, CHART.forest, CHART.stone, CHART.danger, CHART.charcoal][i] }))} />
            <HBars items={Object.entries(SOURCE_LABEL).map(([k, l]) => ({ label: l, value: n(b.by_source[k]) }))} format={(v) => String(v)} />
          </div>
        </Card>
      </div>
      <TableCard
        title="By status"
        testId="report-table"
        csv={`bookings-${range.from}-to-${range.to}.csv`}
        columns={[
          { key: 'label', label: 'Status' },
          { key: 'count', label: 'Bookings', align: 'right' },
          { key: 'share', label: 'Share', align: 'right', format: (v) => percent(v) },
        ]}
        rows={statuses.map((s) => ({ key: s, label: statusLabel(s), count: n(b.by_status[s]), share: created ? Math.round((1000 * n(b.by_status[s])) / created) / 10 : 0 }))}
        footer={{ label: 'Total', count: created }}
        note="Bookings are counted on the day they were made (resort time). Status is the booking’s status today."
      />
      <TableCard
        title="Per day"
        csv={`bookings-daily-${range.from}-to-${range.to}.csv`}
        columns={[
          { key: 'date', label: 'Date', format: (v) => day(v), csv: (r) => r.date },
          { key: 'bookings', label: 'Bookings made', align: 'right' },
          { key: 'cancelled', label: 'Later cancelled', align: 'right' },
        ]}
        rows={b.trend.filter((x) => n(x.bookings) > 0)}
        empty="No bookings in this period."
      />
    </>
  )
}

function OccupancyReport({ a, range }) {
  const o = a.occupancy
  const up = o.upcoming || {}
  return (
    <>
      <Summary
        items={[
          ['Average occupancy', `${o.average}%`],
          ['Room-nights sold', n(o.room_nights_sold)],
          ['Room-nights available', n(o.room_nights_available)],
          ['Next 30 days (confirmed)', up.capacity_nights ? `${Math.round((100 * n(up.confirmed_nights)) / n(up.capacity_nights))}%` : '—', `${n(up.confirmed_nights)} of ${n(up.capacity_nights)} room-nights`],
          ['Next 30 days (pending)', n(up.pending_nights), 'room-nights awaiting confirmation'],
        ]}
      />
      <Card title="Occupancy per night — the 7 guest rooms (the Function Hall is never included)">
        <div className="px-4 py-4">
          <LineChart testId="report-chart" caption="Occupancy %" maxValue={100} format={(v) => `${Math.round(v)}%`} labels={o.daily.map((d) => shortDay(d.date))} series={[{ name: 'Occupancy', values: o.daily.map((d) => n(d.pct)), color: CHART.forest }]} />
        </div>
      </Card>
      <TableCard
        title="Per night"
        testId="report-table"
        csv={`occupancy-${range.from}-to-${range.to}.csv`}
        columns={[
          { key: 'date', label: 'Night of', format: (v) => day(v), csv: (r) => r.date },
          { key: 'occupied', label: 'Rooms sold', align: 'right' },
          { key: 'capacity', label: 'Rooms available', align: 'right' },
          { key: 'pct', label: 'Occupancy', align: 'right', format: (v) => percent(v) },
        ]}
        rows={o.daily}
        footer={{ date: 'Total', occupied: n(o.room_nights_sold), capacity: n(o.room_nights_available), pct: n(o.average) }}
        note="Sold = confirmed, checked-in and checked-out stays. Available = rooms not inactive, minus maintenance blocks (rooms currently in maintenance are unavailable from today on)."
      />
    </>
  )
}

function CashReport({ a, range }) {
  const pay = useAdminQuery(() => listPayments({ from: range.from, to: range.to }), [range.from, range.to])
  const s = a.summary
  const series = a.days > 62 ? a.monthly.map((x) => ({ l: x.month, c: n(x.cash) })) : a.daily.map((x) => ({ l: shortDay(x.date), c: n(x.cash) }))
  const rows = (pay.data ?? []).map((p) => ({ ...p, _muted: p.is_void }))
  const valid = rows.filter((p) => !p.is_void)
  return (
    <>
      <Summary
        items={[
          ['Cash collected', m2(s.cash), `${valid.length} entries`],
          ['Rooms', m2(s.room_cash)],
          ['Function Hall', m2(s.hall_cash)],
          ['Outstanding now', m2(s.outstanding), `${s.open_bills} open bills`],
          ['Outstanding — rooms', m2(s.outstanding_rooms)],
          ['Outstanding — hall', m2(s.outstanding_hall)],
        ]}
      />
      <Card title="Cash collected over time">
        <div className="px-4 py-4">
          <BarChart testId="report-chart" caption="Cash collected" labels={series.map((x) => x.l)} series={[{ name: 'Cash', values: series.map((x) => x.c), color: CHART.forest }]} />
        </div>
      </Card>
      {pay.error ? <Card><ErrorState error={pay.error} onRetry={pay.reload} /></Card> : !pay.data ? <Card><Spinner className="py-8" /></Card> : (
        <TableCard
          title="Cash entries (void entries shown greyed, not counted)"
          testId="report-table"
          csv={`cash-${range.from}-to-${range.to}.csv`}
          columns={[
            { key: 'received_at', label: 'Received', format: (v) => dateTime(v), csv: (r) => dateTime(r.received_at) },
            { key: 'reference', label: 'Booking', format: (v, r) => <Link to={r.hall_booking_id ? `/admin/function-hall/bookings/${r.hall_booking_id}` : `/admin/bookings/${encodeURIComponent(v)}/billing`} className="hover:text-gold-deep">{v}</Link>, csv: (r) => r.reference },
            { key: 'subject', label: 'For', format: (v) => (v === 'hall' ? 'Function Hall' : 'Room') },
            { key: 'guest_name', label: 'Guest' },
            { key: 'kind', label: 'Type', format: (v, r) => `${v === 'refund' ? 'Refund' : 'Payment'}${r.is_void ? ' (void)' : ''}` },
            { key: 'received_by_name', label: 'Received by' },
            { key: 'net_amount', label: 'Amount', align: 'right', format: m2 },
          ]}
          rows={rows}
          footer={{ received_at: 'Total (excluding void)', net_amount: sum(valid, 'net_amount') }}
          note="Payment method: cash at the resort. Refunds are subtracted. Outstanding = balance due right now on open bills (checked-in / recently checked-out stays, confirmed / running / recently completed events)."
        />
      )}
    </>
  )
}

function GstReport({ a, range }) {
  const inv = useAdminQuery(() => listInvoicesInRange(range.from, range.to), [range.from, range.to])
  const g = a.gst
  const rows = (inv.data ?? []).filter((i) => !i.is_void)
  return (
    <>
      <Summary
        items={[
          ['Taxable value', m2(g.taxable)],
          ['CGST', m2(g.cgst)],
          ['SGST', m2(g.sgst)],
          ['Total GST', m2(g.gst)],
          ['Invoices', rows.length],
        ]}
      />
      <TableCard
        title="By GST rate"
        csv={`gst-by-rate-${range.from}-to-${range.to}.csv`}
        columns={[
          { key: 'subject', label: 'For', format: (v) => (v === 'hall' ? 'Function Hall' : 'Rooms') },
          { key: 'rate', label: 'Rate', align: 'right', format: (v) => (v == null ? 'No GST' : percent(v)) },
          { key: 'invoices', label: 'Invoices', align: 'right' },
          { key: 'taxable', label: 'Taxable', align: 'right', format: m2 },
          { key: 'gst', label: 'GST', align: 'right', format: m2 },
        ]}
        rows={g.by_rate.map((r, i) => ({ ...r, key: i, rate: r.rate == null ? null : n(r.rate), taxable: n(r.taxable), gst: n(r.gst) }))}
        note="Rates are the ones frozen on each invoice when it was issued (from Settings at that time)."
      />
      {inv.error ? <Card><ErrorState error={inv.error} onRetry={inv.reload} /></Card> : !inv.data ? <Card><Spinner className="py-8" /></Card> : (
        <TableCard
          title="Invoice-wise GST"
          testId="report-table"
          csv={`gst-${range.from}-to-${range.to}.csv`}
          columns={[
            { key: 'invoice_number', label: 'Invoice' },
            { key: 'issued_at', label: 'Date', format: (v) => dayOf(v), csv: (r) => dayOf(r.issued_at) },
            { key: 'guest_name', label: 'Guest' },
            { key: 'gst_rate', label: 'Rate', align: 'right', format: (v) => (v == null ? '—' : percent(v)) },
            { key: 'taxable_amount', label: 'Taxable', align: 'right', format: m2 },
            { key: 'cgst_amount', label: 'CGST', align: 'right', format: m2 },
            { key: 'sgst_amount', label: 'SGST', align: 'right', format: m2 },
            { key: 'total', label: 'Total', align: 'right', format: m2 },
          ]}
          rows={rows}
          footer={{ invoice_number: 'Total', taxable_amount: sum(rows, 'taxable_amount'), cgst_amount: sum(rows, 'cgst_amount'), sgst_amount: sum(rows, 'sgst_amount'), total: sum(rows, 'total') }}
        />
      )}
    </>
  )
}

function RoomsReport({ a, range }) {
  const totalNights = sum(a.rooms, 'nights')
  return (
    <>
      <Summary
        items={[
          ['Room revenue', m2(a.summary.room_revenue)],
          ['Nights sold', totalNights],
          ['Average occupancy', `${a.occupancy.average}%`],
          ['Room types', a.room_types.length],
        ]}
      />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="Revenue by room type">
          <div className="px-5 py-4"><HBars testId="report-chart" format={m2} items={a.room_types.map((t) => ({ label: t.name, value: n(t.revenue), hint: `${t.nights} nights · ${t.rooms} room(s)` }))} /></div>
        </Card>
        <Card title="Nights sold by room">
          <div className="px-5 py-4"><HBars color={CHART.forest} format={(v) => `${v} nights`} items={a.rooms.map((r) => ({ label: `${r.name} · ${r.room_type}`, value: n(r.nights) }))} /></div>
        </Card>
      </div>
      <TableCard
        title="By room type"
        testId="report-table"
        csv={`room-types-${range.from}-to-${range.to}.csv`}
        initialSort={{ key: 'revenue', dir: -1 }}
        columns={[
          { key: 'name', label: 'Room type' },
          { key: 'rooms', label: 'Rooms', align: 'right' },
          { key: 'bookings', label: 'Stays', align: 'right' },
          { key: 'nights', label: 'Nights in range', align: 'right' },
          { key: 'revenue', label: 'Invoiced revenue', align: 'right', format: m2, value: (r) => n(r.revenue) },
          { key: 'share', label: 'Share of nights', align: 'right', value: (r) => (totalNights ? Math.round((1000 * r.nights) / totalNights) / 10 : 0), format: (v) => percent(v) },
        ]}
        rows={a.room_types}
        footer={{ name: 'Total', nights: totalNights, revenue: sum(a.room_types, 'revenue') }}
      />
      <TableCard
        title="By physical room"
        csv={`rooms-${range.from}-to-${range.to}.csv`}
        columns={[
          { key: 'name', label: 'Room' },
          { key: 'room_type', label: 'Type' },
          { key: 'bookings', label: 'Stays', align: 'right' },
          { key: 'nights', label: 'Nights', align: 'right' },
          { key: 'occupancy', label: 'Occupancy', align: 'right', format: (v) => percent(v), value: (r) => n(r.occupancy) },
          { key: 'contribution', label: 'Occupancy contribution', align: 'right', value: (r) => (totalNights ? Math.round((1000 * r.nights) / totalNights) / 10 : 0), format: (v) => percent(v) },
          { key: 'revenue', label: 'Invoiced revenue', align: 'right', format: m2, value: (r) => n(r.revenue) },
        ]}
        rows={a.rooms}
        note="Nights and stays: confirmed, checked-in and checked-out bookings overlapping the range. Revenue: invoices issued in the range for that room."
      />
    </>
  )
}

function HallReport({ a, range }) {
  const list = useAdminQuery(() => listHallBookingsAdmin({ from: range.from, to: range.to, limit: 2000 }), [range.from, range.to])
  const h = a.hall
  const rows = list.data?.rows ?? []
  return (
    <>
      <Summary
        items={[
          ['Hall bookings', n(h.bookings), 'events dated in range'],
          ['Confirmed / held', n(h.confirmed_events)],
          ['Cancelled', n(h.cancelled)],
          ['Hours booked', n(h.hours)],
          ['Revenue', m2(h.revenue), `Cash ${m2(h.cash)}`],
          ['Outstanding now', m2(h.outstanding)],
        ]}
      />
      <Card title="By status">
        <div className="px-5 py-4">
          <StackBar testId="report-chart" items={['pending', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show'].map((s, i) => ({ label: hallStatusLabel(s), value: n(h.by_status?.[s]), color: [CHART.gold, CHART.sage, CHART.forest, CHART.stone, CHART.danger, CHART.charcoal][i] }))} />
        </div>
      </Card>
      {list.error ? <Card><ErrorState error={list.error} onRetry={list.reload} /></Card> : !list.data ? <Card><Spinner className="py-8" /></Card> : (
        <TableCard
          title="Events"
          testId="report-table"
          csv={`function-hall-${range.from}-to-${range.to}.csv`}
          columns={[
            { key: 'reference', label: 'Reference', format: (v, r) => <Link to={`/admin/function-hall/bookings/${r.id}`} className="hover:text-gold-deep">{v}</Link>, csv: (r) => r.reference },
            { key: 'event_date', label: 'Date', format: (v) => day(v), csv: (r) => r.event_date },
            { key: 'time', label: 'Time', value: (r) => `${clockTime(r.start_time)}–${clockTime(r.end_time)}` },
            { key: 'guest_name', label: 'Customer' },
            { key: 'event_type', label: 'Event' },
            { key: 'booked_hours', label: 'Hours', align: 'right', value: (r) => n(r.booked_hours) },
            { key: 'status', label: 'Status', format: (v) => hallStatusLabel(v) },
            { key: 'amount', label: 'Amount', align: 'right', value: (r) => r.total ?? r.estimated_charge, format: (v) => (v == null ? '—' : m2(v)) },
            { key: 'amount_paid', label: 'Paid', align: 'right', format: m2 },
            { key: 'balance', label: 'Balance', align: 'right', value: (r) => (['confirmed', 'in_progress', 'completed'].includes(r.status) && r.balance_due != null ? Math.max(0, r.balance_due) : null), format: (v) => (v == null ? '—' : m2(v)) },
          ]}
          rows={rows}
          footer={{ reference: `${rows.length} events`, amount_paid: sum(rows, 'amount_paid') }}
          note="Revenue counts hall invoices issued in the range; the table lists events dated in the range."
        />
      )}
    </>
  )
}

const REPORTS = { revenue: RevenueReport, bookings: BookingsReport, occupancy: OccupancyReport, cash: CashReport, gst: GstReport, rooms: RoomsReport, hall: HallReport }

export default function Reports() {
  useAdminTitle('Reports')
  const { range, tab, setTab, setRange } = useRange()
  const q = useAdminQuery(() => getAnalytics(range.from, range.to), [range.from, range.to])
  const Report = REPORTS[tab]
  const tabLabel = TABS.find(([k]) => k === tab)[1]
  return (
    <div className="space-y-6" data-testid="reports">
      <style>{'@media print { @page { size: A4 landscape; margin: 10mm; } .report-print-head { display: block !important; } }'}</style>
      <PageHeader
        eyebrow="Reports"
        title={tabLabel}
        description={`${day(range.from)} – ${day(range.to)} · resort time (India)`}
        actions={
          <div className="flex items-center gap-2 print:hidden">
            <RefreshButton onClick={q.reload} loading={q.loading} />
            <AdminButton icon={Printer} onClick={() => window.print()} data-testid="print-report">Print</AdminButton>
          </div>
        }
      />
      <p className="report-print-head hidden text-xs text-stone">Yerukola’s Resort · {tabLabel} report · {day(range.from)} – {day(range.to)} · printed {dateTime(new Date().toISOString())}</p>
      <div role="tablist" aria-label="Report" className="flex flex-wrap gap-1.5 print:hidden">
        {TABS.map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} data-tab={k} onClick={() => setTab(k)} className={`h-9 rounded-full px-4 text-sm ${tab === k ? 'bg-charcoal text-ivory' : 'bg-paper text-stone ring-1 ring-charcoal/12 hover:text-charcoal'}`}>
            {l}
          </button>
        ))}
      </div>
      <RangePicker value={range} onChange={setRange} className="print:hidden" />
      {q.error ? (
        <Card><ErrorState error={q.error} onRetry={q.reload} /></Card>
      ) : !q.data ? (
        <Card><Spinner label="Calculating…" className="py-16" /></Card>
      ) : (
        <Report a={q.data} range={range} />
      )}
    </div>
  )
}
