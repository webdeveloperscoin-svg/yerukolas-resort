import { useRef, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Banknote, Check, FileText, LogIn, LogOut, Mail, MessageCircle, Phone, Receipt, UserRound, UserX, X } from 'lucide-react'
import { assignRoom, cancelBooking, checkIn, confirmBooking, getBilling, getBooking, getRoomOptions, getSettings, markNoShow } from '../api'
import ActivityList from '../components/ActivityList'
import { useAdminQuery, useAdminTitle } from '../useAdminQuery'
import BillSummary from '../components/BillSummary'
import CheckOutDialog from '../components/CheckOutDialog'
import {
  AdminButton,
  Card,
  DetailList,
  Dialog,
  EmptyState,
  ErrorState,
  Notice,
  RefreshButton,
  Spinner,
  StatusBadge,
} from '../components/ui'
import { SOURCE_LABEL, clockTime, dateTime, day, dayLong, money, phone, resortClock, statusLabel } from '../format'

const MANAGEABLE = ['pending', 'confirmed']
const ROOM_ERRORS = ['ROOM_TAKEN', 'ROOM_BLOCKED', 'ROOM_UNAVAILABLE', 'ROOM_NOT_FOUND', 'WRONG_ROOM_TYPE', 'ROOM_CHANGED', 'ROOM_OCCUPIED']

const AVAILABILITY = {
  available: { label: 'Available', cls: 'bg-sage/20 text-forest' },
  booked: { label: 'Already booked', cls: 'bg-gold/15 text-gold-deep' },
  blocked: { label: 'Blocked', cls: 'bg-danger/10 text-danger' },
  maintenance: { label: 'Maintenance', cls: 'bg-danger/10 text-danger' },
  inactive: { label: 'Not in use', cls: 'bg-charcoal/8 text-stone' },
}

const CANCEL_REASONS = ['Guest asked to cancel', 'Could not reach the guest', 'Duplicate request', 'Room not available']

// -----------------------------------------------------------------------------
function Timeline({ booking: b }) {
  const steps = [
    { label: 'Requested', at: b.created_at, detail: `via ${SOURCE_LABEL[b.source] ?? b.source}` },
    { label: 'Confirmed', at: b.confirmed_at, detail: b.confirmed_by_name && `by ${b.confirmed_by_name}` },
    { label: 'Checked in', at: b.actual_check_in_at, detail: b.checked_in_by_name && `by ${b.checked_in_by_name}` },
    { label: 'Checked out', at: b.actual_check_out_at, detail: b.checked_out_by_name && `by ${b.checked_out_by_name}` },
  ]
  if (b.cancelled_at || b.status === 'cancelled')
    steps.push({
      label: 'Cancelled',
      at: b.cancelled_at,
      detail: [b.cancelled_by_name && `by ${b.cancelled_by_name}`, b.cancellation_reason && `“${b.cancellation_reason}”`].filter(Boolean).join(' · '),
      danger: true,
    })
  if (b.status === 'no_show') steps.push({ label: 'Marked no-show', at: b.updated_at, danger: true })

  return (
    <ol className="px-5 py-4" data-testid="booking-history">
      {steps.map((s, i) => {
        const done = Boolean(s.at)
        return (
          <li key={s.label} className="relative flex gap-3 pb-5 last:pb-0">
            {i < steps.length - 1 && <span aria-hidden className="absolute top-3 bottom-0 left-[5px] w-px bg-charcoal/10" />}
            <span
              aria-hidden
              className={`relative mt-1 h-[11px] w-[11px] shrink-0 rounded-full ring-2 ring-paper ${
                done ? (s.danger ? 'bg-danger' : 'bg-gold') : 'bg-charcoal/12'
              }`}
            />
            <div className="min-w-0">
              <p className={`text-sm ${done ? 'text-charcoal' : 'text-mist'}`}>{s.label}</p>
              <p className="text-xs text-stone">
                {done ? dateTime(s.at) : 'Not yet'}
                {done && s.detail ? ` · ${s.detail}` : ''}
              </p>
            </div>
          </li>
        )
      })}
    </ol>
  )
}

// -----------------------------------------------------------------------------
/** The booking's room type's physical rooms, with what's free for its dates. */
function RoomAssignment({ booking: b, options, busy, onAssign }) {
  const [selected, setSelected] = useState(null)
  const choice = selected ?? b.room_id
  const chosen = options.data?.find((r) => r.room_id === choice)

  return (
    <Card
      title="Room assignment"
      action={<span className="text-xs text-stone">{b.room_type_name} · {day(b.check_in)} → {day(b.check_out)}</span>}
    >
      {options.error ? (
        <ErrorState error={options.error} onRetry={options.reload} />
      ) : !options.data ? (
        <Spinner label="Checking rooms…" className="py-10" />
      ) : (
        <fieldset disabled={busy}>
          <legend className="sr-only">Choose a physical room</legend>
          <ul className="divide-y divide-charcoal/6" data-testid="room-options">
            {options.data.map((r) => {
              const meta = AVAILABILITY[r.availability] ?? AVAILABILITY.inactive
              const selectable = r.availability === 'available'
              const id = `room-${r.room_id}`
              return (
                <li key={r.room_id} data-room={r.room_name} data-availability={r.availability}>
                  <label
                    htmlFor={id}
                    className={`flex items-center gap-4 px-5 py-3.5 ${selectable ? 'cursor-pointer hover:bg-cream/60' : 'cursor-not-allowed opacity-70'} ${
                      choice === r.room_id ? 'bg-cream/70' : ''
                    }`}
                  >
                    <input
                      id={id}
                      type="radio"
                      name="room"
                      value={r.room_id}
                      checked={choice === r.room_id}
                      disabled={!selectable}
                      onChange={() => setSelected(r.room_id)}
                      className="h-4 w-4 accent-[var(--color-charcoal)]"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-[0.95rem] text-charcoal">{r.room_name}</span>
                        {r.is_current && (
                          <span className="rounded-full bg-charcoal px-2 py-0.5 text-[0.65rem] font-semibold tracking-wide text-ivory uppercase">
                            Assigned
                          </span>
                        )}
                      </span>
                      {r.detail && <span className="mt-0.5 block text-xs text-stone">{r.detail}</span>}
                    </span>
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-[0.72rem] font-semibold ${meta.cls}`}>{meta.label}</span>
                  </label>
                </li>
              )
            })}
          </ul>
          <div className="flex flex-col gap-3 border-t border-charcoal/8 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-stone">
              Only rooms free for the whole stay can be chosen. The database checks again when you save.
            </p>
            <AdminButton
              variant="dark"
              disabled={busy || !chosen || choice === b.room_id || chosen.availability !== 'available'}
              onClick={() => onAssign(chosen).then((ok) => ok && setSelected(null))}
            >
              {choice !== b.room_id && chosen ? `Move to ${chosen.room_name}` : 'Assign room'}
            </AdminButton>
          </div>
        </fieldset>
      )}
    </Card>
  )
}

/**
 * When the CHECK IN button can be used — the same rule the database enforces
 * (admin_check_in): from the planned arrival date until the day before the
 * planned check-out date, in resort time. The database has the final say.
 */
function checkInWindow(b) {
  const today = b.resort_today
  if (!today) return { open: true }
  if (today < b.check_in) return { open: false, reason: `Check-in opens on ${dayLong(b.check_in)}, the planned arrival date.` }
  if (today >= b.check_out)
    return { open: false, reason: `The planned stay ended on ${dayLong(b.check_out)}. This booking can no longer be checked in — cancel it instead.` }
  return { open: true, late: today > b.check_in }
}

// -----------------------------------------------------------------------------
export default function BookingDetail() {
  const { reference = '' } = useParams()
  const ref = decodeURIComponent(reference).toUpperCase()
  useAdminTitle(ref)
  const { data: b, loading, error, reload } = useAdminQuery(() => getBooking(ref), [ref])
  const manageable = Boolean(b && MANAGEABLE.includes(b.status))
  const options = useAdminQuery(() => (manageable ? getRoomOptions(b.id) : Promise.resolve(null)), [b?.id, b?.status, b?.room_id, manageable])
  const settings = useAdminQuery(getSettings, [])
  const billable = Boolean(b && ['checked_in', 'checked_out'].includes(b.status))
  const billing = useAdminQuery(() => (billable ? getBilling(b.id) : Promise.resolve(null)), [b?.id, b?.status, b?.updated_at, billable])

  const [params] = useSearchParams()
  const [notice, setNotice] = useState(() => (params.get('created') ? { tone: 'success', text: 'Booking created.' } : null)) // { tone, text }
  const [dialog, setDialog] = useState(null) // 'confirm' | 'cancel' | 'noshow' | null
  const [dialogError, setDialogError] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)

  /** Runs one action at a time; refreshes the booking afterwards either way. */
  async function act(fn, success) {
    if (inFlight.current) return false
    inFlight.current = true
    setBusy(true)
    setDialogError('')
    try {
      await fn()
      setNotice({ tone: 'success', text: success })
      setDialog(null)
      return true
    } catch (err) {
      const message = err.message || 'Something went wrong. Please try again.'
      if (dialog) setDialogError(message)
      else setNotice({ tone: 'error', text: message })
      if (ROOM_ERRORS.includes(err.code)) options.reload()
      return false
    } finally {
      inFlight.current = false
      setBusy(false)
      reload()
    }
  }

  const back = (
    <AdminButton to="/admin/bookings" variant="ghost" icon={ArrowLeft} className="-ml-3">
      All bookings
    </AdminButton>
  )

  if (error && !b)
    return (
      <div className="space-y-4">
        {back}
        <Card>
          <ErrorState error={error} onRetry={reload} />
        </Card>
      </div>
    )
  if (b === undefined) return <Spinner label="Loading booking…" className="py-24" />
  if (b === null)
    return (
      <div className="space-y-4">
        {back}
        <Card>
          <EmptyState title="Booking not found" message={`There is no booking with reference ${ref}.`} />
        </Card>
      </div>
    )

  const waNumber = (b.guest_phone || '').replace(/\D/g, '')
  const currentRoom = options.data?.find((r) => r.is_current)
  const roomProblem = currentRoom && currentRoom.availability !== 'available' ? currentRoom : null
  const window_ = b.status === 'confirmed' ? checkInWindow(b) : null
  const checkInTime = settings.data?.check_in_time
  const checkOutTime = settings.data?.check_out_time
  const now = resortClock()
  const earlyCheckIn = window_?.open && b.resort_today === b.check_in && checkInTime && now < checkInTime.slice(0, 5)

  const openDialog = (name) => {
    setNotice(null)
    setDialogError('')
    setReason('')
    setDialog(name)
  }

  return (
    <div className="space-y-6">
      {back}
      <header className="flex flex-col gap-4 border-b border-charcoal/8 pb-6 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="eyebrow text-[0.62rem] text-gold-deep">Room booking</p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h1 className="text-[2.1rem] leading-tight font-normal tracking-[0.03em] sm:text-[2.5rem]">{b.reference}</h1>
            <StatusBadge status={b.status} />
          </div>
          <p className="mt-1.5 text-sm text-stone">
            Requested {dateTime(b.created_at)} via {SOURCE_LABEL[b.source] ?? b.source}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2" data-testid="booking-actions">
          <RefreshButton onClick={() => (reload(), options.reload())} loading={loading} />
          {manageable && (
            <AdminButton icon={X} onClick={() => openDialog('cancel')} disabled={busy}>
              Cancel booking
            </AdminButton>
          )}
          {['confirmed', 'checked_in', 'checked_out'].includes(b.status) && (
            <AdminButton icon={Receipt} to={`/admin/bookings/${encodeURIComponent(b.reference)}/billing`}>
              Billing
            </AdminButton>
          )}
          {b.status === 'confirmed' && b.resort_today > b.check_in && (
            <AdminButton icon={UserX} onClick={() => openDialog('noshow')} disabled={busy} data-testid="mark-no-show">
              Mark no-show
            </AdminButton>
          )}
          {b.status === 'confirmed' && (
            <AdminButton variant="dark" icon={LogIn} onClick={() => openDialog('checkin')} disabled={busy || !window_.open} title={window_.reason}>
              Check in
            </AdminButton>
          )}
          {b.status === 'checked_in' && (
            <AdminButton variant="dark" icon={LogOut} onClick={() => openDialog('checkout')} disabled={busy}>
              Check out
            </AdminButton>
          )}
          {b.status === 'pending' && (
            <AdminButton variant="dark" icon={Check} onClick={() => openDialog('confirm')} disabled={busy}>
              Confirm booking
            </AdminButton>
          )}
        </div>
      </header>

      {notice && (
        <Notice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.text}
        </Notice>
      )}
      {b.status === 'pending' && !notice && (
        <Notice tone="info">
          This request is waiting for confirmation. Call the guest if needed, check the room, then confirm or cancel it.
        </Notice>
      )}
      {b.status === 'confirmed' && (
        <Notice tone="info">
          <span data-testid="checkin-window">
            {window_.open
              ? window_.late
                ? `The guest was due on ${dayLong(b.check_in)}. You can still check them in until the stay ends on ${dayLong(b.check_out)}.`
                : `Arriving today. Check the guest in when they arrive — ${b.room_name} is assigned.`
              : window_.reason}
          </span>
        </Notice>
      )}
      {b.status === 'checked_in' && (
        <Notice tone="info">
          In house in {b.room_name} since {dateTime(b.actual_check_in_at)}. Planned check-out: {dayLong(b.check_out)}
          {checkOutTime ? `, ${clockTime(checkOutTime)}` : ''}.
        </Notice>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <Card title="Stay">
            <DetailList
              items={[
                { label: 'Planned check-in', value: dayLong(b.check_in) },
                { label: 'Planned check-out', value: dayLong(b.check_out) },
                { label: 'Nights', value: b.nights },
                { label: 'Guests', value: `${b.guests}${b.room_type_max_guests ? ` (room sleeps up to ${b.room_type_max_guests})` : ''}` },
                { label: 'Room type', value: b.room_type_name },
                { label: 'Assigned room', value: <span data-testid="assigned-room">{b.room_name}</span> },
                {
                  label: 'Actual check-in',
                  value: b.actual_check_in_at ? (
                    <span data-testid="actual-check-in">
                      {dateTime(b.actual_check_in_at)}
                      {b.checked_in_by_name && <span className="block text-xs text-stone">Checked in by {b.checked_in_by_name}</span>}
                    </span>
                  ) : (
                    <span className="text-mist">Not yet</span>
                  ),
                },
                {
                  label: 'Actual check-out',
                  value: b.actual_check_out_at ? (
                    <span data-testid="actual-check-out">
                      {dateTime(b.actual_check_out_at)}
                      {b.checked_out_by_name && <span className="block text-xs text-stone">Checked out by {b.checked_out_by_name}</span>}
                    </span>
                  ) : (
                    <span className="text-mist">Not yet</span>
                  ),
                },
              ]}
            />
          </Card>

          {manageable && (
            <RoomAssignment
              key={`${b.id}-${b.room_id}`}
              booking={b}
              options={options}
              busy={busy}
              onAssign={(room) => act(() => assignRoom(b.id, room.room_id), `Room changed to ${room.room_name}.`)}
            />
          )}

          <Card title="Guest">
            <DetailList
              items={[
                { label: 'Name', value: b.guest_name },
                { label: 'Mobile', value: <span className="tabular-nums">{phone(b.guest_phone)}</span> },
                { label: 'Email', value: b.guest_email || null },
              ]}
            />
            <div className="flex flex-wrap gap-2 border-t border-charcoal/6 px-5 py-4">
              <AdminButton href={`tel:${b.guest_phone}`} icon={Phone}>
                Call
              </AdminButton>
              {waNumber && (
                <AdminButton href={`https://wa.me/${waNumber}`} target="_blank" rel="noopener noreferrer" icon={MessageCircle}>
                  WhatsApp
                </AdminButton>
              )}
              {b.guest_email && (
                <AdminButton href={`mailto:${b.guest_email}`} icon={Mail}>
                  Email
                </AdminButton>
              )}
              <AdminButton to={`/admin/guests/${b.guest_id}`} icon={UserRound} data-testid="open-guest">
                Guest profile
              </AdminButton>
            </div>
          </Card>

          <Card title="Special request">
            <p className="px-5 py-4 text-sm whitespace-pre-line text-charcoal">{b.special_request || <span className="text-mist">None</span>}</p>
          </Card>

          {b.internal_notes && (
            <Card title="Internal notes">
              <p className="px-5 py-4 text-sm whitespace-pre-line text-charcoal">{b.internal_notes}</p>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          {billable && (
            <Card
              title="Bill"
              action={
                <AdminButton to={`/admin/bookings/${encodeURIComponent(b.reference)}/billing`} variant="ghost" icon={Receipt}>
                  Open billing
                </AdminButton>
              }
            >
              <div className="px-5 py-4" data-testid="detail-bill">
                {billing.error ? (
                  <p role="alert" className="text-sm text-danger">{billing.error.message}</p>
                ) : !billing.data ? (
                  <Spinner label="Loading the bill…" className="py-4" />
                ) : (
                  <>
                    <BillSummary bill={billing.data} compact />
                    {billing.data.invoice && (
                      <AdminButton to={`/admin/invoices/${billing.data.invoice.id}`} icon={FileText} className="mt-4 w-full">
                        Invoice {billing.data.invoice.invoice_number}
                      </AdminButton>
                    )}
                  </>
                )}
              </div>
            </Card>
          )}

          <Card title={billable ? 'Room rate' : 'Amount'}>
            <div className="px-5 py-4">
              <div className="flex justify-between text-sm text-stone">
                <span>Price per night (fixed when booked)</span>
                <span className="tabular-nums">{money(b.price_per_night, b.currency)}</span>
              </div>
              <div className="mt-1.5 flex justify-between text-sm text-stone">
                <span>Nights</span>
                <span className="tabular-nums">× {b.nights}</span>
              </div>
              <div className="mt-3 flex items-baseline justify-between border-t border-charcoal/8 pt-3">
                <span className="text-sm text-charcoal">Estimated room total</span>
                <span className="font-display text-3xl text-charcoal tabular-nums">{money(b.estimated_total, b.currency)}</span>
              </div>
              <p className="mt-2 text-xs text-mist">GST and extras are added at billing.</p>
            </div>
            <div className="flex items-center gap-3 rounded-b-[4px] bg-charcoal px-5 py-3.5 text-ivory">
              <Banknote aria-hidden size={18} strokeWidth={1.4} className="text-gold-soft" />
              <span className="text-[0.8rem]">Payment: Direct cash at resort</span>
            </div>
          </Card>

          <Card title="Booking">
            <DetailList
              items={[
                { label: 'Status', value: <StatusBadge status={b.status} /> },
                { label: 'Source', value: SOURCE_LABEL[b.source] ?? b.source },
                { label: 'Created', value: dateTime(b.created_at) },
                { label: 'Last updated', value: dateTime(b.updated_at) },
              ]}
            />
          </Card>

          <Card title="History">
            <Timeline booking={b} />
          </Card>

          <ActivityList entityId={b.id} reloadKey={b.updated_at} />

          {!manageable && b.status !== 'checked_in' && (
            <p className="px-1 text-xs leading-relaxed text-mist">
              {statusLabel(b.status)} bookings can’t be changed here.{b.status === 'checked_out' ? ' ' : ''}
            </p>
          )}
        </div>
      </div>

      {/* Confirm */}
      <Dialog
        open={dialog === 'confirm'}
        title="Confirm this booking?"
        description="The guest’s room will be held for these dates. The database checks the room is still free before saving."
        onClose={() => setDialog(null)}
        busy={busy}
        footer={
          <>
            <AdminButton size="md" onClick={() => setDialog(null)} disabled={busy}>
              Not now
            </AdminButton>
            <AdminButton
              size="md"
              variant="dark"
              icon={Check}
              data-autofocus
              disabled={busy || Boolean(roomProblem)}
              onClick={() => act(() => confirmBooking(b.id), `Booking ${b.reference} confirmed.`)}
            >
              {busy ? 'Confirming…' : 'Confirm booking'}
            </AdminButton>
          </>
        }
      >
        <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
          <dt className="text-stone">Guest</dt>
          <dd className="text-charcoal">{b.guest_name}</dd>
          <dt className="text-stone">Stay</dt>
          <dd className="text-charcoal">
            {day(b.check_in)} → {day(b.check_out)} · {b.nights} night{b.nights === 1 ? '' : 's'}
          </dd>
          <dt className="text-stone">Room</dt>
          <dd className="text-charcoal">
            {b.room_name} · {b.room_type_name}
          </dd>
          <dt className="text-stone">Estimated total</dt>
          <dd className="text-charcoal">{money(b.estimated_total, b.currency)}</dd>
        </dl>
        {roomProblem && (
          <p role="alert" className="mt-4 rounded-[3px] bg-danger/8 px-3 py-2 text-sm text-danger">
            {b.room_name} isn’t available ({AVAILABILITY[roomProblem.availability]?.label.toLowerCase()}
            {roomProblem.detail ? `: ${roomProblem.detail}` : ''}). Assign another room first.
          </p>
        )}
        {dialogError && (
          <p role="alert" className="mt-4 rounded-[3px] bg-danger/8 px-3 py-2 text-sm text-danger">
            {dialogError}
          </p>
        )}
      </Dialog>

      {/* Check in */}
      <Dialog
        open={dialog === 'checkin'}
        title={`Check in ${b.guest_name}?`}
        description="Records the actual arrival time and your name. The planned dates stay as booked."
        onClose={() => setDialog(null)}
        busy={busy}
        footer={
          <>
            <AdminButton size="md" onClick={() => setDialog(null)} disabled={busy}>
              Not now
            </AdminButton>
            <AdminButton
              size="md"
              variant="dark"
              icon={LogIn}
              data-autofocus
              disabled={busy}
              onClick={() =>
                act(() => checkIn(b.id, b.room_id), `${b.guest_name} checked in to ${b.room_name}.`)
              }
            >
              {busy ? 'Checking in…' : `Check in to ${b.room_name}`}
            </AdminButton>
          </>
        }
      >
        <div className="mb-4 flex items-center justify-between rounded-[3px] bg-cream px-4 py-3">
          <span className="text-sm text-stone">Room to hand over</span>
          <span className="font-display text-2xl text-charcoal" data-testid="checkin-room">
            {b.room_name}
          </span>
        </div>
        <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
          <dt className="text-stone">Guest</dt>
          <dd className="text-charcoal">
            {b.guest_name} · {b.guests} guest{b.guests === 1 ? '' : 's'}
          </dd>
          <dt className="text-stone">Planned stay</dt>
          <dd className="text-charcoal">
            {day(b.check_in)} → {day(b.check_out)} · {b.nights} night{b.nights === 1 ? '' : 's'}
          </dd>
          <dt className="text-stone">Room type</dt>
          <dd className="text-charcoal">{b.room_type_name}</dd>
        </dl>
        {earlyCheckIn && (
          <p className="mt-4 rounded-[3px] bg-gold/10 px-3 py-2 text-sm text-gold-deep" data-testid="early-note">
            Standard check-in time is {clockTime(checkInTime)}. This will be recorded as an early check-in.
          </p>
        )}
        {window_?.late && (
          <p className="mt-4 rounded-[3px] bg-gold/10 px-3 py-2 text-sm text-gold-deep">
            Late arrival — the guest was due on {day(b.check_in)}. The planned dates and amount stay as booked.
          </p>
        )}
        {dialogError && (
          <p role="alert" className="mt-4 rounded-[3px] bg-danger/8 px-3 py-2 text-sm text-danger">
            {dialogError}
          </p>
        )}
      </Dialog>

      {/* Check out (with the bill; the database requires it to be settled) */}
      {b.status === 'checked_in' && (
        <CheckOutDialog
          open={dialog === 'checkout'}
          booking={b}
          checkOutTime={checkOutTime}
          onClose={() => setDialog(null)}
          onDone={(message) => {
            setDialog(null)
            setNotice({ tone: 'success', text: message })
            reload()
            billing.reload()
          }}
        />
      )}

      {/* Cancel */}
      <Dialog
        open={dialog === 'noshow'}
        title="Mark as no-show?"
        description={`${b.reference} · ${b.guest_name} was due on ${dayLong(b.check_in)} and hasn’t checked in. The booking is kept as a no-show and the room is freed.`}
        onClose={() => setDialog(null)}
        busy={busy}
        footer={
          <>
            <AdminButton size="md" onClick={() => setDialog(null)} disabled={busy}>
              Not now
            </AdminButton>
            <AdminButton size="md" variant="danger" data-autofocus disabled={busy} onClick={() => act(() => markNoShow(b.id), `${b.reference} marked as no-show.`)}>
              {busy ? 'Saving…' : 'Mark no-show'}
            </AdminButton>
          </>
        }
      >
        {dialogError && <p role="alert" className="rounded-[3px] bg-danger/8 px-3 py-2 text-sm text-danger">{dialogError}</p>}
      </Dialog>

      <Dialog
        open={dialog === 'cancel'}
        title="Cancel this booking?"
        description={`${b.reference} · ${b.guest_name}. The booking is kept in the records as cancelled and the room is freed.`}
        onClose={() => setDialog(null)}
        busy={busy}
        footer={
          <>
            <AdminButton size="md" onClick={() => setDialog(null)} disabled={busy}>
              Keep booking
            </AdminButton>
            <AdminButton
              size="md"
              variant="danger"
              disabled={busy || reason.trim().length < 3}
              onClick={() => act(() => cancelBooking(b.id, reason.trim()), `Booking ${b.reference} cancelled.`)}
            >
              {busy ? 'Cancelling…' : 'Cancel booking'}
            </AdminButton>
          </>
        }
      >
        <label htmlFor="cancel-reason" className="text-[0.8rem] font-semibold text-charcoal">
          Reason <span className="font-normal text-stone">(required)</span>
        </label>
        <textarea
          id="cancel-reason"
          rows={3}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="mt-2 w-full rounded-[3px] bg-ivory px-3 py-2 text-sm text-charcoal ring-1 ring-charcoal/15 focus:ring-gold focus:outline-none"
          placeholder="e.g. Guest called to cancel"
        />
        <div className="mt-2 flex flex-wrap gap-1.5">
          {CANCEL_REASONS.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setReason(r)}
              className="rounded-full bg-cream px-2.5 py-1 text-xs text-stone ring-1 ring-charcoal/8 hover:text-charcoal"
            >
              {r}
            </button>
          ))}
        </div>
        {dialogError && (
          <p role="alert" className="mt-4 rounded-[3px] bg-danger/8 px-3 py-2 text-sm text-danger">
            {dialogError}
          </p>
        )}
      </Dialog>
    </div>
  )
}
