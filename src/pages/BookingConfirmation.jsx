import { useEffect, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { Check, MessageCircle, Phone, Banknote, ArrowRight, Search } from 'lucide-react'
import Button from '../components/ui/Button'
import Field, { inputClass } from '../components/ui/Field'
import { getBookingSummary } from '../hooks/useResortData'
import { normalizeIndianPhone, recallBookingPhone, rememberBookingPhone } from '../lib/booking'
import { formatDate, formatPrice, pluralize } from '../lib/format'
import { whatsappLink } from '../config/site'
import { useContact } from '../hooks/useResortData'

const STATUS = {
  pending: {
    eyebrow: 'Booking request received',
    label: 'Awaiting confirmation',
    lead: (phone) =>
      `We’ve received your request. Our team will call you on ${phone} to confirm your stay. We look forward to welcoming you.`,
  },
  confirmed: {
    eyebrow: 'Booking confirmed',
    label: 'Confirmed',
    lead: () => 'Your stay is confirmed. Payment is made in cash when you arrive. We look forward to welcoming you.',
  },
  checked_in: { eyebrow: 'Welcome', label: 'Checked in', lead: () => 'We hope you are enjoying your stay.' },
  checked_out: { eyebrow: 'Thank you', label: 'Completed', lead: () => 'Thank you for staying with us.' },
  cancelled: {
    eyebrow: 'Booking cancelled',
    label: 'Cancelled',
    lead: (_p, resortPhone) => `This booking has been cancelled. Please call us${resortPhone ? ` on ${resortPhone}` : ''} if you have any questions.`,
  },
  no_show: { eyebrow: 'Booking closed', label: 'Closed', lead: (_p, resortPhone) => `Please call us${resortPhone ? ` on ${resortPhone}` : ''} if you have any questions.` },
}

const displayPhone = (phone) => {
  const d = normalizeIndianPhone(phone || '')
  return d.length === 10 ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : null
}

function Row({ label, children, strong }) {
  return (
    <div className="flex flex-col gap-1 py-4 sm:flex-row sm:items-baseline sm:justify-between sm:gap-6">
      <dt className="eyebrow text-[0.6rem] text-mist">{label}</dt>
      <dd className={strong ? 'font-display text-3xl text-charcoal' : 'text-[0.95rem] text-charcoal sm:text-right'}>{children}</dd>
    </div>
  )
}

/** Centered message layout shared by the empty, loading, lookup and error states. */
function Panel({ eyebrow, title, children }) {
  return (
    <section className="mx-auto flex min-h-[75vh] max-w-xl flex-col items-center justify-center px-6 pt-28 pb-20 text-center">
      <p className="eyebrow text-gold-deep">{eyebrow}</p>
      <h1 className="mt-5 text-5xl font-light">{title}</h1>
      {children}
    </section>
  )
}

/** Asks for the phone number used, so a booking can be shown on another tab or device. */
function PhoneLookup({ reference, notFound, onSubmit }) {
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  return (
    <form
      className="mt-10 w-full max-w-sm text-left"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        const digits = normalizeIndianPhone(value)
        if (!/^[6-9]\d{9}$/.test(digits)) return setError('Enter the 10-digit mobile number used for this booking')
        onSubmit(digits)
      }}
    >
      <p className="mb-8 text-center text-stone">
        {notFound
          ? `We couldn’t find booking ${reference} with that mobile number. Please check it and try again.`
          : `To view booking ${reference}, enter the mobile number used when booking.`}
      </p>
      <Field id="lookup-phone" label="Mobile number" icon={Phone} error={error}>
        <span className="text-[0.95rem] text-stone">+91</span>
        <input
          id="lookup-phone"
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          value={value}
          onChange={(e) => {
            setError('')
            setValue(e.target.value)
          }}
          className={inputClass}
          placeholder="10-digit mobile"
        />
      </Field>
      <Button type="submit" variant="dark" icon={Search} iconPosition="start" className="mt-8 w-full">
        Show my booking
      </Button>
    </form>
  )
}

export default function BookingConfirmation() {
  const { contact } = useContact()
  const location = useLocation()
  const [params] = useSearchParams()
  const fresh = location.state?.booking ?? null // returned by create_booking just now
  const reference = (params.get('ref') || fresh?.reference || '').trim().toUpperCase()

  const [phone, setPhone] = useState(() => (reference ? recallBookingPhone(reference) : null))
  const [booking, setBooking] = useState(fresh?.reference === reference ? fresh : null)
  const [state, setState] = useState('loading') // loading | ready | need_phone | not_found | error
  const [attempt, setAttempt] = useState(0)

  // Always (re)load the live summary from the database — this is what makes a
  // refresh work, and it shows the current status once the resort confirms.
  useEffect(() => {
    if (!reference) return undefined
    if (!phone) {
      setState(booking ? 'ready' : 'need_phone')
      return undefined
    }
    let active = true
    if (!booking) setState('loading')
    getBookingSummary(reference, phone).then(
      (summary) => {
        if (!active) return
        if (summary) {
          setBooking(summary)
          setState('ready')
        } else {
          setBooking(null)
          setState('not_found')
        }
      },
      (err) => {
        if (!active) return
        console.error('[confirmation]', err)
        setState(booking ? 'ready' : 'error') // keep showing what we have if we have it
      },
    )
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reference, phone, attempt])

  if (!reference) {
    return (
      <Panel eyebrow="Reservations" title="No booking to show">
        <p className="mt-5 text-stone">Start a new reservation and your confirmation will appear here.</p>
        <Button to="/booking" variant="dark" className="mt-10" icon={ArrowRight}>
          Book a Stay
        </Button>
      </Panel>
    )
  }

  if (state === 'need_phone' || state === 'not_found') {
    return (
      <Panel eyebrow="Your booking" title="Find your booking">
        <PhoneLookup
          reference={reference}
          notFound={state === 'not_found'}
          onSubmit={(digits) => {
            rememberBookingPhone(reference, digits)
            setPhone(digits)
            setAttempt((a) => a + 1)
          }}
        />
      </Panel>
    )
  }

  if (!booking && state === 'error') {
    return (
      <Panel eyebrow="Your booking" title="We couldn’t load your booking">
        <p className="mt-5 text-stone">
          Please check your connection and try again. Your booking reference is <span className="text-charcoal">{reference}</span>.
        </p>
        <div className="mt-10 flex flex-col gap-3 sm:flex-row">
          <Button variant="dark" onClick={() => setAttempt((a) => a + 1)}>
            Try Again
          </Button>
          <Button href={contact.phoneHref ?? undefined} variant="outline" icon={Phone} iconPosition="start">
            Call the Resort
          </Button>
        </div>
      </Panel>
    )
  }

  if (!booking) {
    return (
      <Panel eyebrow="Your booking" title="Loading your booking…">
        <p className="mt-5 text-stone" role="status">
          One moment while we fetch booking {reference}.
        </p>
      </Panel>
    )
  }

  const copy = STATUS[booking.status] || STATUS.pending
  const firstName = (booking.guest_name || '').split(' ')[0]
  const phoneText = displayPhone(phone) || 'the number you gave us'
  const waText =
    `Hello Yerukola’s Resort, I have requested a booking.\n\n` +
    `Reference: ${booking.reference}\nName: ${booking.guest_name}\nRoom: ${booking.room_type_name}\n` +
    `Check-in: ${formatDate(booking.check_in)}\nCheck-out: ${formatDate(booking.check_out)}\n` +
    `Guests: ${booking.guests}\nEstimated amount: ${formatPrice(booking.estimated_total, booking.currency) ?? 'on request'}\n` +
    `Payment: Direct cash at resort`

  return (
    <div className="bg-cream pt-28 pb-24 sm:pt-36 lg:pb-32">
      <section className="mx-auto max-w-3xl px-6 sm:px-10">
        <div className="flex flex-col items-center text-center">
          <span className="flex h-20 w-20 animate-fade-in items-center justify-center rounded-full border border-gold text-gold-deep">
            <Check size={30} strokeWidth={1.2} />
          </span>
          <p className="eyebrow mt-9 animate-fade-up text-gold-deep" style={{ animationDelay: '120ms' }}>
            {copy.eyebrow}
          </p>
          <h1 className="mt-5 animate-fade-up text-5xl leading-[1.05] font-light sm:text-6xl" style={{ animationDelay: '220ms' }}>
            Thank you, {firstName}
          </h1>
          <p className="mt-6 max-w-lg animate-fade-up text-[0.98rem] leading-relaxed text-stone" style={{ animationDelay: '320ms' }}>
            {copy.lead(phoneText, contact.phone)}
          </p>
        </div>

        <div className="mt-14 animate-fade-up bg-paper ring-1 ring-charcoal/8" style={{ animationDelay: '420ms' }}>
          <div className="flex flex-col items-center gap-2 border-b border-charcoal/10 px-6 py-8 text-center sm:px-10">
            <p className="eyebrow text-[0.6rem] text-mist">Booking reference</p>
            <p className="font-display text-[1.75rem] tracking-[0.06em] whitespace-nowrap text-charcoal sm:text-[2.6rem]">{booking.reference}</p>
            <p className="text-xs text-stone">Please keep this for check-in</p>
          </div>
          <dl className="divide-y divide-charcoal/8 px-6 sm:px-10">
            <Row label="Status">{copy.label}</Row>
            <Row label="Guest name">{booking.guest_name}</Row>
            <Row label="Room">{booking.room_type_name}</Row>
            <Row label="Check-in">{formatDate(booking.check_in, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</Row>
            <Row label="Check-out">{formatDate(booking.check_out, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</Row>
            <Row label="Guests">{pluralize(booking.guests, 'guest')}</Row>
            <Row label="Nights">{booking.nights}</Row>
            <Row label="Estimated amount" strong>
              {formatPrice(booking.estimated_total, booking.currency) ?? 'On request'}
            </Row>
          </dl>
          <div className="flex items-center gap-4 bg-charcoal px-6 py-5 text-ivory sm:px-10">
            <Banknote size={22} strokeWidth={1.3} className="shrink-0 text-gold-soft" />
            <p className="eyebrow text-[0.64rem]">Payment method: Direct cash at resort</p>
          </div>
        </div>

        <div className="mt-10 grid gap-3 sm:grid-cols-2">
          <Button href={whatsappLink(waText, contact.whatsappNumber) ?? undefined} variant="primary" size="lg" icon={MessageCircle} iconPosition="start" className="w-full">
            Share on WhatsApp
          </Button>
          <Button href={contact.phoneHref ?? undefined} variant="outline" size="lg" icon={Phone} iconPosition="start" className="w-full">
            Call the Resort
          </Button>
        </div>
        <div className="mt-10 text-center">
          <Button to="/" variant="link" icon={ArrowRight}>
            Back to Home
          </Button>
        </div>
      </section>
    </div>
  )
}
