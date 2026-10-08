/**
 * ROOMS — placeholder records.
 *
 * Shape mirrors the planned Supabase `rooms` table (snake_case columns), so in
 * stage 2 `useRooms()` can return rows from the database without any UI change.
 *
 *   rooms (
 *     id uuid, slug text, name text, category text,
 *     short_description text, description text[],
 *     price_per_night numeric, currency text,
 *     max_guests int, amenities text[], images jsonb,
 *     is_featured bool, sort_order int, is_active bool
 *   )
 *
 * EVERYTHING BELOW IS PLACEHOLDER (names, prices, capacities, room amenities).
 * Room images are crops of the real property photo — replace with interior
 * photography of each room when available.
 */
export const rooms = [
  {
    id: 'room-garden-cottage',
    slug: 'garden-cottage',
    name: 'Garden Cottage',
    category: 'Cottage',
    short_description:
      'A bright, colour-washed cottage opening onto the lawns, with a small verandah for slow mornings.',
    description: [
      'Our garden cottages sit in a row along the lawn, each finished in its own colour beneath a terracotta roof. Step out onto the verandah in the morning and the gardens are right in front of you.',
      'A simple, comfortable room for couples or solo travellers who want to be close to the greenery and the pools.',
    ],
    price_per_night: 2500,
    currency: 'INR',
    max_guests: 2,
    amenities: ['Air-conditioned', 'Garden verandah', 'Lawn facing', 'Attached bathroom'],
    images: [
      { src: '/images/cottages.webp', alt: 'Row of colourful garden cottages with terracotta roofs' },
      { src: '/images/lawn.webp', alt: 'Lawn and pool beside the cottages' },
      { src: '/images/garden-wing.webp', alt: 'Cottages and the garden wing' },
      { src: '/images/entrance.webp', alt: 'Lit entrance gate in the evening' },
    ],
    is_featured: true,
    sort_order: 1,
    is_placeholder: true,
  },
  {
    id: 'room-poolside',
    slug: 'poolside-room',
    name: 'Poolside Room',
    category: 'Room',
    short_description:
      'Set in the main white villa beside the swimming pool, a few steps from the water and the lawn.',
    description: [
      'The poolside rooms are in the main villa, right next to the pool and its lawn. Warm lighting along the walls makes the evenings here especially calm.',
      'Well suited to small families or friends travelling together.',
    ],
    price_per_night: 3500,
    currency: 'INR',
    max_guests: 3,
    amenities: ['Air-conditioned', 'Pool access', 'Attached bathroom', 'Garden view'],
    images: [
      { src: '/images/villa.webp', alt: 'White villa with a glass-walled upper floor' },
      { src: '/images/pool.webp', alt: 'Swimming pool set into the lawn' },
      { src: '/images/courtyard.webp', alt: 'Courtyard lounge with canopy seating' },
      { src: '/images/landscape.webp', alt: 'Hills at sunset beyond the resort' },
    ],
    is_featured: true,
    sort_order: 2,
    is_placeholder: true,
  },
  {
    id: 'room-family',
    slug: 'family-room',
    name: 'Family Room',
    category: 'Family',
    short_description:
      'A roomier stay for families, a short walk from the lawns, the second pool and the courtyard.',
    description: [
      'Planned for families and small groups, the family rooms give everyone a little more space while keeping the lawns, pool and courtyard close by.',
      'Ask our team about arrangements for children or additional guests when you book.',
    ],
    price_per_night: 4500,
    currency: 'INR',
    max_guests: 4,
    amenities: ['Air-conditioned', 'Extra space', 'Attached bathroom', 'Near second pool'],
    images: [
      { src: '/images/tower.webp', alt: 'Two-storey building with balcony over the courtyard' },
      { src: '/images/lawn.webp', alt: 'Second pool with loungers' },
      { src: '/images/courtyard.webp', alt: 'Courtyard lounge' },
      { src: '/images/cottages.webp', alt: 'Garden cottages' },
    ],
    is_featured: true,
    sort_order: 3,
    is_placeholder: true,
  },
]
