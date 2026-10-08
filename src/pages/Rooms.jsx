import PageHero from '../components/ui/PageHero'
import SectionHeading from '../components/ui/SectionHeading'
import Reveal from '../components/ui/Reveal'
import BookingBar from '../components/BookingBar'
import RoomCard from '../components/RoomCard'
import ReserveBand from '../components/ReserveBand'
import { usePhysicalRooms, useRooms } from '../hooks/useResortData'
import { Link } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'

export default function Rooms() {
  const { rooms, loading, error } = useRooms()
  const { rooms: physical } = usePhysicalRooms()
  return (
    <>
      <PageHero
        image="/images/cottages.webp"
        alt="Garden cottages"
        position="50% 55%"
        eyebrow="Stay With Us"
        title="Rooms & Cottages"
        intro="Comfortable rooms set around the lawns and pools — each a short walk from the water."
      />

      <section className="mx-auto max-w-7xl px-6 py-24 sm:px-10 lg:py-32">
        <SectionHeading
          eyebrow="Choose Your Room"
          title="Every stay, a little slower"
          intro="Rates shown are per night. Select your dates on the booking page to see the estimated total for your stay — payment is made in cash at the resort."
        />

        {error && <p className="mt-16 text-danger">We couldn’t load rooms right now. Please call us to book.</p>}
        {loading && <p className="mt-16 text-stone">Loading rooms…</p>}

        <div className="mt-20 space-y-24 lg:space-y-32">
          {rooms.map((room, i) => (
            <RoomCard key={room.id} room={room} layout="row" reverse={i % 2 === 1} index={i} />
          ))}
        </div>
      </section>

      {physical.length > 0 && (
        <section className="border-y border-charcoal/8 bg-paper" data-testid="physical-rooms-link">
          <Reveal className="mx-auto flex max-w-7xl flex-col gap-6 px-6 py-14 sm:px-10 md:flex-row md:items-center md:justify-between">
            <div className="flex items-center gap-4">
              <div className="hidden -space-x-3 sm:flex" aria-hidden>
                {physical.slice(0, 4).map((r) => (
                  <img key={r.slug} src={r.images[0].src} alt="" className="h-14 w-14 rounded-full object-cover ring-2 ring-paper" />
                ))}
              </div>
              <div>
                <p className="eyebrow text-[0.6rem] text-gold-deep">Room by room</p>
                <p className="mt-2 font-display text-2xl text-charcoal sm:text-3xl">See all {physical.length} of our rooms</p>
              </div>
            </div>
            <Link
              to="/rooms/physical"
              className="inline-flex items-center gap-2 text-[0.7rem] font-semibold tracking-[0.24em] text-charcoal uppercase underline-offset-[6px] hover:underline"
            >
              View the rooms <ArrowRight aria-hidden size={15} strokeWidth={1.5} />
            </Link>
          </Reveal>
        </section>
      )}

      <section className="bg-cream px-4 py-20 sm:px-10">
        <Reveal className="mx-auto max-w-6xl">
          <BookingBar />
        </Reveal>
      </section>

      <ReserveBand />
    </>
  )
}
