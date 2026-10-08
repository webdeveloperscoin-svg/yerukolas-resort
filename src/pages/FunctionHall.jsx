import { useEffect, useMemo, useRef, useState } from 'react'
import { Banknote, CalendarDays, CircleCheck, Clock, Mail, MessageCircle, Phone, Send, TriangleAlert, User, Users } from 'lucide-react'
import PageHero from '../components/ui/PageHero'
import SectionHeading from '../components/ui/SectionHeading'
import Reveal from '../components/ui/Reveal'
import Button from '../components/ui/Button'
import Placeholder from '../components/ui/Placeholder'
import Field, { inputClass } from '../components/ui/Field'
import Gallery from '../components/Gallery'
import NotFound from './NotFound'
import { checkHallSlot, createHallRequest, getHallDay, useContact, useHall, useHallPhotos } from '../hooks/useResortData'
import { normalizeIndianPhone, validateGuest } from '../lib/booking'
import { addDaysISO, todayISO } from '../lib/dates'
import { formatDate, formatPrice, pluralize } from '../lib/format'
import { site, whatsappLink } from '../config/site'

/* -----------------------------------------------------------------------------
   /function-hall — the resort's single function hall (never one of the rooms).
   Everything shown comes from Supabase (Admin → Function Hall): details,
   photos, amenities, pricing. Requests go through the secure database
   functions get_hall_availability / check_hall_availability / create_hall_booking
   and are saved as PENDING; hall bookings themselves are never readable here.
----------------------------------------------------------------------------- */

const UNIT = { per_hour: 'per hour', per_event: 'per event' }
const EVENT_TYPES = ['Wedding', 'Reception', 'Engagement', 'Birthday', 'Anniversary', 'Corporate event', 'Religious function', 'Meeting', 'Other']
const FIELD_FOR = {
  TOO_MANY_ATTENDEES: 'attendees',
  INVALID_ATTENDEES: 'attendees',
  INVALID_PHONE: 'phone',
  INVALID_NAME: 'fullName',
  INVALID_EMAIL: 'email',
  HALL_BOOKED: 'time',
  HALL_BLOCKED: 'time',
  BELOW_MIN_HOURS: 'time',
  INVALID_TIMES: 'time',
  IN_THE_PAST: 'time',
  TOO_FAR_AHEAD: 'date',
  TEXT_TOO_LONG: 'eventType',
  REQUEST_TOO_LONG: 'requirements',
}

const clock = (ts) => String(ts ?? '').slice(11, 16)
const hhmm = (t) => String(t ?? '').slice(0, 5)

function DayTimeline({ date, day, loading, error }) {
  if (!date) return <p className="text-sm text-mist">Choose a date to see when the hall is free.</p>
  if (loading) return <p className="text-sm text-stone">Checking {formatDate(date)}…</p>
  if (error) return <p className="text-sm text-danger">{error.message}</p>
  if (!day) return null
  if (!day.is_open) {
    return (
      <p className="flex items-center gap-2 text-sm text-danger" data-testid="hall-closed">
        <TriangleAlert size={15} /> The hall is not taking bookings at the moment. Please call us.
      </p>
    )
  }
  const busy = day.busy ?? []
  return (
    <div data-testid="hall-day">
      {busy.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-forest">
          <CircleCheck size={15} /> The hall is free all day on {formatDate(date)}.
        </p>
      ) : (
        <>
          <p className="text-sm text-stone">Already taken on {formatDate(date)}:</p>
          <ul className="mt-3 space-y-2">
            {busy.map((b) => (
              <li key={`${b.from}-${b.until}`} className="flex items-center gap-3 text-sm text-charcoal">
                <span className={`h-2 w-2 rounded-full ${b.kind === 'closed' ? 'bg-danger' : 'bg-gold'}`} aria-hidden />
                {clock(b.from)} – {clock(b.until)}
                {String(b.until).slice(0, 10) > date && <span className="text-xs text-mist">(next day)</span>}
                <span className="text-xs text-mist">{b.kind === 'closed' ? 'closed' : 'booked, incl. setup & cleaning'}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {day.buffer_minutes > 0 && <p className="mt-3 text-xs text-mist">A {day.buffer_minutes}-minute setup and cleaning gap is kept after every event.</p>}
    </div>
  )
}

function SlotStatus({ slot, checking, error }) {
  if (checking) return <p className="text-sm text-stone">Checking this time…</p>
  if (error) return <p className="text-sm text-danger">{error.message}</p>
  if (!slot) return null
  if (!slot.available) {
    return (
      <p className="flex items-start gap-2 text-sm text-danger" role="alert" data-testid="slot-unavailable">
        <TriangleAlert size={15} className="mt-0.5 shrink-0" /> {slot.hint}
      </p>
    )
  }
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-3 bg-sage/10 px-4 py-3 text-sm text-forest ring-1 ring-sage/30" data-testid="slot-available">
      <span className="flex items-center gap-2">
        <CircleCheck size={15} /> Available · {pluralize(Number(slot.hours), 'hour')}
        {slot.ends_next_day && ' (ends the next day)'}
      </span>
      <span className="font-display text-xl text-charcoal" data-testid="slot-estimate">
        {slot.estimated_charge != null ? `Estimated ${formatPrice(slot.estimated_charge)}` : 'Price on request'}
      </span>
    </div>
  )
}

function RequestForm({ hall, contact }) {
  const today = todayISO()
  const [form, setForm] = useState({ date: '', start: '', end: '', attendees: '', eventType: '', fullName: '', phone: '', email: '', organisation: '', requirements: '' })
  const [errors, setErrors] = useState({})
  const [day, setDay] = useState({ data: null, loading: false, error: null })
  const [dayNonce, setDayNonce] = useState(0)
  const [slot, setSlot] = useState({ data: null, checking: false, error: null })
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [done, setDone] = useState(null)
  const inFlight = useRef(false)

  const set = (key) => (e) => {
    setSubmitError('')
    setErrors((er) => ({ ...er, [key]: undefined, ...(key === 'start' || key === 'end' || key === 'date' ? { time: undefined } : {}) }))
    setForm((f) => ({ ...f, [key]: e.target.value }))
  }

  // The day's busy windows
  useEffect(() => {
    if (!form.date || form.date < today) return setDay({ data: null, loading: false, error: null })
    let active = true
    setDay({ data: null, loading: true, error: null })
    getHallDay(form.date).then(
      (data) => active && setDay({ data, loading: false, error: null }),
      (error) => active && setDay({ data: null, loading: false, error }),
    )
    return () => {
      active = false
    }
  }, [form.date, today, dayNonce])

  // The chosen slot (debounced)
  useEffect(() => {
    if (!form.date || !form.start || !form.end) return setSlot({ data: null, checking: false, error: null })
    let active = true
    setSlot((s) => ({ ...s, checking: true, error: null }))
    const t = setTimeout(() => {
      checkHallSlot({ date: form.date, start: form.start, end: form.end }).then(
        (data) => active && setSlot({ data, checking: false, error: null }),
        (error) => active && setSlot({ data: null, checking: false, error }),
      )
    }, 300)
    return () => {
      active = false
      clearTimeout(t)
    }
  }, [form.date, form.start, form.end])

  const validate = () => {
    const e = {}
    if (!form.date) e.date = 'Choose the event date'
    else if (form.date < today) e.date = 'Choose today or a later date'
    if (!form.start || !form.end) e.time = 'Choose the start and end time'
    else if (form.start === form.end) e.time = 'The end time must be different from the start time'
    const n = Number(form.attendees)
    if (!Number.isInteger(n) || n < 1) e.attendees = 'Enter the expected number of guests'
    else if (hall.capacity && n > hall.capacity) e.attendees = `The hall holds up to ${hall.capacity} guests`
    if (form.eventType.length > 60) e.eventType = 'Keep the event type short'
    if (form.organisation.length > 120) e.organisation = 'Keep this under 120 characters'
    if (form.requirements.length > 1000) e.requirements = 'Up to 1000 characters'
    return { ...e, ...validateGuest(form) }
  }

  const submit = async (ev) => {
    ev.preventDefault()
    if (inFlight.current) return
    const found = validate()
    setErrors(found)
    if (Object.keys(found).length) {
      document.querySelector('[aria-invalid="true"]')?.focus()
      return
    }
    if (slot.data && !slot.data.available) {
      setErrors({ time: slot.data.hint })
      return
    }
    inFlight.current = true
    setSubmitting(true)
    setSubmitError('')
    try {
      const result = await createHallRequest({ ...form, phone: normalizeIndianPhone(form.phone) })
      setDone(result)
      window.scrollTo?.({ top: document.getElementById('hall-request')?.offsetTop ?? 0, behavior: 'smooth' })
    } catch (err) {
      const field = FIELD_FOR[err.code]
      if (field) setErrors({ [field]: err.message })
      else setSubmitError(err.code === 'TIMEOUT' || err.code === 'NETWORK'
        ? `We didn’t get a reply. Your request may still have gone through — please call us${contact.phone ? ` on ${contact.phone}` : ''} before trying again.`
        : err.message)
      // the slot may have just been taken: refresh the day view
      if (['HALL_BOOKED', 'HALL_BLOCKED'].includes(err.code)) setDayNonce((n) => n + 1)
    } finally {
      inFlight.current = false
      setSubmitting(false)
    }
  }

  if (done) {
    return (
      <div className="bg-paper p-8 ring-1 ring-charcoal/8 sm:p-12" data-testid="hall-request-done">
        <p className="eyebrow flex items-center gap-3 text-gold-deep">
          <CircleCheck size={16} /> Request received
        </p>
        <h3 className="mt-4 text-4xl font-light">Thank you, {done.guest_name?.split(' ')[0]}</h3>
        <p className="mt-4 max-w-lg text-[0.95rem] leading-relaxed text-stone">
          Your request is <strong className="font-semibold text-charcoal">awaiting confirmation</strong>. We’ll call you on the number you gave to confirm the
          details. Nothing is charged online — payment is made in cash at the resort.
        </p>
        <dl className="mt-8 grid gap-x-8 gap-y-4 border-t border-charcoal/10 pt-6 text-sm sm:grid-cols-2">
          <div>
            <dt className="eyebrow text-[0.58rem] text-mist">Reference</dt>
            <dd className="mt-1 font-display text-2xl text-charcoal" data-testid="hall-reference">
              {done.reference}
            </dd>
          </div>
          <div>
            <dt className="eyebrow text-[0.58rem] text-mist">Event</dt>
            <dd className="mt-1 text-charcoal">
              {formatDate(done.event_date)}, {hhmm(done.start_time)} – {hhmm(done.end_time)}
              {done.ends_next_day && ' (next day)'}
            </dd>
          </div>
          <div>
            <dt className="eyebrow text-[0.58rem] text-mist">Guests</dt>
            <dd className="mt-1 text-charcoal">{done.expected_attendees}</dd>
          </div>
          <div>
            <dt className="eyebrow text-[0.58rem] text-mist">Estimated charge</dt>
            <dd className="mt-1 text-charcoal">{done.estimated_charge != null ? formatPrice(done.estimated_charge) : 'Price on request'}</dd>
          </div>
        </dl>
        <p className="mt-6 text-xs text-mist">Please keep the reference. Quote it when you call us.</p>
        <Button variant="outline" className="mt-8" onClick={() => { setDone(null); setForm((f) => ({ ...f, start: '', end: '', requirements: '' })) }}>
          Make another request
        </Button>
      </div>
    )
  }

  const aria = (key) => ({ 'aria-invalid': Boolean(errors[key]), 'aria-describedby': errors[key] ? `hall-${key}-error` : undefined })
  return (
    <form onSubmit={submit} noValidate className="space-y-14" aria-label="Function hall request">
      <fieldset className="space-y-8">
        <legend className="eyebrow text-[0.62rem] text-gold-deep">01 · Date & time</legend>
        <div className="grid gap-8 sm:grid-cols-3">
          <Field id="hall-date" label="Event date" icon={CalendarDays} error={errors.date}>
            <input id="hall-date" type="date" min={today} max={addDaysISO(today, 1095)} value={form.date} onChange={set('date')} className={inputClass} {...aria('date')} />
          </Field>
          <Field id="hall-start" label="Start time" icon={Clock}>
            <input id="hall-start" type="time" step={900} value={form.start} onChange={set('start')} className={inputClass} {...aria('time')} />
          </Field>
          <Field id="hall-end" label="End time" icon={Clock} hint={form.start && form.end && form.end < form.start ? 'Ends the next day' : undefined}>
            <input id="hall-end" type="time" step={900} value={form.end} onChange={set('end')} className={inputClass} {...aria('time')} />
          </Field>
        </div>
        {errors.time && (
          <p id="hall-time-error" role="alert" className="text-sm text-danger" data-testid="hall-time-error">
            {errors.time}
          </p>
        )}
        <div className="space-y-4 bg-cream/70 px-5 py-4 ring-1 ring-charcoal/6">
          <DayTimeline date={form.date} day={day.data} loading={day.loading} error={day.error} />
          <SlotStatus slot={slot.data} checking={slot.checking} error={slot.error} />
        </div>
      </fieldset>

      <fieldset className="space-y-8">
        <legend className="eyebrow text-[0.62rem] text-gold-deep">02 · Your event</legend>
        <div className="grid gap-8 sm:grid-cols-2">
          <Field id="hall-attendees" label="Expected guests" icon={Users} error={errors.attendees} hint={hall.capacity ? `Up to ${hall.capacity}` : undefined}>
            <input id="hall-attendees" type="number" inputMode="numeric" min={1} max={hall.capacity || 10000} value={form.attendees} onChange={set('attendees')} className={inputClass} {...aria('attendees')} />
          </Field>
          <Field id="hall-type" label="Event type" optional error={errors.eventType}>
            <input id="hall-type" list="hall-event-types" maxLength={60} value={form.eventType} onChange={set('eventType')} className={inputClass} placeholder="e.g. Wedding reception" {...aria('eventType')} />
            <datalist id="hall-event-types">
              {EVENT_TYPES.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </Field>
          <Field id="hall-requirements" label="Special requirements" optional error={errors.requirements} className="sm:col-span-2">
            <textarea id="hall-requirements" rows={3} maxLength={1000} value={form.requirements} onChange={set('requirements')} className={`${inputClass} resize-none`} placeholder="Decoration, seating, sound, catering questions…" {...aria('requirements')} />
          </Field>
        </div>
      </fieldset>

      <fieldset className="space-y-8">
        <legend className="eyebrow text-[0.62rem] text-gold-deep">03 · Your details</legend>
        <div className="grid gap-8 sm:grid-cols-2">
          <Field id="hall-name" label="Full name" icon={User} error={errors.fullName}>
            <input id="hall-name" autoComplete="name" value={form.fullName} onChange={set('fullName')} className={inputClass} {...aria('fullName')} />
          </Field>
          <Field id="hall-phone" label="Mobile number" icon={Phone} error={errors.phone}>
            <input id="hall-phone" type="tel" inputMode="tel" autoComplete="tel" value={form.phone} onChange={set('phone')} className={inputClass} placeholder="10-digit mobile" {...aria('phone')} />
          </Field>
          <Field id="hall-email" label="Email" optional icon={Mail} error={errors.email}>
            <input id="hall-email" type="email" autoComplete="email" value={form.email} onChange={set('email')} className={inputClass} {...aria('email')} />
          </Field>
          <Field id="hall-org" label="Organisation" optional error={errors.organisation}>
            <input id="hall-org" maxLength={120} value={form.organisation} onChange={set('organisation')} className={inputClass} {...aria('organisation')} />
          </Field>
        </div>
      </fieldset>

      {submitError && (
        <p role="alert" className="text-sm text-danger" data-testid="hall-submit-error">
          {submitError}
        </p>
      )}
      <div className="flex flex-col gap-5 border-t border-charcoal/10 pt-8 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-center gap-2 text-sm text-stone">
          <Banknote size={17} strokeWidth={1.4} className="text-gold-deep" /> No online payment — {site.payment.label.toLowerCase()} after confirmation.
        </p>
        <Button type="submit" variant="dark" size="lg" icon={Send} disabled={submitting} data-testid="hall-submit">
          {submitting ? 'Sending your request…' : 'Send request'}
        </Button>
      </div>
    </form>
  )
}

export default function FunctionHall() {
  const { hall, loading, error } = useHall()
  const { photos, hasOwnPhotos } = useHallPhotos({ enabled: Boolean(hall) })
  const { contact } = useContact()
  const [main, ...rest] = photos
  const galleryImages = useMemo(() => rest.map((p, i) => ({ ...p, id: p.id ?? `hall-${i}`, caption: p.alt, layout: i === 0 ? 'wide' : 'medium' })), [rest])

  if (loading && !hall) return <div className="min-h-[70vh] bg-charcoal" />
  if (error || !hall) {
    return (
      <NotFound
        eyebrow="Function hall"
        title={error ? 'We couldn’t load the function hall' : 'The function hall isn’t open for bookings'}
        message={`Please call us${contact.phone ? ` on ${contact.phone}` : ''} to ask about events.`}
      />
    )
  }
  const wa = whatsappLink(`Hello, I would like to enquire about booking the ${hall.name}.`, contact.whatsappNumber)
  const rate = hall.rate != null ? `${formatPrice(hall.rate)} ${UNIT[hall.pricing_unit] ?? ''}` : 'On request'

  return (
    <>
      <PageHero
        image={main?.src || '/images/courtyard.webp'}
        alt={main?.alt || ''}
        position="50% 55%"
        eyebrow="Function Hall"
        title={hall.name}
        intro={hall.short_description || undefined}
      />

      <section className="mx-auto max-w-7xl px-6 py-24 sm:px-10 lg:py-32">
        <div className="grid gap-16 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <SectionHeading eyebrow="Celebrate with us" title="A space for your occasion">
              {hall.is_placeholder && <Placeholder label="Hall details to be confirmed" className="mt-6" />}
            </SectionHeading>
            <Reveal delay={100} className="mt-8 space-y-5 text-[0.98rem] leading-[1.85] text-stone" data-testid="hall-description">
              {hall.description.map((p) => (
                <p key={p.slice(0, 32)}>{p}</p>
              ))}
            </Reveal>
            {hall.amenities.length > 0 && (
              <Reveal delay={150} className="mt-12">
                <h2 className="eyebrow font-sans text-charcoal">Hall amenities</h2>
                <ul className="mt-6 grid gap-x-8 gap-y-4 sm:grid-cols-2" data-testid="hall-amenities">
                  {hall.amenities.map((a) => (
                    <li key={a} className="flex items-center gap-4 border-b border-charcoal/8 pb-4 text-[0.95rem] text-ink">
                      <span aria-hidden className="h-1.5 w-1.5 rotate-45 bg-gold" />
                      {a}
                    </li>
                  ))}
                </ul>
              </Reveal>
            )}
          </div>
          <aside className="lg:col-span-4 lg:col-start-9">
            <dl className="divide-y divide-charcoal/10 border-y border-charcoal/10" data-testid="hall-facts">
              <div className="py-6">
                <dt className="eyebrow text-[0.58rem] text-mist">Capacity</dt>
                <dd className="mt-2 font-display text-3xl text-charcoal" data-testid="hall-capacity">
                  {hall.capacity ? `Up to ${hall.capacity} guests` : 'On request'}
                </dd>
                {hall.capacity_note && <dd className="mt-1 text-sm text-stone">{hall.capacity_note}</dd>}
              </div>
              <div className="py-6">
                <dt className="eyebrow text-[0.58rem] text-mist">Pricing</dt>
                <dd className="mt-2 font-display text-3xl text-charcoal" data-testid="hall-rate">
                  {rate}
                </dd>
                {hall.pricing_unit === 'per_hour' && hall.min_hours != null && <dd className="mt-1 text-sm text-stone">Minimum {pluralize(hall.min_hours, 'hour')}</dd>}
              </div>
              <div className="py-6">
                <dt className="eyebrow text-[0.58rem] text-mist">Payment</dt>
                <dd className="mt-2 font-display text-3xl text-charcoal">Cash at resort</dd>
              </div>
            </dl>
            <div className="mt-8 flex flex-col gap-3">
              <Button
                variant="dark"
                size="lg"
                icon={CalendarDays}
                iconPosition="start"
                className="w-full"
                onClick={() => document.getElementById('hall-request')?.scrollIntoView({ behavior: 'smooth' })}
              >
                Check dates & request
              </Button>
              {wa && (
                <Button href={wa} variant="outline" size="lg" icon={MessageCircle} iconPosition="start" className="w-full">
                  Enquire on WhatsApp
                </Button>
              )}
            </div>
          </aside>
        </div>
      </section>

      {hasOwnPhotos && galleryImages.length > 0 && (
        <section className="mx-auto max-w-7xl px-6 pb-24 sm:px-10" data-testid="hall-gallery">
          <Gallery images={galleryImages} />
        </section>
      )}

      <section id="hall-request" className="scroll-mt-24 bg-cream">
        <div className="mx-auto grid max-w-7xl gap-16 px-6 py-24 sm:px-10 lg:grid-cols-12 lg:py-32">
          <div className="lg:col-span-4">
            <SectionHeading
              eyebrow="Availability"
              title="Request the hall"
              intro="Pick a date and time to see if the hall is free and what it will cost. Your request is confirmed by phone — nothing is paid online."
            />
          </div>
          <div className="lg:col-span-7 lg:col-start-6">
            <RequestForm hall={hall} contact={contact} />
          </div>
        </div>
      </section>
    </>
  )
}
