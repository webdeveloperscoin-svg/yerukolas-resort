-- =============================================================================
-- Yerukola’s Resort — 0006 actual check-in and check-out (admin)
--
-- Step 6: staff record when a guest actually arrives and leaves.
--
--   admin_check_in(booking, expected_room)   confirmed  → checked_in
--   admin_check_out(booking)                 checked_in → checked_out
--
-- Both are SECURITY DEFINER functions that check is_admin(), lock the booking
-- and validate on the server. The status change itself still goes through the
-- existing bookings_status_workflow trigger, which stamps
--   actual_check_in_at / checked_in_by    (check-in)
--   actual_check_out_at / checked_out_by  (check-out)
-- with now() and the logged-in admin (auth.uid()).
--
-- The planned stay (check_in / check_out dates chosen by the guest) is NEVER
-- changed here: actual times are separate operational records.
--
-- Room state: the schema has no "occupied" column — occupancy is derived from
-- bookings (a checked_in booking occupies its room; admin_rooms shows it).
-- rooms.status (active / maintenance / inactive) is a facility setting and is
-- not touched, so check-out frees the room for new bookings automatically,
-- unless it is under maintenance or blocked. The function hall is a separate
-- entity and is never read or written by these functions.
--
-- Rules
--   CHECK IN  — admin; status confirmed; the room shown to staff is still the
--               assigned room; resort date is on/after the planned check-in date
--               (no check-in on an earlier date) and before the planned check-out
--               date; the room is active, not blocked, and not still occupied by
--               another checked-in guest; the party fits the room type.
--               Arriving before the configured check-in time on the arrival day
--               is allowed and reported as an early check-in.
--   CHECK OUT — admin; status checked_in. Any time: an early departure or a late
--               check-out is allowed and reported, the planned dates stay as booked.
--
-- Error codes (message) with a readable hint:
--   NOT_AUTHORIZED, BOOKING_NOT_FOUND, NOT_CONFIRMED, ALREADY_CHECKED_IN,
--   NOT_CHECKED_IN, ALREADY_CHECKED_OUT, INVALID_STATUS_CHANGE, ROOM_CHANGED,
--   CHECK_IN_TOO_EARLY, STAY_ENDED, ROOM_UNAVAILABLE, ROOM_BLOCKED,
--   ROOM_OCCUPIED, ROOM_TAKEN, TOO_MANY_GUESTS
--
-- Also: who-did-it / when columns on bookings can no longer be written directly
-- through the API — only the database (trigger + functions) sets them — and
-- bookings can't be deleted through the API.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- admin_bookings: same columns as 0005, plus who checked in / out and the
-- resort's current date (so the page can explain when check-in opens)
-- -----------------------------------------------------------------------------
create or replace view public.admin_bookings
with (security_invoker = true)
as
select
  b.id,
  b.reference,
  b.status,
  b.source,
  b.check_in,
  b.check_out,
  b.nights,
  b.guests,
  b.price_per_night,
  b.currency,
  (b.price_per_night * b.nights)::numeric(12,2) as estimated_total,
  b.special_request,
  b.internal_notes,
  b.created_at,
  b.updated_at,
  b.confirmed_at,
  b.cancelled_at,
  b.cancellation_reason,
  b.actual_check_in_at,
  b.actual_check_out_at,
  g.id        as guest_id,
  g.full_name as guest_name,
  g.phone     as guest_phone,
  g.email     as guest_email,
  r.id        as room_id,
  r.name      as room_name,
  rt.id       as room_type_id,
  rt.name     as room_type_name,
  rt.slug     as room_type_slug,
  cs.full_name as confirmed_by_name,
  xs.full_name as cancelled_by_name,
  rt.max_guests as room_type_max_guests,
  ins.full_name as checked_in_by_name,
  outs.full_name as checked_out_by_name,
  (now() at time zone coalesce((select s.timezone from public.settings s limit 1), 'Asia/Kolkata'))::date as resort_today
from public.bookings b
join public.guests     g  on g.id  = b.guest_id
join public.rooms      r  on r.id  = b.room_id
join public.room_types rt on rt.id = b.room_type_id
left join public.staff cs   on cs.id   = b.confirmed_by
left join public.staff xs   on xs.id   = b.cancelled_by
left join public.staff ins  on ins.id  = b.checked_in_by
left join public.staff outs on outs.id = b.checked_out_by;

revoke all on public.admin_bookings from public, anon, authenticated;
grant select on public.admin_bookings to authenticated;

-- -----------------------------------------------------------------------------
-- Timing helper: early / late flags against the configurable settings times
-- -----------------------------------------------------------------------------
create or replace function public.stay_timing(p_booking public.bookings)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with s as (select st.check_in_time, st.check_out_time from public.settings st limit 1),
       n as (select public.resort_now() as now_local, public.resort_today() as today)
  select jsonb_build_object(
    'resort_now', n.now_local,
    'check_in_time', s.check_in_time,
    'check_out_time', s.check_out_time,
    -- arrived on the arrival day before the configured check-in time
    'early_check_in', n.today = p_booking.check_in and s.check_in_time is not null and n.now_local::time < s.check_in_time,
    -- arrived on a later day than planned
    'late_arrival', n.today > p_booking.check_in,
    -- leaving before the planned check-out date
    'early_departure', n.today < p_booking.check_out,
    -- leaving after the planned check-out date, or after the check-out time on that day
    'late_check_out', n.today > p_booking.check_out
                      or (n.today = p_booking.check_out and s.check_out_time is not null and n.now_local::time > s.check_out_time)
  )
  from n left join s on true;
$$;

-- -----------------------------------------------------------------------------
-- admin_check_in — confirmed → checked_in
-- p_expected_room_id: the room the staff member is handing over (as shown on
-- screen). If the booking has been moved meanwhile, nothing happens.
-- -----------------------------------------------------------------------------
create or replace function public.admin_check_in(p_booking_id uuid, p_expected_room_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v        public.bookings;
  v_room   public.rooms;
  v_type   public.room_types;
  v_today  date;
  v_hit    record;
  v_problem jsonb;
begin
  v := public.admin_lock_booking(p_booking_id);          -- NOT_AUTHORIZED / BOOKING_NOT_FOUND
  v_today := public.resort_today();

  if v.status <> 'confirmed' then
    case v.status
      when 'pending' then
        raise exception 'NOT_CONFIRMED' using hint = 'Confirm the booking before checking the guest in.';
      when 'checked_in' then
        raise exception 'ALREADY_CHECKED_IN' using
          hint = format('This guest was already checked in at %s.', to_char(v.actual_check_in_at at time zone 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI am'));
      else
        raise exception 'INVALID_STATUS_CHANGE' using
          hint = format('A %s booking cannot be checked in.', replace(v.status::text, '_', '-'));
    end case;
  end if;

  select * into v_room from public.rooms r where r.id = v.room_id;
  if p_expected_room_id is not null and p_expected_room_id <> v.room_id then
    raise exception 'ROOM_CHANGED' using
      hint = format('This booking is now assigned to %s. Refresh the page and check the room before checking in.', v_room.name);
  end if;

  -- Planned dates: no check-in before the arrival date, none after the stay has ended
  if v_today < v.check_in then
    raise exception 'CHECK_IN_TOO_EARLY' using
      hint = format('Check-in opens on %s, the planned arrival date.', trim(to_char(v.check_in, 'FMDay FMDD Mon YYYY')));
  end if;
  if v_today >= v.check_out then
    raise exception 'STAY_ENDED' using
      hint = format('The planned stay ended on %s. Cancel this booking, or make a new booking for the guest.', to_char(v.check_out, 'DD Mon YYYY'));
  end if;

  select * into v_type from public.room_types t where t.id = v.room_type_id;
  if v.guests > v_type.max_guests then
    raise exception 'TOO_MANY_GUESTS' using hint = format('%s sleeps up to %s guests.', v_type.name, v_type.max_guests);
  end if;

  -- The assigned room must be usable for the rest of the stay …
  perform pg_advisory_xact_lock(hashtext('yr_room_' || v_room.id::text));
  v_problem := public.room_problem(v_room.id, v_today, v.check_out, v.id);
  if v_problem is not null then
    perform public.raise_room_problem(v_problem, v_room.name);
  end if;
  -- … and not still occupied by a guest who hasn't been checked out yet
  select b.reference, b.check_out into v_hit
  from public.bookings b
  where b.room_id = v_room.id and b.status = 'checked_in' and b.id <> v.id
  limit 1;
  if found then
    raise exception 'ROOM_OCCUPIED' using
      hint = format('%s is still occupied (booking %s, planned check-out %s). Check that guest out first, or move this booking to another room.',
                    v_room.name, v_hit.reference, to_char(v_hit.check_out, 'DD Mon'));
  end if;

  begin
    update public.bookings set status = 'checked_in' where id = v.id;   -- trigger stamps time + admin
  exception when exclusion_violation then
    raise exception 'ROOM_TAKEN' using hint = format('%s is booked by someone else for these dates.', v_room.name);
  end;

  select * into v from public.bookings b where b.id = v.id;
  return public.admin_booking_result(v.id)
    || jsonb_build_object('actual_check_in_at', v.actual_check_in_at, 'checked_in_by', v.checked_in_by)
    || public.stay_timing(v);
end;
$$;

-- -----------------------------------------------------------------------------
-- admin_check_out — checked_in → checked_out
-- -----------------------------------------------------------------------------
create or replace function public.admin_check_out(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bookings;
begin
  v := public.admin_lock_booking(p_booking_id);

  if v.status <> 'checked_in' then
    case v.status
      when 'checked_out' then
        raise exception 'ALREADY_CHECKED_OUT' using
          hint = format('This guest was already checked out at %s.', to_char(v.actual_check_out_at at time zone 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI am'));
      when 'confirmed' then
        raise exception 'NOT_CHECKED_IN' using hint = 'The guest hasn’t been checked in yet.';
      when 'pending' then
        raise exception 'NOT_CHECKED_IN' using hint = 'This booking is still pending — it was never checked in.';
      else
        raise exception 'INVALID_STATUS_CHANGE' using
          hint = format('A %s booking cannot be checked out.', replace(v.status::text, '_', '-'));
    end case;
  end if;

  update public.bookings set status = 'checked_out' where id = v.id;    -- trigger stamps time + admin

  select * into v from public.bookings b where b.id = v.id;
  return public.admin_booking_result(v.id)
    || jsonb_build_object('actual_check_in_at', v.actual_check_in_at, 'actual_check_out_at', v.actual_check_out_at, 'checked_out_by', v.checked_out_by)
    || public.stay_timing(v);
end;
$$;

-- -----------------------------------------------------------------------------
-- Privileges
-- -----------------------------------------------------------------------------
revoke execute on function public.stay_timing(public.bookings)        from public, anon, authenticated;
revoke execute on function public.admin_check_in(uuid, uuid)          from public, anon;
revoke execute on function public.admin_check_out(uuid)               from public, anon;
grant  execute on function public.admin_check_in(uuid, uuid)          to authenticated;
grant  execute on function public.admin_check_out(uuid)               to authenticated;

-- Who/when stamps are written only by the database (workflow trigger), never
-- directly through the API; booking rows are never deleted through the API.
-- (Signed-in staff keep the other columns, subject to RLS, as before.)
revoke insert, update, delete on table public.bookings from authenticated;
grant insert (reference, guest_id, room_type_id, room_id, check_in, check_out, guests,
              price_per_night, currency, status, source, special_request, internal_notes)
  on table public.bookings to authenticated;
grant update (guest_id, room_type_id, room_id, check_in, check_out, guests,
              price_per_night, currency, status, source, special_request, internal_notes, cancellation_reason)
  on table public.bookings to authenticated;
