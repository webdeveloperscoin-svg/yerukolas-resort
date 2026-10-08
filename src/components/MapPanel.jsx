import { MapPin, ArrowUpRight } from 'lucide-react'
import Placeholder from './ui/Placeholder'
import { useContact } from '../hooks/useResortData'

/**
 * Location panel. Shows the Google Maps embed when the map embed link is set in
 * Settings, otherwise a styled panel with a link that opens Google Maps.
 */
export default function MapPanel({ className = '' }) {
  const { contact } = useContact()
  const [first, ...rest] = String(contact.address ?? '').split(',').map((x) => x.trim()).filter(Boolean)
  if (contact.mapEmbedUrl && /^https:\/\/(www\.)?google\.[a-z.]+\/maps\/embed/.test(contact.mapEmbedUrl)) {
    return (
      <div className={`relative overflow-hidden bg-sand ${className}`}>
        <iframe
          title="Map showing Yerukola’s Resort"
          src={contact.mapEmbedUrl}
          className="absolute inset-0 h-full w-full grayscale-[35%]"
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
        />
      </div>
    )
  }
  return (
    <div className={`relative flex items-center justify-center overflow-hidden bg-sand ${className}`}>
      {/* Quiet topographic pattern standing in for the map */}
      <svg aria-hidden className="absolute inset-0 h-full w-full text-charcoal/[0.07]" preserveAspectRatio="none" viewBox="0 0 400 300">
        {Array.from({ length: 9 }, (_, i) => (
          <path
            key={i}
            d={`M-20 ${40 + i * 30} C 80 ${10 + i * 30}, 160 ${90 + i * 28}, 260 ${45 + i * 30} S 380 ${20 + i * 32}, 430 ${60 + i * 29}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="1"
          />
        ))}
      </svg>
      <div className="relative flex flex-col items-center px-8 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-charcoal text-gold-soft">
          <MapPin size={22} strokeWidth={1.4} />
        </span>
        {first && <p className="mt-5 font-display text-2xl text-charcoal">{first}</p>}
        {rest.length > 0 && <p className="mt-1 text-sm text-stone">{rest.join(', ')}</p>}
        {contact.mapsUrl && (
        <a
          href={contact.mapsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="eyebrow mt-6 inline-flex items-center gap-2 text-charcoal underline decoration-gold/70 underline-offset-[6px] hover:text-gold-deep"
        >
          Open in Google Maps <ArrowUpRight size={14} strokeWidth={1.5} />
        </a>
        )}
        <Placeholder label="Map embed placeholder" className="mt-5" />
      </div>
    </div>
  )
}
