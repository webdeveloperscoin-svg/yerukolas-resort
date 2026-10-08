import { Link } from 'react-router-dom'
import { TriangleAlert } from 'lucide-react'
import { money2, percent } from '../format'

/**
 * The bill as calculated by the database (admin_booking_billing → folio_totals):
 * room charges + extras − discounts + GST = grand total; − paid = balance due.
 * Never computes or guesses GST in the browser.
 */
export default function BillSummary({ bill, compact = false }) {
  const t = bill.totals
  const g = bill.gst
  const row = 'flex items-baseline justify-between gap-4'
  const half = t.gst_rate != null ? Number(t.gst_rate) / 2 : null
  const hall = Boolean(bill.hall_booking_id)
  const baseLabel = hall
    ? bill.agreed_amount != null
      ? 'Hall · agreed amount'
      : bill.pricing_unit === 'per_event'
        ? `Hall · ${money2(bill.rate)} per event`
        : `Hall · ${money2(bill.rate)} × ${Number(bill.hours)} h`
    : `Room · ${money2(bill.price_per_night)} × ${bill.nights} night${bill.nights === 1 ? '' : 's'}`
  const base = hall ? t.hall_total : t.room_total

  return (
    <div className={compact ? 'space-y-1.5 text-sm' : 'space-y-2 text-sm'} data-testid="bill-summary">
      <div className={row}>
        <span className="text-stone">{baseLabel}</span>
        <span className="tabular-nums text-charcoal" data-testid="bill-room">{base == null ? 'Not set' : money2(base)}</span>
      </div>
      <div className={row}>
        <span className="text-stone">Extra charges</span>
        <span className="tabular-nums text-charcoal" data-testid="bill-extras">{money2(t.extras_total)}</span>
      </div>
      <div className={row}>
        <span className="text-stone">Discounts</span>
        <span className="tabular-nums text-charcoal" data-testid="bill-discounts">{t.discount_total ? `− ${money2(t.discount_total)}` : money2(0)}</span>
      </div>

      {g.rate_missing ? (
        <div role="alert" className="flex gap-2 rounded-[3px] bg-danger/8 px-3 py-2 text-xs text-danger" data-testid="gst-missing">
          <TriangleAlert aria-hidden size={14} className="mt-0.5 shrink-0" />
          <span>
            GST is turned on but the {hall ? 'hall' : 'room'} GST rate isn’t set, so the total can’t be calculated yet. Set it (or turn GST off) in{' '}
            <Link to="/admin/settings" className="underline">Settings</Link> — until then payments and invoices wait.
            Before GST: {money2(t.subtotal)}.
          </span>
        </div>
      ) : t.gst_enabled ? (
        <>
          <div className={`${row} border-t border-charcoal/8 pt-2`}>
            <span className="text-stone">Taxable value</span>
            <span className="tabular-nums text-charcoal">{money2(t.taxable_amount)}</span>
          </div>
          <div className={row}>
            <span className="text-stone">CGST {percent(half)}</span>
            <span className="tabular-nums text-charcoal">{money2(t.cgst_amount)}</span>
          </div>
          <div className={row}>
            <span className="text-stone">SGST {percent(half)}</span>
            <span className="tabular-nums text-charcoal" data-testid="bill-gst" data-gst={t.gst_amount}>{money2(t.sgst_amount)}</span>
          </div>
          {t.prices_include_gst && <p className="text-xs text-mist">Prices include GST.</p>}
          {t.non_taxable_total > 0 && (
            <div className={row}>
              <span className="text-stone">Charges without GST</span>
              <span className="tabular-nums text-charcoal">{money2(t.non_taxable_total)}</span>
            </div>
          )}
        </>
      ) : (
        <p className="border-t border-charcoal/8 pt-2 text-xs text-mist">GST is turned off in Settings — no GST added.</p>
      )}

      <div className={`${row} border-t border-charcoal/12 pt-3`}>
        <span className="font-medium text-charcoal">Grand total</span>
        <span className={`font-display tabular-nums text-charcoal ${compact ? 'text-2xl' : 'text-3xl'}`} data-testid="bill-total">
          {t.total == null ? '—' : money2(t.total)}
        </span>
      </div>
      <div className={row}>
        <span className="text-stone">Paid (cash)</span>
        <span className="tabular-nums text-charcoal" data-testid="bill-paid">{money2(t.amount_paid)}</span>
      </div>
      <div className={`${row} rounded-[3px] px-3 py-2 ${t.balance_due > 0 ? 'bg-gold/12' : 'bg-sage/15'}`}>
        <span className="font-medium text-charcoal">Balance due</span>
        <span className="text-lg font-semibold tabular-nums text-charcoal" data-testid="bill-balance">
          {t.balance_due == null ? '—' : money2(t.balance_due)}
        </span>
      </div>
    </div>
  )
}
