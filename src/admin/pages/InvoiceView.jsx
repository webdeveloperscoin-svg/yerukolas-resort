import { useParams } from 'react-router-dom'
import { ArrowLeft, Printer } from 'lucide-react'
import { getInvoice } from '../api'
import { useAdminQuery, useAdminTitle } from '../useAdminQuery'
import { AdminButton, Card, EmptyState, ErrorState, Spinner } from '../components/ui'
import { dayOf, money2, percent, phone } from '../format'
import { site } from '../../config/site'

/** Page size and margins for printing / "Save as PDF" (only while this page is open). */
const PRINT_CSS = `
@page { size: A4; margin: 12mm; }
@media print {
  html, body { background: #fff !important; }
  .invoice-sheet { box-shadow: none !important; border: 0 !important; margin: 0 !important; padding: 0 !important; max-width: none !important; }
  .invoice-sheet * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}
`

const fmtDate = (ts) => (ts ? dayOf(ts) : '—')
const stayDay = (ts) => (ts ? dayOf(`${ts}+05:30`) : '—') // period_start/end are resort-local timestamps

/**
 * /admin/invoices/:invoiceId — the issued invoice exactly as frozen in the database.
 * Everything shown comes from the invoice row (snapshot), never from live prices.
 * Print / Save as PDF uses the browser's print dialog; admin navigation is hidden.
 */
export default function InvoiceView() {
  const { invoiceId = '' } = useParams()
  const { data: inv, error, reload } = useAdminQuery(() => getInvoice(invoiceId), [invoiceId])
  useAdminTitle(inv ? `Invoice ${inv.invoice_number}` : 'Invoice')

  if (error && !inv)
    return (
      <Card>
        <ErrorState error={error} onRetry={reload} />
      </Card>
    )
  if (inv === undefined) return <Spinner label="Loading invoice…" className="py-24" />
  if (inv === null)
    return (
      <Card>
        <EmptyState title="Invoice not found" message="This invoice doesn’t exist." />
      </Card>
    )

  const lines = Array.isArray(inv.lines) ? inv.lines : []
  const taxInvoice = inv.gst_enabled && Boolean(inv.resort_gstin)
  const half = inv.gst_rate != null ? Number(inv.gst_rate) / 2 : null
  const hall = inv.subject === 'hall'
  const billingPath = hall
    ? `/admin/function-hall/bookings/${inv.hall_booking_id}`
    : inv.booking_reference
      ? `/admin/bookings/${encodeURIComponent(inv.booking_reference)}/billing`
      : '/admin/invoices'
  const localTime = (ts) => (ts ? String(ts).slice(11, 16) : '—')

  return (
    <div>
      <style>{PRINT_CSS}</style>

      {/* Toolbar — not printed */}
      <div className="mb-6 flex flex-col gap-3 print:hidden sm:flex-row sm:items-center sm:justify-between" data-testid="invoice-toolbar">
        <AdminButton to={billingPath} variant="ghost" icon={ArrowLeft} className="-ml-3">
          {hall ? 'Back to the hall booking' : 'Back to billing'}
        </AdminButton>
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-xs text-stone">To download, choose “Save as PDF” in the print dialog.</p>
          <AdminButton variant="dark" size="md" icon={Printer} onClick={() => window.print()} data-testid="print-invoice">
            Print / Save as PDF
          </AdminButton>
        </div>
      </div>

      <article
        className="invoice-sheet relative mx-auto max-w-[210mm] bg-white px-8 py-10 text-[13px] print:px-0 print:py-0 print:text-[12px] leading-relaxed text-charcoal shadow-[0_20px_60px_-30px_rgba(29,28,26,0.35)] ring-1 ring-charcoal/8 sm:px-12"
        data-testid="invoice-sheet"
      >
        {inv.is_void && (
          <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden">
            <span className="rotate-[-24deg] font-display text-[9rem] font-semibold tracking-[0.2em] text-danger/15">VOID</span>
          </div>
        )}

        {/* Header */}
        <header className="flex flex-col gap-6 border-b border-charcoal/15 pb-6 sm:flex-row sm:justify-between print:flex-row print:justify-between print:pb-4">
          <div>
            <p className="font-display text-[1.9rem] leading-none font-medium tracking-[0.14em]">YERUKOLA’S RESORT</p>
            <div className="mt-3 space-y-0.5 text-[12px] text-stone">
              {inv.resort_address && <p>{inv.resort_address}</p>}
              <p>
                {[inv.resort_phone && `Phone ${inv.resort_phone}`, inv.resort_email].filter(Boolean).join(' · ') || `Phone ${site.phone}`}
              </p>
              {inv.resort_gstin && <p data-testid="invoice-gstin">GSTIN {inv.resort_gstin}</p>}
            </div>
          </div>
          <div className="sm:text-right print:text-right">
            <p className="text-[11px] font-semibold tracking-[0.24em] text-gold-deep uppercase">{taxInvoice ? 'Tax invoice' : 'Invoice'}</p>
            <p className="mt-2 font-display text-[1.6rem] leading-none" data-testid="invoice-number">{inv.invoice_number}</p>
            <p className="mt-2 text-[12px] text-stone">Date: {fmtDate(inv.issued_at)}</p>
            {inv.is_void && <p className="mt-1 text-[12px] font-semibold text-danger">VOID — {inv.void_reason}</p>}
          </div>
        </header>

        {/* Parties & stay */}
        <section className="grid gap-6 border-b border-charcoal/10 py-6 sm:grid-cols-2 print:grid-cols-2 print:py-4">
          <div>
            <p className="text-[10px] font-semibold tracking-[0.2em] text-stone uppercase">Billed to</p>
            <p className="mt-1.5 text-[15px] font-medium">{inv.guest_name}</p>
            {inv.guest_phone && <p className="text-stone">{phone(inv.guest_phone)}</p>}
            {inv.guest_address && <p className="text-stone">{inv.guest_address}</p>}
          </div>
          <div>
            <p className="text-[10px] font-semibold tracking-[0.2em] text-stone uppercase">{hall ? 'Event' : 'Stay'}</p>
            {hall ? (
              <dl className="mt-1.5 grid grid-cols-[7.5rem_1fr] gap-y-0.5" data-testid="invoice-event">
                <dt className="text-stone">Booking ref.</dt>
                <dd data-testid="invoice-booking-ref">{inv.booking_reference || '—'}</dd>
                <dt className="text-stone">Venue</dt>
                <dd>{inv.item_label || 'Function Hall'}</dd>
                <dt className="text-stone">Date</dt>
                <dd>{stayDay(inv.period_start)}</dd>
                <dt className="text-stone">Time</dt>
                <dd>{localTime(inv.period_start)} – {localTime(inv.period_end)}</dd>
                <dt className="text-stone">Charged</dt>
                <dd>{inv.unit_label === 'hour' ? `${Number(inv.quantity)} hours` : 'Per event'}</dd>
              </dl>
            ) : (
            <dl className="mt-1.5 grid grid-cols-[7.5rem_1fr] gap-y-0.5">
              <dt className="text-stone">Booking ref.</dt>
              <dd data-testid="invoice-booking-ref">{inv.booking_reference || '—'}</dd>
              <dt className="text-stone">Room type</dt>
              <dd>{inv.room_type_name || inv.item_label}</dd>
              <dt className="text-stone">Room</dt>
              <dd>{inv.room_name || '—'}</dd>
              <dt className="text-stone">Check-in</dt>
              <dd>{stayDay(inv.period_start)}</dd>
              <dt className="text-stone">Check-out</dt>
              <dd>{stayDay(inv.period_end)}</dd>
              <dt className="text-stone">Nights</dt>
              <dd>{inv.quantity}</dd>
            </dl>
            )}
          </div>
        </section>

        {/* Lines */}
        <table className="mt-6 w-full border-collapse print:mt-4" data-testid="invoice-lines">
          <thead>
            <tr className="border-b border-charcoal/20 text-left text-[10px] tracking-[0.16em] text-stone uppercase">
              <th className="py-2 pr-3 font-semibold">Description</th>
              <th className="py-2 pr-3 text-right font-semibold">Qty</th>
              <th className="py-2 pr-3 text-right font-semibold">Rate</th>
              <th className="py-2 text-right font-semibold">Amount</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i} className="border-b border-charcoal/8 align-top">
                <td className="py-2.5 pr-3">
                  {l.description}
                  {l.kind === 'discount' && <span className="ml-1 text-stone">(discount)</span>}
                  {inv.gst_enabled && l.gst_applicable === false && <span className="ml-1 text-[11px] text-stone">· no GST</span>}
                </td>
                <td className="py-2.5 pr-3 text-right tabular-nums">{Number(l.quantity)}</td>
                <td className="py-2.5 pr-3 text-right tabular-nums">{money2(l.unit_price)}</td>
                <td className="py-2.5 text-right tabular-nums">{Number(l.amount) < 0 ? `− ${money2(-Number(l.amount))}` : money2(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Totals */}
        <section className="mt-6 flex justify-end print:mt-4">
          <dl className="w-full max-w-[19rem] space-y-1.5" data-testid="invoice-totals">
            <div className="flex justify-between"><dt className="text-stone">{hall ? 'Hall charges' : 'Room charges'}</dt><dd className="tabular-nums">{money2(inv.base_total)}</dd></div>
            <div className="flex justify-between"><dt className="text-stone">Extra charges</dt><dd className="tabular-nums">{money2(inv.extras_total)}</dd></div>
            <div className="flex justify-between"><dt className="text-stone">Discounts</dt><dd className="tabular-nums">{inv.discount_total ? `− ${money2(inv.discount_total)}` : money2(0)}</dd></div>
            {inv.gst_enabled ? (
              <>
                <div className="flex justify-between border-t border-charcoal/10 pt-1.5"><dt className="text-stone">Taxable value</dt><dd className="tabular-nums">{money2(inv.taxable_amount)}</dd></div>
                <div className="flex justify-between"><dt className="text-stone">CGST @ {percent(half)}</dt><dd className="tabular-nums">{money2(inv.cgst_amount)}</dd></div>
                <div className="flex justify-between"><dt className="text-stone">SGST @ {percent(half)}</dt><dd className="tabular-nums">{money2(inv.sgst_amount)}</dd></div>
                {inv.non_taxable_total > 0 && (
                  <div className="flex justify-between"><dt className="text-stone">Charges without GST</dt><dd className="tabular-nums">{money2(inv.non_taxable_total)}</dd></div>
                )}
                {inv.prices_include_gst && <p className="text-[11px] text-stone">Prices are inclusive of GST.</p>}
              </>
            ) : (
              <p className="border-t border-charcoal/10 pt-1.5 text-[11px] text-stone">GST not charged.</p>
            )}
            <div className="flex items-baseline justify-between border-t-2 border-charcoal pt-2">
              <dt className="font-semibold">Grand total</dt>
              <dd className="font-display text-[1.5rem] leading-none tabular-nums" data-testid="invoice-total">{money2(inv.total)}</dd>
            </div>
            <div className="flex justify-between"><dt className="text-stone">Amount paid</dt><dd className="tabular-nums">{money2(inv.amount_paid)}</dd></div>
            <div className="flex justify-between font-semibold"><dt>Balance due</dt><dd className="tabular-nums" data-testid="invoice-balance">{money2(inv.balance_due)}</dd></div>
          </dl>
        </section>

        {/* Payment & footer */}
        <section className="mt-8 grid gap-4 border-t border-charcoal/10 pt-5 text-[12px] sm:grid-cols-2 print:mt-5 print:grid-cols-2 print:pt-4">
          <div>
            <p className="text-[10px] font-semibold tracking-[0.2em] text-stone uppercase">Payment method</p>
            <p className="mt-1 font-semibold" data-testid="invoice-payment">CASH — Direct cash at resort</p>
          </div>
          <div className="text-stone sm:text-right print:text-right">
            {inv.sac_code && <p>SAC {inv.sac_code}</p>}
            <p>Issued by {inv.issued_by_name || 'resort staff'}</p>
          </div>
        </section>
        <p className="mt-8 text-center text-[11px] text-stone print:mt-5">{hall ? 'Thank you for celebrating with us.' : 'Thank you for staying with us.'} This is a computer-generated invoice.</p>
      </article>
    </div>
  )
}
