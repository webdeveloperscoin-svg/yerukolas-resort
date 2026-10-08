import { useState } from 'react'
import { Phone, MessageCircle, MapPin, ArrowUpRight, Send, Banknote } from 'lucide-react'
import PageHero from '../components/ui/PageHero'
import SectionHeading from '../components/ui/SectionHeading'
import Reveal from '../components/ui/Reveal'
import Button from '../components/ui/Button'
import Field, { inputClass } from '../components/ui/Field'
import MapPanel from '../components/MapPanel'
import { site, whatsappLink } from '../config/site'
import { useContact, useSiteContent } from '../hooks/useResortData'

function ContactCard({ icon: Icon, label, children, action }) {
  return (
    <div className="flex h-full flex-col bg-paper p-8 ring-1 ring-charcoal/8 sm:p-10">
      <span className="flex h-14 w-14 items-center justify-center border border-charcoal/15 text-gold-deep">
        <Icon size={22} strokeWidth={1.2} />
      </span>
      <p className="eyebrow mt-8 text-mist">{label}</p>
      <div className="mt-3 font-display text-[1.7rem] leading-snug text-charcoal">{children}</div>
      <div className="mt-auto pt-8">{action}</div>
    </div>
  )
}

/** Opens WhatsApp with a pre-written enquiry — works without a backend. */
function WhatsAppEnquiry({ number }) {
  const [name, setName] = useState('')
  const [message, setMessage] = useState('')
  const text = `Hello Yerukola’s Resort,${name ? ` this is ${name.trim()}.` : ''}\n\n${message.trim() || 'I would like to enquire about a stay.'}`
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        window.open(whatsappLink(text, number), '_blank', 'noopener,noreferrer')
      }}
      className="space-y-8"
    >
      <Field id="c-name" label="Your name">
        <input id="c-name" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} placeholder="Full name" autoComplete="name" />
      </Field>
      <Field id="c-msg" label="Message">
        <textarea
          id="c-msg"
          rows={4}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          className={`${inputClass} resize-none`}
          placeholder="Dates, number of guests, questions…"
        />
      </Field>
      <Button type="submit" variant="dark" size="lg" icon={Send} className="w-full sm:w-auto">
        Send on WhatsApp
      </Button>
    </form>
  )
}

export default function Contact() {
  const { contact } = useContact()
  const { content } = useSiteContent()
  const text = content?.contact
  const waLink = whatsappLink('Hello, I would like to enquire about a stay at Yerukola’s Resort.', contact.whatsappNumber)
  return (
    <>
      <PageHero
        image="/images/hero.webp"
        alt="The resort entrance in the evening"
        position="50% 80%"
        eyebrow="Contact"
        title="Get in touch"
        intro={text?.intro ?? ''}
        size="sm"
      />

      <section className="mx-auto max-w-7xl px-6 py-24 sm:px-10 lg:py-28">
        <div className="grid gap-4 md:grid-cols-3 md:gap-6">
          <Reveal>
            <ContactCard
              icon={Phone}
              label="Call us"
              action={
                contact.phoneHref && (
                  <Button href={contact.phoneHref} variant="dark" icon={Phone} iconPosition="start" className="w-full">
                    Call Now
                  </Button>
                )
              }
            >
              <a href={contact.phoneHref ?? undefined} className="hover:text-gold-deep" data-testid="contact-phone">
                {contact.phone ?? '—'}
              </a>
              {contact.email && (
                <a href={`mailto:${contact.email}`} className="mt-2 block font-sans text-sm text-stone hover:text-gold-deep" data-testid="contact-email">
                  {contact.email}
                </a>
              )}
            </ContactCard>
          </Reveal>
          <Reveal delay={80}>
            <ContactCard
              icon={MessageCircle}
              label="WhatsApp"
              action={
                waLink && (
                  <Button href={waLink} variant="primary" icon={MessageCircle} iconPosition="start" className="w-full">
                    Chat on WhatsApp
                  </Button>
                )
              }
            >
              <span data-testid="contact-whatsapp">{contact.whatsappDisplay ?? '—'}</span>
            </ContactCard>
          </Reveal>
          <Reveal delay={160}>
            <ContactCard
              icon={MapPin}
              label="Address"
              action={
                contact.mapsUrl && (
                  <Button href={contact.mapsUrl} variant="outline" icon={ArrowUpRight} className="w-full">
                    Get Directions
                  </Button>
                )
              }
            >
              <address className="text-[1.45rem] whitespace-pre-line not-italic" data-testid="contact-address">
                {contact.address ?? '—'}
              </address>
            </ContactCard>
          </Reveal>
        </div>
      </section>

      <section className="bg-cream">
        <div className="mx-auto grid max-w-7xl gap-16 px-6 py-24 sm:px-10 lg:grid-cols-12 lg:py-32">
          <div className="lg:col-span-5">
            <SectionHeading
              eyebrow="Send an Enquiry"
              title="Write to us on WhatsApp"
              intro="Fill this in and we’ll open WhatsApp with your message ready to send."
            />
            <Reveal delay={100} className="mt-12">
              <WhatsAppEnquiry number={contact.whatsappNumber} />
            </Reveal>
            <Reveal delay={160} className="mt-12 flex items-center gap-3 text-sm text-stone">
              <Banknote size={18} strokeWidth={1.4} className="text-gold-deep" />
              Payment: {site.payment.label}
            </Reveal>
          </div>
          <div className="lg:col-span-6 lg:col-start-7">
            <Reveal>
              <p className="eyebrow text-gold-deep">Location</p>
              <h2 className="mt-4 text-4xl font-light sm:text-5xl">Finding the resort</h2>
              {text?.location_note && (
                <p className="mt-5 max-w-md text-[0.95rem] leading-relaxed text-stone" data-testid="contact-location-note">
                  {text.location_note}
                </p>
              )}
            </Reveal>
            <Reveal delay={100} className="mt-10">
              <MapPanel className="aspect-[4/3] w-full sm:aspect-[16/11]" />
            </Reveal>
          </div>
        </div>
      </section>
    </>
  )
}
