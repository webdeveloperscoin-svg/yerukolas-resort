import { ArrowRight } from 'lucide-react'
import PageHero from '../components/ui/PageHero'
import SectionHeading from '../components/ui/SectionHeading'
import Button from '../components/ui/Button'
import Reveal from '../components/ui/Reveal'
import PhysicalRoomCard from '../components/PhysicalRoomCard'
import ReserveBand from '../components/ReserveBand'
import { usePhysicalRooms } from '../hooks/useResortData'

/**
 * /rooms/physical — the resort's actual rooms (Room 1–7), from public_rooms():
 * name, room type, capacity, photos and whether the room is in service.
 * Guests still book a room type; the resort confirms which room they get.
 */
export default function PhysicalRooms() {
  const { rooms, loading, error } = usePhysicalRooms()
  return (
    <>
      <PageHero
        image="/images/garden-wing.webp"
        alt="Cottages and the garden wing"
        position="50% 55%"
        eyebrow="Our Rooms"
        title={rooms.length ? `All ${rooms.length} rooms` : 'Our rooms'}
        intro="Every room at the resort, each with its own photos."
      />

      <section className="mx-auto max-w-7xl px-6 py-24 sm:px-10 lg:py-32">
        <div className="flex flex-col gap-8 md:flex-row md:items-end md:justify-between">
          <SectionHeading
            eyebrow="Room by room"
            title="See where you could stay"
            intro="Bookings are made by room type — choose the type you like, mention a favourite room in your request, and we’ll confirm your room."
          />
          <Reveal delay={100}>
            <Button to="/rooms" variant="outline" icon={ArrowRight}>
              Room types & rates
            </Button>
          </Reveal>
        </div>

        {error && <p className="mt-16 text-danger">We couldn’t load the rooms right now. Please call us.</p>}
        {loading && <p className="mt-16 text-stone">Loading rooms…</p>}
        {!loading && !error && rooms.length === 0 && <p className="mt-16 text-stone">Room details will appear here soon.</p>}

        <div className="mt-16 grid gap-x-8 gap-y-16 sm:grid-cols-2 lg:grid-cols-3" data-testid="physical-room-grid">
          {rooms.map((room, i) => (
            <PhysicalRoomCard key={room.slug} room={room} delay={(i % 3) * 90} />
          ))}
        </div>
      </section>

      <ReserveBand />
    </>
  )
}
