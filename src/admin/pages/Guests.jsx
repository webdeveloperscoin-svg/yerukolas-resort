import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowUpDown, Download, SearchX, UserPlus, Users } from 'lucide-react'
import { GUEST_SORTS, PAGE_SIZE, createGuest, listGuests } from '../api'
import { useAdminQuery, useAdminTitle } from '../useAdminQuery'
import { AdminButton, Card, Dialog, EmptyState, ErrorState, LoadMore, Notice, PageHeader, RefreshButton, SearchInput, Spinner } from '../components/ui'
import { Field, inputCls, textareaCls } from '../components/forms'
import { day, dayOf, money, phone } from '../format'
import { downloadCSV } from '../csv'

const VISITS = [
  ['', 'All guests'],
  ['repeat', 'Repeat guests (2+ stays)'],
  ['open', 'With open bookings'],
  ['hall', 'Function Hall customers'],
  ['none', 'No bookings yet'],
]
const ARCHIVED = [
  ['active', 'Active'],
  ['archived', 'Archived'],
  ['all', 'Active & archived'],
]
const selectCls = 'h-10 rounded-[3px] bg-paper px-2.5 text-sm text-charcoal ring-1 ring-charcoal/12 focus:ring-gold focus:outline-none'
const ISO = /^\d{4}-\d{2}-\d{2}$/
const PHONE_RE = /^(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}$/

export function GuestForm({ value, onChange, errors, idPrefix = 'guest' }) {
  const set = (k) => (e) => onChange({ ...value, [k]: e.target.value })
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field id={`${idPrefix}-name`} label="Full name" error={errors.fullName}>
        {(p) => <input {...p} value={value.fullName} onChange={set('fullName')} maxLength={120} className={inputCls(errors.fullName)} autoComplete="off" />}
      </Field>
      <Field id={`${idPrefix}-phone`} label="Mobile number" error={errors.phone}>
        {(p) => <input {...p} type="tel" value={value.phone} onChange={set('phone')} className={inputCls(errors.phone)} />}
      </Field>
      <Field id={`${idPrefix}-email`} label="Email" optional error={errors.email}>
        {(p) => <input {...p} type="email" value={value.email} onChange={set('email')} className={inputCls(errors.email)} />}
      </Field>
      <Field id={`${idPrefix}-address`} label="Address" optional>
        {(p) => <input {...p} value={value.address} onChange={set('address')} maxLength={300} className={inputCls()} />}
      </Field>
      <Field id={`${idPrefix}-notes`} label="Notes" optional hint="Staff only — preferences, reminders." className="sm:col-span-2">
        {(p) => <textarea {...p} rows={3} value={value.notes} onChange={set('notes')} maxLength={2000} className={textareaCls()} />}
      </Field>
    </div>
  )
}

export function validateGuestForm(v) {
  const e = {}
  if (v.fullName.trim().length < 2) e.fullName = 'Enter the full name (2–120 characters).'
  if (!PHONE_RE.test(v.phone.trim())) e.phone = 'Enter a valid 10-digit Indian mobile number.'
  if (v.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email.trim())) e.email = 'Enter a valid email, or leave it empty.'
  return e
}

function NewGuestDialog({ open, onClose }) {
  const navigate = useNavigate()
  const [v, setV] = useState({ fullName: '', phone: '', email: '', address: '', notes: '' })
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async () => {
    const e = validateGuestForm(v)
    setErrors(e)
    if (Object.keys(e).length) return
    setBusy(true)
    setError('')
    try {
      const r = await createGuest(v)
      navigate(`/admin/guests/${r.id}?created=1`)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open={open}
      title="New guest"
      description="Add a guest before their first booking (e.g. a phone enquiry). Bookings made for the same name and mobile number are linked to this guest."
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <AdminButton size="md" onClick={onClose} disabled={busy}>Cancel</AdminButton>
          <AdminButton size="md" variant="dark" icon={UserPlus} onClick={save} disabled={busy} data-testid="save-new-guest">
            {busy ? 'Saving…' : 'Add guest'}
          </AdminButton>
        </>
      }
    >
      <GuestForm value={v} onChange={setV} errors={errors} idPrefix="ng" />
      {error && <p role="alert" className="mt-4 rounded-[3px] bg-danger/8 px-3 py-2 text-sm text-danger">{error}</p>}
    </Dialog>
  )
}

export default function Guests() {
  useAdminTitle('Guests')
  const [params, setParams] = useSearchParams()
  const visits = VISITS.some(([k]) => k === params.get('visits')) ? params.get('visits') : ''
  const archived = ARCHIVED.some(([k]) => k === params.get('archived')) ? params.get('archived') : 'active'
  const sort = GUEST_SORTS[params.get('sort')] ? params.get('sort') : 'newest'
  const from = ISO.test(params.get('from') || '') ? params.get('from') : ''
  const to = ISO.test(params.get('to') || '') ? params.get('to') : ''
  const search = params.get('q') || ''
  const [input, setInput] = useState(search)
  const navigate = useNavigate()

  const setFilter = (change) => {
    const next = { q: search, visits, archived, sort, from, to, ...change }
    const p = new URLSearchParams()
    if (next.q) p.set('q', next.q)
    if (next.visits) p.set('visits', next.visits)
    if (next.archived !== 'active') p.set('archived', next.archived)
    if (next.sort !== 'newest') p.set('sort', next.sort)
    if (next.from) p.set('from', next.from)
    if (next.to) p.set('to', next.to)
    setParams(p, { replace: true })
  }
  useEffect(() => {
    if (input.trim() === search) return undefined
    const t = setTimeout(() => setFilter({ q: input.trim() }), 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input])

  const filters = { search, visits, archived, sort, from, to }
  const first = useAdminQuery(() => listGuests(filters), [filters])
  const [more, setMore] = useState({ rows: [], hasMore: null, loading: false })
  useEffect(() => setMore({ rows: [], hasMore: null, loading: false }), [first.data])
  const [exporting, setExporting] = useState(false)

  const rows = first.data ? [...first.data.rows, ...more.rows] : null
  const hasMore = more.hasMore ?? first.data?.hasMore ?? false
  const loadMore = async () => {
    setMore((m) => ({ ...m, loading: true }))
    try {
      const page = await listGuests({ ...filters, offset: rows.length, limit: PAGE_SIZE })
      setMore((m) => ({ rows: [...m.rows, ...page.rows], hasMore: page.hasMore, loading: false }))
    } catch {
      setMore((m) => ({ ...m, loading: false }))
    }
  }
  const exportCsv = async () => {
    setExporting(true)
    try {
      const all = await listGuests({ ...filters, limit: 5000 })
      downloadCSV(`guests-${new Date().toISOString().slice(0, 10)}.csv`, all.rows, [
        { label: 'Name', key: 'full_name' },
        { label: 'Mobile', key: 'phone' },
        { label: 'Email', key: 'email' },
        { label: 'Room bookings', key: 'booking_count' },
        { label: 'Completed stays', key: 'completed_stays' },
        { label: 'Hall bookings', key: 'hall_booking_count' },
        { label: 'Cash paid', key: 'total_paid' },
        { label: 'Last visit', key: 'last_visit' },
        { label: 'Archived', value: (r) => (r.is_archived ? 'yes' : 'no') },
      ])
    } finally {
      setExporting(false)
    }
  }

  const th = 'px-4 py-3 text-left text-[0.68rem] font-semibold tracking-[0.12em] text-stone uppercase whitespace-nowrap'
  const filtered = Boolean(visits || from || to || archived !== 'active')

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Directory"
        title="Guests"
        description="Everyone who has booked a room or the Function Hall. Staff only. Open a guest to see their history, edit details or archive them."
        actions={
          <>
            <RefreshButton onClick={first.reload} loading={first.loading} />
            <AdminButton icon={Download} onClick={exportCsv} disabled={exporting} data-testid="guests-csv">
              {exporting ? 'Exporting…' : 'CSV'}
            </AdminButton>
            <AdminButton variant="dark" icon={UserPlus} onClick={() => {
                const p = new URLSearchParams(params)
                p.set('new', '1')
                setParams(p, { replace: true })
              }} data-testid="new-guest">
              New guest
            </AdminButton>
          </>
        }
      />
      <div className="flex flex-wrap items-end gap-2" data-testid="guest-filters">
        <SearchInput id="guest-search" value={input} onChange={setInput} placeholder="Search name, phone or email" className="w-full sm:w-80" />
        <label className="text-xs text-stone">
          <span className="sr-only">Visits</span>
          <select id="guest-visits" value={visits} onChange={(e) => setFilter({ visits: e.target.value })} className={selectCls}>
            {VISITS.map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-stone">
          <span className="sr-only">Archived</span>
          <select id="guest-archived" value={archived} onChange={(e) => setFilter({ archived: e.target.value })} className={selectCls}>
            {ARCHIVED.map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </select>
        </label>
        <label className="flex h-10 items-center gap-2 rounded-[3px] bg-paper px-3 text-sm ring-1 ring-charcoal/12">
          <ArrowUpDown aria-hidden size={14} className="text-mist" />
          <span className="sr-only">Sort by</span>
          <select id="guest-sort" value={sort} onChange={(e) => setFilter({ sort: e.target.value })} className="bg-transparent text-charcoal focus:outline-none">
            {Object.entries(GUEST_SORTS).map(([k, s]) => (
              <option key={k} value={k}>{s.label}</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-stone">
          Added from
          <input id="guest-from" type="date" value={from} onChange={(e) => setFilter({ from: e.target.value })} className={`${selectCls} ml-2`} />
        </label>
        <label className="text-xs text-stone">
          to
          <input id="guest-to" type="date" value={to} onChange={(e) => setFilter({ to: e.target.value })} className={`${selectCls} ml-2`} />
        </label>
        {filtered && (
          <AdminButton variant="ghost" onClick={() => setFilter({ visits: '', archived: 'active', from: '', to: '' })}>
            Clear filters
          </AdminButton>
        )}
      </div>
      {params.get('deleted') && <Notice tone="success">Guest deleted.</Notice>}
      <Card>
        {first.error ? (
          <ErrorState error={first.error} onRetry={first.reload} />
        ) : !rows ? (
          <Spinner label="Loading guests…" className="py-16" />
        ) : rows.length === 0 ? (
          search || filtered ? (
            <EmptyState icon={SearchX} title="No matching guests" message={search ? `Nothing found for “${search}”.` : 'No guests match these filters.'} />
          ) : (
            <EmptyState icon={Users} title="No guests yet" message="Guests are added automatically when they make a booking, or with “New guest”." />
          )
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-sm" data-testid="guests-table">
                <thead className="border-b border-charcoal/8 bg-cream/60">
                  <tr>
                    <th scope="col" className={`${th} pl-5`}>Guest</th>
                    <th scope="col" className={th}>Mobile</th>
                    <th scope="col" className={th}>Email</th>
                    <th scope="col" className={`${th} text-right`}>Bookings</th>
                    <th scope="col" className={`${th} text-right`}>Hall</th>
                    <th scope="col" className={`${th} text-right`}>Paid</th>
                    <th scope="col" className={th}>Last visit</th>
                    <th scope="col" className={`${th} pr-5`}>Guest since</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-charcoal/6">
                  {rows.map((g) => (
                    <tr key={g.id} className="cursor-pointer hover:bg-cream/50" onClick={() => navigate(`/admin/guests/${g.id}`)} data-testid="guest-row" data-guest={g.full_name}>
                      <td className="px-4 py-3.5 pl-5 text-charcoal">
                        <a href={`#/admin/guests/${g.id}`} onClick={(e) => e.preventDefault()} className="font-medium hover:text-gold-deep">
                          {g.full_name}
                        </a>
                        {g.is_archived && <span className="ml-2 rounded-full bg-charcoal/8 px-2 py-0.5 text-[0.68rem] font-semibold text-stone">{g.anonymized_at ? 'Anonymised' : 'Archived'}</span>}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap tabular-nums">{g.anonymized_at ? '—' : phone(g.phone)}</td>
                      <td className="max-w-[14rem] truncate px-4 py-3.5 text-stone">{g.email || '—'}</td>
                      <td className="px-4 py-3.5 text-right tabular-nums">
                        {g.booking_count}
                        {g.open_booking_count > 0 && <span className="ml-1.5 text-xs text-gold-deep">({g.open_booking_count} open)</span>}
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums">{g.hall_booking_count || '—'}</td>
                      <td className="px-4 py-3.5 text-right tabular-nums">{g.total_paid ? money(g.total_paid) : '—'}</td>
                      <td className="px-4 py-3.5 whitespace-nowrap tabular-nums">{g.last_visit ? day(g.last_visit) : '—'}</td>
                      <td className="px-4 py-3.5 pr-5 whitespace-nowrap text-stone tabular-nums">{dayOf(g.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <LoadMore hasMore={hasMore} loading={more.loading} onClick={loadMore} shown={`${rows.length} guests`} />
          </>
        )}
      </Card>
      <NewGuestDialog
        key={params.get('new') || 'closed'}
        open={params.get('new') === '1'}
        onClose={() => {
          const p = new URLSearchParams(params)
          p.delete('new')
          setParams(p, { replace: true })
        }}
      />
    </div>
  )
}
