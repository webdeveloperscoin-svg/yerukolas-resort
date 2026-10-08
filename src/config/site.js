/**
 * Fixed business constants, plus the contact details used as a FALLBACK only.
 * The live phone, WhatsApp, email, address and map link come from Supabase
 * (`settings`, edited in Admin → Settings / Content) through useContact().
 */
export const site = {
  name: 'Yerukola’s Resort',
  shortName: 'Yerukola’s',
  phone: '+91 6371535835',
  phoneHref: 'tel:+916371535835',
  whatsappDisplay: '+91 6371535835',
  whatsappNumber: '916371535835',
  address: {
    lines: ['Ranipeta Junction', 'Paralakhemundi, Gajapati', 'Odisha, India'],
    full: 'Ranipeta Junction, Paralakhemundi, Gajapati, Odisha, India',
  },
  // Opens Google Maps search for the address. Replace with the exact pin link when available.
  mapsUrl:
    'https://www.google.com/maps/search/?api=1&query=' +
    encodeURIComponent('Ranipeta Junction, Paralakhemundi, Gajapati, Odisha'),
  // PLACEHOLDER: paste the Google Maps "Embed a map" iframe src here to show a live map.
  mapEmbedUrl: null,
  payment: {
    code: 'cash_at_resort',
    label: 'Direct cash at resort',
  },
  currency: 'INR',
  locale: 'en-IN',
}

export const whatsappLink = (text, number = site.whatsappNumber) =>
  number ? `https://wa.me/${number}${text ? `?text=${encodeURIComponent(text)}` : ''}` : null

export const navLinks = [
  { to: '/', label: 'Home', end: true },
  { to: '/rooms', label: 'Rooms' },
  { to: '/amenities', label: 'Amenities' },
  { to: '/function-hall', label: 'Function Hall' },
  { to: '/gallery', label: 'Gallery' },
  { to: '/about', label: 'About' },
  { to: '/contact', label: 'Contact' },
]

/** Show "Placeholder" markers on content that still needs real data. */
export const SHOW_PLACEHOLDERS = import.meta.env.VITE_SHOW_PLACEHOLDERS === 'true'
