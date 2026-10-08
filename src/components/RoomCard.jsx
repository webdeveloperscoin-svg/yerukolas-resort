import { Link } from 'react-router-dom'
import { Users, ArrowRight } from 'lucide-react'
import Button from './ui/Button'
import Price from './ui/Price'
import Placeholder from './ui/Placeholder'
import Reveal from './ui/Reveal'
import { bookingUrl } from '../lib/booking'
import { pluralize } from '../lib/format'

/**
 * Room card. layout="stacked" for grids, layout="row" for the editorial
 * rooms list (set `reverse` to alternate image side).
 */
export default function RoomCard({ room, layout = 'stacked', reverse = false, delay = 0, index }) {
  const image = room.images?.[0]
  const detailsHref = `/rooms/${room.slug}`
  const row = layout === 'row'

  const media = (
    <Link to={detailsHref} className="group/img relative block overflow-hidden bg-sand" aria-label={`View ${room.name}`}>
      <img
        src={image?.src}
        alt={image?.alt || room.name}
        loading="lazy"
        className={`w-full object-cover transition-transform duration-[1200ms] ease-[var(--ease-luxe)] group-hover/img:scale-[1.04] ${
          row ? 'aspect-[4/3] lg:aspect-[16/11]' : 'aspect-[4/3]'
        }`}
      />
      {index != null && (
        <span className="absolute top-5 left-5 font-display text-sm tracking-[0.2em] text-ivory/90">
          {String(index + 1).padStart(2, '0')}
        </span>
      )}
    </Link>
  )

  const body = (
    <div className={row ? 'flex flex-col justify-center lg:px-6' : 'flex flex-1 flex-col pt-7'}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="eyebrow text-gold-deep">{room.category}</p>
        <span aria-hidden className="h-3 w-px bg-charcoal/15" />
        <p className="flex items-center gap-1.5 text-xs text-stone">
          <Users size={14} strokeWidth={1.5} /> Up to {pluralize(room.max_guests, 'guest')}
        </p>
        {room.is_placeholder && <Placeholder />}
        {room.bookable === false && (
          <span className="rounded-full bg-gold/15 px-2.5 py-1 text-[0.62rem] font-semibold tracking-[0.14em] text-gold-deep uppercase" data-testid="coming-soon-badge">
            Coming soon
          </span>
        )}
      </div>
      <h3 className={`mt-4 leading-[1.05] font-light ${row ? 'text-4xl sm:text-5xl' : 'text-[2.1rem]'}`}>
        <Link to={detailsHref} className="transition-colors hover:text-gold-deep">
          {room.name}
        </Link>
      </h3>
      <p className={`mt-4 text-[0.95rem] leading-relaxed text-stone ${row ? 'max-w-md' : ''}`}>{room.short_description}</p>

      {room.amenities?.length > 0 && (
        <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-[0.78rem] text-ink/80" aria-label="Key amenities">
          {room.amenities.slice(0, 4).map((a) => (
            <li key={a} className="flex items-center gap-2">
              <span aria-hidden className="h-1 w-1 rotate-45 bg-gold" />
              {a}
            </li>
          ))}
        </ul>
      )}

      <div className={`mt-7 border-t border-charcoal/10 pt-6 ${row ? '' : 'mt-auto'}`}>
        <Price amount={room.price_per_night} currency={room.currency} />
        <div className="mt-6 flex flex-wrap items-center gap-x-7 gap-y-4">
          {room.bookable !== false && (
            <Button to={bookingUrl({ room: room.slug })} variant={row ? 'dark' : 'outline'} size="sm">
              Book Now
            </Button>
          )}
          <Button to={detailsHref} variant="link" icon={ArrowRight}>
            View Room
          </Button>
        </div>
      </div>
    </div>
  )

  if (row) {
    return (
      <Reveal as="article" delay={delay} className="grid items-center gap-10 lg:grid-cols-12 lg:gap-16">
        <div className={`lg:col-span-7 ${reverse ? 'lg:order-2' : ''}`}>{media}</div>
        <div className={`lg:col-span-5 ${reverse ? 'lg:order-1' : ''}`}>{body}</div>
      </Reveal>
    )
  }

  return (
    <Reveal as="article" delay={delay} className="flex h-full flex-col">
      {media}
      {body}
    </Reveal>
  )
}
