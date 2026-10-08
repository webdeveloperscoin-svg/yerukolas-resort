-- =============================================================================
-- Yerukola’s Resort — 0011 physical-room showcase and website themes
--
-- 1. Physical rooms on the public website (Room 1–7)
--    rooms gains three display fields (no new table):
--      show_on_website     the admin can keep a room out of the public showcase
--      public_description  optional line about this particular room
--      public_slug         its web address (/rooms/physical/<slug>), derived from the name
--    public_rooms()        the ONLY public way to read physical rooms: name, room type,
--                          capacity, description, photos and a coarse status
--                          (available / maintenance). Never room ids, guests, bookings
--                          or which room a booking was given.
--    Shown: rooms with show_on_website, status active or maintenance, of an ACTIVE
--    room type. Inactive rooms and rooms of hidden room types are never shown.
--    Their photos (room_images, private bucket facility-images) become readable
--    through signed links for exactly those rooms (facility_image_is_public).
--    Booking is unchanged: guests book a ROOM TYPE; the resort assigns the room.
--
-- 2. Website theme (presentation only)
--    site_sections gains two fixed sections:
--      appearance           { "theme": none | ivory-gold | forest-cream | midnight-champagne | sand-olive | ocean-ivory }
--      home_physical_rooms  title / intro of the "Our 7 rooms" home section
--
-- 3. room_types.slug can't be "physical" (that address is the showcase page).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Physical rooms: display fields
-- -----------------------------------------------------------------------------
alter table public.rooms
  add column if not exists show_on_website    boolean not null default true,
  add column if not exists public_description text check (public_description is null or length(public_description) <= 400),
  add column if not exists public_slug        text generated always as (
    coalesce(nullif(trim(both '-' from regexp_replace(lower(name), '[^a-z0-9]+', '-', 'g')), ''), id::text)
  ) stored;
create unique index if not exists rooms_public_slug_key on public.rooms (public_slug);
comment on column public.rooms.show_on_website is 'Listed in the public room showcase (/rooms/physical) when active or in maintenance and its room type is active.';
comment on column public.rooms.public_description is 'Optional public line about this particular room (else the room type''s short description is shown).';
comment on column public.rooms.public_slug is 'Web address of the room in the public showcase, derived from its name.';

alter table public.room_types drop constraint if exists room_types_slug_not_reserved;
alter table public.room_types add constraint room_types_slug_not_reserved check (slug <> 'physical');

-- The public list of physical rooms (no ids, no guests, no bookings)
create or replace function public.public_rooms()
returns table (
  slug                        text,
  name                        text,
  sort_order                  int,
  status                      text,      -- 'available' | 'maintenance'
  description                 text,      -- the room's own line, if any
  room_type_slug              text,
  room_type_name              text,
  room_type_category          text,
  room_type_short_description text,
  room_type_description       text[],
  room_type_images            jsonb,
  max_guests                  int,
  amenities                   text[],
  base_price                  numeric,
  currency                    text,
  room_type_bookable          boolean,   -- the TYPE has at least one active room (booking is per type)
  photos                      jsonb      -- [{path, alt}] in order, first = main photo
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    r.public_slug,
    r.name,
    r.sort_order,
    case
      when r.status = 'maintenance' then 'maintenance'
      when exists (select 1 from public.room_blocks b where b.room_id = r.id and b.during @> public.resort_today()) then 'maintenance'
      else 'available'
    end,
    r.public_description,
    t.slug,
    t.name,
    t.category,
    t.short_description,
    t.description,
    t.images,
    t.max_guests,
    t.amenities,
    t.base_price,
    t.currency,
    exists (select 1 from public.rooms x where x.room_type_id = t.id and x.status = 'active'),
    coalesce((select jsonb_agg(jsonb_build_object('path', i.storage_path, 'alt', i.alt) order by i.sort_order, i.created_at)
              from public.room_images i where i.room_id = r.id), '[]'::jsonb)
  from public.rooms r
  join public.room_types t on t.id = r.room_type_id
  where r.show_on_website and r.status <> 'inactive' and t.is_active
  order by r.sort_order, r.name;
$$;
revoke execute on function public.public_rooms() from public;
grant  execute on function public.public_rooms() to anon, authenticated;

-- Photo files that may be opened by anyone: the active hall's (0009) and those of rooms in the showcase
create or replace function public.facility_image_is_public(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.function_hall_images i
    join public.function_halls h on h.id = i.hall_id
    where i.storage_path = p_path and h.status = 'active'
  ) or exists (
    select 1
    from public.room_images i
    join public.rooms r on r.id = i.room_id
    join public.room_types t on t.id = r.room_type_id
    where i.storage_path = p_path and r.show_on_website and r.status <> 'inactive' and t.is_active
  );
$$;
revoke execute on function public.facility_image_is_public(text) from public;
grant  execute on function public.facility_image_is_public(text) to anon, authenticated;

-- admin_rooms: unchanged, plus the display fields
create or replace view public.admin_rooms
with (security_invoker = true)
as
with today as (
  select (now() at time zone coalesce((select s.timezone from public.settings s limit 1), 'Asia/Kolkata'))::date as d
)
select
  r.id,
  r.name,
  r.status,
  r.sort_order,
  r.notes,
  rt.id         as room_type_id,
  rt.name       as room_type_name,
  rt.slug       as room_type_slug,
  rt.max_guests,
  rt.base_price,
  rt.currency,
  cur.reference as current_reference,
  cur.status    as current_status,
  cur.guest_name as current_guest_name,
  cur.check_in  as current_check_in,
  cur.check_out as current_check_out,
  nxt.reference as next_reference,
  nxt.status    as next_status,
  nxt.check_in  as next_check_in,
  (select d from today) as today,
  rt.is_active  as room_type_active,
  blk.id        as block_id,
  blk.reason    as block_reason,
  blk.end_date  as block_until,
  (select count(*)::int from public.bookings b
    where b.room_id = r.id
      and (b.status = 'checked_in' or (b.status in ('pending', 'confirmed') and b.check_out > (select d from today)))
  ) as upcoming_bookings,
  r.updated_at,
  (select count(*)::int from public.room_images ri where ri.room_id = r.id) as image_count,
  (select ri.storage_path from public.room_images ri where ri.room_id = r.id
    order by ri.sort_order, ri.created_at limit 1) as primary_image_path,
  r.show_on_website,
  r.public_description,
  r.public_slug
from public.rooms r
join public.room_types rt on rt.id = r.room_type_id
left join lateral (
  -- the booking that holds this room tonight (or a guest who has not checked out yet)
  select b.reference, b.status, g.full_name as guest_name, b.check_in, b.check_out
  from public.bookings b
  join public.guests g on g.id = b.guest_id
  where b.room_id = r.id
    and (
      b.status = 'checked_in'
      or (b.status in ('pending', 'confirmed') and b.check_in <= (select d from today) and b.check_out > (select d from today))
    )
  order by (b.status = 'checked_in') desc, b.check_in
  limit 1
) cur on true
left join lateral (
  select b.reference, b.status, b.check_in
  from public.bookings b
  where b.room_id = r.id
    and b.status in ('pending', 'confirmed')
    and b.check_in > (select d from today)
  order by b.check_in
  limit 1
) nxt on true
left join lateral (
  select rb.id, rb.reason, rb.end_date
  from public.room_blocks rb
  where rb.room_id = r.id and rb.during @> (select d from today)
  order by rb.end_date desc
  limit 1
) blk on true;



comment on view public.admin_rooms is
  'Admin view of the physical rooms: today''s and the next booking, today''s block, upcoming bookings, photos and website display. security_invoker: admin only.';
revoke all on public.admin_rooms from public, anon, authenticated;
grant select on public.admin_rooms to authenticated;

-- -----------------------------------------------------------------------------
-- 2. Website theme + "Our rooms" home section
-- -----------------------------------------------------------------------------
alter table public.site_sections drop constraint if exists site_sections_key_check;
alter table public.site_sections add constraint site_sections_key_check
  check (key in ('hero', 'about', 'home_rooms', 'home_amenities', 'home_gallery', 'home_cta', 'contact', 'footer',
                 'home_physical_rooms', 'appearance'));
alter table public.site_sections drop constraint if exists site_sections_theme_check;
alter table public.site_sections add constraint site_sections_theme_check
  check (key <> 'appearance' or (is_active and content ->> 'theme' in
         ('none', 'ivory-gold', 'forest-cream', 'midnight-champagne', 'sand-olive', 'ocean-ivory')));

insert into public.site_sections (key, label, content) values
  ('home_physical_rooms', 'Home — Our rooms', jsonb_build_object(
     'title', 'Every room, up close',
     'intro', 'All of our rooms, each with its own photos. Book the room type you like — we’ll confirm the room for you.')),
  ('appearance', 'Appearance', jsonb_build_object('theme', 'none'))
on conflict (key) do nothing;
