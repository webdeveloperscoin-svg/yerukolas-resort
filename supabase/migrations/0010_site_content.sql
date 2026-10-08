-- =============================================================================
-- Yerukola’s Resort — 0010 admin-controlled website content
--
-- Makes every public-facing value editable from the admin area, reusing the
-- existing tables wherever they already hold the data:
--
--   settings            contact details (phone, WhatsApp, email, address, map) — unchanged, already public-read
--   room_types          room products (prices, photos …) — unchanged; admins may now create them
--   amenities           ONE catalogue of amenities: resort-wide (shown on /amenities), for rooms, for the hall
--   gallery_images      the public gallery — gains title and storage_path (uploaded files)
--   function_halls      the single hall — unchanged, edited by the admin
--
-- New:
--   site_sections                    website copy, one row per section (hero, about, home blocks, contact, footer)
--   room_type_amenities              which catalogue amenities a room type has (ordered)
--   function_hall_amenities          which catalogue amenities the hall has (ordered)
--   room_type_inventory()            public: how many active physical rooms each active room type has
--   admin_hall_bookings              admin view of hall requests (security_invoker)
--   admin_set_room_type_amenities(), admin_set_hall_amenities(), admin_reorder_gallery(),
--   admin_delete_room_type()         admin-only functions
--   Storage bucket "site-images"     hero / about images (public read by URL, admin write)
--
-- room_types.amenities and function_halls.amenities (text lists from 0001) stay as
-- a read-only CACHE of the linked amenity names, kept in sync by the functions and
-- triggers below — so the website keeps reading one column and can never show a
-- name that differs from the catalogue. Only the database writes those columns.
--
-- Security: the public reads active content only; every write needs is_admin().
-- Error codes: NOT_AUTHORIZED, GALLERY_CHANGED, AMENITY_NOT_FOUND, ROOM_TYPE_IN_USE
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Website copy
-- -----------------------------------------------------------------------------
create table if not exists public.site_sections (
  key         text primary key check (key in ('hero', 'about', 'home_rooms', 'home_amenities', 'home_gallery', 'home_cta', 'contact', 'footer')),
  label       text        not null,
  is_active   boolean     not null default true,
  content     jsonb       not null default '{}' check (jsonb_typeof(content) = 'object' and pg_column_size(content) < 20000),
  updated_at  timestamptz not null default now(),
  updated_by  uuid        references public.staff (id) on delete set null default auth.uid()
);
comment on table public.site_sections is
  'Public website copy, one row per section. content = the section''s text fields (and image src/path/alt). Public reads active rows only.';

create or replace function public.site_sections_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end;
$$;
drop trigger if exists site_sections_touch on public.site_sections;
create trigger site_sections_touch before update on public.site_sections
  for each row execute function public.site_sections_touch();
revoke execute on function public.site_sections_touch() from public, anon, authenticated;

-- The current website copy (taken from the existing pages), so nothing changes visibly until edited
insert into public.site_sections (key, label, content) values
  ('hero', 'Hero', jsonb_build_object(
     'eyebrow', 'Welcome to',
     'heading', 'Yerukola’s',
     'heading_accent', 'RESORT',
     'subtitle', 'Garden cottages, open lawns and quiet pools beneath the hills of Paralakhemundi.',
     'primary_button_text', 'Book Now',
     'secondary_button_text', 'Explore Rooms',
     'image_src', '/images/hero.webp',
     'image_path', null,
     'image_alt', 'Yerukola’s Resort at sunset — white villas, colourful cottages and pools beneath the hills',
     'overlay', 'medium')),
  ('about', 'About', jsonb_build_object(
     'title', 'A garden retreat beneath the hills of Gajapati',
     'short_description', E'At Ranipeta Junction in Paralakhemundi, Yerukola’s Resort brings together colour-washed cottages, open lawns and poolside spaces inside a private, gated property — with the hills on the horizon.\n\nWhether you are visiting family, travelling through Odisha or simply looking for a slower few days, our team is here to make your stay easy and comfortable.',
     'full_description', E'Yerukola’s Resort sits at Ranipeta Junction in Paralakhemundi, in Odisha’s Gajapati district — a short way from the town, with the hills close on the horizon.\n\nThe property is laid out around open lawns, two swimming pools and a central courtyard, with white villas and a row of colour-washed cottages beneath terracotta roofs. In the evenings, warm lights along the walls and pathways make the whole place glow.\n\nThis section is reserved for the resort’s own story — how it began, the family behind it and what makes a stay here special. We’ll replace this text with the owner’s words.',
     'image_src', '/images/cottages.webp',
     'image_path', null,
     'image_alt', 'Colourful garden cottages along the lawn',
     'button_text', 'Our Story',
     'button_link', '/about',
     'is_placeholder', true)),
  ('home_rooms', 'Home — Rooms', jsonb_build_object(
     'title', 'Places to rest',
     'intro', 'Simple, comfortable rooms set around the lawns and pools. Choose the one that suits your stay.')),
  ('home_amenities', 'Home — Amenities', jsonb_build_object(
     'title', 'Unhurried days, open air',
     'intro', 'Pools, lawns and a courtyard lounge — space to swim, sit and watch the light change over the hills.')),
  ('home_gallery', 'Home — Gallery', jsonb_build_object('title', 'A look around')),
  ('home_cta', 'Call to action', jsonb_build_object(
     'title', 'Your stay begins at Ranipeta Junction',
     'description', 'Choose your dates and room online, or speak with us directly. Payment is made in cash when you arrive.',
     'button_text', 'Book Now')),
  ('contact', 'Contact', jsonb_build_object(
     'intro', 'Call or message us on WhatsApp for bookings, directions or any questions about your stay.',
     'location_note', 'We’re at Ranipeta Junction, Paralakhemundi. Call us when you’re close and we’ll guide you in.')),
  ('footer', 'Footer', jsonb_build_object(
     'description', 'A garden retreat at Ranipeta Junction, Paralakhemundi — cottages, lawns and pools beneath the hills of Gajapati.',
     'copyright', '© {year} Yerukola’s Resort. All rights reserved.',
     'tagline', 'Paralakhemundi · Gajapati · Odisha',
     'show_contact', true))
on conflict (key) do nothing;

alter table public.site_sections enable row level security;
drop policy if exists "Public reads active website sections" on public.site_sections;
create policy "Public reads active website sections"
  on public.site_sections for select to anon, authenticated
  using (is_active or public.is_admin());
drop policy if exists "Admin edits website sections" on public.site_sections;
create policy "Admin edits website sections"
  on public.site_sections for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
revoke all on table public.site_sections from anon, authenticated;
grant select on table public.site_sections to anon, authenticated;
grant update (is_active, content) on table public.site_sections to authenticated;   -- sections are fixed: no insert/delete

-- -----------------------------------------------------------------------------
-- 2. Amenity catalogue: where each amenity is used, and links to room types / hall
-- -----------------------------------------------------------------------------
alter table public.amenities
  add column if not exists show_on_amenities_page boolean not null default true,
  add column if not exists for_rooms              boolean not null default false,
  add column if not exists for_hall               boolean not null default false;
comment on column public.amenities.show_on_amenities_page is 'Listed on the public /amenities page and the home page.';
comment on column public.amenities.for_rooms is 'Offered when choosing a room type''s amenities.';
comment on column public.amenities.for_hall is 'Offered when choosing the function hall''s amenities.';
create unique index if not exists amenities_name_lower_key on public.amenities (lower(name));

create table if not exists public.room_type_amenities (
  room_type_id uuid not null references public.room_types (id) on delete cascade,
  amenity_id   uuid not null references public.amenities (id) on delete restrict,
  sort_order   int  not null default 0,
  primary key (room_type_id, amenity_id)
);
create index if not exists room_type_amenities_amenity_idx on public.room_type_amenities (amenity_id);

create table if not exists public.function_hall_amenities (
  hall_id    uuid not null references public.function_halls (id) on delete cascade,
  amenity_id uuid not null references public.amenities (id) on delete restrict,
  sort_order int  not null default 0,
  primary key (hall_id, amenity_id)
);
create index if not exists function_hall_amenities_amenity_idx on public.function_hall_amenities (amenity_id);

alter table public.room_type_amenities     enable row level security;
alter table public.function_hall_amenities enable row level security;
drop policy if exists "Admin reads room type amenities" on public.room_type_amenities;
create policy "Admin reads room type amenities" on public.room_type_amenities for select to authenticated using (public.is_admin());
drop policy if exists "Admin reads hall amenities" on public.function_hall_amenities;
create policy "Admin reads hall amenities" on public.function_hall_amenities for select to authenticated using (public.is_admin());
revoke all on table public.room_type_amenities, public.function_hall_amenities from anon, authenticated;
grant select on table public.room_type_amenities, public.function_hall_amenities to authenticated;   -- writes only via the functions below

-- Rebuild the cached name lists (active amenities, in the chosen order)
create or replace function public.sync_room_type_amenity_cache(p_room_type_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.room_types t
     set amenities = coalesce((
           select array_agg(a.name order by x.sort_order, a.name)
           from public.room_type_amenities x
           join public.amenities a on a.id = x.amenity_id
           where x.room_type_id = t.id and a.is_active), '{}')
   where t.id = p_room_type_id;
$$;

create or replace function public.sync_hall_amenity_cache()
returns void
language sql
security definer
set search_path = ''
as $$
  update public.function_halls h
     set amenities = coalesce((
           select array_agg(a.name order by x.sort_order, a.name)
           from public.function_hall_amenities x
           join public.amenities a on a.id = x.amenity_id
           where x.hall_id = h.id and a.is_active), '{}');
$$;

-- A renamed / archived / restored amenity updates every room type and the hall using it
create or replace function public.amenities_sync_caches()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  t uuid;
begin
  if new.name is distinct from old.name or new.is_active is distinct from old.is_active then
    for t in select x.room_type_id from public.room_type_amenities x where x.amenity_id = new.id loop
      perform public.sync_room_type_amenity_cache(t);
    end loop;
    if exists (select 1 from public.function_hall_amenities x where x.amenity_id = new.id) then
      perform public.sync_hall_amenity_cache();
    end if;
  end if;
  return null;
end;
$$;
drop trigger if exists amenities_sync_caches on public.amenities;
create trigger amenities_sync_caches after update of name, is_active on public.amenities
  for each row execute function public.amenities_sync_caches();

-- Links existing text lists to catalogue amenities (matching names, case-insensitive;
-- unknown names become room/hall amenities not listed on /amenities). Safe to run again.
create or replace function public.backfill_amenity_links()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r       record;
  v_id    uuid;
  v_key   text;
  v_n     int;
begin
  for r in
    select 'room' as kind, t.id as owner, a.label, a.ord, t.is_placeholder
    from public.room_types t, unnest(t.amenities) with ordinality a(label, ord)
    where not exists (select 1 from public.room_type_amenities x where x.room_type_id = t.id)
    union all
    select 'hall', h.id, a.label, a.ord, h.is_placeholder
    from public.function_halls h, unnest(h.amenities) with ordinality a(label, ord)
    where not exists (select 1 from public.function_hall_amenities x where x.hall_id = h.id)
    order by 1, 2, 4
  loop
    continue when nullif(trim(r.label), '') is null;
    select id into v_id from public.amenities where lower(name) = lower(trim(r.label));
    if v_id is null then
      v_key := trim(both '-' from regexp_replace(lower(trim(r.label)), '[^a-z0-9]+', '-', 'g'));
      if v_key = '' then v_key := 'amenity'; end if;
      v_n := 1;
      while exists (select 1 from public.amenities where key = v_key || case when v_n = 1 then '' else '-' || v_n end) loop
        v_n := v_n + 1;
      end loop;
      insert into public.amenities (key, name, icon, sort_order, is_placeholder, show_on_amenities_page, for_rooms, for_hall)
      values (v_key || case when v_n = 1 then '' else '-' || v_n end, trim(r.label), 'Sparkles',
              100 + r.ord, r.is_placeholder, false, r.kind = 'room', r.kind = 'hall')
      returning id into v_id;
    elsif r.kind = 'room' then
      update public.amenities set for_rooms = true where id = v_id and not for_rooms;
    else
      update public.amenities set for_hall = true where id = v_id and not for_hall;
    end if;
    if r.kind = 'room' then
      insert into public.room_type_amenities (room_type_id, amenity_id, sort_order) values (r.owner, v_id, r.ord)
      on conflict do nothing;
    else
      insert into public.function_hall_amenities (hall_id, amenity_id, sort_order) values (r.owner, v_id, r.ord)
      on conflict do nothing;
    end if;
  end loop;
end;
$$;
revoke execute on function public.backfill_amenity_links() from public, anon, authenticated;
select public.backfill_amenity_links();

-- Replace a room type's amenities (complete list, in order). Returns the saved room type.
create or replace function public.admin_set_room_type_amenities(p_room_type_id uuid, p_amenity_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[] := coalesce(p_amenity_ids, '{}');
  v_row public.room_types;
begin
  if not public.is_admin() then
    raise exception 'NOT_AUTHORIZED' using hint = 'Only an active admin can change amenities.';
  end if;
  perform 1 from public.room_types where id = p_room_type_id for update;
  if not found then raise exception 'ROOM_TYPE_NOT_FOUND' using hint = 'That room type no longer exists.'; end if;
  if exists (select 1 from unnest(v_ids) x(id) where not exists (select 1 from public.amenities a where a.id = x.id)) then
    raise exception 'AMENITY_NOT_FOUND' using hint = 'One of the amenities was deleted meanwhile. Reload the page.';
  end if;
  delete from public.room_type_amenities where room_type_id = p_room_type_id and amenity_id <> all (v_ids);
  insert into public.room_type_amenities (room_type_id, amenity_id, sort_order)
  select p_room_type_id, x.id, min(x.ord)::int from unnest(v_ids) with ordinality x(id, ord) group by x.id
  on conflict (room_type_id, amenity_id) do update set sort_order = excluded.sort_order;
  update public.amenities set for_rooms = true where id = any (v_ids) and not for_rooms;
  perform public.sync_room_type_amenity_cache(p_room_type_id);
  select * into v_row from public.room_types where id = p_room_type_id;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.admin_set_hall_amenities(p_amenity_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids  uuid[] := coalesce(p_amenity_ids, '{}');
  v_hall public.function_halls;
begin
  if not public.is_admin() then
    raise exception 'NOT_AUTHORIZED' using hint = 'Only an active admin can change amenities.';
  end if;
  select * into v_hall from public.function_halls limit 1 for update;
  if exists (select 1 from unnest(v_ids) x(id) where not exists (select 1 from public.amenities a where a.id = x.id)) then
    raise exception 'AMENITY_NOT_FOUND' using hint = 'One of the amenities was deleted meanwhile. Reload the page.';
  end if;
  delete from public.function_hall_amenities where hall_id = v_hall.id and amenity_id <> all (v_ids);
  insert into public.function_hall_amenities (hall_id, amenity_id, sort_order)
  select v_hall.id, x.id, min(x.ord)::int from unnest(v_ids) with ordinality x(id, ord) group by x.id
  on conflict (hall_id, amenity_id) do update set sort_order = excluded.sort_order;
  update public.amenities set for_hall = true where id = any (v_ids) and not for_hall;
  perform public.sync_hall_amenity_cache();
  select * into v_hall from public.function_halls where id = v_hall.id;
  return to_jsonb(v_hall);
end;
$$;

-- The cached lists are written only by the database
revoke update on table public.room_types from authenticated;
grant update (slug, name, category, short_description, description, base_price, max_guests, images,
              is_featured, is_active, is_placeholder, sort_order) on table public.room_types to authenticated;
revoke insert on table public.room_types from authenticated;
grant insert (slug, name, category, short_description, description, base_price, max_guests, images,
              is_featured, is_active, is_placeholder, sort_order) on table public.room_types to authenticated;
revoke update on table public.function_halls from authenticated;
grant update (slug, name, short_description, description, capacity, capacity_note, pricing_unit, rate,
              min_hours, status, is_placeholder) on table public.function_halls to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Room types: public inventory, safe removal
-- -----------------------------------------------------------------------------
-- How many active physical rooms each ACTIVE room type has (no room names or ids).
-- A type with 0 can be shown as "coming soon" but is never bookable.
create or replace function public.room_type_inventory()
returns table (room_type_id uuid, active_rooms int)
language sql
stable
security definer
set search_path = ''
as $$
  select t.id, (count(r.id) filter (where r.status = 'active'))::int
  from public.room_types t
  left join public.rooms r on r.room_type_id = t.id
  where t.is_active
  group by t.id;
$$;
revoke execute on function public.room_type_inventory() from public;
grant  execute on function public.room_type_inventory() to anon, authenticated;

-- Deletes a room type that was never used (no physical rooms, no bookings).
-- Anything with history is archived (inactive) instead. Returns the photo paths to remove from Storage.
create or replace function public.admin_delete_room_type(p_room_type_id uuid)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t     public.room_types;
  v_paths text[];
begin
  if not public.is_admin() then
    raise exception 'NOT_AUTHORIZED' using hint = 'Only an active admin can remove room types.';
  end if;
  select * into v_t from public.room_types where id = p_room_type_id for update;
  if v_t.id is null then
    raise exception 'ROOM_TYPE_NOT_FOUND' using hint = 'That room type no longer exists.';
  end if;
  if exists (select 1 from public.rooms where room_type_id = v_t.id) then
    raise exception 'ROOM_TYPE_IN_USE' using hint = 'Physical rooms belong to this room type. Move them to another type first, or set it to hidden instead.';
  end if;
  if exists (select 1 from public.bookings where room_type_id = v_t.id) then
    raise exception 'ROOM_TYPE_IN_USE' using hint = 'Bookings were made for this room type, so it is kept for the records. Set it to hidden instead.';
  end if;
  select coalesce(array_agg(e->>'path') filter (where e->>'path' is not null), '{}') into v_paths
  from jsonb_array_elements(v_t.images) e;
  delete from public.room_types where id = v_t.id;
  return v_paths;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Gallery: uploaded files and order
-- -----------------------------------------------------------------------------
alter table public.gallery_images
  add column if not exists title        text check (title is null or length(title) <= 120),
  add column if not exists storage_path text unique check (storage_path is null or storage_path ~ '^images/[A-Za-z0-9._-]{1,120}$');
comment on column public.gallery_images.storage_path is 'Path in the Storage bucket "gallery" for uploaded photos (null for the built-in /images files).';

create or replace function public.admin_reorder_gallery(p_image_ids uuid[])
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int := coalesce(array_length(p_image_ids, 1), 0);
begin
  if not public.is_admin() then
    raise exception 'NOT_AUTHORIZED' using hint = 'Only an active admin can reorder the gallery.';
  end if;
  perform pg_advisory_xact_lock(hashtext('yr_gallery_order'));
  if v_n <> (select count(*) from public.gallery_images)
     or v_n <> (select count(distinct x) from unnest(p_image_ids) x)
     or exists (select 1 from unnest(p_image_ids) x(id) where not exists (select 1 from public.gallery_images g where g.id = x.id)) then
    raise exception 'GALLERY_CHANGED' using hint = 'The gallery was changed somewhere else. Reload the page and try again.';
  end if;
  update public.gallery_images g set sort_order = x.ord
  from unnest(p_image_ids) with ordinality x(id, ord)
  where g.id = x.id and g.sort_order is distinct from x.ord;
  return v_n;
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Function hall requests for the admin (read-only here; never public)
-- -----------------------------------------------------------------------------
create or replace view public.admin_hall_bookings
with (security_invoker = true)
as
select
  hb.id, hb.reference, hb.status, hb.source, hb.event_date, hb.start_time, hb.end_time, hb.ends_next_day,
  hb.booked_hours, hb.expected_attendees, hb.event_type, hb.organisation, hb.special_requirements,
  hb.pricing_unit, hb.rate,
  public.hall_charge(hb.pricing_unit, hb.rate, hb.booked_hours, hb.agreed_amount) as estimated_charge,
  hb.currency, hb.created_at,
  g.full_name as guest_name, g.phone as guest_phone, g.email as guest_email
from public.hall_bookings hb
join public.guests g on g.id = hb.guest_id;
comment on view public.admin_hall_bookings is 'Admin view of function hall requests. security_invoker: admin only.';
revoke all on public.admin_hall_bookings from public, anon, authenticated;
grant select on public.admin_hall_bookings to authenticated;

-- -----------------------------------------------------------------------------
-- 6. Function privileges
-- -----------------------------------------------------------------------------
revoke execute on function public.sync_room_type_amenity_cache(uuid) from public, anon, authenticated;
revoke execute on function public.sync_hall_amenity_cache()          from public, anon, authenticated;
revoke execute on function public.amenities_sync_caches()            from public, anon, authenticated;
revoke execute on function public.admin_set_room_type_amenities(uuid, uuid[]) from public, anon;
revoke execute on function public.admin_set_hall_amenities(uuid[])            from public, anon;
revoke execute on function public.admin_delete_room_type(uuid)                from public, anon;
revoke execute on function public.admin_reorder_gallery(uuid[])               from public, anon;
grant  execute on function public.admin_set_room_type_amenities(uuid, uuid[]) to authenticated;
grant  execute on function public.admin_set_hall_amenities(uuid[])            to authenticated;
grant  execute on function public.admin_delete_room_type(uuid)                to authenticated;
grant  execute on function public.admin_reorder_gallery(uuid[])               to authenticated;

-- -----------------------------------------------------------------------------
-- 7. Storage
--   room-images   room-type photos            public URLs  (0002)
--   gallery       gallery photos (images/…)    public URLs  (0002)
--   site-images   hero / about images          public URLs  (new)
--   facility-images  physical room + hall photos, private (0009)
-- Files in the public buckets are reached only through the links stored in the
-- (RLS-protected) tables. Listing those buckets is now admin-only, so unpublished
-- or inactive uploads can't be discovered.
-- -----------------------------------------------------------------------------
do $bucket$
begin
  insert into storage.buckets (id, name, public) values ('site-images', 'site-images', true)
  on conflict (id) do nothing;
  begin
    update storage.buckets
       set file_size_limit = 5242880, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
     where id in ('site-images', 'gallery');
  exception when undefined_column then
    raise notice 'Bucket size/type limits skipped (%). Set them in Storage for site-images and gallery.', sqlerrm;
  end;
exception
  when insufficient_privilege or undefined_table then
    raise notice 'Bucket creation skipped (%). Create a PUBLIC bucket "site-images" in the dashboard.', sqlerrm;
end;
$bucket$;

do $storage$
begin
  execute 'drop policy if exists "Public reads resort images" on storage.objects';
  execute 'drop policy if exists "Admin reads resort images" on storage.objects';
  execute 'drop policy if exists "Admin uploads resort images" on storage.objects';
  execute 'drop policy if exists "Admin updates resort images" on storage.objects';
  execute 'drop policy if exists "Admin deletes resort images" on storage.objects';
  execute $p$
    create policy "Admin reads resort images" on storage.objects
      for select to authenticated
      using (bucket_id in ('room-images', 'hall-images', 'gallery', 'site-images') and public.is_admin())
  $p$;
  execute $p$
    create policy "Admin uploads resort images" on storage.objects
      for insert to authenticated
      with check (bucket_id in ('room-images', 'hall-images', 'gallery', 'site-images') and public.is_admin())
  $p$;
  execute $p$
    create policy "Admin updates resort images" on storage.objects
      for update to authenticated
      using (bucket_id in ('room-images', 'hall-images', 'gallery', 'site-images') and public.is_admin())
      with check (bucket_id in ('room-images', 'hall-images', 'gallery', 'site-images') and public.is_admin())
  $p$;
  execute $p$
    create policy "Admin deletes resort images" on storage.objects
      for delete to authenticated
      using (bucket_id in ('room-images', 'hall-images', 'gallery', 'site-images') and public.is_admin())
  $p$;
exception
  when insufficient_privilege or undefined_table then
    raise notice 'Storage policies skipped (%). Create them in Dashboard → Storage → Policies — see README.', sqlerrm;
end;
$storage$;
