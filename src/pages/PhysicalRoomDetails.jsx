import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Check, Expand, MessageCircle, Users } from 'lucide-react'
import Button from '../components/ui/Button'
import Price from '../components/ui/Price'
import Reveal from '../components/ui/Reveal'
import PhysicalRoomCard, { RoomStatus } from '../components/PhysicalRoomCard'
import { Lightbox } from '../components/Gallery'
import { useContact, usePhysicalRoom, usePhysicalRooms } from '../hooks/useResortData'
import { bookingUrl } from '../lib/booking'
import { pluralize } from '../lib/format'
import { whatsappLink } from '../config/site'
import NotFound from './NotFound'
import { useSeo } from '../lib/seo'

/* /rooms/physical/:slug — one physical room. Shows only what is safe to publish:
   its photos, room type, capacity, amenities and whether it is in service.
   Nothing about who is staying or when. */

function Photos({ room }) {
  const [open, setOpen] = useState(null)
  const images = room.images.map((img, i) => ({ id: `${room.slug}-${i}`, caption: img.alt, ...img }))
  const [main, ...rest] = images
  return (
    <>
      <div className="grid gap-2 sm:gap-3 md:h-[min(64vh,580px)] md:grid-cols-4 md:grid-rows-2">
        <button
          type="button"
          onClick={() => setOpen(0)}
          className="group relative overflow-hidden bg-sand md:col-span-3 md:row-span-2"
          aria-label="Open room photos"
        >
          <img src={main.src} alt={main.alt} className="aspect-[4/3] h-full w-full animate-fade-in object-cover transition-transform duration-[1400ms] group-hover:scale-[1.03] md:aspect-auto" data-testid="physical-room-hero" />
          <span className="absolute right-4 bottom-4 inline-flex items-center gap-2 bg-ivory/90 px-4 py-2.5 text-[0.62rem] font-semibold tracking-[0.2em] text-charcoal uppercase">
            <Expand size={14} strokeWidth={1.5} /> {pluralize(images.length, 'Photo')}
          </span>
        </button>
        <div className="grid grid-cols-3 gap-2 sm:gap-3 md:col-span-1 md:row-span-2 md:grid-cols-1 md:grid-rows-3">
          {rest.slice(0, 3).map((img, i) => (
            <button key={img.id} type="button" onClick={() => setOpen(i + 1)} className="group overflow-hidden bg-sand" aria-label={`Open photo: ${img.alt}`}>
              <img src={img.src} alt={img.alt} loading="lazy" className="aspect-[4/3] h-full w-full object-cover transition-transform duration-[1400ms] group-hover:scale-[1.05] md:aspect-auto" />
            </button>
          ))}
        </div>
      </div>
      {open !== null && <Lightbox images={images} index={open} onChange={setOpen} onClose={() => setOpen(null)} />}
    </>
  )
}

export default function PhysicalRoomDetails() {
  const { slug } = useParams()
  const { room, loading, error } = usePhysicalRoom(slug)
  const { rooms } = usePhysicalRooms()
  const { contact } = useContact()
  useSeo(
    room
      ? {
          title: `${room.name} · ${room.room_type.name}`,
          description: room.description || `${room.name} (${room.room_type.name}) at Yerukola’s Resort, Paralakhemundi, Odisha.`,
          path: `/rooms/physical/${room.slug}`,
          image: /^https?:/.test(room.images?.[0]?.src || '') && !room.images[0].src.includes('token=') ? room.images[0].src : undefined,
        }
      : null,
  )

  if (loading) return <div className="min-h-[70vh] pt-40 text-center text-stone" role="status">Loading…</div>
  if (error) return <div className="min-h-[70vh] px-6 pt-40 text-center text-danger">We couldn’t load this room right now. Please call us.</div>
  if (!room) return <NotFound />

  const t = room.room_type
  const canBook = t.bookable && room.status !== 'maintenance'
  const others = rooms.filter((r) => r.slug !== room.slug).slice(0, 3)
  const wa = whatsappLink(`Hello, I’d like to ask about ${room.name} (${t.name}).`, contact.whatsappNumber)

  return (
    <>
      <section className="mx-auto max-w-7xl px-4 pt-28 pb-24 sm:px-10 sm:pt-32 lg:pb-32">
        <Link to="/rooms/physical" className="inline-flex items-center gap-2 text-xs tracking-[0.2em] text-stone uppercase hover:text-charcoal">
          <ArrowLeft aria-hidden size={14} /> All rooms
        </Link>

        <div className="mt-8">
          <Photos room={room} />
        </div>

        <div className="mt-14 grid gap-14 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <Reveal>
              <p className="eyebrow text-gold-deep">
                <Link to={`/rooms/${t.slug}`} className="hover:underline" data-testid="physical-room-type">
                  {t.name}
                </Link>
              </p>
              <h1 className="mt-4 text-5xl leading-[1.02] font-light sm:text-6xl" data-testid="physical-room-name">
                {room.name}
              </h1>
              <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3 text-sm text-stone">
                <span className="flex items-center gap-2">
                  <Users aria-hidden size={15} strokeWidth={1.5} /> Up to {pluralize(room.max_guests, 'guest')}
                </span>
                <RoomStatus status={room.status} />
              </div>
            </Reveal>

            <Reveal delay={80} className="mt-10 space-y-5 text-[0.98rem] leading-relaxed text-stone">
              {room.own_description && <p className="text-lg text-ink">{room.own_description}</p>}
              {(t.description.length ? t.description : [t.short_description]).filter(Boolean).map((p) => (
                <p key={p}>{p}</p>
              ))}
            </Reveal>

            {room.amenities.length > 0 && (
              <Reveal delay={120} className="mt-12">
                <p className="eyebrow text-[0.62rem] text-charcoal">In this room</p>
                <ul className="mt-5 grid gap-x-8 gap-y-3 sm:grid-cols-2" data-testid="physical-room-amenities">
                  {room.amenities.map((a) => (
                    <li key={a} className="flex items-center gap-3 border-b border-charcoal/8 pb-3 text-sm text-ink">
                      <Check aria-hidden size={15} strokeWidth={1.5} className="text-gold-deep" /> {a}
                    </li>
                  ))}
                </ul>
              </Reveal>
            )}
          </div>

          <aside className="lg:col-span-4 lg:col-start-9">
            <Reveal className="border-t border-charcoal/10 pt-8">
              <p className="eyebrow text-[0.6rem] text-mist">{t.name} rate</p>
              <Price amount={room.price_per_night} currency={room.currency} className="mt-3" />
              <p className="mt-6 text-sm leading-relaxed text-stone" data-testid="physical-room-availability">
                {room.status === 'maintenance'
                  ? `${room.name} is closed for maintenance at the moment. ${t.bookable ? `Other ${t.name} rooms can still be booked.` : ''}`
                  : t.bookable
                    ? `Book a ${t.name} for your dates — you can ask for ${room.name} in your request and we’ll confirm the room.`
                    : `${t.name} isn’t open for online booking yet. Call or message us to ask about it.`}
              </p>
              <div className="mt-8 flex flex-col gap-3">
                {t.bookable && (
                  <Button to={bookingUrl({ room: t.slug })} variant={canBook ? 'dark' : 'outline'} icon={ArrowRight} data-testid="physical-room-book">
                    Check {t.name} dates
                  </Button>
                )}
                {wa && (
                  <Button href={wa} target="_blank" rel="noreferrer" variant="outline" icon={MessageCircle} iconPosition="start">
                    Ask on WhatsApp
                  </Button>
                )}
              </div>
              <p className="mt-6 text-xs text-mist">Payment: direct cash at the resort.</p>
            </Reveal>
          </aside>
        </div>
      </section>

      {others.length > 0 && (
        <section className="bg-cream">
          <div className="mx-auto max-w-7xl px-6 py-20 sm:px-10">
            <p className="eyebrow text-gold-deep">More rooms</p>
            <div className="mt-10 grid gap-x-8 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
              {others.map((r, i) => (
                <PhysicalRoomCard key={r.slug} room={r} compact delay={i * 80} />
              ))}
            </div>
          </div>
        </section>
      )}
    </>
  )
}
