-- =============================================================================
-- Yerukola’s Resort — seed data (PLACEHOLDERS)
--
-- Mirrors the placeholder content already in the website (src/data/*.js).
-- Everything here is temporary and is flagged is_placeholder where the table
-- supports it: room type names, prices, capacities and amenities, how the 7
-- rooms are split between types, and the amenity list.
--
-- Safe to run more than once: existing rows (matched by slug / key / name / src)
-- are left untouched, so edits made later in the admin are never overwritten.
--
-- Created by migration 0001, NOT here:
--   * the settings row
--   * the single Function Hall (name "Function Hall", is_placeholder = true).
--     Its capacity, rate, pricing unit, minimum hours, description, amenities and
--     photos are left empty until the owner provides them — set them in the admin
--     (or with UPDATE public.function_halls SET ... ). The hall is never a room.
-- =============================================================================

-- Room types (from src/data/rooms.js)
insert into public.room_types
  (slug, name, category, short_description, description, base_price, max_guests, amenities, images, is_featured, sort_order, is_placeholder)
values
  ('garden-cottage', 'Garden Cottage', 'Cottage',
   'A bright, colour-washed cottage opening onto the lawns, with a small verandah for slow mornings.',
   array[
     'Our garden cottages sit in a row along the lawn, each finished in its own colour beneath a terracotta roof. Step out onto the verandah in the morning and the gardens are right in front of you.',
     'A simple, comfortable room for couples or solo travellers who want to be close to the greenery and the pools.'
   ],
   2500, 2,
   array['Air-conditioned', 'Garden verandah', 'Lawn facing', 'Attached bathroom'],
   '[{"src":"/images/cottages.webp","alt":"Row of colourful garden cottages with terracotta roofs"},
     {"src":"/images/lawn.webp","alt":"Lawn and pool beside the cottages"},
     {"src":"/images/garden-wing.webp","alt":"Cottages and the garden wing"},
     {"src":"/images/entrance.webp","alt":"Lit entrance gate in the evening"}]'::jsonb,
   true, 1, true),

  ('poolside-room', 'Poolside Room', 'Room',
   'Set in the main white villa beside the swimming pool, a few steps from the water and the lawn.',
   array[
     'The poolside rooms are in the main villa, right next to the pool and its lawn. Warm lighting along the walls makes the evenings here especially calm.',
     'Well suited to small families or friends travelling together.'
   ],
   3500, 3,
   array['Air-conditioned', 'Pool access', 'Attached bathroom', 'Garden view'],
   '[{"src":"/images/villa.webp","alt":"White villa with a glass-walled upper floor"},
     {"src":"/images/pool.webp","alt":"Swimming pool set into the lawn"},
     {"src":"/images/courtyard.webp","alt":"Courtyard lounge with canopy seating"},
     {"src":"/images/landscape.webp","alt":"Hills at sunset beyond the resort"}]'::jsonb,
   true, 2, true),

  ('family-room', 'Family Room', 'Family',
   'A roomier stay for families, a short walk from the lawns, the second pool and the courtyard.',
   array[
     'Planned for families and small groups, the family rooms give everyone a little more space while keeping the lawns, pool and courtyard close by.',
     'Ask our team about arrangements for children or additional guests when you book.'
   ],
   4500, 4,
   array['Air-conditioned', 'Extra space', 'Attached bathroom', 'Near second pool'],
   '[{"src":"/images/tower.webp","alt":"Two-storey building with balcony over the courtyard"},
     {"src":"/images/lawn.webp","alt":"Second pool with loungers"},
     {"src":"/images/courtyard.webp","alt":"Courtyard lounge"},
     {"src":"/images/cottages.webp","alt":"Garden cottages"}]'::jsonb,
   true, 3, true)
on conflict (slug) do nothing;

-- The 7 physical guest rooms (settings.max_physical_rooms = 7). Names are
-- temporary (Room 1–7); the split between types (3 / 2 / 2) is a placeholder
-- until the owner confirms the real layout.
insert into public.rooms (room_type_id, name, sort_order, notes)
select t.id, v.name, v.sort_order, 'Placeholder name — replace with the real room number'
from (values
  ('garden-cottage', 'Room 1', 1),
  ('garden-cottage', 'Room 2', 2),
  ('garden-cottage', 'Room 3', 3),
  ('poolside-room',  'Room 4', 4),
  ('poolside-room',  'Room 5', 5),
  ('family-room',    'Room 6', 6),
  ('family-room',    'Room 7', 7)
) as v(slug, name, sort_order)
join public.room_types t on t.slug = v.slug
on conflict (name) do nothing;

-- Amenities (from src/data/amenities.js — derived from the property photo, unconfirmed)
insert into public.amenities (key, name, description, icon, image_src, image_alt, sort_order, is_placeholder)
values
  ('pools', 'Outdoor Pools', 'Two open-air pools set into the lawns, softly lit in the evening.', 'Waves', '/images/pool.webp', 'Swimming pool beside the lawn', 1, true),
  ('lawns', 'Landscaped Lawns', 'Wide green lawns and planted borders running between the rooms.', 'Trees', '/images/lawn.webp', 'Green lawn with palms and a pool', 2, true),
  ('courtyard', 'Courtyard Lounge', 'An open-air courtyard with canopy seating beside the painted mural wall.', 'Sofa', '/images/courtyard.webp', 'Courtyard lounge with canopy and cushions', 3, true),
  ('views', 'Hill Views', 'The hills of Gajapati on the horizon — especially beautiful at sunset.', 'Mountain', '/images/landscape.webp', 'Hills at sunset beyond the resort', 4, true),
  ('air-conditioning', 'Air-conditioned Rooms', 'Cool, comfortable rooms for warm Odisha afternoons.', 'Snowflake', '/images/garden-wing.webp', 'Garden wing building', 5, true),
  ('loungers', 'Poolside Loungers', 'Sun loungers lined up by the water for a quiet afternoon.', 'Sun', '/images/tower.webp', 'Loungers in front of the courtyard building', 6, true),
  ('evening-lighting', 'Lit Garden Walks', 'Paved pathways and garden walls glow warmly after dark.', 'Lamp', '/images/entrance.webp', 'Entrance walls lit with warm lights', 7, true),
  ('gated', 'Private Gated Entry', 'A single gated entrance onto a calm, enclosed property.', 'ShieldCheck', '/images/entrance.webp', 'Main gate of the resort', 8, true)
on conflict (key) do nothing;

-- Gallery (from src/data/gallery.js — crops of the owner's resort photograph)
insert into public.gallery_images (src, alt, caption, category, layout, width, sort_order)
values
  ('/images/hero.webp', 'Yerukola’s Resort at sunset with hills behind', 'The resort at golden hour', 'Grounds', 'feature', 1672, 1),
  ('/images/cottages.webp', 'Colourful garden cottages', 'Garden cottages', 'Stay', 'third', 1144, 2),
  ('/images/villa.webp', 'White villa with glass-walled upper floor', 'The glass-walled villa', 'Stay', 'third', 760, 3),
  ('/images/pool.webp', 'Swimming pool set into the lawn', 'Poolside', 'Leisure', 'medium', 1200, 4),
  ('/images/courtyard.webp', 'Courtyard lounge with canopy and mural', 'The courtyard lounge', 'Leisure', 'wide', 910, 5),
  ('/images/tower.webp', 'Two-storey building with a balcony', 'Balcony over the courtyard', 'Stay', 'tall', 510, 6),
  ('/images/landscape.webp', 'Sunset over the hills', 'Sunset over the hills', 'Views', 'panorama', 2340, 7),
  ('/images/lawn.webp', 'Second pool and lawn', 'The lawn pool', 'Leisure', 'third', 720, 8),
  ('/images/garden-wing.webp', 'Garden wing and cottages', 'The garden wing', 'Stay', 'third', 760, 9),
  ('/images/entrance.webp', 'Lit entrance gate', 'Evening arrival', 'Grounds', 'full', 1120, 10)
on conflict (src) do nothing;

-- Link the room types' amenity names to the amenity catalogue (migration 0010).
-- Skipped automatically if 0010 hasn't been applied yet.
do $$
begin
  if to_regprocedure('public.backfill_amenity_links()') is not null then
    perform public.backfill_amenity_links();
  end if;
end $$;
