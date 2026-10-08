import { useMemo, useState } from 'react'
import PageHero from '../components/ui/PageHero'
import Gallery from '../components/Gallery'
import Reveal from '../components/ui/Reveal'
import ReserveBand from '../components/ReserveBand'
import { useGallery } from '../hooks/useResortData'

export default function GalleryPage() {
  const { images } = useGallery()
  const categories = useMemo(() => ['All', ...new Set(images.map((i) => i.category).filter(Boolean))], [images])
  const [filter, setFilter] = useState('All')
  const shown = filter === 'All' ? images : images.filter((i) => i.category === filter)

  return (
    <>
      <PageHero
        image="/images/hero.webp"
        alt="The resort beneath the hills at sunset"
        position="50% 18%"
        eyebrow="Gallery"
        title="Golden hour at Yerukola’s"
        intro="Cottages, pools and the hills beyond — a glimpse of the resort."
        size="sm"
      />

      <section className="mx-auto max-w-7xl px-6 py-20 sm:px-10 lg:py-28">
        <Reveal className="mb-12 flex flex-wrap items-center gap-x-8 gap-y-3 border-b border-charcoal/10 pb-6" role="group" aria-label="Filter gallery">
          {categories.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setFilter(c)}
              aria-pressed={filter === c}
              className={`relative py-2 font-sans text-[0.68rem] font-medium tracking-[0.26em] uppercase transition-colors ${
                filter === c ? 'text-charcoal' : 'text-mist hover:text-charcoal'
              }`}
            >
              {c}
              <span
                aria-hidden
                className={`absolute inset-x-0 -bottom-[25px] h-px bg-gold transition-transform duration-300 ${
                  filter === c ? 'scale-x-100' : 'scale-x-0'
                }`}
              />
            </button>
          ))}
        </Reveal>
        <Gallery key={filter} images={shown} />
        <p className="mt-12 text-center text-xs text-mist">More photography of rooms and interiors coming soon.</p>
      </section>

      <ReserveBand />
    </>
  )
}
