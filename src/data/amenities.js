/**
 * AMENITIES — derived only from what is visible in the property photograph.
 * Nothing here has been confirmed by the resort yet, so every item is marked
 * `is_placeholder: true`. Edit, remove or add items once the owner confirms.
 *
 * `icon` is a lucide-react icon name (resolved in components/AmenityItem.jsx).
 * Planned Supabase table: amenities (id, key, name, description, icon, image, sort_order, is_active)
 */
export const amenities = [
  {
    id: 'amenity-pools',
    key: 'pools',
    name: 'Outdoor Pools',
    description: 'Two open-air pools set into the lawns, softly lit in the evening.',
    icon: 'Waves',
    image: { src: '/images/pool.webp', alt: 'Swimming pool beside the lawn' },
    is_placeholder: true,
  },
  {
    id: 'amenity-lawns',
    key: 'lawns',
    name: 'Landscaped Lawns',
    description: 'Wide green lawns and planted borders running between the rooms.',
    icon: 'Trees',
    image: { src: '/images/lawn.webp', alt: 'Green lawn with palms and a pool' },
    is_placeholder: true,
  },
  {
    id: 'amenity-courtyard',
    key: 'courtyard',
    name: 'Courtyard Lounge',
    description: 'An open-air courtyard with canopy seating beside the painted mural wall.',
    icon: 'Sofa',
    image: { src: '/images/courtyard.webp', alt: 'Courtyard lounge with canopy and cushions' },
    is_placeholder: true,
  },
  {
    id: 'amenity-views',
    key: 'views',
    name: 'Hill Views',
    description: 'The hills of Gajapati on the horizon — especially beautiful at sunset.',
    icon: 'Mountain',
    image: { src: '/images/landscape.webp', alt: 'Hills at sunset beyond the resort' },
    is_placeholder: true,
  },
  {
    id: 'amenity-ac',
    key: 'air-conditioning',
    name: 'Air-conditioned Rooms',
    description: 'Cool, comfortable rooms for warm Odisha afternoons.',
    icon: 'Snowflake',
    image: { src: '/images/garden-wing.webp', alt: 'Garden wing building' },
    is_placeholder: true,
  },
  {
    id: 'amenity-loungers',
    key: 'loungers',
    name: 'Poolside Loungers',
    description: 'Sun loungers lined up by the water for a quiet afternoon.',
    icon: 'Sun',
    image: { src: '/images/tower.webp', alt: 'Loungers in front of the courtyard building' },
    is_placeholder: true,
  },
  {
    id: 'amenity-lighting',
    key: 'evening-lighting',
    name: 'Lit Garden Walks',
    description: 'Paved pathways and garden walls glow warmly after dark.',
    icon: 'Lamp',
    image: { src: '/images/entrance.webp', alt: 'Entrance walls lit with warm lights' },
    is_placeholder: true,
  },
  {
    id: 'amenity-gated',
    key: 'gated',
    name: 'Private Gated Entry',
    description: 'A single gated entrance onto a calm, enclosed property.',
    icon: 'ShieldCheck',
    image: { src: '/images/entrance.webp', alt: 'Main gate of the resort' },
    is_placeholder: true,
  },
]
