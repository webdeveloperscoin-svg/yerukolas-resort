import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { CalendarDays, Users, BedDouble, User, Phone, Mail, Banknote, Lock, ShieldCheck } from 'lucide-react'
import Button from '../components/ui/Button'
import Field, { inputClass } from '../components/ui/Field'
import Placeholder from '../components/ui/Placeholder'
import { createRoomBooking, useAvailability, useContact, useRooms } from '../hooks/useResortData'
import { addDaysISO, nightsBetween, todayISO } from '../lib/dates'
import {
  BOOKING_PARAMS,
  SERVER_ERROR_FIELDS,
  adjustCheckOut,
  confirmationUrl,
  estimateTotal,
  normalizeIndianPhone,
  rememberBookingPhone,
  validateGuest,
  validateStay,
} from '../lib/booking'
import { formatDate, formatPrice, pluralize } from '../lib/format'

function StepTitle({ no, title, hint }) {
  return (
    <div className="flex items-baseline gap-5 border-b border-charcoal/10 pb-5">
      <span className="font-display text-lg text-gold-deep">{no}</span>
      <div>
        <h2 className="text-3xl font-light">{title}</h2>
        {hint && <p className="mt-1 text-sm text-stone">{hint}</p>}
      </div>
    </div>
  )
}

function Summary({ room, stay, nights, total, onConfirm, submitting, submitError }) {
  const row = 'flex items-baseline justify-between gap-4 py-3.5 text-sm'
  return (
    <div className="bg-paper ring-1 ring-charcoal/8">
      {room ? (
        <div className="relative">
          <img src={room.images[0]?.src} alt={room.images[0]?.alt} className="aspect-[16/9] w-full object-cover" />
          <div className="absolute inset-0 bg-linear-to-t from-charcoal/70 to-transparent" />
          <div className="absolute inset-x-0 bottom-0 p-6 text-ivory">
            <p className="eyebrow text-[0.6rem] text-gold-soft">Selected room</p>
            <p className="mt-1 font-display text-3xl leading-tight">{room.name}</p>
          </div>
        </div>
      ) : (
        <div className="flex aspect-[16/9] items-center justify-center bg-sand px-6 text-center">
          <p className="font-display text-xl text-stone italic">Select a room to see your summary</p>
        </div>
      )}

      <div className="p-6 sm:p-8">
        <p className="eyebrow text-charcoal">Your stay</p>
        <div className="mt-3 divide-y divide-charcoal/8">
          <div className={row}>
            <span className="text-stone">Check-in</span>
            <span className="text-right text-charcoal">{stay.checkIn ? formatDate(stay.checkIn) : '—'}</span>
          </div>
          <div className={row}>
            <span className="text-stone">Check-out</span>
            <span className="text-right text-charcoal">{stay.checkOut ? formatDate(stay.checkOut) : '—'}</span>
          </div>
          <div className={row}>
            <span className="text-stone">Guests</span>
            <span className="text-charcoal">{pluralize(Number(stay.guests) || 0, 'guest')}</span>
          </div>
          <div className={row}>
            <span className="text-stone">Number of nights</span>
            <span className="text-charcoal">{nights > 0 ? nights : '—'}</span>
          </div>
          <div className={row}>
            <span className="text-stone">Price per night</span>
            <span className="text-charcoal">{room ? formatPrice(room.price_per_night, room.currency) ?? 'On request' : '—'}</span>
          </div>
        </div>

        <div className="mt-2 flex items-baseline justify-between border-t border-charcoal pt-5">
          <span className="eyebrow text-charcoal">Estimated total</span>
          <span className="font-display text-[2.1rem] leading-none text-charcoal" aria-live="polite">
            {total != null ? formatPrice(total, room?.currency) : '—'}
          </span>
        </div>
        {room?.is_placeholder && <Placeholder label="Placeholder rate" className="mt-3" />}

        <div className="mt-7 flex items-start gap-4 bg-sand p-5">
          <Banknote size={22} strokeWidth={1.3} className="mt-0.5 shrink-0 text-gold-deep" />
          <div>
            <p className="eyebrow text-[0.62rem] text-charcoal">Payment: Direct cash at resort</p>
            <p className="mt-1.5 text-xs leading-relaxed text-stone">
              No online payment needed. The final amount is settled in cash at the resort.
            </p>
          </div>
        </div>

        <Button
          type="button"
          onClick={onConfirm}
          disabled={submitting}
          aria-busy={submitting}
          variant="primary"
          size="lg"
          icon={Lock}
          iconPosition="start"
          className="mt-7 h-16 w-full text-[0.74rem]"
        >
          {submitting ? 'Sending your request…' : 'Confirm Booking'}
        </Button>
        {submitError && (
          <p role="alert" className="mt-4 border border-danger/30 bg-danger/5 px-4 py-3 text-sm leading-relaxed text-danger">
            {submitError}
          </p>
        )}
        <p className="mt-4 flex items-center justify-center gap-2 text-center text-xs text-stone">
          <ShieldCheck size={14} strokeWidth={1.5} /> Our team will call to confirm your reservation.
        </p>
      </div>
    </div>
  )
}

function BookingForm() {
  const { contact } = useContact()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { rooms } = useRooms()
  const today = todayISO()

  const [stay, setStay] = useState(() => ({
    checkIn: params.get(BOOKING_PARAMS.checkIn) || '',
    checkOut: params.get(BOOKING_PARAMS.checkOut) || '',
    guests: params.get(BOOKING_PARAMS.guests) || '2',
    roomSlug: params.get(BOOKING_PARAMS.room) || '',
  }))
  const [guest, setGuest] = useState({ fullName: '', phone: '', email: '', request: '' })
  const [errors, setErrors] = useState({})
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const inFlight = useRef(false) // blocks double submissions even before React re-renders

  // Live availability from the database for the chosen dates + guests
  const nights = nightsBetween(stay.checkIn, stay.checkOut)
  const datesReady = Boolean(stay.checkIn) && stay.checkIn >= today && nights >= 1
  const {
    availability,
    loading: checkingAvailability,
    error: availabilityError,
    checked,
    retry: retryAvailability,
  } = useAvailability({ checkIn: stay.checkIn, checkOut: stay.checkOut, guests: stay.guests, enabled: datesReady })

  // Room choices: once dates are chosen, only room types with a free physical room
  // (room types without any physical room in use are never offered)
  const roomOptions = useMemo(() => {
    if (!checked) return rooms.filter((r) => r.bookable !== false)
    return availability
      .filter((a) => a.available_rooms > 0)
      .map((a) => {
        const r = rooms.find((x) => x.slug === a.slug)
        return r ? { ...r, price_per_night: a.price_per_night, currency: a.currency } : null
      })
      .filter(Boolean)
  }, [checked, availability, rooms])

  const room = useMemo(() => roomOptions.find((r) => r.slug === stay.roomSlug) || null, [roomOptions, stay.roomSlug])
  const total = room ? estimateTotal(room.price_per_night, nights) : null
  const maxGuests = room?.max_guests || Math.max(2, ...rooms.map((r) => r.max_guests || 0))

  // If the chosen room isn't available for these dates/guests, clear it and say why.
  // Wait for the room list too: availability can arrive first on a slow connection.
  useEffect(() => {
    if (!checked || !rooms.length || !stay.roomSlug || roomOptions.some((r) => r.slug === stay.roomSlug)) return
    const chosen = rooms.find((r) => r.slug === stay.roomSlug)
    const reason =
      chosen && Number(stay.guests) > chosen.max_guests
        ? `${chosen.name} sleeps up to ${chosen.max_guests}. Choose another room.`
        : `${chosen?.name || 'That room'} is fully booked for these dates. Choose another room or dates.`
    setStay((s) => ({ ...s, roomSlug: '' }))
    setErrors((er) => ({ ...er, room: reason }))
  }, [checked, roomOptions, rooms, stay.roomSlug, stay.guests])

  const setStayField = (key) => (e) => {
    const value = e.target.value
    setSubmitError('')
    setErrors((er) => ({ ...er, [key]: undefined, room: key === 'roomSlug' ? undefined : er.room }))
    setStay((s) => {
      if (key === 'checkIn') return { ...s, checkIn: value, checkOut: adjustCheckOut(value, s.checkOut) }
      if (key === 'roomSlug') {
        const r = rooms.find((x) => x.slug === value)
        const guests = r && Number(s.guests) > r.max_guests ? String(r.max_guests) : s.guests
        return { ...s, roomSlug: value, guests }
      }
      return { ...s, [key]: value }
    })
  }
  const setGuestField = (key) => (e) => {
    setSubmitError('')
    setErrors((er) => ({ ...er, [key]: undefined }))
    setGuest((g) => ({ ...g, [key]: e.target.value }))
  }

  const fieldIds = { checkIn: 'bk-checkin', checkOut: 'bk-checkout', guests: 'bk-guests', room: 'bk-room', fullName: 'bk-name', phone: 'bk-phone', email: 'bk-email', request: 'bk-request' }
  const focusFirst = (found) => {
    const first = ['checkIn', 'checkOut', 'guests', 'room', 'fullName', 'phone', 'email', 'request'].find((k) => found[k])
    document.getElementById(fieldIds[first])?.focus({ preventScroll: false })
  }

  const confirm = async () => {
    if (inFlight.current) return
    setSubmitError('')

    // 1. Browser validation (unchanged rules)
    const chosen = room || rooms.find((r) => r.slug === stay.roomSlug) || null
    const found = { ...validateStay({ ...stay, room: chosen }), ...validateGuest(guest) }
    setErrors(found)
    if (Object.keys(found).length) return focusFirst(found)

    // 2. Availability must be known and include the chosen room
    if (checkingAvailability) return setSubmitError('Still checking availability — please try again in a moment.')
    if (availabilityError) return setSubmitError(`${availabilityError.message} Please try again.`)
    if (!room) {
      const e = { room: 'This room isn’t available for these dates. Choose another room.' }
      setErrors(e)
      return focusFirst(e)
    }

    // 3. Create the booking in the database (PENDING) — once
    inFlight.current = true
    setSubmitting(true)
    try {
      const booking = await createRoomBooking({
        roomSlug: room.slug,
        checkIn: stay.checkIn,
        checkOut: stay.checkOut,
        guests: stay.guests,
        fullName: guest.fullName.trim(),
        phone: normalizeIndianPhone(guest.phone),
        email: guest.email.trim(),
        request: guest.request.trim(),
      })
      rememberBookingPhone(booking.reference, guest.phone)
      navigate(confirmationUrl(booking.reference), { state: { booking } })
    } catch (err) {
      const field = SERVER_ERROR_FIELDS[err.code]
      if (err.code === 'NO_AVAILABILITY') retryAvailability()
      if (field) {
        const e = { [field]: err.message }
        setErrors(e)
        focusFirst(e)
      } else if (err.code === 'TIMEOUT') {
        setSubmitError(
          `We didn’t get a reply from the booking system. Your request may still have gone through — please call us${contact.phone ? ` on ${contact.phone}` : ''} before trying again.`,
        )
      } else {
        setSubmitError(err.message || 'Something went wrong. Please try again.')
      }
    } finally {
      inFlight.current = false
      setSubmitting(false)
    }
  }

  const aria = (key, id) => (errors[key] ? { 'aria-invalid': true, 'aria-describedby': `${id}-error` } : {})

  return (
    <div className="bg-ivory pt-28 sm:pt-32">
      <section className="mx-auto max-w-7xl px-6 pb-24 sm:px-10 lg:pb-32">
        <header className="max-w-2xl animate-fade-up">
          <p className="eyebrow flex items-center gap-4 text-gold-deep">
            <span aria-hidden className="h-px w-8 bg-gold" />
            Reservations
          </p>
          <h1 className="mt-5 text-5xl leading-[1.02] font-light sm:text-6xl">Reserve your stay</h1>
          <p className="mt-5 text-[0.98rem] leading-relaxed text-stone">
            Choose your dates and room, add your details and confirm. No online payment — you pay in cash at the resort.
          </p>
        </header>

        <div className="mt-16 grid gap-14 lg:grid-cols-12 lg:gap-16">
          <form
            className="space-y-16 lg:col-span-7"
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              confirm()
            }}
          >
            <fieldset className="space-y-10">
              <legend className="w-full">
                <StepTitle no="01" title="Your stay" hint="Select your own check-in and check-out dates." />
              </legend>
              <div className="grid gap-10 sm:grid-cols-2">
                <Field id="bk-checkin" label="Check-in date" icon={CalendarDays} error={errors.checkIn}>
                  <input id="bk-checkin" type="date" min={today} value={stay.checkIn} onChange={setStayField('checkIn')} className={inputClass} required {...aria('checkIn', 'bk-checkin')} />
                </Field>
                <Field id="bk-checkout" label="Check-out date" icon={CalendarDays} error={errors.checkOut}>
                  <input
                    id="bk-checkout"
                    type="date"
                    min={stay.checkIn ? addDaysISO(stay.checkIn, 1) : addDaysISO(today, 1)}
                    value={stay.checkOut}
                    onChange={setStayField('checkOut')}
                    className={inputClass}
                    required
                    {...aria('checkOut', 'bk-checkout')}
                  />
                </Field>
                <Field id="bk-guests" label="Number of guests" icon={Users} error={errors.guests} hint={room ? `${room.name} sleeps up to ${room.max_guests}` : undefined}>
                  <select id="bk-guests" value={stay.guests} onChange={setStayField('guests')} className={`${inputClass} cursor-pointer`} {...aria('guests', 'bk-guests')}>
                    {Array.from({ length: maxGuests }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        {pluralize(n, 'Guest')}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field
                  id="bk-room"
                  label="Room"
                  icon={BedDouble}
                  error={errors.room || (availabilityError ? availabilityError.message : undefined)}
                  hint={
                    !datesReady
                      ? 'Choose your dates to see which rooms are free.'
                      : checkingAvailability
                        ? 'Checking availability…'
                        : checked
                          ? roomOptions.length
                            ? `${roomOptions.length} room type${roomOptions.length === 1 ? '' : 's'} available for your dates.`
                            : 'No rooms are available for these dates and guests.'
                          : undefined
                  }
                >
                  <select
                    id="bk-room"
                    value={stay.roomSlug}
                    onChange={setStayField('roomSlug')}
                    disabled={datesReady && checkingAvailability}
                    className={`${inputClass} cursor-pointer disabled:cursor-wait disabled:opacity-60`}
                    required
                    {...aria('room', 'bk-room')}
                  >
                    <option value="">{checked && !roomOptions.length ? 'No rooms available' : 'Select a room'}</option>
                    {roomOptions.map((r) => (
                      <option key={r.id} value={r.slug}>
                        {r.name} — {formatPrice(r.price_per_night, r.currency) ?? 'on request'} / night
                      </option>
                    ))}
                  </select>
                </Field>
                {availabilityError && (
                  <p className="-mt-6 text-xs sm:col-span-2">
                    <button type="button" onClick={retryAvailability} className="text-charcoal underline decoration-gold/70 underline-offset-4">
                      Check availability again
                    </button>
                  </p>
                )}
              </div>
            </fieldset>

            <fieldset className="space-y-10">
              <legend className="w-full">
                <StepTitle no="02" title="Guest details" hint="We’ll use these to confirm your reservation." />
              </legend>
              <div className="grid gap-10 sm:grid-cols-2">
                <Field id="bk-name" label="Full name" icon={User} error={errors.fullName} className="sm:col-span-2">
                  <input id="bk-name" value={guest.fullName} onChange={setGuestField('fullName')} className={inputClass} autoComplete="name" placeholder="As on your ID" {...aria('fullName', 'bk-name')} />
                </Field>
                <Field id="bk-phone" label="Phone number" icon={Phone} error={errors.phone}>
                  <span className="text-[0.95rem] text-stone">+91</span>
                  <input
                    id="bk-phone"
                    type="tel"
                    inputMode="numeric"
                    value={guest.phone}
                    onChange={setGuestField('phone')}
                    className={inputClass}
                    autoComplete="tel-national"
                    placeholder="10-digit mobile"
                    {...aria('phone', 'bk-phone')}
                  />
                </Field>
                <Field id="bk-email" label="Email" optional icon={Mail} error={errors.email}>
                  <input id="bk-email" type="email" value={guest.email} onChange={setGuestField('email')} className={inputClass} autoComplete="email" placeholder="name@example.com" {...aria('email', 'bk-email')} />
                </Field>
                <Field id="bk-request" label="Special request" optional error={errors.request} className="sm:col-span-2">
                  <textarea
                    id="bk-request"
                    rows={3}
                    value={guest.request}
                    onChange={setGuestField('request')}
                    className={`${inputClass} resize-none`}
                    placeholder="Arrival time, extra bedding, celebrations…"
                  />
                </Field>
              </div>
            </fieldset>
            <button type="submit" hidden aria-hidden tabIndex={-1} />
          </form>

          <aside className="lg:col-span-5" aria-label="Booking summary">
            <div className="lg:sticky lg:top-28">
              <Summary
                room={room}
                stay={stay}
                nights={nights}
                total={total}
                onConfirm={confirm}
                submitting={submitting}
                submitError={submitError}
              />
              <p className="mt-6 text-center text-xs text-stone">
                Questions? Call{' '}
                <a href={contact.phoneHref ?? undefined} className="text-charcoal underline decoration-gold/60 underline-offset-4">
                  {contact.phone}
                </a>
              </p>
            </div>
          </aside>
        </div>
      </section>
    </div>
  )
}

/**
 * The form reads its starting dates/guests/room from the link. Re-mount it when the
 * link changes (e.g. another "Book Now" while already on this page) so it never
 * keeps a previous stay.
 */
export default function Booking() {
  const { search } = useLocation()
  return <BookingForm key={search} />
}
