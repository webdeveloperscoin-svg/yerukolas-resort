import PageHero from '../components/ui/PageHero'
import SectionHeading from '../components/ui/SectionHeading'
import Reveal from '../components/ui/Reveal'
import Placeholder from '../components/ui/Placeholder'
import AmenityItem, { AmenityIcon } from '../components/AmenityItem'
import ReserveBand from '../components/ReserveBand'
import { useAmenities } from '../hooks/useResortData'

export default function Amenities() {
  const { amenities } = useAmenities()
  const featured = amenities.filter((a) => a.image).slice(0, 4)

  return (
    <>
      <PageHero
        image="/images/pool.webp"
        alt="Swimming pool set into the lawn"
        position="50% 60%"
        eyebrow="Amenities"
        title="Space to swim, sit and slow down"
        intro="What you’ll find around the property — open lawns, pools and a courtyard made for evenings."
      />

      {/* Editorial feature rows */}
      <section className="mx-auto max-w-7xl px-6 py-24 sm:px-10 lg:py-32">
        <SectionHeading
          eyebrow="Around the Resort"
          title="The spaces between"
          intro="Our grounds are designed to be enjoyed outdoors, from the first light over the hills to the warm lights of the evening."
        >
          {amenities.some((a) => a.is_placeholder) && <Placeholder label="Amenities to be confirmed by the resort" className="mt-6" />}
        </SectionHeading>

        <div className="mt-20 space-y-20 lg:space-y-28">
          {featured.map((a, i) => (
            <Reveal key={a.id} as="article" className="grid items-center gap-10 md:grid-cols-12 md:gap-14">
              <div className={`overflow-hidden bg-sand md:col-span-7 ${i % 2 ? 'md:order-2' : ''}`}>
                <img src={a.image.src} alt={a.image.alt} loading="lazy" className="aspect-[16/10] w-full object-cover" />
              </div>
              <div className={`md:col-span-5 ${i % 2 ? 'md:order-1' : ''}`}>
                <p className="font-display text-sm tracking-[0.2em] text-gold-deep">{String(i + 1).padStart(2, '0')}</p>
                <div className="mt-5 flex h-14 w-14 items-center justify-center border border-charcoal/15 text-gold-deep">
                  <AmenityIcon name={a.icon} />
                </div>
                <h2 className="mt-6 text-4xl font-light sm:text-5xl">{a.name}</h2>
                <p className="mt-5 max-w-md text-[0.98rem] leading-[1.8] text-stone">{a.description}</p>
              </div>
            </Reveal>
          ))}
        </div>
      </section>

      {/* Full list */}
      <section className="bg-forest text-ivory">
        <div className="mx-auto max-w-7xl px-6 py-24 sm:px-10 lg:py-32">
          <SectionHeading tone="dark" eyebrow="At a Glance" title="Everything on the property" align="center" />
          <div className="mt-20 grid gap-x-10 gap-y-16 sm:grid-cols-2 lg:grid-cols-4">
            {amenities.map((a, i) => (
              <Reveal key={a.id} delay={(i % 4) * 70}>
                <AmenityItem amenity={a} tone="dark" />
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <ReserveBand />
    </>
  )
}
