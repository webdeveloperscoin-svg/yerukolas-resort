import { useRef, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Ban, Check, FileText, Flag, Mail, MessageCircle, Phone, Play, Printer, Receipt, Trash2, UserRound, UserX, X } from 'lucide-react'
import {
  addHallCharge,
  getHallBilling,
  getHallBooking,
  issueHallInvoice,
  markHallNoShow,
  recordHallPayment,
  removeHallCharge,
  setHallAgreedAmount,
  voidHallPayment,
  voidInvoice,
} from '../api'
import { useAdminQuery, useAdminTitle } from '../useAdminQuery'
import { AdminButton, Card, DetailList, Dialog, EmptyState, ErrorState, Notice, RefreshButton, Spinner, StatusBadge } from '../components/ui'
import BillSummary from '../components/BillSummary'
import ActivityList from '../components/ActivityList'
import { hallActions, useHallWorkflow } from '../components/HallBookingsList'
import { ChargeForm, PaymentForm } from './Billing'
import { HALL_STATUS_META, PRICING_LABEL } from '../hallFormat'
import { SOURCE_LABEL, clockTime, dateTime, dayLong, money2, phone } from '../format'
import { resortToday } from '../components/RangePicker'

const HALL_QUICK = ['Decoration', 'Sound system', 'Catering', 'Extra hours', 'Cleaning']
const AMOUNT_RE = /^\d{1,8}(\.\d{1,2})?$/

/**
 * /admin/function-hall/bookings/:id — one hall booking: customer, event, schedule,
 * pricing, charges, cash payments, balance, status workflow and the invoice
 * (shared YR/<financial year>/NNNN sequence). All totals come from the database.
 */
export default function HallBookingDetail() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const booking = useAdminQuery(() => getHallBooking(id), [id])
  const b = booking.data
  useAdminTitle(b ? `Hall · ${b.reference}` : 'Hall booking')
  const bill = useAdminQuery(() => (b ? getHallBilling(b.id) : Promise.resolve(undefined)), [b?.id, b?.updated_at])
  const [notice, setNotice] = useState(() => (params.get('created') ? { tone: 'success', text: 'Hall booking created.' } : null))
  const [busy, setBusy] = useState(false)
  const [dialog, setDialog] = useState(null) // { type: 'issue' | 'void-payment' | 'void-invoice' | 'amount' | 'noshow', id?, label? }
  const [reason, setReason] = useState('')
  const [amount, setAmount] = useState('')
  const [dialogError, setDialogError] = useState('')
  const inFlight = useRef(false)
  const refresh = () => {
    booking.reload()
    bill.reload()
  }
  const flow = useHallWorkflow((n) => {
    setNotice(n)
    refresh()
  })

  async function act(fn, success, { inDialog = false } = {}) {
    if (inFlight.current) return false
    inFlight.current = true
    setBusy(true)
    setDialogError('')
    try {
      const r = await fn()
      setNotice({ tone: 'success', text: typeof success === 'function' ? success(r) : success })
      setDialog(null)
      return true
    } catch (err) {
      if (inDialog) setDialogError(err.message)
      else setNotice({ tone: 'error', text: err.message })
      return false
    } finally {
      inFlight.current = false
      setBusy(false)
      refresh()
    }
  }

  const back = (
    <AdminButton to="/admin/function-hall" variant="ghost" icon={ArrowLeft} className="-ml-3">
      Function Hall
    </AdminButton>
  )
  if (booking.error && !b)
    return (
      <div className="space-y-4">
        {back}
        <Card><ErrorState error={booking.error} onRetry={refresh} /></Card>
      </div>
    )
  if (b === undefined) return <Spinner label="Loading hall booking…" className="py-24" />
  if (b === null)
    return (
      <div className="space-y-4">
        {back}
        <Card><EmptyState title="Hall booking not found" message="This hall booking doesn’t exist." /></Card>
      </div>
    )

  const d = bill.data
  const can = hallActions(b)
  const open = ['confirmed', 'in_progress', 'completed'].includes(b.status)
  const wa = (b.guest_phone || '').replace(/\D/g, '')
  const noShowAllowed = b.status === 'confirmed' && new Date(`${String(b.starts_at).slice(0, 19)}+05:30`) < new Date() // starts_at is resort-local
  const openDialog = (type, extra = {}) => {
    setReason('')
    setDialogError('')
    setDialog({ type, ...extra })
  }

  return (
    <div className="space-y-6">
      {back}
      <header className="flex flex-col gap-4 border-b border-charcoal/8 pb-6 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="eyebrow text-[0.62rem] text-gold-deep">Function Hall booking</p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h1 className="text-[2.1rem] leading-tight font-normal tracking-[0.03em] sm:text-[2.5rem]" data-testid="hall-ref">{b.reference}</h1>
            <StatusBadge status={b.status} meta={HALL_STATUS_META} />
          </div>
          <p className="mt-1.5 text-sm text-stone">
            {b.guest_name} · {dayLong(b.event_date)}, {clockTime(b.start_time)}–{clockTime(b.end_time)}
            {b.ends_next_day ? ' (next day)' : ''} · via {SOURCE_LABEL[b.source] ?? b.source}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2" data-testid="hall-detail-actions">
          <RefreshButton onClick={refresh} loading={booking.loading || bill.loading} />
          {can.cancel && <AdminButton icon={X} onClick={() => flow.open('cancel', b)} disabled={busy} data-testid="hd-cancel">Cancel booking</AdminButton>}
          {noShowAllowed && <AdminButton icon={UserX} onClick={() => openDialog('noshow')} disabled={busy} data-testid="hd-noshow">No-show</AdminButton>}
          {d?.invoice ? (
            <AdminButton to={`/admin/invoices/${d.invoice.id}`} icon={Printer} data-testid="hd-view-invoice">Invoice {d.invoice.invoice_number}</AdminButton>
          ) : (
            ['in_progress', 'completed'].includes(b.status) && (
              <AdminButton icon={FileText} disabled={busy || !d?.can.issue_invoice} onClick={() => openDialog('issue')} data-testid="hd-issue-invoice">
                Generate invoice
              </AdminButton>
            )
          )}
          {can.confirm && <AdminButton variant="dark" icon={Check} onClick={() => flow.open('confirm', b)} disabled={busy} data-testid="hd-confirm">Confirm</AdminButton>}
          {b.status === 'confirmed' && (
            <AdminButton
              variant="dark"
              icon={Play}
              onClick={() => flow.open('start', b)}
              disabled={busy || !can.start}
              title={can.start ? undefined : `The event can be started on ${dayLong(b.event_date)}.`}
              data-testid="hd-start"
            >
              Start event
            </AdminButton>
          )}
          {can.complete && <AdminButton variant="dark" icon={Flag} onClick={() => flow.open('complete', b)} disabled={busy} data-testid="hd-complete">Complete event</AdminButton>}
        </div>
      </header>

      {notice && <Notice tone={notice.tone} onDismiss={() => setNotice(null)}>{notice.text}</Notice>}
      {b.status === 'pending' && !notice && <Notice tone="info">This request is waiting for confirmation. Call the customer, agree the price, then confirm or cancel it.</Notice>}
      {b.status === 'confirmed' && b.event_date > resortToday() && <Notice tone="info">Confirmed. Advance payments can be recorded now; the event can be started on its date.</Notice>}
      {b.status === 'in_progress' && <Notice tone="info">The event is in progress. Add any extras, take the balance in cash, then complete the event and generate the invoice.</Notice>}
      {d?.invoice && (
        <Notice tone="info">
          <span data-testid="invoice-locked">Invoice <strong className="font-semibold text-charcoal">{d.invoice.invoice_number}</strong> was issued {dateTime(d.invoice.issued_at)}. Charges and the amount are locked; to correct them, void the invoice and generate a new one.</span>
        </Notice>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-6">
          <Card title="Event & schedule">
            <DetailList
              items={[
                { label: 'Event type', value: b.event_type || null },
                { label: 'Organiser / organisation', value: b.organisation || null },
                { label: 'Date', value: dayLong(b.event_date) },
                { label: 'Time', value: `${clockTime(b.start_time)} – ${clockTime(b.end_time)}${b.ends_next_day ? ' (ends next day)' : ''} · ${Number(b.booked_hours)} h` },
                { label: 'Setup / cleaning gap', value: `${b.buffer_minutes} minutes after the event (hall held until ${clockTime(String(b.buffer_ends_at).slice(11, 16))})` },
                { label: 'Expected guests', value: b.expected_attendees },
                { label: 'Requirements', value: b.special_requirements ? <span className="whitespace-pre-line">{b.special_requirements}</span> : null },
                { label: 'Internal notes', value: b.internal_notes ? <span className="whitespace-pre-line">{b.internal_notes}</span> : null, hint: 'Staff only' },
              ]}
            />
          </Card>

          <Card title="Customer">
            <DetailList
              items={[
                { label: 'Name', value: b.guest_name },
                { label: 'Mobile', value: phone(b.guest_phone) },
                { label: 'Email', value: b.guest_email || null },
              ]}
            />
            <div className="flex flex-wrap gap-2 border-t border-charcoal/6 px-5 py-4">
              <AdminButton href={`tel:${b.guest_phone}`} icon={Phone}>Call</AdminButton>
              {wa && <AdminButton href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer" icon={MessageCircle}>WhatsApp</AdminButton>}
              {b.guest_email && <AdminButton href={`mailto:${b.guest_email}`} icon={Mail}>Email</AdminButton>}
              <AdminButton to={`/admin/guests/${b.guest_id}`} icon={UserRound}>Guest profile</AdminButton>
            </div>
          </Card>

          {!d && !bill.error ? (
            <Card><Spinner label="Loading the bill…" className="py-10" /></Card>
          ) : bill.error && !d ? (
            <Card><ErrorState error={bill.error} onRetry={bill.reload} /></Card>
          ) : (
            <>
              <Card title="Extra charges & discounts">
                {d.charges.length === 0 ? (
                  <p className="px-5 py-4 text-sm text-mist">No extra charges or discounts.</p>
                ) : (
                  <ul className="divide-y divide-charcoal/6" data-testid="charges-list">
                    {d.charges.map((c) => (
                      <li key={c.id} className="flex items-center gap-4 px-5 py-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm text-charcoal">
                            {c.description}
                            {c.kind === 'discount' && <span className="ml-2 rounded-full bg-sage/20 px-2 py-0.5 text-[0.68rem] font-semibold text-forest">Discount</span>}
                          </p>
                          <p className="text-xs text-stone">{dateTime(c.created_at)}{c.created_by_name ? ` · by ${c.created_by_name}` : ''}</p>
                        </div>
                        <span className="text-sm font-medium tabular-nums">{c.kind === 'discount' ? `− ${money2(c.amount)}` : money2(c.amount)}</span>
                        {d.can.add_charges && (
                          <button type="button" aria-label={`Remove ${c.description}`} disabled={busy} onClick={() => act(() => removeHallCharge(c.id), `Removed “${c.description}”.`)} className="text-mist hover:text-danger disabled:opacity-40">
                            <Trash2 size={15} />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {d.can.add_charges ? (
                  <ChargeForm bill={d} busy={busy} quick={HALL_QUICK} onAdd={(c) => act(() => addHallCharge(b.id, c), `${c.kind === 'discount' ? 'Discount' : 'Charge'} “${c.description}” (${money2(c.amount)}) added.`)} />
                ) : (
                  <p className="border-t border-charcoal/8 px-5 py-3 text-xs text-mist">
                    {d.invoice ? `Locked — invoice ${d.invoice.invoice_number} has been issued.` : 'Charges can be added once the booking is confirmed.'}
                  </p>
                )}
              </Card>

              <Card title="Cash payments">
                {d.payments.length === 0 ? (
                  <p className="px-5 py-4 text-sm text-mist">No payments recorded yet.</p>
                ) : (
                  <ul className="divide-y divide-charcoal/6" data-testid="payments-list">
                    {d.payments.map((p) => (
                      <li key={p.id} className={`flex items-center gap-4 px-5 py-3 ${p.is_void ? 'opacity-60' : ''}`}>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm text-charcoal">
                            Cash payment{p.note ? ` — ${p.note}` : ''}
                            {p.is_void && <span className="ml-2 rounded-full bg-danger/10 px-2 py-0.5 text-[0.68rem] font-semibold text-danger">Void</span>}
                          </p>
                          <p className="text-xs text-stone">
                            {dateTime(p.received_at)}{p.received_by_name ? ` · received by ${p.received_by_name}` : ''}
                            {p.is_void ? ` · voided${p.voided_by_name ? ` by ${p.voided_by_name}` : ''}: ${p.void_reason}` : ''}
                          </p>
                        </div>
                        <span className={`text-sm font-medium tabular-nums ${p.is_void ? 'text-mist line-through' : ''}`}>{money2(p.amount)}</span>
                        {!p.is_void && !p.on_invoice && open && (
                          <button type="button" aria-label="Void payment" disabled={busy} onClick={() => openDialog('void-payment', { id: p.id, label: money2(p.amount) })} className="text-mist hover:text-danger disabled:opacity-40">
                            <Ban size={15} />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {d.can.record_payment ? (
                  <PaymentForm bill={d} busy={busy} onPay={(amt, note) => act(() => recordHallPayment(b.id, amt, note), `Cash payment of ${money2(amt)} recorded.`)} />
                ) : (
                  <p className="border-t border-charcoal/8 px-5 py-3 text-xs text-mist" data-testid="payment-closed">
                    {!open ? 'Payments can be recorded once the booking is confirmed.' : d.charge_missing ? 'Set the hall rate or an agreed amount first.' : d.gst.rate_missing ? 'Set the hall GST rate (or turn GST off) in Settings first.' : d.totals.balance_due <= 0 ? 'Fully paid — nothing is due.' : ''}
                  </p>
                )}
              </Card>

              {(d.invoice || d.void_invoices.length > 0) && (
                <Card title="Invoices">
                  <ul className="divide-y divide-charcoal/6" data-testid="invoice-history">
                    {d.invoice && (
                      <li className="flex items-center gap-4 px-5 py-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-charcoal">{d.invoice.invoice_number}</p>
                          <p className="text-xs text-stone">Issued {dateTime(d.invoice.issued_at)} · {money2(d.invoice.total)}</p>
                        </div>
                        <AdminButton to={`/admin/invoices/${d.invoice.id}`} icon={Printer}>Open / print</AdminButton>
                        <AdminButton variant="ghost" disabled={busy} onClick={() => openDialog('void-invoice', { id: d.invoice.id, label: d.invoice.invoice_number })}>Void</AdminButton>
                      </li>
                    )}
                    {d.void_invoices.map((i) => (
                      <li key={i.id} className="flex items-center gap-4 px-5 py-3 opacity-70">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm line-through">{i.invoice_number}</p>
                          <p className="text-xs text-stone">Voided {dateTime(i.voided_at)} — {i.void_reason}</p>
                        </div>
                        <AdminButton to={`/admin/invoices/${i.id}`} variant="ghost">View</AdminButton>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </>
          )}

          <ActivityList entityId={b.id} reloadKey={b.updated_at} />
        </div>

        <div className="space-y-6 lg:sticky lg:top-6 lg:self-start">
          <Card title="Pricing">
            <DetailList
              items={[
                { label: 'Pricing unit', value: PRICING_LABEL[b.pricing_unit] },
                { label: 'Rate', value: b.rate == null ? null : money2(b.rate) },
                { label: 'Agreed amount', value: b.agreed_amount == null ? null : money2(b.agreed_amount), hint: 'Overrides rate × hours when set' },
              ]}
            />
            {d?.can.set_amount && (
              <div className="border-t border-charcoal/6 px-5 py-3">
                <AdminButton onClick={() => (setAmount(b.agreed_amount == null ? '' : String(b.agreed_amount)), openDialog('amount'))} data-testid="hd-set-amount">
                  {b.agreed_amount == null ? 'Set agreed amount' : 'Change agreed amount'}
                </AdminButton>
              </div>
            )}
          </Card>
          {d && (
            <Card title="Bill">
              <div className="px-5 py-4"><BillSummary bill={d} /></div>
              <div className="flex items-center gap-3 rounded-b-[4px] bg-charcoal px-5 py-3.5 text-ivory">
                <Receipt aria-hidden size={17} strokeWidth={1.4} className="text-gold-soft" />
                <span className="text-[0.8rem]">Payment method: Direct cash at resort</span>
              </div>
            </Card>
          )}
          <Card title="Who & when">
            <DetailList
              items={[
                { label: 'Requested', value: dateTime(b.created_at), hint: b.created_by_name ? `by ${b.created_by_name}` : 'via the website' },
                { label: 'Confirmed', value: b.confirmed_at ? dateTime(b.confirmed_at) : null, hint: b.confirmed_by_name ? `by ${b.confirmed_by_name}` : undefined },
                { label: 'Started', value: b.actual_start_at ? dateTime(b.actual_start_at) : null, hint: b.started_by_name ? `by ${b.started_by_name}` : undefined },
                { label: 'Completed', value: b.actual_end_at ? dateTime(b.actual_end_at) : null, hint: b.ended_by_name ? `by ${b.ended_by_name}` : undefined },
                ...(b.cancelled_at ? [{ label: 'Cancelled', value: dateTime(b.cancelled_at), hint: `${b.cancelled_by_name ? `by ${b.cancelled_by_name} · ` : ''}${b.cancellation_reason ?? ''}` }] : []),
              ]}
            />
          </Card>
        </div>
      </div>

      {flow.element}

      <Dialog
        open={dialog?.type === 'issue'}
        title="Generate the invoice?"
        description="The invoice takes the next number in the shared YR sequence and freezes these totals. Charges are then locked; corrections need a void and a new invoice."
        onClose={() => setDialog(null)}
        busy={busy}
        footer={
          <>
            <AdminButton size="md" onClick={() => setDialog(null)} disabled={busy}>Not now</AdminButton>
            <AdminButton size="md" variant="dark" icon={FileText} data-autofocus disabled={busy} data-testid="hd-issue-confirm" onClick={() => act(() => issueHallInvoice(b.id), (inv) => `Invoice ${inv?.invoice_number ?? ''} issued.`, { inDialog: true })}>
              {busy ? 'Issuing…' : 'Generate invoice'}
            </AdminButton>
          </>
        }
      >
        {d && <BillSummary bill={d} compact />}
        {dialogError && <p role="alert" className="mt-4 rounded-[3px] bg-danger/8 px-3 py-2 text-sm text-danger">{dialogError}</p>}
      </Dialog>

      <Dialog
        open={dialog?.type === 'amount'}
        title="Agreed amount"
        description="The negotiated price for the hall (before GST and extras). Leave empty to use the hall rate."
        onClose={() => setDialog(null)}
        busy={busy}
        footer={
          <>
            <AdminButton size="md" onClick={() => setDialog(null)} disabled={busy}>Cancel</AdminButton>
            <AdminButton
              size="md"
              variant="dark"
              disabled={busy || (amount.trim() !== '' && !AMOUNT_RE.test(amount.trim().replace(/,/g, '')))}
              data-testid="hd-amount-save"
              onClick={() => {
                const v = amount.trim() === '' ? null : Number(amount.trim().replace(/,/g, ''))
                act(() => setHallAgreedAmount(b.id, v), v == null ? 'Agreed amount cleared — the hall rate applies.' : `Agreed amount set to ${money2(v)}.`, { inDialog: true })
              }}
            >
              Save
            </AdminButton>
          </>
        }
      >
        <label htmlFor="hd-amount" className="text-[0.8rem] font-semibold text-charcoal">Amount (₹)</label>
        <input id="hd-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="mt-2 h-10 w-full rounded-[3px] bg-ivory px-3 text-sm ring-1 ring-charcoal/15 focus:ring-gold focus:outline-none" />
        {dialogError && <p role="alert" className="mt-3 rounded-[3px] bg-danger/8 px-3 py-2 text-sm text-danger">{dialogError}</p>}
      </Dialog>

      <Dialog
        open={dialog?.type === 'noshow'}
        title="Mark as no-show?"
        description="The customer didn’t arrive for the event. The booking is kept as a no-show."
        onClose={() => setDialog(null)}
        busy={busy}
        footer={
          <>
            <AdminButton size="md" onClick={() => setDialog(null)} disabled={busy}>Not now</AdminButton>
            <AdminButton size="md" variant="danger" data-autofocus disabled={busy} onClick={() => act(() => markHallNoShow(b.id), `${b.reference} marked as no-show.`, { inDialog: true })}>Mark no-show</AdminButton>
          </>
        }
      >
        {dialogError && <p role="alert" className="rounded-[3px] bg-danger/8 px-3 py-2 text-sm text-danger">{dialogError}</p>}
      </Dialog>

      <Dialog
        open={dialog?.type === 'void-payment' || dialog?.type === 'void-invoice'}
        title={dialog?.type === 'void-invoice' ? `Void invoice ${dialog?.label}?` : `Void this ${dialog?.label} payment?`}
        description={dialog?.type === 'void-invoice' ? 'The invoice is kept on record as VOID and its number stays used.' : 'For a mistaken entry only. The payment stays on record, marked void.'}
        onClose={() => setDialog(null)}
        busy={busy}
        footer={
          <>
            <AdminButton size="md" onClick={() => setDialog(null)} disabled={busy}>Keep it</AdminButton>
            <AdminButton
              size="md"
              variant="danger"
              disabled={busy || reason.trim().length < 3}
              onClick={() =>
                dialog?.type === 'void-invoice'
                  ? act(() => voidInvoice(dialog.id, reason.trim()), `Invoice ${dialog.label} voided.`, { inDialog: true })
                  : act(() => voidHallPayment(dialog.id, reason.trim()), `Payment of ${dialog.label} voided.`, { inDialog: true })
              }
            >
              Void
            </AdminButton>
          </>
        }
      >
        <label htmlFor="hd-void-reason" className="text-[0.8rem] font-semibold text-charcoal">Reason <span className="font-normal text-stone">(required)</span></label>
        <textarea id="hd-void-reason" rows={2} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} className="mt-2 w-full rounded-[3px] bg-ivory px-3 py-2 text-sm ring-1 ring-charcoal/15 focus:ring-gold focus:outline-none" />
        {dialogError && <p role="alert" className="mt-3 rounded-[3px] bg-danger/8 px-3 py-2 text-sm text-danger">{dialogError}</p>}
      </Dialog>
    </div>
  )
}
