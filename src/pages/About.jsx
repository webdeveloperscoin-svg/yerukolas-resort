import { ArrowRight } from 'lucide-react'
import PageHero from '../components/ui/PageHero'
import SectionHeading from '../components/ui/SectionHeading'
import Reveal from '../components/ui/Reveal'
import Button from '../components/ui/Button'
import Placeholder from '../components/ui/Placeholder'
import ReserveBand from '../components/ReserveBand'
import { useSiteContent } from '../hooks/useResortData'
import { paragraphs } from '../data/content'

const pillars = [
  {
    no: '01',
    title: 'Room to breathe',
    text: 'Lawns, pools and open courtyards, so there is always somewhere quiet to sit outside.',
  },
  {
    no: '02',
    title: 'Simple and comfortable',
    text: 'Clean, comfortable rooms and cottages — everything you need for a restful stay, nothing fussy.',
  },
  {
    no: '03',
    title: 'Easy to book',
    text: 'Choose your dates online or call us directly. No advance payment — settle in cash when you arrive.',
  },
]

export default function About() {
  const { content } = useSiteContent()
  const about = content?.about
  const [lead, ...rest] = paragraphs(about?.full_description)
  return (
    <>
      <PageHero
        image="/images/entrance.webp"
        alt="The lit entrance gate of the resort"
        position="50% 45%"
        eyebrow="About"
        title="A calm place at Ranipeta Junction"
        intro="The story of Yerukola’s Resort, and what we hope your stay feels like."
      />

      {/* Story (Admin → Content → About) */}
      {!content && <div className="min-h-[40vh]" aria-hidden />}
      {about && (
      <section className="mx-auto max-w-7xl px-6 py-24 sm:px-10 lg:py-36" data-testid="about-story">
        <div className="grid gap-16 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <SectionHeading eyebrow="Our Story" title={about.title} />
            {about.is_placeholder && <Placeholder label="Owner’s story to be written" className="mt-6" />}
          </div>
          <Reveal delay={100} className="space-y-6 text-[1.02rem] leading-[1.9] text-stone lg:col-span-6 lg:col-start-7">
            {lead && <p className="font-display text-[1.65rem] leading-snug font-light text-charcoal italic">{lead}</p>}
            {rest.map((p) => (
              <p key={p}>{p}</p>
            ))}
          </Reveal>
        </div>
      </section>
      )}

      {/* Panorama */}
      <Reveal className="relative overflow-hidden bg-charcoal">
        <img
          src="/images/hero.webp"
          alt="The resort and hills at sunset"
          loading="lazy"
          className="h-[46vh] min-h-[300px] w-full object-cover sm:h-[62vh]"
          style={{ objectPosition: '50% 30%' }}
        />
      </Reveal>

      {/* Pillars */}
      <section className="mx-auto max-w-7xl px-6 py-24 sm:px-10 lg:py-32">
        <SectionHeading eyebrow="What to Expect" title="The way we host" align="center" />
        <div className="mt-20 grid gap-px bg-charcoal/10 md:grid-cols-3">
          {pillars.map((p, i) => (
            <Reveal key={p.no} delay={i * 90} className="bg-ivory p-2 md:px-10 md:py-4 first:md:pl-0 last:md:pr-0">
              <div className="border-t border-charcoal/10 pt-8 md:border-0 md:pt-0">
                <p className="font-display text-sm tracking-[0.2em] text-gold-deep">{p.no}</p>
                <h3 className="mt-5 text-3xl font-light">{p.title}</h3>
                <p className="mt-4 text-[0.95rem] leading-relaxed text-stone">{p.text}</p>
              </div>
            </Reveal>
          ))}
        </div>
      </section>

      {/* Setting */}
      <section className="bg-cream">
        <div className="mx-auto grid max-w-7xl items-center gap-14 px-6 py-24 sm:px-10 lg:grid-cols-12 lg:py-32">
          <Reveal className="overflow-hidden bg-sand lg:col-span-6">
            <img src="/images/courtyard.webp" alt="The courtyard lounge" loading="lazy" className="aspect-[4/3] w-full object-cover" />
          </Reveal>
          <div className="lg:col-span-5 lg:col-start-8">
            <SectionHeading
              eyebrow="The Setting"
              title="Paralakhemundi, Gajapati"
              intro="Paralakhemundi is the headquarters town of Gajapati district in southern Odisha, surrounded by green fields and hills. The resort is at Ranipeta Junction."
            />
            <Reveal delay={120} className="mt-10 flex flex-wrap gap-x-8 gap-y-4">
              <Button to="/contact" variant="dark" icon={ArrowRight}>
                Find Us
              </Button>
              <Button to="/gallery" variant="link" icon={ArrowRight}>
                View Gallery
              </Button>
            </Reveal>
          </div>
        </div>
      </section>

      <ReserveBand />
    </>
  )
}
