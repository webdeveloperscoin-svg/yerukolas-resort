import { useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { ArrowLeft, Banknote, FileText, LogOut, Plus, Receipt, Trash2, Ban } from 'lucide-react'
import { addCharge, getBilling, getBooking, getSettings, issueInvoice, recordPayment, removeCharge, voidInvoice, voidPayment } from '../api'
import { useAdminQuery, useAdminTitle } from '../useAdminQuery'
import { AdminButton, Card, DetailList, Dialog, EmptyState, ErrorState, Notice, RefreshButton, Spinner, StatusBadge } from '../components/ui'
import BillSummary from '../components/BillSummary'
import CheckOutDialog from '../components/CheckOutDialog'
import { dateTime, dayLong, money2, phone } from '../format'

const QUICK_CHARGES = ['Food', 'Laundry', 'Extra bed', 'Other service']
const input =
  'h-10 w-full rounded-[3px] bg-paper px-3 text-sm text-charcoal ring-1 ring-charcoal/15 placeholder:text-mist focus:ring-gold focus:outline-none'

/** '1,250.50' / '1250.5' → 1250.5; invalid → NaN */
const parseAmount = (v) => {
  const s = String(v ?? '').replace(/[,\s₹]/g, '')
  return /^\d+(\.\d{1,2})?$/.test(s) ? Number(s) : NaN
}

// -----------------------------------------------------------------------------
export function ChargeForm({ bill, busy, onAdd, quick = QUICK_CHARGES }) {
  const [kind, setKind] = useState('extra')
  const [description, setDescription] = useState('')
  const [amount, setAmount] = useState('')
  const [gst, setGst] = useState(true)
  const [error, setError] = useState('')
  const value = parseAmount(amount)

  const submit = async (e) => {
    e.preventDefault()
    if (!description.trim()) return setError('Enter a description.')
    if (!(value > 0)) return setError('Enter the amount in rupees (up to 2 decimals).')
    setError('')
    const ok = await onAdd({ kind, description: description.trim(), amount: value, gstApplicable: kind === 'discount' ? true : gst })
    if (ok) {
      setDescription('')
      setAmount('')
      setGst(true)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3 border-t border-charcoal/8 px-5 py-4" aria-label="Add a charge" noValidate>
      <div className="flex gap-1.5" role="radiogroup" aria-label="Kind">
        {[
          ['extra', 'Extra charge'],
          ['discount', 'Discount'],
        ].map(([v, label]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={kind === v}
            onClick={() => setKind(v)}
            className={`h-8 rounded-full px-3.5 text-[0.78rem] ${kind === v ? 'bg-charcoal text-ivory' : 'bg-cream text-stone ring-1 ring-charcoal/10'}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="grid gap-2 sm:grid-cols-[1fr_9rem_auto]">
        <div>
          <label htmlFor="charge-description" className="sr-only">Description</label>
          <input
            id="charge-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={200}
            placeholder={kind === 'discount' ? 'Reason, e.g. Returning guest' : 'Description, e.g. Food — dinner'}
            className={input}
          />
        </div>
        <div>
          <label htmlFor="charge-amount" className="sr-only">Amount in rupees</label>
          <input id="charge-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Amount ₹" className={input} />
        </div>
        <AdminButton type="submit" variant="dark" size="sm" icon={Plus} disabled={busy} className="h-10">
          {kind === 'discount' ? 'Add discount' : 'Add charge'}
        </AdminButton>
      </div>
      {kind === 'extra' && (
        <div className="flex flex-wrap items-center gap-1.5">
          {quick.map((q) => (
            <button key={q} type="button" onClick={() => setDescription(q)} className="rounded-full bg-cream px-2.5 py-1 text-xs text-stone ring-1 ring-charcoal/8 hover:text-charcoal">
              {q}
            </button>
          ))}
          {bill.gst.enabled && (
            <label className="ml-auto flex items-center gap-2 text-xs text-stone">
              <input type="checkbox" checked={gst} onChange={(e) => setGst(e.target.checked)} className="accent-[var(--color-charcoal)]" />
              GST applies
            </label>
          )}
        </div>
      )}
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    </form>
  )
}

// -----------------------------------------------------------------------------
export function PaymentForm({ bill, busy, onPay }) {
  const due = bill.totals.balance_due
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const value = parseAmount(amount)

  const submit = async (e) => {
    e.preventDefault()
    if (!(value > 0)) return setError('Enter the cash amount received (up to 2 decimals).')
    if (value > due) return setError(`The balance due is ${money2(due)} — record at most that.`)
    setError('')
    const ok = await onPay(value, note.trim())
    if (ok) {
      setAmount('')
      setNote('')
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3 border-t border-charcoal/8 px-5 py-4" aria-label="Record a cash payment" noValidate>
      <div className="grid gap-2 sm:grid-cols-[10rem_1fr_auto]">
        <div className="flex gap-1">
          <label htmlFor="payment-amount" className="sr-only">Cash received in rupees</label>
          <input id="payment-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Amount ₹" className={input} />
        </div>
        <div>
          <label htmlFor="payment-note" className="sr-only">Note</label>
          <input id="payment-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Note (optional)" className={input} />
        </div>
        <AdminButton type="submit" variant="dark" size="sm" icon={Banknote} disabled={busy} className="h-10">
          Record cash payment
        </AdminButton>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone">
        <span>Payment method: Cash (direct at resort)</span>
        <button type="button" onClick={() => setAmount(String(due))} className="underline underline-offset-2 hover:text-charcoal" data-testid="pay-full">
          Fill full balance ({money2(due)})
        </button>
      </div>
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    </form>
  )
}

// -----------------------------------------------------------------------------
export default function Billing() {
  const { reference = '' } = useParams()
  const ref = decodeURIComponent(reference).toUpperCase()
  useAdminTitle(`Billing · ${ref}`)
  const booking = useAdminQuery(() => getBooking(ref), [ref])
  const b = booking.data
  const bill = useAdminQuery(() => (b ? getBilling(b.id) : Promise.resolve(undefined)), [b?.id])
  const settings = useAdminQuery(getSettings, [])

  const [notice, setNotice] = useState(null)
  const [busy, setBusy] = useState(false)
  const [dialog, setDialog] = useState(null) // { type: 'void-payment' | 'void-invoice' | 'issue', id?, label? } | 'checkout'
  const [reason, setReason] = useState('')
  const [dialogError, setDialogError] = useState('')
  const inFlight = useRef(false)

  const refresh = () => {
    booking.reload()
    bill.reload()
  }

  async function act(fn, success, { inDialog = false } = {}) {
    if (inFlight.current) return false
    inFlight.current = true
    setBusy(true)
    setDialogError('')
    try {
      const result = await fn()
      setNotice({ tone: 'success', text: typeof success === 'function' ? success(result) : success })
      setDialog(null)
      return true
    } catch (err) {
      const message = err.message || 'Something went wrong. Please try again.'
      if (inDialog) setDialogError(message)
      else setNotice({ tone: 'error', text: message })
      return false
    } finally {
      inFlight.current = false
      setBusy(false)
      refresh()
    }
  }

  const back = (
    <AdminButton to={`/admin/bookings/${encodeURIComponent(ref)}`} variant="ghost" icon={ArrowLeft} className="-ml-3">
      Back to booking
    </AdminButton>
  )

  if (booking.error && !b)
    return (
      <div className="space-y-4">
        {back}
        <Card><ErrorState error={booking.error} onRetry={refresh} /></Card>
      </div>
    )
  if (b === null)
    return (
      <div className="space-y-4">
        {back}
        <Card><EmptyState title="Booking not found" message={`There is no booking with reference ${ref}.`} /></Card>
      </div>
    )
  if (!b || (!bill.data && !bill.error)) return <Spinner label="Loading the bill…" className="py-24" />
  if (bill.error && !bill.data)
    return (
      <div className="space-y-4">
        {back}
        <Card><ErrorState error={bill.error} onRetry={refresh} /></Card>
      </div>
    )

  const d = bill.data
  const can = d.can
  const open = ['checked_in', 'checked_out'].includes(b.status)
  const invoiceBlockReason = d.invoice
    ? null
    : !open
      ? 'Invoices can be issued once the guest has checked in.'
      : d.gst.rate_missing
        ? 'Set the room GST rate (or turn GST off) in Settings first.'
        : null

  return (
    <div className="space-y-6">
      {back}
      <header className="flex flex-col gap-4 border-b border-charcoal/8 pb-6 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="eyebrow text-[0.62rem] text-gold-deep">Billing</p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h1 className="text-[2.1rem] leading-tight font-normal sm:text-[2.5rem]">{b.guest_name}</h1>
            <StatusBadge status={b.status} />
          </div>
          <p className="mt-1.5 text-sm text-stone">
            {b.reference} · {b.room_type_name} · {b.room_name} · {phone(b.guest_phone)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2" data-testid="billing-actions">
          <RefreshButton onClick={refresh} loading={bill.loading} />
          {d.invoice ? (
            <AdminButton to={`/admin/invoices/${d.invoice.id}`} icon={FileText}>
              View invoice
            </AdminButton>
          ) : (
            <AdminButton
              icon={FileText}
              disabled={busy || !can.issue_invoice}
              title={invoiceBlockReason || undefined}
              onClick={() => {
                setDialogError('')
                setDialog({ type: 'issue' })
              }}
            >
              Issue invoice
            </AdminButton>
          )}
          {b.status === 'checked_in' && (
            <AdminButton variant="dark" icon={LogOut} disabled={busy} onClick={() => setDialog('checkout')}>
              Check out
            </AdminButton>
          )}
        </div>
      </header>

      {notice && (
        <Notice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.text}
        </Notice>
      )}
      {!open && (
        <Notice tone="info">
          {b.status === 'confirmed'
            ? 'This is a preview of the room charge. Extras, payments and invoices can be added once the guest has checked in.'
            : 'This booking isn’t billable.'}
        </Notice>
      )}
      {d.invoice && (
        <Notice tone="info">
          <span data-testid="invoice-locked">
            Invoice <strong className="font-semibold text-charcoal">{d.invoice.invoice_number}</strong> was issued {dateTime(d.invoice.issued_at)}.
            Charges are now locked. To correct them, void the invoice and issue a new one.
          </span>
        </Notice>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Card title="Stay">
            <DetailList
              items={[
                { label: 'Planned check-in', value: dayLong(b.check_in) },
                { label: 'Planned check-out', value: dayLong(b.check_out) },
                { label: 'Actual check-in', value: b.actual_check_in_at ? dateTime(b.actual_check_in_at) : <span className="text-mist">Not yet</span> },
                {
                  label: 'Check-out',
                  value: b.actual_check_out_at ? `Checked out ${dateTime(b.actual_check_out_at)}` : <span className="text-mist">Not checked out yet</span>,
                },
                { label: 'Nights billed', value: `${d.nights} (planned stay)` },
                { label: 'Price per night', value: `${money2(d.price_per_night)} — fixed when booked` },
              ]}
            />
          </Card>

          <Card title="Extra charges & discounts">
            {d.charges.length === 0 ? (
              <p className="px-5 py-4 text-sm text-mist">No extra charges or discounts yet.</p>
            ) : (
              <ul className="divide-y divide-charcoal/6" data-testid="charges-list">
                {d.charges.map((c) => (
                  <li key={c.id} className="flex items-center gap-4 px-5 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-charcoal">
                        {c.description}
                        {c.kind === 'discount' && <span className="ml-2 rounded-full bg-sage/20 px-2 py-0.5 text-[0.68rem] font-semibold text-forest">Discount</span>}
                        {c.kind === 'extra' && !c.gst_applicable && d.gst.enabled && <span className="ml-2 text-[0.7rem] text-mist">no GST</span>}
                      </p>
                      <p className="text-xs text-stone">
                        {dateTime(c.created_at)}
                        {c.created_by_name ? ` · by ${c.created_by_name}` : ''}
                      </p>
                    </div>
                    <span className="text-sm font-medium tabular-nums text-charcoal">{c.kind === 'discount' ? `− ${money2(c.amount)}` : money2(c.amount)}</span>
                    {can.add_charges && (
                      <button
                        type="button"
                        aria-label={`Remove ${c.description}`}
                        disabled={busy}
                        onClick={() => act(() => removeCharge(c.id), `Removed “${c.description}”.`)}
                        className="text-mist hover:text-danger disabled:opacity-40"
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {can.add_charges ? (
              <ChargeForm
                bill={d}
                busy={busy}
                onAdd={(c) =>
                  act(() => addCharge(b.id, c), `${c.kind === 'discount' ? 'Discount' : 'Charge'} “${c.description}” (${money2(c.amount)}) added.`)
                }
              />
            ) : (
              open &&
              d.invoice && <p className="border-t border-charcoal/8 px-5 py-3 text-xs text-mist">Locked — invoice {d.invoice.invoice_number} has been issued.</p>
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
                        {p.kind === 'refund' ? 'Refund' : 'Cash payment'}
                        {p.note ? ` — ${p.note}` : ''}
                        {p.is_void && <span className="ml-2 rounded-full bg-danger/10 px-2 py-0.5 text-[0.68rem] font-semibold text-danger">Void</span>}
                      </p>
                      <p className="text-xs text-stone">
                        {dateTime(p.received_at)}
                        {p.received_by_name ? ` · received by ${p.received_by_name}` : ''}
                        {p.is_void ? ` · voided${p.voided_by_name ? ` by ${p.voided_by_name}` : ''}: ${p.void_reason}` : ''}
                      </p>
                    </div>
                    <span className={`text-sm font-medium tabular-nums ${p.is_void ? 'text-mist line-through' : 'text-charcoal'}`}>{money2(p.amount)}</span>
                    {open && !p.is_void && !p.on_invoice && (
                      <button
                        type="button"
                        aria-label="Void payment"
                        title="Void this payment (mistaken entry)"
                        disabled={busy}
                        onClick={() => {
                          setReason('')
                          setDialogError('')
                          setDialog({ type: 'void-payment', id: p.id, label: money2(p.amount) })
                        }}
                        className="text-mist hover:text-danger disabled:opacity-40"
                      >
                        <Ban size={15} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {can.record_payment ? (
              <PaymentForm bill={d} busy={busy} onPay={(amount, note) => act(() => recordPayment(b.id, amount, note), `Cash payment of ${money2(amount)} recorded.`)} />
            ) : (
              open && (
                <p className="border-t border-charcoal/8 px-5 py-3 text-xs text-mist" data-testid="payment-closed">
                  {d.gst.rate_missing
                    ? 'Payments can be recorded once the room GST rate is set (or GST is turned off).'
                    : d.totals.balance_due <= 0
                      ? 'Fully paid — nothing is due.'
                      : ''}
                </p>
              )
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
                    <AdminButton to={`/admin/invoices/${d.invoice.id}`} icon={FileText}>Open</AdminButton>
                    <AdminButton
                      variant="ghost"
                      disabled={busy}
                      onClick={() => {
                        setReason('')
                        setDialogError('')
                        setDialog({ type: 'void-invoice', id: d.invoice.id, label: d.invoice.invoice_number })
                      }}
                    >
                      Void
                    </AdminButton>
                  </li>
                )}
                {d.void_invoices.map((i) => (
                  <li key={i.id} className="flex items-center gap-4 px-5 py-3 opacity-70">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-charcoal line-through">{i.invoice_number}</p>
                      <p className="text-xs text-stone">Voided {dateTime(i.voided_at)} — {i.void_reason}</p>
                    </div>
                    <AdminButton to={`/admin/invoices/${i.id}`} variant="ghost">View</AdminButton>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>

        <div className="space-y-6 lg:sticky lg:top-6 lg:self-start">
          <Card title="Bill">
            <div className="px-5 py-4">
              <BillSummary bill={d} />
            </div>
            <div className="flex items-center gap-3 rounded-b-[4px] bg-charcoal px-5 py-3.5 text-ivory">
              <Receipt aria-hidden size={17} strokeWidth={1.4} className="text-gold-soft" />
              <span className="text-[0.8rem]">Payment method: Direct cash at resort</span>
            </div>
          </Card>
          <p className="px-1 text-xs leading-relaxed text-mist">
            All amounts are calculated by the database from the price fixed at booking. Refunds aren’t supported yet.
          </p>
        </div>
      </div>

      {/* Issue invoice */}
      <Dialog
        open={dialog?.type === 'issue'}
        title="Issue the invoice?"
        description="The invoice takes the next number and freezes these totals. After issuing, charges are locked; corrections need a void and a new invoice."
        onClose={() => setDialog(null)}
        busy={busy}
        footer={
          <>
            <AdminButton size="md" onClick={() => setDialog(null)} disabled={busy}>Not now</AdminButton>
            <AdminButton
              size="md"
              variant="dark"
              icon={FileText}
              data-autofocus
              disabled={busy}
              onClick={() => act(() => issueInvoice(b.id), (inv) => `Invoice ${inv?.invoice_number ?? ''} issued.`, { inDialog: true })}
            >
              {busy ? 'Issuing…' : 'Issue invoice'}
            </AdminButton>
          </>
        }
      >
        <BillSummary bill={d} compact />
        {d.totals.balance_due > 0 && (
          <p className="mt-4 rounded-[3px] bg-gold/10 px-3 py-2 text-sm text-gold-deep">
            {money2(d.totals.balance_due)} is still unpaid — the invoice will show it as the balance due.
          </p>
        )}
        {dialogError && <p role="alert" className="mt-4 rounded-[3px] bg-danger/8 px-3 py-2 text-sm text-danger">{dialogError}</p>}
      </Dialog>

      {/* Void payment / void invoice */}
      <Dialog
        open={dialog?.type === 'void-payment' || dialog?.type === 'void-invoice'}
        title={dialog?.type === 'void-invoice' ? `Void invoice ${dialog?.label}?` : `Void this ${dialog?.label} payment?`}
        description={
          dialog?.type === 'void-invoice'
            ? 'The invoice is kept on record as VOID and its number stays used. You can then correct the charges and issue a new invoice.'
            : 'For a mistaken entry only. The payment stays on record, marked void, and no longer counts towards the bill.'
        }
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
                  : act(() => voidPayment(dialog.id, reason.trim()), `Payment of ${dialog.label} voided.`, { inDialog: true })
              }
            >
              {busy ? 'Voiding…' : 'Void'}
            </AdminButton>
          </>
        }
      >
        <label htmlFor="void-reason" className="text-[0.8rem] font-semibold text-charcoal">
          Reason <span className="font-normal text-stone">(required)</span>
        </label>
        <textarea
          id="void-reason"
          rows={2}
          maxLength={200}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="mt-2 w-full rounded-[3px] bg-ivory px-3 py-2 text-sm text-charcoal ring-1 ring-charcoal/15 focus:ring-gold focus:outline-none"
        />
        {dialogError && <p role="alert" className="mt-3 rounded-[3px] bg-danger/8 px-3 py-2 text-sm text-danger">{dialogError}</p>}
      </Dialog>

      {b.status === 'checked_in' && (
        <CheckOutDialog
          open={dialog === 'checkout'}
          booking={b}
          checkOutTime={settings.data?.check_out_time}
          billingLink={false}
          onClose={() => setDialog(null)}
          onDone={(message) => {
            setDialog(null)
            setNotice({ tone: 'success', text: `${message} You can issue the invoice now if it isn’t issued yet.` })
            refresh()
          }}
        />
      )}
    </div>
  )
}
