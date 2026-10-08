import { Link } from 'react-router-dom'
import { MapPin, Phone, MessageCircle, Banknote, Mail } from 'lucide-react'
import Wordmark from './Wordmark'
import { navLinks, site, whatsappLink } from '../../config/site'
import { useContact, useSiteContent } from '../../hooks/useResortData'

export default function Footer() {
  const { contact } = useContact()
  const { content } = useSiteContent()
  const footer = content?.footer ?? null   // loading, or hidden by the admin → only the essentials
  const year = new Date().getFullYear()
  const copyright = (footer?.copyright || `© {year} ${contact.name}. All rights reserved.`).replaceAll('{year}', String(year))
  const waLink = whatsappLink(undefined, contact.whatsappNumber)
  return (
    <footer className="bg-charcoal text-ivory/70">
      <div className="mx-auto max-w-7xl px-6 pt-20 pb-10 sm:px-10 lg:pt-24">
        <div className="grid gap-14 md:grid-cols-12">
          <div className="md:col-span-5">
            <Wordmark tone="dark" size="lg" />
            {footer?.description && (
              <p className="mt-7 max-w-sm text-sm leading-relaxed" data-testid="footer-description">
                {footer.description}
              </p>
            )}
            <p className="mt-8 inline-flex items-center gap-3 border border-ivory/15 px-4 py-3 text-[0.68rem] font-medium tracking-[0.2em] text-gold-soft uppercase">
              <Banknote size={16} strokeWidth={1.4} />
              Payment: {site.payment.label}
            </p>
          </div>

          <div className="md:col-span-3">
            <h2 className="eyebrow font-sans text-ivory">Explore</h2>
            <ul className="mt-6 grid grid-cols-2 gap-x-6 gap-y-3 text-sm md:grid-cols-1">
              {navLinks.map((l) => (
                <li key={l.to}>
                  <Link to={l.to} className="transition-colors hover:text-gold-soft">
                    {l.label}
                  </Link>
                </li>
              ))}
              <li>
                <Link to="/booking" className="transition-colors hover:text-gold-soft">
                  Book a Stay
                </Link>
              </li>
            </ul>
          </div>

          {footer?.show_contact !== false && (
          <div className="md:col-span-4" data-testid="footer-contact">
            <h2 className="eyebrow font-sans text-ivory">Contact</h2>
            <ul className="mt-6 space-y-5 text-sm">
              {contact.phone && (
                <li>
                  <a href={contact.phoneHref} className="flex items-start gap-4 transition-colors hover:text-gold-soft">
                    <Phone size={17} strokeWidth={1.4} className="mt-0.5 shrink-0 text-gold-soft" />
                    {contact.phone}
                  </a>
                </li>
              )}
              {waLink && (
                <li>
                  <a href={waLink} target="_blank" rel="noopener noreferrer" className="flex items-start gap-4 transition-colors hover:text-gold-soft">
                    <MessageCircle size={17} strokeWidth={1.4} className="mt-0.5 shrink-0 text-gold-soft" />
                    WhatsApp {contact.whatsappDisplay}
                  </a>
                </li>
              )}
              {contact.email && (
                <li>
                  <a href={`mailto:${contact.email}`} className="flex items-start gap-4 transition-colors hover:text-gold-soft">
                    <Mail size={17} strokeWidth={1.4} className="mt-0.5 shrink-0 text-gold-soft" />
                    {contact.email}
                  </a>
                </li>
              )}
              {contact.address && (
                <li>
                  <a
                    href={contact.mapsUrl ?? undefined}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-start gap-4 transition-colors hover:text-gold-soft"
                  >
                    <MapPin size={17} strokeWidth={1.4} className="mt-0.5 shrink-0 text-gold-soft" />
                    <span className="whitespace-pre-line">{contact.address}</span>
                  </a>
                </li>
              )}
            </ul>
          </div>
          )}
        </div>

        <div className="mt-16 flex flex-col gap-3 border-t border-ivory/10 pt-8 text-xs text-ivory/45 sm:flex-row sm:items-center sm:justify-between">
          <p data-testid="footer-copyright">{copyright}</p>
          {footer?.tagline && <p>{footer.tagline}</p>}
        </div>
      </div>
    </footer>
  )
}
