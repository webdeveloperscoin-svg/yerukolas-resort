import { ArrowRight, MapPin } from 'lucide-react'
import Button from '../components/ui/Button'
import SectionHeading from '../components/ui/SectionHeading'
import Reveal from '../components/ui/Reveal'
import Placeholder from '../components/ui/Placeholder'
import BookingBar from '../components/BookingBar'
import RoomCard from '../components/RoomCard'
import AmenityItem from '../components/AmenityItem'
import Gallery from '../components/Gallery'
import ReserveBand from '../components/ReserveBand'
import { useAmenities, useGallery, usePhysicalRooms, useRooms, useSiteContent } from '../hooks/useResortData'
import PhysicalRoomCard from '../components/PhysicalRoomCard'
import { paragraphs } from '../data/content'

/* Every text block on this page comes from Admin → Content (site_sections);
   a section switched off there is not rendered. */

// Readability shade over the hero photo, by the "overlay strength" chosen in the admin
const OVERLAY = {
  soft: 'from-charcoal/40 via-charcoal/15 to-charcoal/55 md:via-charcoal/5 md:to-charcoal/40',
  medium: 'from-charcoal/55 via-charcoal/30 to-charcoal/75 md:via-charcoal/10 md:to-charcoal/55',
  strong: 'from-charcoal/70 via-charcoal/50 to-charcoal/85 md:via-charcoal/40 md:to-charcoal/75',
}

function Hero({ hero, loading }) {
  return (
    <section className="relative isolate h-[100svh] min-h-[620px] overflow-hidden bg-charcoal" data-testid="hero">
      {!loading && (
        <img
          src={hero?.image_src || '/images/hero.webp'}
          alt={hero?.image_alt || ''}
          fetchPriority="high"
          className="absolute inset-0 -z-10 h-full w-full animate-hero-settle object-cover object-[50%_60%] md:object-[50%_55%]"
          data-testid="hero-image"
        />
      )}
      {/* Readability treatment: soft top and bottom shade only */}
      <div aria-hidden className={`absolute inset-0 -z-10 bg-linear-to-b ${OVERLAY[hero?.overlay] ?? OVERLAY.medium}`} />
      <div
        aria-hidden
        className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_48%_42%_at_50%_44%,rgba(29,28,26,0.5),transparent_75%)] max-md:hidden"
      />

      {hero && (
        <div className="mx-auto flex h-full max-w-7xl flex-col items-center justify-center px-6 pb-10 text-center text-ivory lg:pb-52">
          {hero.eyebrow && (
            <p className="eyebrow flex animate-fade-up items-center gap-4 text-ivory/90" style={{ animationDelay: '150ms' }} data-testid="hero-eyebrow">
              <span aria-hidden className="h-px w-10 bg-gold-soft/80" />
              {hero.eyebrow}
              <span aria-hidden className="h-px w-10 bg-gold-soft/80" />
            </p>
          )}
          <h1 className="mt-6 animate-fade-up text-ivory" style={{ animationDelay: '280ms' }} data-testid="hero-heading">
            <span className="block font-display text-[3.6rem] leading-[0.9] font-light tracking-[0.01em] sm:text-[6rem] lg:text-[8rem] [text-shadow:0_2px_30px_rgba(0,0,0,0.25)]">
              {hero.heading}
            </span>
            {hero.heading_accent && (
              <span className="mt-4 block pl-[0.6em] font-sans text-[0.8rem] font-medium tracking-[0.6em] text-gold-soft uppercase sm:text-sm sm:tracking-[0.75em]">
                {hero.heading_accent}
              </span>
            )}
          </h1>
          {hero.subtitle && (
            <p
              className="mt-8 max-w-md animate-fade-up text-[0.98rem] leading-relaxed text-ivory/90 [text-shadow:0_1px_14px_rgba(0,0,0,0.45)] sm:max-w-xl sm:text-lg"
              style={{ animationDelay: '420ms' }}
              data-testid="hero-subtitle"
            >
              {hero.subtitle}
            </p>
          )}
          <div
            className="mt-10 flex w-full max-w-xs animate-fade-up flex-col gap-3 sm:w-auto sm:max-w-none sm:flex-row sm:gap-4"
            style={{ animationDelay: '560ms' }}
          >
            {hero.primary_button_text && (
              <Button to="/booking" variant="primary" size="lg">
                {hero.primary_button_text}
              </Button>
            )}
            {hero.secondary_button_text && (
              <Button to="/rooms" variant="light" size="lg">
                {hero.secondary_button_text}
              </Button>
            )}
          </div>
        </div>
      )}

      <p
        className="absolute bottom-6 left-1/2 flex -translate-x-1/2 animate-fade-in items-center gap-2 text-[0.65rem] font-medium tracking-[0.28em] whitespace-nowrap text-ivory/70 uppercase lg:hidden"
        style={{ animationDelay: '900ms' }}
      >
        <MapPin size={13} strokeWidth={1.5} /> Paralakhemundi · Odisha
      </p>
    </section>
  )
}

function Intro({ about }) {
  const facts = [
    { label: 'Setting', value: 'Hill views' },
    { label: 'Leisure', value: 'Two pools' },
    { label: 'Stay', value: 'Garden cottages' },
  ]
  return (
    <section className="mx-auto max-w-7xl px-6 py-24 sm:px-10 lg:py-36" data-testid="home-about">
      <div className="grid items-center gap-16 lg:grid-cols-12 lg:gap-12">
        <div className="relative lg:col-span-6">
          <Reveal className="overflow-hidden bg-sand">
            <img
              src={about.image_src || '/images/cottages.webp'}
              alt={about.image_alt || ''}
              loading="lazy"
              className="aspect-[4/3] w-full object-cover object-[40%_50%] lg:aspect-[5/4]"
              data-testid="about-image"
            />
          </Reveal>
          <Reveal
            delay={150}
            className="absolute -right-2 -bottom-10 hidden w-[44%] border-[10px] border-ivory bg-sand sm:block lg:-right-12"
          >
            <img src="/images/pool.webp" alt="Swimming pool in the lawn" loading="lazy" className="aspect-[4/3] w-full object-cover" />
          </Reveal>
        </div>

        <div className="lg:col-span-5 lg:col-start-8">
          <SectionHeading eyebrow="The Resort" title={about.title} />
          <Reveal delay={100} className="mt-8 space-y-5 text-[0.98rem] leading-[1.8] text-stone" data-testid="about-short">
            {paragraphs(about.short_description).map((p) => (
              <p key={p}>{p}</p>
            ))}
            {about.is_placeholder && <Placeholder label="Placeholder copy" />}
          </Reveal>
          <Reveal delay={180} className="mt-10 grid grid-cols-3 border-y border-charcoal/10">
            {facts.map((f, i) => (
              <div key={f.label} className={`py-6 ${i > 0 ? 'border-l border-charcoal/10 pl-4 sm:pl-6' : ''}`}>
                <p className="eyebrow text-[0.58rem] text-mist">{f.label}</p>
                <p className="mt-2 font-display text-xl leading-tight text-charcoal sm:text-2xl">{f.value}</p>
              </div>
            ))}
          </Reveal>
          {about.button_text && (
            <Reveal delay={240} className="mt-10">
              <Button to={about.button_link || '/about'} variant="link" icon={ArrowRight}>
                {about.button_text}
              </Button>
            </Reveal>
          )}
        </div>
      </div>
    </section>
  )
}

function RoomsPreview({ section }) {
  const { rooms } = useRooms({ featuredOnly: true })
  return (
    <section className="bg-cream" data-testid="home-rooms">
      <div className="mx-auto max-w-7xl px-6 py-24 sm:px-10 lg:py-32">
        <div className="flex flex-col gap-8 md:flex-row md:items-end md:justify-between">
          <SectionHeading eyebrow="Rooms & Cottages" title={section.title} intro={section.intro} />
          <Reveal delay={100}>
            <Button to="/rooms" variant="outline" icon={ArrowRight}>
              All Rooms
            </Button>
          </Reveal>
        </div>
        <div className="mt-16 grid gap-x-8 gap-y-16 md:grid-cols-2 lg:grid-cols-3">
          {rooms.slice(0, 6).map((room, i) => (
            <RoomCard key={room.id} room={room} delay={i * 90} />
          ))}
        </div>
      </div>
    </section>
  )
}

/** “Our 7 rooms” — the physical rooms, compact (Admin → Content → Home — Our rooms). */
function PhysicalRoomsPreview({ section }) {
  const { rooms } = usePhysicalRooms()
  if (!rooms.length) return null
  return (
    <section className="mx-auto max-w-7xl px-6 py-24 sm:px-10 lg:py-28" data-testid="home-physical-rooms">
      <div className="flex flex-col gap-8 md:flex-row md:items-end md:justify-between">
        <SectionHeading eyebrow={`Our ${rooms.length} rooms`} title={section.title} intro={section.intro} />
        <Reveal delay={100}>
          <Button to="/rooms/physical" variant="outline" icon={ArrowRight}>
            See every room
          </Button>
        </Reveal>
      </div>
      <div className="mt-14 grid grid-cols-2 gap-x-5 gap-y-10 md:grid-cols-3 lg:grid-cols-4">
        {rooms.slice(0, 8).map((room, i) => (
          <PhysicalRoomCard key={room.slug} room={room} compact delay={(i % 4) * 70} />
        ))}
      </div>
    </section>
  )
}

function AmenitiesPreview({ section }) {
  const { amenities } = useAmenities()
  return (
    <section className="bg-forest text-ivory" data-testid="home-amenities">
      <div className="mx-auto max-w-7xl px-6 py-24 sm:px-10 lg:py-32">
        <div className="grid gap-16 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <SectionHeading tone="dark" eyebrow="Amenities" title={section.title} intro={section.intro} />
            <Reveal delay={100} className="mt-10">
              <Button to="/amenities" variant="link-light" icon={ArrowRight}>
                All Amenities
              </Button>
            </Reveal>
          </div>
          <div className="grid gap-x-10 gap-y-14 sm:grid-cols-2 lg:col-span-7 lg:col-start-6 lg:pl-8">
            {amenities.slice(0, 4).map((a, i) => (
              <Reveal key={a.id} delay={i * 80}>
                <AmenityItem amenity={a} tone="dark" />
              </Reveal>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}

function GalleryPreview({ section }) {
  const { images } = useGallery()
  return (
    <section className="mx-auto max-w-7xl px-6 py-24 sm:px-10 lg:py-32" data-testid="home-gallery">
      <div className="mb-14 flex flex-col gap-8 md:flex-row md:items-end md:justify-between">
        <SectionHeading eyebrow="Gallery" title={section.title} />
        <Reveal delay={100}>
          <Button to="/gallery" variant="outline" icon={ArrowRight}>
            View Gallery
          </Button>
        </Reveal>
      </div>
      <Gallery images={images.slice(0, 5)} />
    </section>
  )
}

export default function Home() {
  const { content, loading } = useSiteContent()
  return (
    <>
      <Hero hero={content?.hero} loading={loading && !content} />
      <section aria-label="Check availability" className="relative z-20 px-4 pt-6 sm:px-10 lg:-mt-40 lg:pt-0">
        <div className="mx-auto max-w-6xl animate-fade-up" style={{ animationDelay: '700ms' }}>
          <BookingBar />
        </div>
      </section>
      {content?.about && <Intro about={content.about} />}
      {content?.home_rooms && <RoomsPreview section={content.home_rooms} />}
      {content?.home_physical_rooms && <PhysicalRoomsPreview section={content.home_physical_rooms} />}
      {content?.home_amenities && <AmenitiesPreview section={content.home_amenities} />}
      {content?.home_gallery && <GalleryPreview section={content.home_gallery} />}
      {!content && <div className="min-h-[60vh]" aria-hidden />}
      <ReserveBand />
    </>
  )
}
