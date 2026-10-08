/**
 * WEBSITE COPY — fallback only.
 *
 * The live copy comes from Supabase (`site_sections`, edited in Admin → Content).
 * These values are the same texts the database starts with (migrations 0010–0011), and
 * are used only when Supabase isn't configured in `npm run dev`, or when the
 * content can't be loaded, so the site never renders empty.
 */
export const defaultContent = {
  hero: {
    eyebrow: 'Welcome to',
    heading: 'Yerukola’s',
    heading_accent: 'RESORT',
    subtitle: 'Garden cottages, open lawns and quiet pools beneath the hills of Paralakhemundi.',
    primary_button_text: 'Book Now',
    secondary_button_text: 'Explore Rooms',
    image_src: '/images/hero.webp',
    image_alt: 'Yerukola’s Resort at sunset — white villas, colourful cottages and pools beneath the hills',
    overlay: 'medium',
  },
  about: {
    title: 'A garden retreat beneath the hills of Gajapati',
    short_description:
      'At Ranipeta Junction in Paralakhemundi, Yerukola’s Resort brings together colour-washed cottages, open lawns and poolside spaces inside a private, gated property — with the hills on the horizon.\n\nWhether you are visiting family, travelling through Odisha or simply looking for a slower few days, our team is here to make your stay easy and comfortable.',
    full_description:
      'Yerukola’s Resort sits at Ranipeta Junction in Paralakhemundi, in Odisha’s Gajapati district — a short way from the town, with the hills close on the horizon.\n\nThe property is laid out around open lawns, two swimming pools and a central courtyard, with white villas and a row of colour-washed cottages beneath terracotta roofs. In the evenings, warm lights along the walls and pathways make the whole place glow.\n\nThis section is reserved for the resort’s own story — how it began, the family behind it and what makes a stay here special. We’ll replace this text with the owner’s words.',
    image_src: '/images/cottages.webp',
    image_alt: 'Colourful garden cottages along the lawn',
    button_text: 'Our Story',
    button_link: '/about',
    is_placeholder: true,
  },
  home_rooms: {
    title: 'Places to rest',
    intro: 'Simple, comfortable rooms set around the lawns and pools. Choose the one that suits your stay.',
  },
  home_amenities: {
    title: 'Unhurried days, open air',
    intro: 'Pools, lawns and a courtyard lounge — space to swim, sit and watch the light change over the hills.',
  },
  home_gallery: { title: 'A look around' },
  home_physical_rooms: {
    title: 'Every room, up close',
    intro: 'All of our rooms, each with its own photos. Book the room type you like — we’ll confirm the room for you.',
  },
  home_cta: {
    title: 'Your stay begins at Ranipeta Junction',
    description: 'Choose your dates and room online, or speak with us directly. Payment is made in cash when you arrive.',
    button_text: 'Book Now',
  },
  contact: {
    intro: 'Call or message us on WhatsApp for bookings, directions or any questions about your stay.',
    location_note: 'We’re at Ranipeta Junction, Paralakhemundi. Call us when you’re close and we’ll guide you in.',
  },
  footer: {
    description: 'A garden retreat at Ranipeta Junction, Paralakhemundi — cottages, lawns and pools beneath the hills of Gajapati.',
    copyright: '© {year} Yerukola’s Resort. All rights reserved.',
    tagline: 'Paralakhemundi · Gajapati · Odisha',
    show_contact: true,
  },
  appearance: { theme: 'none' },
}

/** Splits admin text into paragraphs (blank line between paragraphs). */
export const paragraphs = (text) =>
  String(text ?? '')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
