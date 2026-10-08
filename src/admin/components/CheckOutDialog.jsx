import { useRef, useState } from 'react'
import { LogOut, Receipt } from 'lucide-react'
import { checkOut, getBilling } from '../api'
import { useAdminQuery } from '../useAdminQuery'
import { AdminButton, Dialog, Spinner } from './ui'
import BillSummary from './BillSummary'
import { clockTime, dateTime, dayLong, money2, nightsBetweenISO, resortClock } from '../format'

/**
 * Final check-out with the current bill. The database (admin_check_out) refuses
 * unless the bill can be calculated and the balance due is ₹0 — the button here
 * mirrors that so staff see why before they try.
 */
export default function CheckOutDialog({ open, booking: b, checkOutTime, onClose, onDone, billingLink = true }) {
  const bill = useAdminQuery(() => (open ? getBilling(b.id) : Promise.resolve(null)), [open, b.id])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const inFlight = useRef(false)

  const now = resortClock()
  const nightsEarly = b.resort_today ? nightsBetweenISO(b.resort_today, b.check_out) : 0
  const late = b.resort_today && (b.resort_today > b.check_out || (b.resort_today === b.check_out && checkOutTime && now > checkOutTime.slice(0, 5)))
  const t = bill.data?.totals
  const blocked = !t || t.total == null || t.balance_due > 0

  const submit = async () => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError('')
    try {
      await checkOut(b.id)
      onDone(`${b.guest_name} checked out of ${b.room_name}.`)
    } catch (err) {
      setError(err.message || 'Something went wrong. Please try again.')
      bill.reload()
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const close = () => {
    setError('')
    onClose()
  }

  return (
    <Dialog
      open={open}
      title={`Check out ${b.guest_name}?`}
      description={`Records the actual departure time and your name, and frees ${b.room_name} for new bookings.`}
      onClose={close}
      busy={busy}
      footer={
        <>
          <AdminButton size="md" onClick={close} disabled={busy}>
            Not now
          </AdminButton>
          {billingLink && (
            <AdminButton size="md" icon={Receipt} to={`/admin/bookings/${encodeURIComponent(b.reference)}/billing`}>
              Billing
            </AdminButton>
          )}
          <AdminButton size="md" variant="dark" icon={LogOut} data-autofocus disabled={busy || blocked} onClick={submit}>
            {busy ? 'Checking out…' : 'Check out'}
          </AdminButton>
        </>
      }
    >
      <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
        <dt className="text-stone">Room</dt>
        <dd className="text-charcoal">
          {b.room_name} · {b.room_type_name}
        </dd>
        <dt className="text-stone">Checked in</dt>
        <dd className="text-charcoal">{dateTime(b.actual_check_in_at)}</dd>
        <dt className="text-stone">Planned check-out</dt>
        <dd className="text-charcoal">
          {dayLong(b.check_out)}
          {checkOutTime ? `, ${clockTime(checkOutTime)}` : ''}
        </dd>
      </dl>

      <div className="mt-4 rounded-[3px] bg-ivory p-4 ring-1 ring-charcoal/8">
        <p className="mb-3 text-[0.7rem] font-semibold tracking-[0.12em] text-stone uppercase">Bill</p>
        {bill.error ? (
          <p role="alert" className="text-sm text-danger">{bill.error.message}</p>
        ) : !bill.data ? (
          <Spinner label="Loading the bill…" className="py-4" />
        ) : (
          <BillSummary bill={bill.data} compact />
        )}
      </div>

      {t && t.total != null && t.balance_due > 0 && (
        <p role="alert" className="mt-4 rounded-[3px] bg-danger/8 px-3 py-2 text-sm text-danger" data-testid="balance-block">
          {money2(t.balance_due)} is still due. Record the cash payment in Billing before checking out.
        </p>
      )}
      {nightsEarly > 0 && (
        <p className="mt-4 rounded-[3px] bg-gold/10 px-3 py-2 text-sm text-gold-deep" data-testid="early-departure-note">
          Early departure — {nightsEarly} night{nightsEarly === 1 ? '' : 's'} before the planned check-out. The planned dates stay as booked;
          add a discount in Billing if the unused nights shouldn’t be charged.
        </p>
      )}
      {late && (
        <p className="mt-4 rounded-[3px] bg-gold/10 px-3 py-2 text-sm text-gold-deep" data-testid="late-note">
          Late check-out — after the planned check-out{checkOutTime ? ` time of ${clockTime(checkOutTime)}` : ''}.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-4 rounded-[3px] bg-danger/8 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
    </Dialog>
  )
}
