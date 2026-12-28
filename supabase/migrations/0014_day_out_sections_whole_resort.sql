-- =============================================================================
-- Yerukola’s Resort — 0014: day-out bookings, function hall sections,
-- whole-resort group bookings (phase b, database part)
--
-- Run AFTER migrations 0001–0013.
--
-- BEFORE YOU RUN: set check-in, check-out, day-out start and day-out end times
-- in Settings. Bookings are refused (TIMES_NOT_SET) until they are set, because
-- the times decide when a stay starts and ends. Nothing here invents a time.
--
-- 1. Day-out bookings
--    - A day-out is one date, from a start time to an end time (both set per
--      room type's resort defaults in Settings).
--    - bookings.stay_period (timestamps) decides overlaps. A day-out may share a
--      room with an overnight stay on the same date as long as the times do not
--      overlap (e.g. overnight checks out 11:00, day-out 12:00–17:00 is fine).
--    - The old date-only exclusion is replaced by the timestamp one. Existing
--      stays keep their dates; their times fall back to midnight until the
--      owner's check-in/check-out times apply to them.
--    - Day-out price: room_types.day_out_price (empty until the owner sets it).
--
-- 2. Function hall sections (partial hall booking)
--    - hall_sections: "Full Hall" (seeded, backfills existing bookings) plus
--      sections the owner creates (e.g. Left, Right). Each section has its own
--      rate and pricing unit; a section with no rate is not priced.
--    - A full-hall booking blocks every section. A section booking blocks its
--      own section and the full hall. Two different sections can be booked at
--      the same time. The cleaning gap applies per section.
--    - The overlap check is a trigger with an advisory lock (replaces the old
--      single-hall exclusion constraint).
--
-- 3. Whole-resort bookings
--    - One booking per active room, all sharing a group_id. Each room keeps its
--      own price (the total is the sum). All rooms show as booked on the dates,
--      because every room has its own booking.
--    - Deleting or restoring one booking of a group is refused; the whole group
--      is deleted or restored together.
--
-- Security: all new tables have RLS; admin write functions call admin_assert().
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Day-out bookings
-- -----------------------------------------------------------------------------
alter table public.room_types
  add column if not exists day_out_enabled boolean not null default false,
  add column if not exists day_out_price   numeric(10,2) check (day_out_price is null or day_out_price >= 0);

alter table public.bookings
  add column if not exists booking_type text not null default 'overnight'
    check (booking_type in ('overnight', 'day_out')),
  add column if not exists check_in_time  time,
  add column if not exists check_out_time time,
  add column if not exists stay_period    tsrange,
  add column if not exists group_id       uuid,
  add column if not exists is_whole_resort boolean not null default false;

create index if not exists bookings_group_id_idx on public.bookings (group_id) where group_id is not null;

-- Compute the stay's start and end (resort-local timestamps) from the dates and times.
-- admin_create_day_out sets yr.as_day_out = 'HH:MM:SS|HH:MM:SS' so the row is a day-out from its first insert.
create or replace function public.bookings_set_stay_period()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  s     public.settings;
  v_win text := nullif(current_setting('yr.as_day_out', true), '');
  v_ci  time;
  v_co  time;
begin
  select * into s from public.settings limit 1;

  if v_win is not null then
    new.booking_type := 'day_out';
    v_ci := split_part(v_win, '|', 1)::time;
    v_co := split_part(v_win, '|', 2)::time;
  end if;

  if new.booking_type = 'day_out' then
    if new.check_out <> new.check_in + 1 then
      raise exception 'DAY_OUT_DATES' using hint = 'A day-out uses one date only.';
    end if;
    v_ci := coalesce(v_ci, new.check_in_time, s.day_out_start_time);
    v_co := coalesce(v_co, new.check_out_time, s.day_out_end_time);
    if v_ci is null or v_co is null then
      raise exception 'TIMES_NOT_SET' using hint = 'Set the day-out start and end times in Settings first.';
    end if;
    if v_co <= v_ci then
      raise exception 'DAY_OUT_TIMES' using hint = 'The day-out end time must be after its start time.';
    end if;
    new.stay_period := tsrange(new.check_in + v_ci, new.check_in + v_co, '[)');
  else
    v_ci := coalesce(new.check_in_time, s.check_in_time);
    v_co := coalesce(new.check_out_time, s.check_out_time);
    if v_ci is null or v_co is null then
      raise exception 'TIMES_NOT_SET' using hint = 'Set check-in and check-out times in Settings first.';
    end if;
    new.stay_period := tsrange(new.check_in + v_ci, new.check_out + v_co, '[)');
  end if;

  new.check_in_time := v_ci;
  new.check_out_time := v_co;
  return new;
end;
$$;

drop trigger if exists bookings_set_stay_period on public.bookings;
create trigger bookings_set_stay_period
  before insert or update of check_in, check_out, check_in_time, check_out_time, booking_type on public.bookings
  for each row execute function public.bookings_set_stay_period();

-- Existing rows: their stay starts and ends at the owner's times if known, else midnight
-- (the old date-only meaning). Rows are not touched by status changes afterwards.
update public.bookings b
   set stay_period = tsrange(
         b.check_in + coalesce(b.check_in_time, (select s.check_in_time from public.settings s limit 1), time '00:00'),
         b.check_out + coalesce(b.check_out_time, (select s.check_out_time from public.settings s limit 1), time '00:00'),
         '[)')
 where b.stay_period is null;

alter table public.bookings alter column stay_period set not null;

-- Replace the date-only overlap rule with the timestamp rule (same constraint name).
alter table public.bookings drop constraint if exists bookings_no_overlap;
alter table public.bookings add constraint bookings_no_overlap
  exclude using gist (room_id with =, stay_period with &&)
  where (status in ('pending', 'confirmed', 'checked_in') and deleted_at is null);
comment on constraint bookings_no_overlap on public.bookings is
  'No two live bookings may share a room at the same time (timestamps). Overnight stays and day-outs may share a date when their times do not overlap.';

-- Day-out pricing and creation (admin only).
create or replace function public.admin_set_day_out(p_room_type_id uuid, p_enabled boolean, p_price numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.admin_assert();
  if p_enabled and p_price is null then
    raise exception 'DAY_OUT_PRICE_REQUIRED' using hint = 'Enter the day-out price before turning day-outs on.';
  end if;
  update public.room_types set day_out_enabled = p_enabled, day_out_price = p_price where id = p_room_type_id;
  if not found then raise exception 'ROOM_TYPE_NOT_FOUND'; end if;
end;
$$;

create or replace function public.admin_create_day_out(
  p_room_id     uuid,
  p_day         date,
  p_guests      int,
  p_full_name   text,
  p_phone       text,
  p_source      public.booking_source default 'walk_in',
  p_start       time default null,
  p_end         time default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type   uuid;
  v_price  numeric;
  v_on     boolean;
  s        public.settings;
  v_ci     time;
  v_co     time;
  v_res    jsonb;
  v_id     uuid;
begin
  perform public.admin_assert();

  select rt.id, rt.day_out_price, rt.day_out_enabled into v_type, v_price, v_on
    from public.rooms r join public.room_types rt on rt.id = r.room_type_id
   where r.id = p_room_id;
  if v_type is null then raise exception 'ROOM_NOT_FOUND'; end if;
  if not v_on or v_price is null then
    raise exception 'DAY_OUT_NOT_PRICED' using hint = 'Turn on day-outs and set the day-out price for this room type first.';
  end if;

  select * into s from public.settings limit 1;
  v_ci := coalesce(p_start, s.day_out_start_time);
  v_co := coalesce(p_end, s.day_out_end_time);
  if v_ci is null or v_co is null then
    raise exception 'TIMES_NOT_SET' using hint = 'Set the day-out start and end times in Settings first.';
  end if;

  -- Same guest, room and availability rules as an overnight booking, but the row is stored
  -- as a day-out with its own window from the first insert (see bookings_set_stay_period).
  perform set_config('yr.as_day_out', v_ci::text || '|' || v_co::text, true);
  begin
    v_res := public.admin_create_booking(v_type, p_room_id, p_day, p_day + 1, p_guests,
                                         p_full_name, p_phone, null, null, null, p_source, false);
  exception
    when exclusion_violation then
      perform set_config('yr.as_day_out', '', true);
      raise exception 'DAY_OUT_CONFLICT' using
        hint = 'The room is busy for part of that time. Choose a later start or an earlier end.';
    when others then
      perform set_config('yr.as_day_out', '', true);
      raise;
  end;
  perform set_config('yr.as_day_out', '', true);
  v_id := (v_res->>'id')::uuid;
  update public.bookings set price_per_night = v_price where id = v_id;

  return jsonb_build_object('id', v_id, 'booking_type', 'day_out', 'starts', v_ci, 'ends', v_co, 'price', v_price);
end;
$$;

-- -----------------------------------------------------------------------------
-- 2. Function hall sections
-- -----------------------------------------------------------------------------
create table if not exists public.hall_sections (
  id            uuid primary key default gen_random_uuid(),
  hall_id       uuid        not null references public.function_halls (id) on delete restrict,
  name          text        not null check (length(trim(name)) between 1 and 60),
  is_full_hall  boolean     not null default false,
  pricing_unit  public.hall_pricing_unit not null default 'per_hour',
  rate          numeric(10,2) check (rate is null or rate >= 0),           -- null = not priced yet
  min_hours     numeric(4,2) check (min_hours is null or (min_hours > 0 and min_hours <= 24)),
  sort_order    int         not null default 0,
  is_active     boolean     not null default true,
  deleted_at    timestamptz,
  deleted_by    uuid        references public.staff (id) on delete set null,
  delete_reason text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint hall_sections_delete_stamped check ((deleted_at is null) = (delete_reason is null))
);
create unique index if not exists hall_sections_one_full_hall
  on public.hall_sections (hall_id) where is_full_hall and deleted_at is null;
create unique index if not exists hall_sections_unique_name
  on public.hall_sections (hall_id, lower(name)) where deleted_at is null;
create trigger hall_sections_updated_at before update on public.hall_sections
  for each row execute function public.set_updated_at();

-- Seed the full hall from the existing single hall (once).
insert into public.hall_sections (hall_id, name, is_full_hall, pricing_unit, rate, min_hours, sort_order)
select h.id, 'Full Hall', true, h.pricing_unit, h.rate, h.min_hours, 0
  from public.function_halls h
 where not exists (select 1 from public.hall_sections s where s.hall_id = h.id and s.is_full_hall);

alter table public.hall_bookings add column if not exists section_id uuid references public.hall_sections (id) on delete restrict;
update public.hall_bookings hb
   set section_id = (select s.id from public.hall_sections s where s.hall_id = hb.hall_id and s.is_full_hall and s.deleted_at is null limit 1)
 where hb.section_id is null;
alter table public.hall_bookings alter column section_id set not null;
create index if not exists hall_bookings_section_idx on public.hall_bookings (section_id);

-- Replace the single-hall exclusion with the section-aware trigger.
alter table public.hall_bookings drop constraint if exists hall_bookings_no_overlap;

create or replace function public.hall_bookings_section_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_new_full boolean;
  v_blocked  tsrange;
begin
  if tg_op = 'INSERT' and new.section_id is null then
    new.section_id := coalesce(
      nullif(current_setting('yr.hall_section', true), '')::uuid,
      (select s.id from public.hall_sections s where s.hall_id = new.hall_id and s.is_full_hall and s.deleted_at is null limit 1));
  end if;

  if new.deleted_at is not null or new.status not in ('pending', 'confirmed', 'in_progress') then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext('yr_hall_' || new.hall_id::text));
  select s.is_full_hall into v_new_full from public.hall_sections s where s.id = new.section_id;
  v_blocked := public.hall_slot_range(new.event_date, new.start_time, new.end_time, new.buffer_minutes);

  if exists (
    select 1
      from public.hall_bookings o
      join public.hall_sections os on os.id = o.section_id
     where o.hall_id = new.hall_id
       and o.id <> new.id
       and o.deleted_at is null
       and o.status in ('pending', 'confirmed', 'in_progress')
       and o.blocked_period && v_blocked
       and (os.is_full_hall or coalesce(v_new_full, false) or o.section_id = new.section_id)
  ) then
    raise exception 'HALL_BOOKED' using
      hint = 'The function hall, or this section, is already booked for that time, including the cleaning gap.';
  end if;
  return new;
end;
$$;

drop trigger if exists hall_bookings_section_guard on public.hall_bookings;
create trigger hall_bookings_section_guard
  before insert or update on public.hall_bookings
  for each row execute function public.hall_bookings_section_guard();

alter table public.hall_sections enable row level security;
revoke all on public.hall_sections from public, anon, authenticated;
grant select on public.hall_sections to anon, authenticated;
create policy "Public reads active hall sections" on public.hall_sections
  for select to anon, authenticated using (is_active and deleted_at is null);
create policy "Admin reads all hall sections" on public.hall_sections
  for select to authenticated using (public.is_admin());

create or replace function public.admin_create_hall_section(
  p_name         text,
  p_pricing_unit public.hall_pricing_unit default 'per_hour',
  p_rate         numeric default null,
  p_min_hours    numeric default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id   uuid;
  v_hall uuid;
  v_name text := trim(coalesce(p_name, ''));
begin
  perform public.admin_assert();
  if length(v_name) = 0 then raise exception 'SECTION_NAME_REQUIRED'; end if;
  select id into v_hall from public.function_halls limit 1;
  if exists (select 1 from public.hall_sections s where s.hall_id = v_hall and lower(s.name) = lower(v_name) and s.deleted_at is null) then
    raise exception 'SECTION_NAME_TAKEN' using hint = 'A section with this name already exists.';
  end if;
  insert into public.hall_sections (hall_id, name, is_full_hall, pricing_unit, rate, min_hours, sort_order)
  values (v_hall, v_name, false, p_pricing_unit, p_rate, p_min_hours,
          (select coalesce(max(s.sort_order), 0) + 1 from public.hall_sections s where s.hall_id = v_hall))
  returning id into v_id;
  return v_id;
end;
$$;

-- Hall booking in a chosen section (wraps admin_create_hall_booking, same rules).
create or replace function public.admin_create_hall_booking_in_section(
  p_section_id            uuid,
  p_event_date            date,
  p_start_time            time,
  p_end_time              time,
  p_expected_attendees    int,
  p_full_name             text,
  p_phone                 text,
  p_email                 text default null,
  p_event_type            text default null,
  p_organisation          text default null,
  p_special_requirements  text default null,
  p_internal_notes        text default null,
  p_source                public.booking_source default 'walk_in',
  p_confirm               boolean default true,
  p_guest_id              uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  sec public.hall_sections;
  v   jsonb;
begin
  perform public.admin_assert();
  select * into sec from public.hall_sections where id = p_section_id and deleted_at is null and is_active;
  if not found then raise exception 'SECTION_NOT_FOUND' using hint = 'Choose an active section.'; end if;
  if sec.rate is null then
    raise exception 'SECTION_NOT_PRICED' using hint = 'Set the rate for this section first.';
  end if;

  perform set_config('yr.hall_section', sec.id::text, true);
  begin
    v := public.admin_create_hall_booking(p_event_date, p_start_time, p_end_time, p_expected_attendees,
                                          p_full_name, p_phone, p_email, p_event_type, p_organisation,
                                          p_special_requirements, p_internal_notes, p_source,
                                          sec.pricing_unit, sec.rate, null, p_confirm, p_guest_id);
  exception when others then
    perform set_config('yr.hall_section', '', true);
    raise;
  end;
  perform set_config('yr.hall_section', '', true);
  return v;
end;
$$;

-- -----------------------------------------------------------------------------
-- 3. Whole-resort group bookings
-- -----------------------------------------------------------------------------
-- A booking that belongs to a group cannot be deleted or restored on its own.
create or replace function public.admin_delete_booking(p_booking_id uuid, p_reason text, p_confirm text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  b        public.bookings;
  v_reason text := trim(coalesce(p_reason, ''));
begin
  perform public.admin_assert();
  if p_confirm is distinct from 'DELETE' then
    raise exception 'CONFIRM_REQUIRED' using hint = 'Type DELETE to confirm.';
  end if;
  if length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED' using hint = 'Give a short reason for the deletion.';
  end if;

  select * into b from public.bookings where id = p_booking_id for update;
  if not found then raise exception 'BOOKING_NOT_FOUND'; end if;
  if b.deleted_at is not null then raise exception 'ALREADY_DELETED'; end if;
  if b.group_id is not null and coalesce(current_setting('yr.group_action', true), '') <> 'on' then
    raise exception 'WHOLE_RESORT_GROUP' using hint = 'This is part of a whole-resort booking. Delete the whole group instead.';
  end if;
  if b.status in ('checked_in', 'checked_out') then
    raise exception 'BOOKING_STARTED' using hint = 'The guest has checked in. Check out or cancel the booking instead.';
  end if;
  if exists (select 1 from public.payments p where p.booking_id = b.id and p.deleted_at is null and not p.is_void)
     or exists (select 1 from public.invoices i where i.booking_id = b.id and not i.is_void) then
    raise exception 'HAS_PAYMENTS_OR_INVOICE' using
      hint = 'This booking has payments or an invoice. Void the invoice and remove the payments first.';
  end if;

  update public.bookings
     set status = 'cancelled',
         cancelled_at = coalesce(cancelled_at, now()),
         cancelled_by = coalesce(cancelled_by, auth.uid()),
         cancellation_reason = coalesce(cancellation_reason, 'Deleted: ' || v_reason),
         deleted_at = now(),
         deleted_by = auth.uid(),
         delete_reason = v_reason,
         deleted_from_status = b.status
   where id = b.id;
end;
$$;

create or replace function public.admin_restore_booking(p_booking_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  b         public.bookings;
  v_target  public.booking_status;
begin
  perform public.admin_assert();
  select * into b from public.bookings where id = p_booking_id for update;
  if not found then raise exception 'BOOKING_NOT_FOUND'; end if;
  if b.deleted_at is null then raise exception 'NOT_DELETED'; end if;
  if b.group_id is not null and coalesce(current_setting('yr.group_action', true), '') <> 'on' then
    raise exception 'WHOLE_RESORT_GROUP' using hint = 'This is part of a whole-resort booking. Restore the whole group instead.';
  end if;
  if exists (select 1 from public.rooms r where r.id = b.room_id and r.status = 'inactive') then
    raise exception 'ROOM_INACTIVE' using hint = 'This room is closed. Make it active or move the booking to another room first.';
  end if;

  v_target := case when b.deleted_from_status = 'cancelled' then 'cancelled'::public.booking_status else 'pending'::public.booking_status end;
  begin
    update public.bookings
       set status = v_target,
           cancelled_at = case when v_target = 'cancelled' then cancelled_at else null end,
           cancelled_by = case when v_target = 'cancelled' then cancelled_by else null end,
           cancellation_reason = case when v_target = 'cancelled' then cancellation_reason else null end,
           deleted_at = null, deleted_by = null, delete_reason = null, deleted_from_status = null
     where id = b.id;
  exception when exclusion_violation then
    raise exception 'RESTORE_CONFLICT' using
      hint = 'The room is now booked for these dates. Move or cancel the other booking, then restore this one.';
  end;
end;
$$;

-- Whole-resort booking: one booking per active room, sharing a group_id.
create or replace function public.admin_create_whole_resort_booking(
  p_check_in   date,
  p_check_out  date,
  p_guests     int,
  p_full_name  text,
  p_phone      text,
  p_source     public.booking_source default 'phone'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  g          uuid := gen_random_uuid();
  r          record;
  v          jsonb;
  remaining  int := p_guests;
  gs         int;
  n_active   int;
  n_free     int;
  v_busy     text;
  v_places   int;
  v_count    int := 0;
  v_total    numeric := 0;
begin
  perform public.admin_assert();
  if p_check_out <= p_check_in then raise exception 'INVALID_DATES'; end if;
  if p_guests is null or p_guests < 1 then raise exception 'INVALID_GUESTS'; end if;

  select count(*) into n_active from public.rooms where status = 'active';
  if n_active = 0 then raise exception 'NO_ACTIVE_ROOMS'; end if;
  select count(*) into n_free from public.admin_free_rooms(p_check_in, p_check_out);
  if n_free <> n_active then
    select string_agg(rm.name, ', ' order by rm.sort_order) into v_busy
      from public.rooms rm
     where rm.status = 'active'
       and rm.id not in (select f.room_id from public.admin_free_rooms(p_check_in, p_check_out) f);
    raise exception 'WHOLE_RESORT_NOT_FREE' using hint = format('These rooms are not free for all those dates: %s.', v_busy);
  end if;

  select coalesce(sum(t.max_guests), 0) into v_places
    from public.rooms rm join public.room_types t on t.id = rm.room_type_id where rm.status = 'active';
  if p_guests > v_places then
    raise exception 'TOO_MANY_GUESTS' using hint = format('The whole resort sleeps %s.', v_places);
  end if;

  perform set_config('yr.group_action', 'on', true);
  for r in
    select rm.id, rm.room_type_id, t.max_guests
      from public.rooms rm join public.room_types t on t.id = rm.room_type_id
     where rm.status = 'active'
     order by rm.sort_order
  loop
    gs := greatest(1, least(r.max_guests, remaining));
    remaining := greatest(0, remaining - gs);
    v := public.admin_create_booking(r.room_type_id, r.id, p_check_in, p_check_out, gs,
                                     p_full_name, p_phone, null, null, null, p_source, false);
    update public.bookings set group_id = g, is_whole_resort = true where id = (v->>'id')::uuid;
    v_count := v_count + 1;
    v_total := v_total + coalesce((select b.price_per_night * b.nights from public.bookings b where b.id = (v->>'id')::uuid), 0);
  end loop;
  perform set_config('yr.group_action', '', true);

  return jsonb_build_object('group_id', g, 'rooms', v_count, 'guests', p_guests, 'estimated_total', v_total);
end;
$$;

create or replace function public.admin_delete_whole_resort_group(p_group_id uuid, p_reason text, p_confirm text)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  b     public.bookings;
  n     int := 0;
begin
  perform public.admin_assert();
  if p_confirm is distinct from 'DELETE' then raise exception 'CONFIRM_REQUIRED' using hint = 'Type DELETE to confirm.'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'REASON_REQUIRED'; end if;
  perform set_config('yr.group_action', 'on', true);
  for b in select * from public.bookings where group_id = p_group_id and deleted_at is null order by check_in loop
    perform public.admin_delete_booking(b.id, p_reason, 'DELETE');
    n := n + 1;
  end loop;
  perform set_config('yr.group_action', '', true);
  if n = 0 then raise exception 'GROUP_NOT_FOUND_OR_DELETED'; end if;
  return n;
end;
$$;

create or replace function public.admin_restore_whole_resort_group(p_group_id uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.bookings;
  n int := 0;
begin
  perform public.admin_assert();
  perform set_config('yr.group_action', 'on', true);
  for b in select * from public.bookings where group_id = p_group_id and deleted_at is not null order by check_in loop
    perform public.admin_restore_booking(b.id);
    n := n + 1;
  end loop;
  perform set_config('yr.group_action', '', true);
  if n = 0 then raise exception 'GROUP_NOT_FOUND_OR_NOT_DELETED'; end if;
  return n;
end;
$$;

-- -----------------------------------------------------------------------------
-- Grants: the app calls these; each checks admin_assert(); visitors cannot.
-- -----------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'admin_set_day_out(uuid, boolean, numeric)',
    'admin_create_day_out(uuid, date, int, text, text, public.booking_source, time, time)',
    'admin_create_hall_section(text, public.hall_pricing_unit, numeric, numeric)',
    'admin_create_hall_booking_in_section(uuid, date, time, time, int, text, text, text, text, text, text, text, public.booking_source, boolean, uuid)',
    'admin_create_whole_resort_booking(date, date, int, text, text, public.booking_source)',
    'admin_delete_whole_resort_group(uuid, text, text)',
    'admin_restore_whole_resort_group(uuid)',
    'admin_delete_booking(uuid, text, text)',
    'admin_restore_booking(uuid)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Only one booking of a group may not be deleted on its own; the public website never calls these.
comment on function public.admin_create_whole_resort_booking(date, date, int, text, text, public.booking_source) is
  'Creates one booking per active room sharing a group_id. Refuses if any active room is not free for all the dates.';

-- -----------------------------------------------------------------------------
-- 7. Hall pre-check made section-aware (0012 treated the hall as one unit, which
--    blocked partial bookings). The hall_bookings_section_guard trigger now does the
--    overlap check for every section, including the cleaning gap, and raises the same
--    HALL_BOOKED code. Everything else in this check is unchanged from 0012.
-- -----------------------------------------------------------------------------
create or replace function public.admin_hall_slot_problem(
  p_date date, p_start time, p_end time, p_ignore uuid, out code text, out hint text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s      public.settings;
  h      public.function_halls;
  v_slot tsrange;
  v_hours numeric;
begin
  select * into s from public.settings limit 1;
  select * into h from public.function_halls limit 1;
  if h.id is null or h.status <> 'active' then
    code := 'HALL_CLOSED'; hint := 'The function hall is not active (Admin → Function Hall → Status).'; return;
  end if;
  if p_date is null or p_start is null or p_end is null or p_start = p_end then
    code := 'INVALID_TIMES'; hint := 'Choose the event date, a start time and a different end time.'; return;
  end if;
  if p_date + p_start <= public.resort_now() then
    code := 'IN_THE_PAST'; hint := 'The event must start in the future.'; return;
  end if;
  v_hours := extract(epoch from (p_end - p_start + case when p_end < p_start then interval '24 hours' else interval '0' end)) / 3600;
  if h.pricing_unit = 'per_hour' and h.min_hours is not null and v_hours < h.min_hours then
    code := 'BELOW_MIN_HOURS'; hint := format('The hall is booked for at least %s hours.', h.min_hours); return;
  end if;
  v_slot := public.hall_slot_range(p_date, p_start, p_end, s.hall_buffer_minutes);
  if exists (select 1 from public.hall_blocks b where b.hall_id = h.id and b.during && v_slot) then
    code := 'HALL_BLOCKED'; hint := 'The hall is closed during part of this time.'; return;
  end if;
end;
$$;

