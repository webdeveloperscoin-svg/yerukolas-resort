-- =============================================================================
-- Yerukola’s Resort — 0008 room management guards
--
-- Step 9 lets the admin edit room types, physical rooms, maintenance blocks and
-- room images from /admin/rooms. The tables already have every field needed
-- (room_types, rooms, room_blocks, images as a JSON list on room_types) and the
-- existing policies already allow only an active admin to change them, so no
-- table or column is added. What was missing are guards that keep existing and
-- future bookings consistent whichever way the data is edited:
--
--   rooms_booking_guard        a room that still has a current or upcoming booking
--                              can't be switched to another room type (the booking
--                              was made for its current type) — move the booking first
--   room_types_capacity_guard  a room type's capacity can't drop below the party
--                              size of an upcoming booking of that type
--   no deletes                 rooms and room types are never deleted through the
--                              API (history keeps referring to them) — set them
--                              inactive instead
--   room-images bucket         limited to JPEG / PNG / WebP images up to 5 MB
--   room_blocks_check_bookings now names the booking that is in the way
--   admin_rooms                gains today's maintenance block, the number of
--                              upcoming bookings and whether the room type is active
--                              (new columns appended; existing columns unchanged)
--
-- Already enforced before this migration (unchanged):
--   rooms_enforce_limit        no more physical rooms than settings.max_physical_rooms
--   room_blocks_check_bookings a maintenance block can't be placed over a booking
--                              (kept; only its message is improved below)
--   bookings keep their frozen price_per_night — editing base_price never changes them
--
-- Error codes (message) with a readable hint: ROOM_HAS_BOOKINGS, CAPACITY_CONFLICT
-- =============================================================================

-- A booking "still to happen" for a room: pending / confirmed / checked_in that
-- hasn't ended (checked-in guests always count, even past their planned date).
-- Such a booking was made for the room's type, so the room can't move to another
-- type under it. (Putting the room into maintenance / inactive stays possible —
-- the admin page lists those bookings first, and confirming / checking in /
-- assigning already refuse a room that is out of use, so they get moved.)
create or replace function public.rooms_booking_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count int;
  v_first text;
begin
  if new.room_type_id is not distinct from old.room_type_id then
    return new;
  end if;

  select count(*), min(b.reference) into v_count, v_first
  from public.bookings b
  where b.room_id = old.id
    and (b.status = 'checked_in' or (b.status in ('pending', 'confirmed') and b.check_out > public.resort_today()));

  if v_count > 0 then
    raise exception 'ROOM_HAS_BOOKINGS' using
      hint = format('%s has %s current or upcoming booking%s (e.g. %s). Move %s to another room before changing its room type.',
                    old.name, v_count, case when v_count = 1 then '' else 's' end, v_first,
                    case when v_count = 1 then 'it' else 'them' end);
  end if;
  return new;
end;
$$;

drop trigger if exists rooms_booking_guard on public.rooms;
create trigger rooms_booking_guard
  before update of room_type_id on public.rooms
  for each row execute function public.rooms_booking_guard();

create or replace function public.room_types_capacity_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ref    text;
  v_guests int;
begin
  if new.max_guests >= old.max_guests then
    return new;
  end if;
  select b.reference, b.guests into v_ref, v_guests
  from public.bookings b
  where b.room_type_id = old.id
    and b.guests > new.max_guests
    and (b.status = 'checked_in' or (b.status in ('pending', 'confirmed') and b.check_out > public.resort_today()))
  order by b.guests desc
  limit 1;
  if v_ref is not null then
    raise exception 'CAPACITY_CONFLICT' using
      hint = format('Booking %s is for %s guests. Capacity can’t go below that while it is upcoming.', v_ref, v_guests);
  end if;
  return new;
end;
$$;

drop trigger if exists room_types_capacity_guard on public.room_types;
create trigger room_types_capacity_guard
  before update of max_guests on public.room_types
  for each row execute function public.room_types_capacity_guard();

revoke execute on function public.rooms_booking_guard()       from public, anon, authenticated;
revoke execute on function public.room_types_capacity_guard() from public, anon, authenticated;

-- Archive instead of delete (bookings, invoices and history refer to these rows)
revoke delete on table public.rooms, public.room_types from authenticated;

-- Room images: images only, at most 5 MB each (skipped where the columns or
-- permission aren't available — the admin page validates the same rules)
do $bucket$
begin
  update storage.buckets
     set file_size_limit = 5242880,
         allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
   where id = 'room-images';
exception
  when undefined_column or undefined_table or insufficient_privilege then
    raise notice 'room-images bucket limits skipped (%). Set them in Dashboard → Storage → room-images → Edit bucket.', sqlerrm;
end;
$bucket$;

-- A maintenance block still can't overlap a booking; the message now says which one
create or replace function public.room_blocks_check_bookings()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_ref text;
  v_ci  date;
  v_co  date;
begin
  perform pg_advisory_xact_lock(hashtext('yr_room_' || new.room_id::text));
  select bk.reference, bk.check_in, bk.check_out into v_ref, v_ci, v_co
  from public.bookings bk
  where bk.room_id = new.room_id
    and bk.status in ('pending', 'confirmed', 'checked_in')
    and bk.stay && daterange(new.start_date, new.end_date, '[)')
  order by bk.check_in
  limit 1;
  if v_ref is not null then
    raise exception 'BOOKING_CONFLICT' using
      hint = format('Booking %s (%s to %s) is in this room on some of these dates. Move or cancel it before blocking the room.',
                    v_ref, to_char(v_ci, 'DD Mon YYYY'), to_char(v_co, 'DD Mon YYYY'));
  end if;
  return new;
end;
$$;
revoke execute on function public.room_blocks_check_bookings() from public, anon, authenticated;

-- admin_rooms: same columns as before, plus today's block and upcoming bookings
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
  r.updated_at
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
  'Admin view of the physical rooms with today''s and the next booking, today''s maintenance block and upcoming bookings. security_invoker: admin only.';
revoke all on public.admin_rooms from public, anon, authenticated;
grant select on public.admin_rooms to authenticated;
