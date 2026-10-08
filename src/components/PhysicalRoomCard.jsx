import { Link } from 'react-router-dom'
import { ArrowRight, Users } from 'lucide-react'
import Reveal from './ui/Reveal'
import { pluralize } from '../lib/format'

/** Public status of a physical room — never occupancy or bookings. */
export function RoomStatus({ status, tone = 'light', className = '' }) {
  const maintenance = status === 'maintenance'
  const dark = tone === 'dark'
  return (
    <span
      className={`inline-flex items-center gap-2 text-[0.62rem] font-semibold tracking-[0.18em] uppercase ${
        maintenance ? (dark ? 'text-ivory/70' : 'text-stone') : dark ? 'text-gold-soft' : 'text-gold-deep'
      } ${className}`}
      data-testid="physical-status"
    >
      <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${maintenance ? 'bg-mist' : 'bg-sage'}`} />
      {maintenance ? 'Under maintenance' : 'In service'}
    </span>
  )
}

export const physicalRoomPath = (slug) => `/rooms/physical/${slug}`

/**
 * One of the resort's physical rooms (Room 1–7). `compact` for the home page strip.
 * Booking stays per room type — the card links to the room's own page.
 */
export default function PhysicalRoomCard({ room, compact = false, delay = 0 }) {
  const href = physicalRoomPath(room.slug)
  const image = room.images[0]
  return (
    <Reveal as="article" delay={delay} className="group flex h-full flex-col" data-testid="physical-room-card" data-room={room.name}>
      <Link to={href} className="relative block overflow-hidden bg-sand" aria-label={`View ${room.name}`}>
        <img
          src={image.src}
          alt={image.alt}
          loading="lazy"
          className={`aspect-[4/3] w-full object-cover transition-transform duration-[1200ms] ease-[var(--ease-luxe)] group-hover:scale-[1.04] ${
            room.status === 'maintenance' ? 'grayscale-[60%]' : ''
          }`}
          data-testid="physical-room-image"
        />
        {room.status === 'maintenance' && (
          <span className="absolute top-4 left-4 bg-ivory/90 px-3 py-1.5 text-[0.6rem] font-semibold tracking-[0.18em] text-charcoal uppercase">
            Under maintenance
          </span>
        )}
      </Link>
      <div className={`flex flex-1 flex-col ${compact ? 'pt-4' : 'pt-6'}`}>
        <p className="eyebrow text-[0.6rem] text-gold-deep">{room.room_type.name}</p>
        <h3 className={`mt-2 leading-tight font-light ${compact ? 'text-2xl' : 'text-[2rem]'}`}>
          <Link to={href} className="transition-colors hover:text-gold-deep">
            {room.name}
          </Link>
        </h3>
        {!compact && room.description && <p className="mt-3 text-[0.92rem] leading-relaxed text-stone">{room.description}</p>}
        <div className={`flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-stone ${compact ? 'mt-2' : 'mt-5'}`}>
          <span className="flex items-center gap-1.5">
            <Users aria-hidden size={14} strokeWidth={1.5} /> Up to {pluralize(room.max_guests, 'guest')}
          </span>
          {!compact && <RoomStatus status={room.status} />}
        </div>
        {!compact && (
          <Link
            to={href}
            className="mt-6 inline-flex items-center gap-2 self-start text-[0.7rem] font-semibold tracking-[0.24em] text-charcoal uppercase underline-offset-[6px] hover:underline"
          >
            View details <ArrowRight aria-hidden size={15} strokeWidth={1.5} />
          </Link>
        )}
      </div>
    </Reveal>
  )
}
