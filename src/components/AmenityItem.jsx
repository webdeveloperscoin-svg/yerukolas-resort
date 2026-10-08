import {
  Waves, Trees, Sofa, Mountain, Snowflake, Sun, Lamp, ShieldCheck, Sparkles, Wifi, Car, CircleParking, Utensils, Coffee, Tv,
  Bath, ShowerHead, BedDouble, Armchair, Fan, Music, Mic, Speaker, Projector, PartyPopper, Baby, Dumbbell, Flower2, Flame,
  Accessibility, Users, Gamepad2, Shirt, Bike, Tent,
} from 'lucide-react'
import Placeholder from './ui/Placeholder'

/** Map of icon names (stored in the amenities table, chosen in Admin → Amenities) to components. */
export const amenityIcons = {
  Waves, Trees, Flower2, Mountain, Sun, Tent, Sofa, Armchair, Snowflake, Fan, Lamp, ShieldCheck, Wifi, Car, CircleParking,
  Utensils, Coffee, Tv, Bath, ShowerHead, BedDouble, Music, Mic, Speaker, Projector, PartyPopper, Baby, Dumbbell, Flame,
  Accessibility, Users, Gamepad2, Shirt, Bike, Sparkles,
}

export function AmenityIcon({ name, size = 22, className = '' }) {
  const Icon = amenityIcons[name] || Sparkles
  return <Icon aria-hidden size={size} strokeWidth={1.2} className={className} />
}

/** Icon + title + description. tone="dark" for forest/charcoal sections. */
export default function AmenityItem({ amenity, tone = 'light', className = '' }) {
  const dark = tone === 'dark'
  return (
    <div className={`group ${className}`}>
      <div
        className={`flex h-14 w-14 items-center justify-center border transition-colors duration-300 ${
          dark
            ? 'border-ivory/20 text-gold-soft group-hover:border-gold-soft/70'
            : 'border-charcoal/15 text-gold-deep group-hover:border-gold'
        }`}
      >
        <AmenityIcon name={amenity.icon} />
      </div>
      <h3 className={`mt-6 text-2xl font-light ${dark ? 'text-ivory' : 'text-charcoal'}`}>{amenity.name}</h3>
      <p className={`mt-3 text-sm leading-relaxed ${dark ? 'text-ivory/65' : 'text-stone'}`}>{amenity.description}</p>
      {amenity.is_placeholder && <Placeholder label="To confirm" tone={tone} className="mt-4" />}
    </div>
  )
}
