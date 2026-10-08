import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowUpDown, CalendarCheck, Plus, SearchX, X } from 'lucide-react'
import { BOOKING_SORTS, BOOKING_STATUSES, PAGE_SIZE, getDashboard, listBookings, listRoomNames } from '../api'
import { useAdminQuery, useAdminTitle } from '../useAdminQuery'
import BookingsTable from '../components/BookingsTable'
import { AdminButton, Card, EmptyState, ErrorState, LoadMore, PageHeader, RefreshButton, SearchInput, Spinner } from '../components/ui'
import { SOURCE_LABEL, shortDay, statusLabel } from '../format'
import { resortToday } from '../components/RangePicker'

const ISO = /^\d{4}-\d{2}-\d{2}$/
const dateParam = (v) => (v === 'today' ? resortToday() : ISO.test(v || '') ? v : '')
const selectCls = 'h-10 rounded-[3px] bg-paper px-2.5 text-sm text-charcoal ring-1 ring-charcoal/12 focus:ring-gold focus:outline-none'

/** Paged list on top of useAdminQuery: page 1 reloads with the filters, "Load more" appends. */
function usePagedBookings(filters) {
  const first = useAdminQuery(() => listBookings(filters), [filters])
  const [more, setMore] = useState({ rows: [], hasMore: null, loading: false, error: null })

  // A fresh first page (new filters or refresh) drops the appended pages
  useEffect(() => {
    setMore({ rows: [], hasMore: null, loading: false, error: null })
  }, [first.data])

  const loadMore = async () => {
    const loaded = (first.data?.rows.length ?? 0) + more.rows.length
    setMore((m) => ({ ...m, loading: true, error: null }))
    try {
      const page = await listBookings({ ...filters, offset: loaded, limit: PAGE_SIZE })
      setMore((m) => ({ ...m, rows: [...m.rows, ...page.rows], hasMore: page.hasMore, loading: false }))
    } catch (error) {
      setMore((m) => ({ ...m, loading: false, error }))
    }
  }

  const rows = first.data ? [...first.data.rows, ...more.rows] : null
  const hasMore = more.hasMore ?? first.data?.hasMore ?? false
  return { ...first, rows, hasMore, loadMore, loadingMore: more.loading, moreError: more.error }
}

export default function Bookings() {
  useAdminTitle('Bookings')
  const [params, setParams] = useSearchParams()
  const status = BOOKING_STATUSES.includes(params.get('status')) ? params.get('status') : ''
  const search = params.get('q') || ''
  const sort = BOOKING_SORTS[params.get('sort')] ? params.get('sort') : 'newest'
  const source = SOURCE_LABEL[params.get('source')] ? params.get('source') : ''
  const roomId = /^[0-9a-f-]{36}$/i.test(params.get('room') || '') ? params.get('room') : ''
  const from = dateParam(params.get('from'))
  const to = dateParam(params.get('to'))
  const arrivals = dateParam(params.get('arrivals'))
  const departures = dateParam(params.get('departures'))
  const rooms = useAdminQuery(listRoomNames, [])
  const [searchInput, setSearchInput] = useState(search)

  // Keep the search box and the URL in step (debounced while typing)
  useEffect(() => setSearchInput(search), [search])
  useEffect(() => {
    if (searchInput.trim() === search) return undefined
    const t = setTimeout(() => setFilter({ q: searchInput.trim() }), 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput])

  function setFilter(change) {
    const next = { status, q: search, sort, source, room: roomId, from, to, arrivals: params.get('arrivals') || '', departures: params.get('departures') || '', ...change }
    const p = new URLSearchParams()
    if (next.status) p.set('status', next.status)
    if (next.q) p.set('q', next.q)
    if (next.sort && next.sort !== 'newest') p.set('sort', next.sort)
    for (const k of ['source', 'room', 'from', 'to', 'arrivals', 'departures']) if (next[k]) p.set(k, next[k])
    setParams(p, { replace: true })
  }
  const filtered = Boolean(source || roomId || from || to || arrivals || departures)

  const counts = useAdminQuery(getDashboard, [])
  const list = usePagedBookings({ status, search, sort, source, roomId, from, to, arrivals, departures })
  const statusCounts = counts.data?.statusCounts ?? {}
  const total = Object.values(statusCounts).reduce((a, b) => a + Number(b), 0)

  const tabs = [{ value: '', label: 'All', count: total }, ...BOOKING_STATUSES.map((s) => ({ value: s, label: statusLabel(s), count: statusCounts[s] ?? 0 }))]

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Reservations"
        title="Bookings"
        description="Every room booking. Open one to confirm it, cancel it or change its room."
        actions={
          <>
            <RefreshButton
              onClick={() => {
                list.reload()
                counts.reload()
              }}
              loading={list.loading}
            />
            <AdminButton to="/admin/bookings/new" variant="dark" icon={Plus}>
              New booking
            </AdminButton>
          </>
        }
      />

      <div className="flex flex-col gap-4 2xl:flex-row 2xl:items-center 2xl:justify-between">
        <div role="tablist" aria-label="Filter by status" className="-mx-1 flex flex-wrap gap-1.5">
          {tabs.map((t) => {
            const active = t.value === status
            return (
              <button
                key={t.value || 'all'}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter({ status: t.value })}
                className={`inline-flex h-9 items-center gap-2 rounded-full px-3.5 text-[0.8rem] transition-colors ${
                  active ? 'bg-charcoal text-ivory' : 'bg-paper text-stone ring-1 ring-charcoal/10 hover:text-charcoal hover:ring-charcoal/25'
                }`}
              >
                {t.label}
                {counts.data && (
                  <span className={`text-[0.7rem] tabular-nums ${active ? 'text-gold-soft' : 'text-mist'}`}>{t.count}</span>
                )}
              </button>
            )
          })}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row 2xl:shrink-0">
          <SearchInput
            id="booking-search"
            value={searchInput}
            onChange={setSearchInput}
            placeholder="Search reference, guest or phone"
            className="w-full sm:max-w-sm sm:flex-1 2xl:w-72"
          />
          <label className="flex h-10 items-center gap-2 rounded-[3px] bg-paper px-3 text-sm ring-1 ring-charcoal/12 focus-within:ring-gold">
            <ArrowUpDown aria-hidden size={14} className="text-mist" />
            <span className="sr-only">Sort by</span>
            <select
              id="booking-sort"
              value={sort}
              onChange={(e) => setFilter({ sort: e.target.value })}
              className="cursor-pointer bg-transparent pr-1 text-charcoal focus:outline-none"
            >
              {Object.entries(BOOKING_SORTS).map(([value, s]) => (
                <option key={value} value={value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-2" data-testid="booking-filters">
        <label className="text-xs text-stone">
          <span className="mb-1 block">Source</span>
          <select id="filter-source" value={source} onChange={(e) => setFilter({ source: e.target.value })} className={selectCls}>
            <option value="">All sources</option>
            {Object.entries(SOURCE_LABEL).map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-stone">
          <span className="mb-1 block">Room</span>
          <select id="filter-room" value={roomId} onChange={(e) => setFilter({ room: e.target.value })} className={selectCls}>
            <option value="">All rooms</option>
            {(rooms.data ?? []).map((r) => (
              <option key={r.id} value={r.id}>{r.name} · {r.room_type_name}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-stone">
          <span className="mb-1 block">Staying from</span>
          <input id="filter-from" type="date" value={from} max={to || undefined} onChange={(e) => setFilter({ from: e.target.value })} className={selectCls} />
        </label>
        <label className="text-xs text-stone">
          <span className="mb-1 block">to</span>
          <input id="filter-to" type="date" value={to} min={from || undefined} onChange={(e) => setFilter({ to: e.target.value })} className={selectCls} />
        </label>
        {arrivals && (
          <span className="inline-flex h-10 items-center gap-2 rounded-full bg-gold/15 px-3.5 text-[0.8rem] text-gold-deep" data-testid="chip-arrivals">
            Arriving {shortDay(arrivals)}
            <button type="button" aria-label="Clear arrivals filter" onClick={() => setFilter({ arrivals: '' })}><X size={14} /></button>
          </span>
        )}
        {departures && (
          <span className="inline-flex h-10 items-center gap-2 rounded-full bg-gold/15 px-3.5 text-[0.8rem] text-gold-deep" data-testid="chip-departures">
            Departing {shortDay(departures)}
            <button type="button" aria-label="Clear departures filter" onClick={() => setFilter({ departures: '' })}><X size={14} /></button>
          </span>
        )}
        {filtered && (
          <AdminButton variant="ghost" onClick={() => setFilter({ source: '', room: '', from: '', to: '', arrivals: '', departures: '' })} data-testid="clear-filters">
            Clear filters
          </AdminButton>
        )}
      </div>

      <Card>
        {list.error ? (
          <ErrorState error={list.error} onRetry={list.reload} />
        ) : !list.rows ? (
          <Spinner label="Loading bookings…" className="py-16" />
        ) : list.rows.length === 0 ? (
 search || filtered ? (
            <EmptyState icon={SearchX} title="No matching bookings" message={`Nothing found${search ? ` for “${search}”` : ' for these filters'}${status ? ` among ${statusLabel(status).toLowerCase()} bookings` : ''}.`} />
          ) : (
            <EmptyState
              icon={CalendarCheck}
              title={status ? `No ${statusLabel(status).toLowerCase()} bookings` : 'No bookings yet'}
              message={status ? 'Try another status.' : 'Booking requests made on the website will appear here.'}
            />
          )
        ) : (
          <>
            <BookingsTable rows={list.rows} />
            {list.moreError && <p className="border-t border-charcoal/8 px-5 py-3 text-sm text-danger">{list.moreError.message}</p>}
            <LoadMore hasMore={list.hasMore} loading={list.loadingMore} onClick={list.loadMore} shown={`${list.rows.length} bookings`} />
          </>
        )}
      </Card>
    </div>
  )
}
