import { ArrowRight, MessageCircle } from 'lucide-react'
import Button from './ui/Button'
import Reveal from './ui/Reveal'
import { whatsappLink } from '../config/site'
import { useContact, useSiteContent } from '../hooks/useResortData'

/**
 * Closing call-to-action band, shared by Home and inner pages. Its text comes
 * from Admin → Content (“Call to action”); hidden there, it isn't shown.
 */
export default function ReserveBand({ title, intro }) {
  const { content } = useSiteContent()
  const { contact } = useContact()
  if (!content) return <section aria-hidden className="h-[28rem] bg-charcoal" />   // loading: keep the space
  const cta = content.home_cta
  if (!cta) return null
  const waLink = whatsappLink('Hello, I would like to enquire about a stay at Yerukola’s Resort.', contact.whatsappNumber)
  return (
    <section className="relative isolate overflow-hidden bg-charcoal">
      <img
        src="/images/hero.webp"
        alt=""
        loading="lazy"
        className="absolute inset-0 -z-10 h-full w-full object-cover"
        style={{ objectPosition: '50% 8%' }}
      />
      <div aria-hidden className="absolute inset-0 -z-10 bg-charcoal/65" />
      <Reveal className="mx-auto flex max-w-3xl flex-col items-center px-6 py-28 text-center sm:py-36">
        <p className="eyebrow flex items-center gap-4 text-gold-soft">
          <span aria-hidden className="h-px w-8 bg-gold-soft/60" />
          Reservations
          <span aria-hidden className="h-px w-8 bg-gold-soft/60" />
        </p>
        <h2 className="mt-6 text-[2.5rem] leading-[1.05] font-light text-ivory sm:text-6xl" data-testid="cta-title">
          {title || cta.title}
        </h2>
        {(intro || cta.description) && <p className="mt-6 max-w-lg text-[0.95rem] leading-relaxed text-ivory/75">{intro || cta.description}</p>}
        <div className="mt-10 flex w-full flex-col items-center justify-center gap-4 sm:w-auto sm:flex-row">
          <Button to="/booking" variant="primary" size="lg" icon={ArrowRight} className="w-full sm:w-auto">
            {cta.button_text || 'Book Now'}
          </Button>
          {waLink && (
          <Button
            href={waLink}
            variant="light"
            size="lg"
            icon={MessageCircle}
            iconPosition="start"
            className="w-full sm:w-auto"
          >
            WhatsApp Us
          </Button>
          )}
        </div>
      </Reveal>
    </section>
  )
}
