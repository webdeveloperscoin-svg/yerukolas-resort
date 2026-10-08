import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { FileText, SearchX } from 'lucide-react'
import { PAGE_SIZE, listInvoices } from '../api'
import { useAdminQuery, useAdminTitle } from '../useAdminQuery'
import { AdminButton, Card, EmptyState, ErrorState, LoadMore, PageHeader, RefreshButton, SearchInput, Spinner } from '../components/ui'
import { dayOf, money2 } from '../format'

const th = 'px-4 py-3 text-left text-[0.68rem] font-semibold tracking-[0.12em] text-stone uppercase whitespace-nowrap'
const selectCls = 'h-10 rounded-[3px] bg-paper px-2.5 text-sm text-charcoal ring-1 ring-charcoal/12 focus:ring-gold focus:outline-none'
const ISO = /^\d{4}-\d{2}-\d{2}$/

/** /admin/invoices — every issued invoice, rooms and the Function Hall (one shared numbering). */
export default function Invoices() {
  useAdminTitle('Invoices')
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const search = params.get('q') || ''
  const from = ISO.test(params.get('from') || '') ? params.get('from') : ''
  const to = ISO.test(params.get('to') || '') ? params.get('to') : ''
  const subject = ['room', 'hall'].includes(params.get('subject')) ? params.get('subject') : ''
  const payment = ['paid', 'due', 'void'].includes(params.get('payment')) ? params.get('payment') : ''
  const [input, setInput] = useState(search)
  const setFilter = (change) => {
    const next = { q: search, from, to, subject, payment, ...change }
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries(next)) if (v) p.set(k, v)
    setParams(p, { replace: true })
  }
  useEffect(() => {
    if (input.trim() === search) return undefined
    const t = setTimeout(() => setFilter({ q: input.trim() }), 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input])
  const filters = { search, from, to, subject, payment }
  const filtered = Boolean(from || to || subject || payment)

  const first = useAdminQuery(() => listInvoices(filters), [filters])
  const [more, setMore] = useState({ rows: [], hasMore: null, loading: false })
  useEffect(() => setMore({ rows: [], hasMore: null, loading: false }), [first.data])
  const rows = first.data ? [...first.data.rows, ...more.rows] : null
  const hasMore = more.hasMore ?? first.data?.hasMore ?? false
  const loadMore = async () => {
    setMore((m) => ({ ...m, loading: true }))
    try {
      const page = await listInvoices({ ...filters, offset: rows.length, limit: PAGE_SIZE })
      setMore((m) => ({ rows: [...m.rows, ...page.rows], hasMore: page.hasMore, loading: false }))
    } catch {
      setMore((m) => ({ ...m, loading: false }))
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Billing"
        title="Invoices"
        description="Every issued invoice for rooms and the Function Hall (one shared number sequence), newest first. Open one to view or print it."
        actions={<RefreshButton onClick={first.reload} loading={first.loading} />}
      />
      <div className="flex flex-wrap items-end gap-2" data-testid="invoice-filters">
        <SearchInput id="invoice-search" value={input} onChange={setInput} placeholder="Search invoice no., guest, booking or phone" className="w-full sm:w-96" />
        <label className="text-xs text-stone">
          From
          <input id="invoice-from" type="date" value={from} onChange={(e) => setFilter({ from: e.target.value })} className={`${selectCls} ml-2`} />
        </label>
        <label className="text-xs text-stone">
          To
          <input id="invoice-to" type="date" value={to} onChange={(e) => setFilter({ to: e.target.value })} className={`${selectCls} ml-2`} />
        </label>
        <select id="invoice-subject" aria-label="Room or hall" value={subject} onChange={(e) => setFilter({ subject: e.target.value })} className={selectCls}>
          <option value="">Rooms & hall</option>
          <option value="room">Rooms</option>
          <option value="hall">Function Hall</option>
        </select>
        <select id="invoice-payment" aria-label="Payment status" value={payment} onChange={(e) => setFilter({ payment: e.target.value })} className={selectCls}>
          <option value="">Any payment status</option>
          <option value="paid">Paid in full</option>
          <option value="due">Balance due</option>
          <option value="void">Void</option>
        </select>
        {filtered && <AdminButton variant="ghost" onClick={() => setFilter({ from: '', to: '', subject: '', payment: '' })}>Clear filters</AdminButton>}
      </div>
      <Card>
        {first.error ? (
          <ErrorState error={first.error} onRetry={first.reload} />
        ) : !rows ? (
          <Spinner label="Loading invoices…" className="py-16" />
        ) : rows.length === 0 ? (
          search || filtered ? (
            <EmptyState icon={SearchX} title="No matching invoices" message={search ? `Nothing found for “${search}”.` : 'No invoices match these filters.'} />
          ) : (
            <EmptyState icon={FileText} title="No invoices yet" message="Invoices are issued from a booking’s Billing page." />
          )
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-sm" data-testid="invoices-table">
                <thead className="border-b border-charcoal/8 bg-cream/60">
                  <tr>
                    <th scope="col" className={`${th} pl-5`}>Invoice</th>
                    <th scope="col" className={th}>Date</th>
                    <th scope="col" className={th}>Guest</th>
                    <th scope="col" className={th}>Booking</th>
                    <th scope="col" className={`${th} text-right`}>Total</th>
                    <th scope="col" className={`${th} text-right`}>Balance</th>
                    <th scope="col" className={`${th} pr-5`}>Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-charcoal/6">
                  {rows.map((i) => (
                    <tr
                      key={i.id}
                      onClick={(e) => !e.target.closest('a') && navigate(`/admin/invoices/${i.id}`)}
                      className={`cursor-pointer hover:bg-cream/70 ${i.is_void ? 'text-mist' : ''}`}
                    >
                      <td className="px-4 py-3.5 pl-5 font-medium whitespace-nowrap">
                        <Link to={`/admin/invoices/${i.id}`} className={`hover:text-gold-deep hover:underline ${i.is_void ? 'line-through' : 'text-charcoal'}`}>
                          {i.invoice_number}
                        </Link>
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap tabular-nums">{dayOf(i.issued_at)}</td>
                      <td className="px-4 py-3.5">{i.guest_name}</td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        {i.booking_reference}
                        {i.subject === 'hall' ? (
                          <span className="block text-xs text-stone">{i.item_label || 'Function Hall'}</span>
                        ) : (
                          i.room_name && <span className="block text-xs text-stone">{i.room_type_name} · {i.room_name}</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums">{money2(i.total)}</td>
                      <td className="px-4 py-3.5 text-right tabular-nums">{money2(i.balance_due)}</td>
                      <td className="px-4 py-3.5 pr-5">
                        {i.is_void ? (
                          <span className="rounded-full bg-danger/10 px-2.5 py-1 text-[0.72rem] font-semibold text-danger">Void</span>
                        ) : (
                          <span className="whitespace-nowrap">
                            <span className="rounded-full bg-sage/20 px-2.5 py-1 text-[0.72rem] font-semibold text-forest">Issued</span>
                            <span className={`ml-2 text-xs ${i.balance_due > 0 ? 'text-gold-deep' : 'text-stone'}`}>{i.balance_due > 0 ? 'Balance due' : 'Paid'}</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <LoadMore hasMore={hasMore} loading={more.loading} onClick={loadMore} shown={`${rows.length} invoices`} />
          </>
        )}
      </Card>
    </div>
  )
}
