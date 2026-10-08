import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, BedDouble, CalendarPlus, LoaderCircle, PartyPopper, UserCheck, X } from 'lucide-react'
import {
  createHallBooking,
  createRoomBooking,
  findGuests,
  getGuestDetail,
  getHallAdmin,
  getRoomAvailability,
  getSettings,
  listCalendarHall,
  listRoomTypes,
} from '../api'
import { useAdminQuery, useAdminTitle } from '../useAdminQuery'
import { AdminButton, Card, Notice, PageHeader } from '../components/ui'
import { Field, SwitchRow, inputCls, textareaCls } from '../components/forms'
import { resortToday, shiftDays } from '../components/RangePicker'
import { HALL_STATUS_META, PRICING_LABEL } from '../hallFormat'
import { clockTime, day, money, money2, nightsBetweenISO, phone as fmtPhone } from '../format'

/* -----------------------------------------------------------------------------
   /admin/bookings/new            walk-in / phone ROOM booking   (admin_create_booking)
   /admin/bookings/new?type=hall  walk-in / phone HALL booking   (admin_create_hall_booking)
   The database re-checks everything: availability, overlaps (rooms and hall incl. the
   setup/cleaning gap), maintenance blocks, capacity and dates. The price is frozen
   from the room type when the booking is saved.
----------------------------------------------------------------------------- */

const PHONE_RE = /^(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}$/
const AMOUNT_RE = /^\d{1,8}(\.\d{1,2})?$/

function Chips({ name, value, onChange, options }) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={name}>
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          data-value={v}
          onClick={() => onChange(v)}
          className={`rounded-full px-4 py-2 text-sm ring-1 ${value === v ? 'bg-charcoal text-ivory ring-charcoal' : 'bg-paper text-stone ring-charcoal/12 hover:text-charcoal'}`}
        >
          {text}
        </button>
      ))}
    </div>
  )
}

/** Guest fields with an optional "existing guest" search. */
function GuestFields({ guest, setGuest, errors, prefix }) {
  const [term, setTerm] = useState('')
  const [matches, setMatches] = useState([])
  const [searching, setSearching] = useState(false)
  useEffect(() => {
    if (term.trim().length < 3) return setMatches([])
    let live = true
    setSearching(true)
    const t = setTimeout(() => {
      findGuests(term)
        .then((rows) => live && setMatches(rows))
        .catch(() => live && setMatches([]))
        .finally(() => live && setSearching(false))
    }, 250)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [term])
  const set = (k) => (e) => setGuest((g) => ({ ...g, [k]: e.target.value, ...(k === 'fullName' || k === 'phone' ? { guestId: null } : {}) }))
  return (
    <Card title="Guest">
      <div className="space-y-5 px-5 py-5">
        {guest.guestId ? (
          <p className="flex items-center justify-between gap-3 rounded-[3px] bg-sage/12 px-3 py-2 text-sm text-forest ring-1 ring-sage/30" data-testid={`${prefix}-guest-linked`}>
            <span className="flex items-center gap-2">
              <UserCheck aria-hidden size={16} /> Existing guest: <strong className="font-semibold">{guest.fullName}</strong> · {fmtPhone(guest.phone)}
            </span>
            <button type="button" onClick={() => setGuest((g) => ({ ...g, guestId: null }))} aria-label="Unlink guest" className="text-stone hover:text-charcoal">
              <X size={15} />
            </button>
          </p>
        ) : (
          <div className="relative">
            <label htmlFor={`${prefix}-find`} className="text-[0.8rem] font-semibold text-charcoal">
              Find an existing guest <span className="font-normal text-mist">(optional)</span>
            </label>
            <input id={`${prefix}-find`} value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Name, phone or email" className={inputCls()} autoComplete="off" />
            {(matches.length > 0 || searching) && (
              <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-[3px] bg-paper shadow-lg ring-1 ring-charcoal/12" data-testid={`${prefix}-guest-matches`}>
                {searching && !matches.length && <li className="px-3 py-2 text-xs text-stone">Searching…</li>}
                {matches.map((m) => (
                  <li key={m.id}>
                    <button
                      type="button"
                      className="block w-full px-3 py-2 text-left text-sm hover:bg-cream"
                      onClick={() => {
                        setGuest((g) => ({ ...g, guestId: m.id, fullName: m.full_name, phone: m.phone, email: m.email || '' }))
                        setTerm('')
                        setMatches([])
                      }}
                    >
                      <span className="text-charcoal">{m.full_name}</span>
                      <span className="ml-2 text-xs text-stone">
                        {fmtPhone(m.phone)} · {m.booking_count} stay(s){m.hall_booking_count ? ` · ${m.hall_booking_count} event(s)` : ''}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <div className="grid gap-5 sm:grid-cols-2">
          <Field id={`${prefix}-name`} label="Full name" error={errors.fullName}>
            {(p) => <input {...p} value={guest.fullName} onChange={set('fullName')} className={inputCls(errors.fullName)} autoComplete="off" />}
          </Field>
          <Field id={`${prefix}-phone`} label="Mobile number" error={errors.phone} hint="10-digit Indian mobile">
            {(p) => <input {...p} type="tel" inputMode="tel" value={guest.phone} onChange={set('phone')} className={inputCls(errors.phone)} />}
          </Field>
          <Field id={`${prefix}-email`} label="Email" optional error={errors.email}>
            {(p) => <input {...p} type="email" value={guest.email} onChange={set('email')} className={inputCls(errors.email)} />}
          </Field>
        </div>
      </div>
    </Card>
  )
}

function validateGuest(g) {
  const e = {}
  if (g.fullName.trim().length < 2) e.fullName = 'Enter the guest’s full name.'
  if (!g.guestId && !PHONE_RE.test(g.phone.trim())) e.phone = 'Enter a valid 10-digit mobile number.'
  if (g.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(g.email.trim())) e.email = 'Enter a valid email or leave it empty.'
  return e
}

const blankGuest = { guestId: null, fullName: '', phone: '', email: '' }

/** Pre-fills the guest from ?guest=<id> (link from a guest profile). */
function usePrefillGuest(setGuest) {
  const [params] = useSearchParams()
  const id = params.get('guest')
  useEffect(() => {
    if (!id) return
    getGuestDetail(id)
      .then((d) => d && !d.guest.anonymized_at && setGuest({ guestId: d.guest.id, fullName: d.guest.full_name, phone: d.guest.phone, email: d.guest.email || '' }))
      .catch(() => {})
  }, [id, setGuest])
}

// -----------------------------------------------------------------------------
function RoomBookingForm() {
  const navigate = useNavigate()
  const types = useAdminQuery(listRoomTypes, [])
  const today = resortToday()
  const [form, setForm] = useState({ source: 'walk_in', confirm: true, checkIn: today, checkOut: shiftDays(today, 1), guests: '2', roomTypeId: '', roomId: '', request: '', notes: '' })
  const [guest, setGuest] = useState(blankGuest)
  usePrefillGuest(setGuest)
  const [errors, setErrors] = useState({})
  const [saving, setSaving] = useState(false)
  const [serverError, setServerError] = useState('')
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const datesOk = form.checkIn >= today && form.checkOut > form.checkIn
  const nights = datesOk ? nightsBetweenISO(form.checkIn, form.checkOut) : 0
  const guests = Number(form.guests)
  const avail = useAdminQuery(
    () => (datesOk ? getRoomAvailability(form.checkIn, form.checkOut, guests) : Promise.resolve(null)),
    [form.checkIn, form.checkOut, guests, datesOk],
  )
  const type = types.data?.find((t) => t.id === form.roomTypeId)
  const typeRooms = (avail.data ?? []).filter((r) => r.room_type_id === form.roomTypeId)
  const freeOfType = typeRooms.filter((r) => r.available).length
  // drop a chosen room that is no longer free for the new dates / type
  useEffect(() => {
    if (form.roomId && avail.data && !avail.data.some((r) => r.room_id === form.roomId && r.available && r.room_type_id === form.roomTypeId)) {
      setForm((f) => ({ ...f, roomId: '' }))
    }
  }, [avail.data, form.roomId, form.roomTypeId])

  const submit = async (e) => {
    e.preventDefault()
    const errs = validateGuest(guest)
    if (!datesOk) errs.dates = form.checkIn < today ? 'Check-in can’t be in the past.' : 'Check-out must be after check-in.'
    if (!form.roomTypeId) errs.roomTypeId = 'Choose a room type.'
    else if (type && guests > type.max_guests) errs.guests = `${type.name} sleeps up to ${type.max_guests}.`
    else if (avail.data && freeOfType === 0) errs.roomTypeId = `No ${type?.name ?? ''} room is free for these dates.`
    if (form.request.length > 1000) errs.request = 'Keep the request under 1000 characters.'
    setErrors(errs)
    if (Object.keys(errs).length) return
    setSaving(true)
    setServerError('')
    try {
      const r = await createRoomBooking({ ...form, guests, ...guest })
      navigate(`/admin/bookings/${encodeURIComponent(r.reference)}?created=1`)
    } catch (err) {
      setServerError(err.message || 'The booking couldn’t be saved.')
      avail.reload()
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-6 lg:grid-cols-[1fr_340px]" aria-label="New room booking" noValidate data-testid="room-booking-form">
      <div className="space-y-6">
        <Card title="Booking">
          <div className="space-y-4 px-5 py-5">
            <Chips name="Source" value={form.source} onChange={(v) => setForm((f) => ({ ...f, source: v }))} options={[['walk_in', 'Walk-in'], ['phone', 'Phone']]} />
            <SwitchRow
              id="nb-confirm"
              label="Confirm now"
              hint={form.confirm ? 'Saved as confirmed.' : 'Saved as a pending request (confirm it later from the booking).'}
              checked={form.confirm}
              onChange={(v) => setForm((f) => ({ ...f, confirm: v }))}
            />
          </div>
        </Card>

        <Card title="Stay">
          <div className="grid gap-5 px-5 py-5 sm:grid-cols-2">
            <Field id="nb-checkin" label="Check-in" error={errors.dates}>
              {(p) => <input {...p} type="date" min={today} value={form.checkIn} onChange={set('checkIn')} className={inputCls(errors.dates)} />}
            </Field>
            <Field id="nb-checkout" label="Check-out">
              {(p) => <input {...p} type="date" min={shiftDays(form.checkIn || today, 1)} value={form.checkOut} onChange={set('checkOut')} className={inputCls()} />}
            </Field>
            <Field id="nb-guests" label="Guests" error={errors.guests}>
              {(p) => (
                <select {...p} value={form.guests} onChange={set('guests')} className={inputCls(errors.guests)}>
                  {Array.from({ length: 8 }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {n} guest{n === 1 ? '' : 's'}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field id="nb-type" label="Room type" error={errors.roomTypeId}>
              {(p) => (
                <select {...p} value={form.roomTypeId} onChange={(e) => setForm((f) => ({ ...f, roomTypeId: e.target.value, roomId: '' }))} className={inputCls(errors.roomTypeId)}>
                  <option value="">Select a room type</option>
                  {(types.data ?? []).map((t) => {
                    const free = (avail.data ?? []).filter((r) => r.room_type_id === t.id && r.available).length
                    return (
                      <option key={t.id} value={t.id}>
                        {t.name} — sleeps {t.max_guests}
                        {avail.data ? ` · ${free} free` : ''}
                      </option>
                    )
                  })}
                </select>
              )}
            </Field>
            <Field
              id="nb-room"
              label="Physical room"
              className="sm:col-span-2"
              hint={!form.roomTypeId ? 'Choose a room type first.' : avail.loading ? 'Checking availability…' : `${freeOfType} of ${typeRooms.length} free for these dates.`}
            >
              {(p) => (
                <select {...p} value={form.roomId} disabled={!form.roomTypeId || !avail.data} onChange={set('roomId')} className={inputCls()}>
                  <option value="">Any free room (first available)</option>
                  {typeRooms.map((r) => (
                    <option key={r.room_id} value={r.room_id} disabled={!r.available}>
                      {r.room_name} — {r.available ? 'free' : r.detail || r.availability}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
        </Card>

        <GuestFields guest={guest} setGuest={setGuest} errors={errors} prefix="nb" />

        <Card title="Requests & notes">
          <div className="grid gap-5 px-5 py-5">
            <Field id="nb-request" label="Special request" optional error={errors.request} hint="Visible to the guest’s booking record.">
              {(p) => <textarea {...p} rows={2} maxLength={1000} value={form.request} onChange={set('request')} className={textareaCls(errors.request)} />}
            </Field>
            <Field id="nb-notes" label="Internal notes" optional hint="Staff only — never shown to the guest.">
              {(p) => <textarea {...p} rows={2} maxLength={2000} value={form.notes} onChange={set('notes')} className={textareaCls()} />}
            </Field>
          </div>
        </Card>
      </div>

      <div className="space-y-4 lg:sticky lg:top-6 lg:self-start">
        <Card title="Summary">
          <div className="space-y-2 px-5 py-4 text-sm" data-testid="nb-summary">
            <div className="flex justify-between text-stone">
              <span>Nights</span>
              <span className="tabular-nums" data-testid="nb-nights">{nights || '—'}</span>
            </div>
            <div className="flex justify-between text-stone">
              <span>Price per night</span>
              <span className="tabular-nums">{type ? money(type.base_price, type.currency) : '—'}</span>
            </div>
            <div className="flex items-baseline justify-between border-t border-charcoal/8 pt-3">
              <span className="text-charcoal">Estimated room total</span>
              <span className="font-display text-2xl text-charcoal tabular-nums" data-testid="nb-total">
                {type && nights ? money(type.base_price * nights, type.currency) : '—'}
              </span>
            </div>
            <p className="pt-1 text-xs text-mist">The price per night is fixed when the booking is saved; later price changes don’t affect it. GST and extras are added on the bill. Payment: direct cash at resort.</p>
          </div>
        </Card>
        {serverError && <Notice tone="error">{serverError}</Notice>}
        <AdminButton type="submit" variant="dark" size="md" disabled={saving} icon={saving ? LoaderCircle : CalendarPlus} className="w-full" data-testid="nb-submit">
          {saving ? 'Saving…' : form.confirm ? 'Create confirmed booking' : 'Create pending booking'}
        </AdminButton>
      </div>
    </form>
  )
}

// -----------------------------------------------------------------------------
function hoursBetween(start, end) {
  if (!start || !end || start === end) return 0
  const [h1, m1] = start.split(':').map(Number)
  const [h2, m2] = end.split(':').map(Number)
  let d = h2 * 60 + m2 - (h1 * 60 + m1)
  if (d < 0) d += 24 * 60
  return d / 60
}

function HallBookingForm() {
  const navigate = useNavigate()
  const hall = useAdminQuery(getHallAdmin, [])
  const settings = useAdminQuery(getSettings, [])
  const h = hall.data
  const today = resortToday()
  const [form, setForm] = useState({
    source: 'walk_in', confirm: true, date: shiftDays(today, 1), start: '10:00', end: '14:00', attendees: '50',
    eventType: '', organisation: '', requirements: '', notes: '', pricingUnit: '', rate: '', agreed: '',
  })
  const [guest, setGuest] = useState(blankGuest)
  usePrefillGuest(setGuest)
  const [errors, setErrors] = useState({})
  const [saving, setSaving] = useState(false)
  const [serverError, setServerError] = useState('')
  useEffect(() => {
    if (h) setForm((f) => ({ ...f, pricingUnit: f.pricingUnit || h.pricing_unit, rate: f.rate === '' && h.rate != null ? String(h.rate) : f.rate }))
  }, [h])
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const hours = hoursBetween(form.start, form.end)
  const nextDay = form.start && form.end && form.end < form.start
  const rate = AMOUNT_RE.test(form.rate) ? Number(form.rate) : null
  const agreed = AMOUNT_RE.test(form.agreed) ? Number(form.agreed) : null
  const estimate = agreed ?? (rate == null ? null : form.pricingUnit === 'per_event' ? rate : Math.round(rate * hours * 100) / 100)
  const hallDay = useAdminQuery(() => (form.date ? listCalendarHall(form.date, shiftDays(form.date, 1)) : Promise.resolve(null)), [form.date])
  const sameDay = useMemo(() => (hallDay.data?.events ?? []).filter((e) => e.event_date === form.date || (e.ends_next_day && shiftDays(e.event_date, 1) === form.date)), [hallDay.data, form.date])

  const submit = async (e) => {
    e.preventDefault()
    const errs = validateGuest(guest)
    if (!form.date || form.date < today) errs.date = 'Choose today or a later date.'
    if (!form.start || !form.end || form.start === form.end) errs.time = 'Choose a start and a different end time.'
    else if (h?.pricing_unit === 'per_hour' && h.min_hours && hours < h.min_hours) errs.time = `The hall is booked for at least ${h.min_hours} hours.`
    const n = Number(form.attendees)
    if (!Number.isInteger(n) || n < 1) errs.attendees = 'Enter the expected number of guests.'
    else if (h?.capacity && n > h.capacity) errs.attendees = `The hall holds up to ${h.capacity} guests.`
    if (form.rate && rate == null) errs.rate = 'Enter the rate in rupees (up to 2 decimals).'
    if (form.agreed && agreed == null) errs.agreed = 'Enter the amount in rupees (up to 2 decimals).'
    setErrors(errs)
    if (Object.keys(errs).length) return
    setSaving(true)
    setServerError('')
    try {
      const r = await createHallBooking({ ...form, attendees: n, ...guest })
      navigate(`/admin/function-hall/bookings/${r.id}?created=1`)
    } catch (err) {
      setServerError(err.message || 'The hall booking couldn’t be saved.')
      hallDay.reload()
    } finally {
      setSaving(false)
    }
  }

  if (h && h.status !== 'active') {
    return (
      <Notice tone="info">
        The Function Hall is currently <strong>{h.status}</strong>, so it can’t be booked. Change its status in Function Hall → Details & pricing.
      </Notice>
    )
  }

  return (
    <form onSubmit={submit} className="grid gap-6 lg:grid-cols-[1fr_340px]" aria-label="New hall booking" noValidate data-testid="hall-booking-form">
      <div className="space-y-6">
        <Card title="Booking">
          <div className="space-y-4 px-5 py-5">
            <Chips name="Source" value={form.source} onChange={(v) => setForm((f) => ({ ...f, source: v }))} options={[['walk_in', 'Walk-in'], ['phone', 'Phone']]} />
            <SwitchRow
              id="hb-confirm"
              label="Confirm now"
              hint={form.confirm ? 'Saved as confirmed.' : 'Saved as a pending request.'}
              checked={form.confirm}
              onChange={(v) => setForm((f) => ({ ...f, confirm: v }))}
            />
          </div>
        </Card>
        <Card title="Event">
          <div className="grid gap-5 px-5 py-5 sm:grid-cols-2">
            <Field id="hb-date" label="Event date" error={errors.date}>
              {(p) => <input {...p} type="date" min={today} value={form.date} onChange={set('date')} className={inputCls(errors.date)} />}
            </Field>
            <Field id="hb-attendees" label="Expected guests" error={errors.attendees} hint={h?.capacity ? `Capacity ${h.capacity}` : undefined}>
              {(p) => <input {...p} type="number" min={1} value={form.attendees} onChange={set('attendees')} className={inputCls(errors.attendees)} />}
            </Field>
            <Field id="hb-start" label="Start time" error={errors.time}>
              {(p) => <input {...p} type="time" step={900} value={form.start} onChange={set('start')} className={inputCls(errors.time)} />}
            </Field>
            <Field id="hb-end" label="End time" hint={nextDay ? 'Ends after midnight (next day).' : undefined}>
              {(p) => <input {...p} type="time" step={900} value={form.end} onChange={set('end')} className={inputCls()} />}
            </Field>
            <Field id="hb-type" label="Event type" optional>
              {(p) => <input {...p} list="hb-types" maxLength={60} value={form.eventType} onChange={set('eventType')} className={inputCls()} placeholder="Wedding, birthday, meeting…" />}
            </Field>
            <datalist id="hb-types">
              {['Wedding', 'Reception', 'Engagement', 'Birthday', 'Anniversary', 'Corporate meeting', 'Conference', 'Family function'].map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
            <Field id="hb-org" label="Organiser / organisation" optional>
              {(p) => <input {...p} maxLength={120} value={form.organisation} onChange={set('organisation')} className={inputCls()} />}
            </Field>
            <Field id="hb-req" label="Requirements" optional className="sm:col-span-2">
              {(p) => <textarea {...p} rows={2} maxLength={1000} value={form.requirements} onChange={set('requirements')} className={textareaCls()} placeholder="Stage, chairs, sound, catering…" />}
            </Field>
            <Field id="hb-notes" label="Internal notes" optional hint="Staff only." className="sm:col-span-2">
              {(p) => <textarea {...p} rows={2} maxLength={2000} value={form.notes} onChange={set('notes')} className={textareaCls()} />}
            </Field>
          </div>
        </Card>
        <GuestFields guest={guest} setGuest={setGuest} errors={errors} prefix="hb" />
        <Card title="Pricing">
          <div className="grid gap-5 px-5 py-5 sm:grid-cols-3">
            <Field id="hb-unit" label="Pricing unit">
              {(p) => (
                <select {...p} value={form.pricingUnit} onChange={set('pricingUnit')} className={inputCls()}>
                  {Object.entries(PRICING_LABEL).map(([v, l]) => (
                    <option key={v} value={v}>{l}</option>
                  ))}
                </select>
              )}
            </Field>
            <Field id="hb-rate" label={form.pricingUnit === 'per_event' ? 'Rate per event (₹)' : 'Rate per hour (₹)'} optional error={errors.rate} hint={h?.rate == null ? 'No hall rate set — use an agreed amount.' : `Hall rate ${money(h.rate)}`}>
              {(p) => <input {...p} inputMode="decimal" value={form.rate} onChange={set('rate')} className={inputCls(errors.rate)} />}
            </Field>
            <Field id="hb-agreed" label="Agreed amount (₹)" optional error={errors.agreed} hint="Overrides rate × hours.">
              {(p) => <input {...p} inputMode="decimal" value={form.agreed} onChange={set('agreed')} className={inputCls(errors.agreed)} />}
            </Field>
          </div>
        </Card>
      </div>
      <div className="space-y-4 lg:sticky lg:top-6 lg:self-start">
        <Card title="Summary">
          <div className="space-y-2 px-5 py-4 text-sm" data-testid="hb-summary">
            <div className="flex justify-between text-stone">
              <span>Duration</span>
              <span className="tabular-nums" data-testid="hb-hours">{hours ? `${hours} h${nextDay ? ' (past midnight)' : ''}` : '—'}</span>
            </div>
            <div className="flex justify-between text-stone">
              <span>Setup / cleaning gap</span>
              <span>{settings.data ? `${settings.data.hall_buffer_minutes} min after` : '—'}</span>
            </div>
            <div className="flex items-baseline justify-between border-t border-charcoal/8 pt-3">
              <span className="text-charcoal">Estimated hall charge</span>
              <span className="font-display text-2xl text-charcoal tabular-nums" data-testid="hb-estimate">{estimate == null ? '—' : money2(estimate)}</span>
            </div>
            <p className="pt-1 text-xs text-mist">Before GST and extras. The final bill is calculated on the event’s billing page.</p>
          </div>
        </Card>
        <Card title={`Hall on ${form.date ? day(form.date) : '—'}`}>
          {hallDay.data && sameDay.length === 0 ? (
            <p className="px-5 py-3 text-sm text-forest" data-testid="hb-day-free">No other events this day.</p>
          ) : (
            <ul className="divide-y divide-charcoal/6 text-sm" data-testid="hb-day-events">
              {sameDay.map((e) => (
                <li key={e.id} className="px-5 py-2.5">
                  <span className="font-medium text-charcoal">
                    {clockTime(e.start_time)}–{clockTime(e.end_time)}
                  </span>{' '}
                  <span className="text-stone">· {HALL_STATUS_META[e.status]?.label} · +{e.buffer_minutes} min gap</span>
                </li>
              ))}
            </ul>
          )}
          {(hallDay.data?.blocks ?? []).length > 0 && <p className="border-t border-charcoal/6 px-5 py-2.5 text-xs text-danger">The hall has a closed period on this day.</p>}
        </Card>
        {serverError && <Notice tone="error">{serverError}</Notice>}
        <AdminButton type="submit" variant="dark" size="md" disabled={saving || !h} icon={saving ? LoaderCircle : PartyPopper} className="w-full" data-testid="hb-submit">
          {saving ? 'Saving…' : form.confirm ? 'Create confirmed hall booking' : 'Create pending hall booking'}
        </AdminButton>
      </div>
    </form>
  )
}

export default function NewBooking() {
  const [params, setParams] = useSearchParams()
  const kind = params.get('type') === 'hall' ? 'hall' : 'room'
  useAdminTitle(kind === 'hall' ? 'New hall booking' : 'New booking')
  return (
    <div className="space-y-6">
      <AdminButton to={kind === 'hall' ? '/admin/function-hall' : '/admin/bookings'} variant="ghost" icon={ArrowLeft} className="-ml-3">
        {kind === 'hall' ? 'Function Hall' : 'All bookings'}
      </AdminButton>
      <PageHeader eyebrow="Reservations" title={kind === 'hall' ? 'New hall booking' : 'New booking'} description="For guests who walk in or book by phone. The same availability rules as the website apply." />
      <div role="tablist" aria-label="Booking for" className="flex gap-2">
        {[
          ['room', 'Guest room', BedDouble],
          ['hall', 'Function Hall', PartyPopper],
        ].map(([k, l, Icon]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={kind === k}
            data-kind={k}
            onClick={() => {
              const p = new URLSearchParams(params)
              if (k === 'hall') p.set('type', 'hall')
              else p.delete('type')
              setParams(p, { replace: true })
            }}
            className={`inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm ${kind === k ? 'bg-charcoal text-ivory' : 'bg-paper text-stone ring-1 ring-charcoal/12'}`}
          >
            <Icon aria-hidden size={15} /> {l}
          </button>
        ))}
      </div>
      {kind === 'hall' ? <HallBookingForm /> : <RoomBookingForm />}
    </div>
  )
}
