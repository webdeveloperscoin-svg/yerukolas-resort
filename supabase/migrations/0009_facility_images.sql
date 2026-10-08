-- =============================================================================
-- Yerukola’s Resort — 0009 photos of the physical rooms and the function hall
--
-- Room TYPES keep their photos in room_types.images (public bucket "room-images",
-- shown on the website) — unchanged. This adds photos for:
--   * each of the 7 physical rooms   → public.room_images            (admin only)
--   * the single function hall       → public.function_hall_images   (public only while the hall is active)
-- One row per photo: the Storage path, alt text and position (0 = main photo).
-- Rows are kept apart from the rooms / function_halls tables, so editing a
-- room never touches its photos and vice versa. function_halls.images (an
-- unused empty list from 0001) is left as is and not used.
--
-- Files live in a PRIVATE Storage bucket "facility-images":
--   rooms/<room id>/<file>      physical room photos — admin only
--   hall/<hall id>/<file>       function hall photos — admin, plus anyone while the hall is active
-- Being private, files are reached through signed links (the admin pages create
-- them; a future public hall page can do the same while the hall is active).
--
-- Security
--   * insert / delete / alt-text edits: active admins only (RLS: is_admin()).
--   * storage_path and owner can't be changed after insert (column privileges);
--     the order is changed only by admin_reorder_room_images / admin_reorder_hall_images.
--   * the public reads function_hall_images, and the matching files, only while
--     function_halls.status = 'active'; room_images never.
--   * rooms and the hall can't be deleted while photos exist (on delete restrict),
--     and rooms can't be deleted through the API at all (0008).
-- Error codes: NOT_AUTHORIZED, PHOTOS_CHANGED, TOO_MANY_PHOTOS
-- =============================================================================

create table if not exists public.room_images (
  id            uuid primary key default gen_random_uuid(),
  room_id       uuid        not null references public.rooms (id) on delete restrict,
  storage_path  text        not null unique,
  alt           text        check (alt is null or length(alt) <= 160),
  sort_order    int         not null default 0,
  created_by    uuid        references public.staff (id) on delete set null default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint room_images_path_check check (storage_path ~ ('^rooms/' || room_id::text || '/[A-Za-z0-9._-]{1,120}$'))
);
create index if not exists room_images_room_idx on public.room_images (room_id, sort_order);
comment on table public.room_images is
  'Photos of one physical room (admin use). File in Storage bucket facility-images; sort_order 0 = main photo.';

create table if not exists public.function_hall_images (
  id            uuid primary key default gen_random_uuid(),
  hall_id       uuid        not null references public.function_halls (id) on delete restrict,
  storage_path  text        not null unique,
  alt           text        check (alt is null or length(alt) <= 160),
  sort_order    int         not null default 0,
  created_by    uuid        references public.staff (id) on delete set null default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint function_hall_images_path_check check (storage_path ~ ('^hall/' || hall_id::text || '/[A-Za-z0-9._-]{1,120}$'))
);
create index if not exists function_hall_images_hall_idx on public.function_hall_images (hall_id, sort_order);
comment on table public.function_hall_images is
  'Photos of the function hall. Public read only while the hall is active. File in Storage bucket facility-images; sort_order 0 = main photo.';
comment on column public.function_halls.images is 'Not used — hall photos are in public.function_hall_images (0009).';

drop trigger if exists room_images_updated_at on public.room_images;
create trigger room_images_updated_at before update on public.room_images
  for each row execute function public.set_updated_at();
drop trigger if exists function_hall_images_updated_at on public.function_hall_images;
create trigger function_hall_images_updated_at before update on public.function_hall_images
  for each row execute function public.set_updated_at();

-- New photos go to the end of the list (at most 30 per room / hall)
create or replace function public.facility_images_append()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count int;
  v_next  int;
begin
  if tg_table_name = 'room_images' then
    perform pg_advisory_xact_lock(hashtext('yr_room_images_' || new.room_id::text));
    select count(*), coalesce(max(i.sort_order) + 1, 0) into v_count, v_next from public.room_images i where i.room_id = new.room_id;
  else
    perform pg_advisory_xact_lock(hashtext('yr_hall_images_' || new.hall_id::text));
    select count(*), coalesce(max(i.sort_order) + 1, 0) into v_count, v_next from public.function_hall_images i where i.hall_id = new.hall_id;
  end if;
  if v_count >= 30 then
    raise exception 'TOO_MANY_PHOTOS' using hint = 'Up to 30 photos each. Delete one before adding another.';
  end if;
  new.sort_order := v_next;
  return new;
end;
$$;

drop trigger if exists room_images_append on public.room_images;
create trigger room_images_append before insert on public.room_images
  for each row execute function public.facility_images_append();
drop trigger if exists function_hall_images_append on public.function_hall_images;
create trigger function_hall_images_append before insert on public.function_hall_images
  for each row execute function public.facility_images_append();
revoke execute on function public.facility_images_append() from public, anon, authenticated;

-- Reorder: the complete list of photo ids in the new order (first = main photo)
create or replace function public.admin_reorder_room_images(p_room_id uuid, p_image_ids uuid[])
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int := coalesce(array_length(p_image_ids, 1), 0);
begin
  if not public.is_admin() then
    raise exception 'NOT_AUTHORIZED' using hint = 'Only an active admin can change photos.';
  end if;
  perform pg_advisory_xact_lock(hashtext('yr_room_images_' || p_room_id::text));
  if v_n <> (select count(*) from public.room_images where room_id = p_room_id)
     or v_n <> (select count(distinct x) from unnest(p_image_ids) x)
     or exists (select 1 from unnest(p_image_ids) x(id)
                where not exists (select 1 from public.room_images i where i.id = x.id and i.room_id = p_room_id)) then
    raise exception 'PHOTOS_CHANGED' using hint = 'The photos were changed somewhere else. Reload the page and try again.';
  end if;
  update public.room_images i set sort_order = x.ord - 1
  from unnest(p_image_ids) with ordinality x(id, ord)
  where i.id = x.id and i.sort_order is distinct from x.ord - 1;
  return v_n;
end;
$$;

create or replace function public.admin_reorder_hall_images(p_hall_id uuid, p_image_ids uuid[])
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int := coalesce(array_length(p_image_ids, 1), 0);
begin
  if not public.is_admin() then
    raise exception 'NOT_AUTHORIZED' using hint = 'Only an active admin can change photos.';
  end if;
  perform pg_advisory_xact_lock(hashtext('yr_hall_images_' || p_hall_id::text));
  if v_n <> (select count(*) from public.function_hall_images where hall_id = p_hall_id)
     or v_n <> (select count(distinct x) from unnest(p_image_ids) x)
     or exists (select 1 from unnest(p_image_ids) x(id)
                where not exists (select 1 from public.function_hall_images i where i.id = x.id and i.hall_id = p_hall_id)) then
    raise exception 'PHOTOS_CHANGED' using hint = 'The photos were changed somewhere else. Reload the page and try again.';
  end if;
  update public.function_hall_images i set sort_order = x.ord - 1
  from unnest(p_image_ids) with ordinality x(id, ord)
  where i.id = x.id and i.sort_order is distinct from x.ord - 1;
  return v_n;
end;
$$;

revoke execute on function public.admin_reorder_room_images(uuid, uuid[]) from public, anon;
revoke execute on function public.admin_reorder_hall_images(uuid, uuid[]) from public, anon;
grant  execute on function public.admin_reorder_room_images(uuid, uuid[]) to authenticated;
grant  execute on function public.admin_reorder_hall_images(uuid, uuid[]) to authenticated;

-- Is this Storage path a photo of the hall while it is active? (used by the storage policy)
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
  );
$$;
revoke execute on function public.facility_image_is_public(text) from public;
grant  execute on function public.facility_image_is_public(text) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- Row-level security and privileges
-- -----------------------------------------------------------------------------
alter table public.room_images          enable row level security;
alter table public.function_hall_images enable row level security;

drop policy if exists "Admin manages room photos" on public.room_images;
create policy "Admin manages room photos"
  on public.room_images for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Public reads photos of the active hall" on public.function_hall_images;
create policy "Public reads photos of the active hall"
  on public.function_hall_images for select to anon, authenticated
  using (exists (select 1 from public.function_halls h where h.id = hall_id and h.status = 'active') or public.is_admin());
drop policy if exists "Admin manages hall photos" on public.function_hall_images;
create policy "Admin manages hall photos"
  on public.function_hall_images for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

revoke all on table public.room_images, public.function_hall_images from anon, authenticated;
grant select on table public.function_hall_images to anon;
grant select, delete on table public.room_images, public.function_hall_images to authenticated;
grant insert (room_id, storage_path, alt) on table public.room_images to authenticated;
grant insert (hall_id, storage_path, alt) on table public.function_hall_images to authenticated;
grant update (alt) on table public.room_images, public.function_hall_images to authenticated;

-- -----------------------------------------------------------------------------
-- admin_rooms: unchanged, plus each room's photo count and main photo path
-- -----------------------------------------------------------------------------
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
    order by ri.sort_order, ri.created_at limit 1) as primary_image_path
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
  'Admin view of the physical rooms with today''s and the next booking, today''s maintenance block, upcoming bookings and photos. security_invoker: admin only.';
revoke all on public.admin_rooms from public, anon, authenticated;
grant select on public.admin_rooms to authenticated;

-- -----------------------------------------------------------------------------
-- Storage: private bucket "facility-images" (images only, 5 MB) and its policies.
-- Wrapped like 0002: if your project doesn't allow this from SQL, create the
-- bucket (private) and the two policies in the dashboard — see README.
-- -----------------------------------------------------------------------------
do $bucket$
begin
  insert into storage.buckets (id, name, public) values ('facility-images', 'facility-images', false)
  on conflict (id) do update set public = false;
  begin
    update storage.buckets
       set file_size_limit = 5242880, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
     where id = 'facility-images';
  exception when undefined_column then
    raise notice 'facility-images size/type limits skipped (%). Set them in Storage → facility-images → Edit bucket.', sqlerrm;
  end;
exception
  when insufficient_privilege or undefined_table then
    raise notice 'Bucket creation skipped (%). Create a PRIVATE bucket "facility-images" in the dashboard.', sqlerrm;
end;
$bucket$;

do $storage$
begin
  execute 'drop policy if exists "Admin manages facility photos" on storage.objects';
  execute 'drop policy if exists "Public reads photos of the active hall" on storage.objects';
  execute $p$
    create policy "Admin manages facility photos" on storage.objects
      for all to authenticated
      using (bucket_id = 'facility-images' and public.is_admin())
      with check (bucket_id = 'facility-images' and public.is_admin())
  $p$;
  execute $p$
    create policy "Public reads photos of the active hall" on storage.objects
      for select to anon, authenticated
      using (bucket_id = 'facility-images' and public.facility_image_is_public(name))
  $p$;
exception
  when insufficient_privilege or undefined_table then
    raise notice 'Storage policies skipped (%). Create them in Dashboard → Storage → Policies — see README.', sqlerrm;
end;
$storage$;
