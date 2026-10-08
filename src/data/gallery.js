/**
 * GALLERY — all images come from the real resort photograph supplied by the
 * owner (the full frame plus detail crops). Add new photographs here; the
 * Gallery component lays them out editorially in this order.
 *
 * `width` is the image's pixel width, used to avoid over-enlarging small
 * images in the lightbox. `layout` is a size hint for the editorial grid:
 * feature | third | medium | wide | tall | panorama | full.
 * Planned Supabase table: gallery_images (id, src, alt, caption, category, width, sort_order)
 */
export const galleryImages = [
  { id: 'g-hero', src: '/images/hero.webp', alt: 'Yerukola’s Resort at sunset with hills behind', caption: 'The resort at golden hour', category: 'Grounds', layout: 'feature', width: 1672 },
  { id: 'g-cottages', src: '/images/cottages.webp', alt: 'Colourful garden cottages', caption: 'Garden cottages', category: 'Stay', layout: 'third', width: 1144 },
  { id: 'g-villa', src: '/images/villa.webp', alt: 'White villa with glass-walled upper floor', caption: 'The glass-walled villa', category: 'Stay', layout: 'third', width: 760 },
  { id: 'g-pool', src: '/images/pool.webp', alt: 'Swimming pool set into the lawn', caption: 'Poolside', category: 'Leisure', layout: 'medium', width: 1200 },
  { id: 'g-courtyard', src: '/images/courtyard.webp', alt: 'Courtyard lounge with canopy and mural', caption: 'The courtyard lounge', category: 'Leisure', layout: 'wide', width: 910 },
  { id: 'g-tower', src: '/images/tower.webp', alt: 'Two-storey building with a balcony', caption: 'Balcony over the courtyard', category: 'Stay', layout: 'tall', width: 510 },
  { id: 'g-landscape', src: '/images/landscape.webp', alt: 'Sunset over the hills', caption: 'Sunset over the hills', category: 'Views', layout: 'panorama', width: 2340 },
  { id: 'g-lawn', src: '/images/lawn.webp', alt: 'Second pool and lawn', caption: 'The lawn pool', category: 'Leisure', layout: 'third', width: 720 },
  { id: 'g-garden-wing', src: '/images/garden-wing.webp', alt: 'Garden wing and cottages', caption: 'The garden wing', category: 'Stay', layout: 'third', width: 760 },
  { id: 'g-entrance', src: '/images/entrance.webp', alt: 'Lit entrance gate', caption: 'Evening arrival', category: 'Grounds', layout: 'full', width: 1120 },
]
