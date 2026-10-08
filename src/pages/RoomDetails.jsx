import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Users, CalendarDays, Check, Banknote, Expand, MessageCircle, Phone } from 'lucide-react'
import Button from '../components/ui/Button'
import Price from '../components/ui/Price'
import Field, { inputClass } from '../components/ui/Field'
import Reveal from '../components/ui/Reveal'
import Placeholder from '../components/ui/Placeholder'
import RoomCard from '../components/RoomCard'
import { Lightbox } from '../components/Gallery'
import { useContact, useRoom, useRooms } from '../hooks/useResortData'
import { addDaysISO, nightsBetween, todayISO } from '../lib/dates'
import { adjustCheckOut, bookingUrl, estimateTotal } from '../lib/booking'
import { formatPrice, pluralize } from '../lib/format'
import { site, whatsappLink } from '../config/site'
import NotFound from './NotFound'
import { useSeo } from '../lib/seo'

function RoomGallery({ room }) {
  const [open, setOpen] = useState(null)
  const images = room.images.map((img, i) => ({ id: `${room.id}-${i}`, caption: img.alt, ...img }))
  const [main, ...rest] = images
  return (
    <>
      <div className="grid gap-2 sm:gap-3 md:grid-cols-4 md:grid-rows-2 md:h-[min(68vh,620px)]">
        <button
          type="button"
          onClick={() => setOpen(0)}
          className="group relative overflow-hidden bg-sand md:col-span-3 md:row-span-2"
          aria-label="Open room gallery"
        >
          <img src={main.src} alt={main.alt} className="aspect-[4/3] h-full w-full animate-fade-in object-cover transition-transform duration-[1400ms] group-hover:scale-[1.03] md:aspect-auto" />
          <span className="absolute right-4 bottom-4 inline-flex items-center gap-2 bg-ivory/90 px-4 py-2.5 text-[0.62rem] font-semibold tracking-[0.2em] text-charcoal uppercase">
            <Expand size={14} strokeWidth={1.5} /> {images.length} Photos
          </span>
        </button>
        <div className="grid grid-cols-3 gap-2 sm:gap-3 md:col-span-1 md:row-span-2 md:grid-cols-1 md:grid-rows-3">
          {rest.slice(0, 3).map((img, i) => (
            <button
              key={img.id}
              type="button"
              onClick={() => setOpen(i + 1)}
              className="group overflow-hidden bg-sand"
              aria-label={`Open photo: ${img.alt}`}
            >
              <img src={img.src} alt={img.alt} loading="lazy" className="aspect-[4/3] h-full w-full object-cover transition-transform duration-[1400ms] group-hover:scale-[1.05] md:aspect-auto" />
            </button>
          ))}
        </div>
      </div>
      {open !== null && <Lightbox images={images} index={open} onChange={setOpen} onClose={() => setOpen(null)} />}
    </>
  )
}

function BookingPanel({ room }) {
  const navigate = useNavigate()
  const today = todayISO()
  const [stay, setStay] = useState({ checkIn: '', checkOut: '', guests: String(Math.min(2, room.max_guests)) })
  const [error, setError] = useState('')
  const nights = nightsBetween(stay.checkIn, stay.checkOut)
  const total = estimateTotal(room.price_per_night, nights)

  const submit = (e) => {
    e.preventDefault()
    if (!stay.checkIn || !stay.checkOut) return setError('Choose your check-in and check-out dates to continue.')
    navigate(bookingUrl({ ...stay, room: room.slug }))
  }

  return (
    <form onSubmit={submit} noValidate className="bg-paper p-7 ring-1 ring-charcoal/8 sm:p-9" aria-label={`Book ${room.name}`}>
      <Price amount={room.price_per_night} currency={room.currency} size="lg" />
      <p className="mt-1 text-xs text-mist">Indicative rate · confirmed when you book</p>

      <div className="mt-8 grid grid-cols-2 gap-6">
        <Field id="rd-checkin" label="Check-in" icon={CalendarDays}>
          <input
            id="rd-checkin"
            type="date"
            min={today}
            value={stay.checkIn}
            onChange={(e) => {
              setError('')
              setStay((s) => ({ ...s, checkIn: e.target.value, checkOut: adjustCheckOut(e.target.value, s.checkOut) }))
            }}
            className={inputClass}
          />
        </Field>
        <Field id="rd-checkout" label="Check-out" icon={CalendarDays}>
          <input
            id="rd-checkout"
            type="date"
            min={stay.checkIn ? addDaysISO(stay.checkIn, 1) : addDaysISO(today, 1)}
            value={stay.checkOut}
            onChange={(e) => {
              setError('')
              setStay((s) => ({ ...s, checkOut: e.target.value }))
            }}
            className={inputClass}
          />
        </Field>
        <Field id="rd-guests" label="Guests" icon={Users} className="col-span-2">
          <select
            id="rd-guests"
            value={stay.guests}
            onChange={(e) => setStay((s) => ({ ...s, guests: e.target.value }))}
            className={`${inputClass} cursor-pointer`}
          >
            {Array.from({ length: room.max_guests }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {pluralize(n, 'Guest')}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <div className="mt-8 space-y-3 border-t border-charcoal/10 pt-6 text-sm" aria-live="polite">
        <div className="flex justify-between text-stone">
          <span>
            {formatPrice(room.price_per_night, room.currency) ?? '—'} × {nights > 0 ? pluralize(nights, 'night') : '— nights'}
          </span>
          <span>{total != null ? formatPrice(total, room.currency) : '—'}</span>
        </div>
        <div className="flex items-baseline justify-between">
          <span className="eyebrow text-[0.62rem] text-charcoal">Estimated total</span>
          <span className="font-display text-2xl text-charcoal">{total != null ? formatPrice(total, room.currency) : '—'}</span>
        </div>
      </div>

      {error && (
        <p role="alert" className="mt-4 text-sm text-danger">
          {error}
        </p>
      )}

      <Button type="submit" variant="dark" size="lg" icon={ArrowRight} className="mt-7 w-full">
        Book Now
      </Button>
      <p className="mt-5 flex items-center justify-center gap-2 text-xs text-stone">
        <Banknote size={15} strokeWidth={1.4} className="text-gold-deep" /> Payment: {site.payment.label}
      </p>
    </form>
  )
}

/** Shown instead of the booking form while no physical room is assigned to this room type. */
function ComingSoonPanel({ room, contact }) {
  const wa = whatsappLink(`Hello, I would like to know when the ${room.name} will be available.`, contact.whatsappNumber)
  return (
    <div className="bg-paper p-7 ring-1 ring-charcoal/8 sm:p-9" data-testid="coming-soon">
      <Price amount={room.price_per_night} currency={room.currency} size="lg" />
      <p className="eyebrow mt-6 text-gold-deep">Coming soon</p>
      <p className="mt-3 text-sm leading-relaxed text-stone">This room isn’t open for online booking yet. Get in touch and we’ll let you know when it is.</p>
      <div className="mt-7 grid gap-3">
        {wa && (
          <Button href={wa} variant="dark" size="lg" icon={MessageCircle} iconPosition="start" className="w-full">
            Ask on WhatsApp
          </Button>
        )}
        {contact.phoneHref && (
          <Button href={contact.phoneHref} variant="outline" size="lg" icon={Phone} iconPosition="start" className="w-full">
            Call {contact.phone}
          </Button>
        )}
      </div>
    </div>
  )
}

export default function RoomDetails() {
  const { contact } = useContact()
  const { slug } = useParams()
  const { room, loading, error } = useRoom(slug)
  const { rooms } = useRooms()
  useSeo(
    room
      ? {
          title: room.name,
          description: room.short_description || `${room.name} at Yerukola’s Resort, Paralakhemundi — sleeps up to ${room.max_guests}. Book direct and pay in cash at the resort.`,
          path: `/rooms/${room.slug}`,
          image: room.images?.[0]?.src,
        }
      : null,
  )
  if (loading) return <div className="min-h-[60vh]" />
  if (error) {
    return (
      <NotFound
        eyebrow="Connection problem"
        title="We couldn’t load this room"
        message={`Please check your connection and try again, or call us${contact.phone ? ` on ${contact.phone}` : ''} to book.`}
      />
    )
  }
  if (!room) return <NotFound />
  const others = rooms.filter((r) => r.id !== room.id).slice(0, 2)

  return (
    <>
      <div className="mx-auto max-w-7xl px-4 pt-24 sm:px-10 sm:pt-28">
        <Link
          to="/rooms"
          className="eyebrow inline-flex items-center gap-2 py-4 text-[0.62rem] text-stone transition-colors hover:text-charcoal"
        >
          <ArrowLeft size={14} strokeWidth={1.5} /> All Rooms
        </Link>
        <RoomGallery room={room} />
      </div>

      <section className="mx-auto max-w-7xl px-6 pt-14 pb-24 sm:px-10 lg:pt-20 lg:pb-32">
        <div className="grid gap-14 lg:grid-cols-12 lg:gap-16">
          <div className="lg:col-span-7">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <p className="eyebrow text-gold-deep">{room.category}</p>
              <span aria-hidden className="h-3 w-px bg-charcoal/15" />
              <p className="flex items-center gap-1.5 text-sm text-stone">
                <Users size={15} strokeWidth={1.5} /> Up to {pluralize(room.max_guests, 'guest')}
              </p>
              {room.is_placeholder && <Placeholder label="Placeholder room data" />}
            </div>
            <h1 className="mt-5 animate-fade-up text-5xl leading-[1.02] font-light sm:text-6xl lg:text-7xl">{room.name}</h1>
            <p className="mt-6 max-w-xl font-display text-2xl leading-snug font-light text-ink/80 italic">{room.short_description}</p>

            <div className="mt-10 space-y-5 text-[0.98rem] leading-[1.85] text-stone">
              {room.description.map((p) => (
                <p key={p.slice(0, 24)}>{p}</p>
              ))}
            </div>

            <dl className="mt-12 grid grid-cols-2 border-y border-charcoal/10 sm:grid-cols-3">
              <div className="py-6 pr-4">
                <dt className="eyebrow text-[0.58rem] text-mist">Capacity</dt>
                <dd className="mt-2 font-display text-2xl text-charcoal">{pluralize(room.max_guests, 'guest')}</dd>
              </div>
              <div className="border-l border-charcoal/10 py-6 pl-5">
                <dt className="eyebrow text-[0.58rem] text-mist">Per night</dt>
                <dd className="mt-2 font-display text-2xl text-charcoal">{formatPrice(room.price_per_night, room.currency) ?? 'On request'}</dd>
              </div>
              <div className="col-span-2 border-t border-charcoal/10 py-6 sm:col-span-1 sm:border-t-0 sm:border-l sm:pl-5">
                <dt className="eyebrow text-[0.58rem] text-mist">Payment</dt>
                <dd className="mt-2 font-display text-2xl text-charcoal">Cash at resort</dd>
              </div>
            </dl>

            <div className="mt-12">
              <h2 className="eyebrow font-sans text-charcoal">Room amenities</h2>
              <ul className="mt-6 grid gap-x-8 gap-y-4 sm:grid-cols-2">
                {room.amenities.map((a) => (
                  <li key={a} className="flex items-center gap-4 border-b border-charcoal/8 pb-4 text-[0.95rem] text-ink">
                    <Check size={16} strokeWidth={1.5} className="shrink-0 text-gold-deep" />
                    {a}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <aside className="lg:col-span-5">
            <div className="lg:sticky lg:top-28">
              {room.bookable === false ? <ComingSoonPanel room={room} contact={contact} /> : <BookingPanel room={room} />}
            </div>
          </aside>
        </div>
      </section>

      {others.length > 0 && (
        <section className="bg-cream">
          <div className="mx-auto max-w-7xl px-6 py-24 sm:px-10">
            <Reveal>
              <p className="eyebrow text-gold-deep">You may also like</p>
              <h2 className="mt-4 text-4xl font-light sm:text-5xl">Other rooms</h2>
            </Reveal>
            <div className="mt-14 grid gap-x-8 gap-y-16 md:grid-cols-2">
              {others.map((r, i) => (
                <RoomCard key={r.id} room={r} delay={i * 90} />
              ))}
            </div>
          </div>
        </section>
      )}
    </>
  )
}
