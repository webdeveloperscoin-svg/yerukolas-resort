-- =============================================================================
-- Yerukola’s Resort — 0005 booking management (admin)
--
-- Step 5: staff can confirm, cancel and (re)assign the physical room of a
-- room booking. Every action is a SECURITY DEFINER function that
--   * checks is_admin() itself (NOT_AUTHORIZED otherwise),
--   * locks the booking row and re-validates everything on the server,
--   * changes status only through the existing bookings_status_workflow trigger,
--     which stamps confirmed_at/by and cancelled_at/by with the logged-in admin,
--   * relies on the existing bookings_no_overlap exclusion constraint and
--     room-block trigger as the final guard against double booking.
-- Nothing is ever deleted.
--
--   admin_room_options(booking)            rooms of the booking's type + availability
--   admin_assign_room(booking, room)       move a pending/confirmed booking to another room
--   admin_confirm_booking(booking, room?)  pending → confirmed (optionally choosing the room)
--   admin_cancel_booking(booking, reason)  pending/confirmed → cancelled, reason required
--
-- Also extends the admin_bookings view (0004) with who confirmed / cancelled.
--
-- Error codes (message) with a readable hint:
--   NOT_AUTHORIZED, BOOKING_NOT_FOUND, INVALID_STATUS_CHANGE, BOOKING_IN_PAST,
--   ROOM_NOT_FOUND, WRONG_ROOM_TYPE, ROOM_UNAVAILABLE, ROOM_BLOCKED, ROOM_TAKEN,
--   TOO_MANY_GUESTS, REASON_REQUIRED
-- =============================================================================

-- -----------------------------------------------------------------------------
-- admin_bookings: same columns as 0004, plus who confirmed / cancelled
-- (columns may only be appended to an existing view)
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
  rt.max_guests as room_type_max_guests
from public.bookings b
join public.guests     g  on g.id  = b.guest_id
join public.rooms      r  on r.id  = b.room_id
join public.room_types rt on rt.id = b.room_type_id
left join public.staff cs on cs.id = b.confirmed_by
left join public.staff xs on xs.id = b.cancelled_by;

revoke all on public.admin_bookings from public, anon, authenticated;
grant select on public.admin_bookings to authenticated;

-- -----------------------------------------------------------------------------
-- Internal helper: why a room can't take a stay (null = it can).
-- Ignores p_ignore_booking (the booking being moved/confirmed itself).
-- -----------------------------------------------------------------------------
create or replace function public.room_problem(
  p_room_id uuid, p_check_in date, p_check_out date, p_ignore_booking uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_room public.rooms;
  v_hit  record;
begin
  select * into v_room from public.rooms r where r.id = p_room_id;
  if v_room.id is null then
    return jsonb_build_object('code', 'ROOM_NOT_FOUND', 'availability', 'missing');
  end if;
  if v_room.status <> 'active' then
    return jsonb_build_object('code', 'ROOM_UNAVAILABLE', 'availability', v_room.status::text,
      'detail', case v_room.status when 'maintenance' then 'Under maintenance' else 'Not in use' end);
  end if;
  select rb.start_date, rb.end_date, rb.reason into v_hit
  from public.room_blocks rb
  where rb.room_id = p_room_id and rb.during && daterange(p_check_in, p_check_out, '[)')
  order by rb.start_date limit 1;
  if found then
    return jsonb_build_object('code', 'ROOM_BLOCKED', 'availability', 'blocked',
      'detail', concat_ws(' · ', coalesce(nullif(trim(v_hit.reason), ''), 'Closed'),
                          to_char(v_hit.start_date, 'DD Mon') || ' – ' || to_char(v_hit.end_date, 'DD Mon')));
  end if;
  select b.reference, b.status, b.check_in, b.check_out into v_hit
  from public.bookings b
  where b.room_id = p_room_id
    and b.id is distinct from p_ignore_booking
    and b.status in ('pending', 'confirmed', 'checked_in')
    and b.stay && daterange(p_check_in, p_check_out, '[)')
  order by b.check_in limit 1;
  if found then
    return jsonb_build_object('code', 'ROOM_TAKEN', 'availability', 'booked',
      'reference', v_hit.reference, 'status', v_hit.status,
      'detail', v_hit.reference || ' · ' || to_char(v_hit.check_in, 'DD Mon') || ' – ' || to_char(v_hit.check_out, 'DD Mon'));
  end if;
  return null;
end;
$$;

-- Turn a room_problem() result into the matching error
create or replace function public.raise_room_problem(p_problem jsonb, p_room_name text)
returns void
language plpgsql
set search_path = ''
as $$
begin
  case p_problem->>'code'
    when 'ROOM_NOT_FOUND' then
      raise exception 'ROOM_NOT_FOUND' using hint = 'That room no longer exists.';
    when 'ROOM_UNAVAILABLE' then
      raise exception 'ROOM_UNAVAILABLE' using hint = format('%s is not available (%s). Choose another room.', p_room_name, lower(p_problem->>'detail'));
    when 'ROOM_BLOCKED' then
      raise exception 'ROOM_BLOCKED' using hint = format('%s is closed for some of these dates (%s). Choose another room.', p_room_name, p_problem->>'detail');
    when 'ROOM_TAKEN' then
      raise exception 'ROOM_TAKEN' using hint = format('%s is already booked for these dates (%s). Choose another room.', p_room_name, p_problem->>'detail');
    else
      raise exception 'ROOM_UNAVAILABLE' using hint = format('%s cannot take this booking.', p_room_name);
  end case;
end;
$$;

-- Lock and load a booking for an admin action
create or replace function public.admin_lock_booking(p_booking_id uuid)
returns public.bookings
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bookings;
begin
  if not public.is_admin() then
    raise exception 'NOT_AUTHORIZED' using errcode = '42501';
  end if;
  select * into v from public.bookings b where b.id = p_booking_id for update;
  if v.id is null then
    raise exception 'BOOKING_NOT_FOUND' using hint = 'This booking no longer exists.';
  end if;
  return v;
end;
$$;

-- Short summary returned by every action (the page reloads full details itself)
create or replace function public.admin_booking_result(p_booking_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', b.id, 'reference', b.reference, 'status', b.status,
    'room_id', b.room_id, 'room_name', r.name,
    'confirmed_at', b.confirmed_at, 'confirmed_by', b.confirmed_by,
    'cancelled_at', b.cancelled_at, 'cancelled_by', b.cancelled_by,
    'cancellation_reason', b.cancellation_reason, 'updated_at', b.updated_at)
  from public.bookings b join public.rooms r on r.id = b.room_id
  where b.id = p_booking_id;
$$;

-- -----------------------------------------------------------------------------
-- admin_room_options — rooms of the booking's room type, with availability
-- for the booking's dates (the booking itself is ignored).
-- availability: available | booked | blocked | maintenance | inactive
-- -----------------------------------------------------------------------------
create or replace function public.admin_room_options(p_booking_id uuid)
returns table (
  room_id      uuid,
  room_name    text,
  room_status  public.facility_status,
  is_current   boolean,
  availability text,
  detail       text,
  conflict_reference text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.bookings;
begin
  if not public.is_admin() then
    raise exception 'NOT_AUTHORIZED' using errcode = '42501';
  end if;
  select * into v from public.bookings b where b.id = p_booking_id;
  if v.id is null then
    raise exception 'BOOKING_NOT_FOUND' using hint = 'This booking no longer exists.';
  end if;

  return query
  select r.id, r.name, r.status, r.id = v.room_id,
         coalesce(p.problem->>'availability', 'available'),
         p.problem->>'detail',
         p.problem->>'reference'
  from public.rooms r
  cross join lateral (select public.room_problem(r.id, v.check_in, v.check_out, v.id) as problem) p
  where r.room_type_id = v.room_type_id
  order by r.sort_order, r.name;
end;
$$;

-- -----------------------------------------------------------------------------
-- admin_assign_room — move a pending or confirmed booking to another physical
-- room of the same room type that is free for the whole stay.
-- -----------------------------------------------------------------------------
create or replace function public.admin_assign_room(p_booking_id uuid, p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v       public.bookings;
  v_room  public.rooms;
  v_problem jsonb;
begin
  v := public.admin_lock_booking(p_booking_id);

  if v.status not in ('pending', 'confirmed') then
    raise exception 'INVALID_STATUS_CHANGE' using
      hint = format('The room can only be changed while a booking is pending or confirmed (this one is %s).', replace(v.status::text, '_', ' '));
  end if;

  select * into v_room from public.rooms r where r.id = p_room_id;
  if v_room.id is null then
    raise exception 'ROOM_NOT_FOUND' using hint = 'That room no longer exists.';
  end if;
  if v_room.room_type_id <> v.room_type_id then
    raise exception 'WRONG_ROOM_TYPE' using hint = 'Choose a room of the booked room type.';
  end if;
  if v_room.id = v.room_id then
    return public.admin_booking_result(v.id);           -- nothing to do
  end if;

  perform pg_advisory_xact_lock(hashtext('yr_room_' || v_room.id::text));
  v_problem := public.room_problem(v_room.id, v.check_in, v.check_out, v.id);
  if v_problem is not null then
    perform public.raise_room_problem(v_problem, v_room.name);
  end if;

  begin
    update public.bookings set room_id = v_room.id where id = v.id;
  exception when exclusion_violation then
    raise exception 'ROOM_TAKEN' using hint = format('%s was just booked for these dates. Choose another room.', v_room.name);
  end;

  return public.admin_booking_result(v.id);
end;
$$;

-- -----------------------------------------------------------------------------
-- admin_confirm_booking — pending → confirmed.
-- Re-checks on the server: still pending, stay not in the past, party fits,
-- and the (optionally newly chosen) room is active, not blocked and free.
-- The status trigger stamps confirmed_at / confirmed_by.
-- -----------------------------------------------------------------------------
create or replace function public.admin_confirm_booking(p_booking_id uuid, p_room_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v       public.bookings;
  v_type  public.room_types;
  v_room  public.rooms;
  v_problem jsonb;
begin
  v := public.admin_lock_booking(p_booking_id);

  if v.status <> 'pending' then
    raise exception 'INVALID_STATUS_CHANGE' using
      hint = format('Only pending bookings can be confirmed (this one is %s).', replace(v.status::text, '_', ' '));
  end if;
  if v.check_in < public.resort_today() then
    raise exception 'BOOKING_IN_PAST' using
      hint = 'The check-in date has already passed. Cancel this request, or make a new booking with the right dates.';
  end if;

  select * into v_type from public.room_types t where t.id = v.room_type_id;
  if v.guests > v_type.max_guests then
    raise exception 'TOO_MANY_GUESTS' using hint = format('%s sleeps up to %s guests.', v_type.name, v_type.max_guests);
  end if;

  -- Optionally move to another room in the same step
  if p_room_id is not null and p_room_id <> v.room_id then
    perform public.admin_assign_room(v.id, p_room_id);
    select * into v from public.bookings b where b.id = p_booking_id;
  end if;

  select * into v_room from public.rooms r where r.id = v.room_id;
  perform pg_advisory_xact_lock(hashtext('yr_room_' || v_room.id::text));
  v_problem := public.room_problem(v_room.id, v.check_in, v.check_out, v.id);
  if v_problem is not null then
    perform public.raise_room_problem(v_problem, v_room.name);
  end if;

  begin
    update public.bookings set status = 'confirmed' where id = v.id;
  exception when exclusion_violation then
    raise exception 'ROOM_TAKEN' using hint = format('%s is already booked for these dates. Choose another room.', v_room.name);
  end;

  return public.admin_booking_result(v.id);
end;
$$;

-- -----------------------------------------------------------------------------
-- admin_cancel_booking — pending or confirmed → cancelled, with a reason.
-- The status trigger stamps cancelled_at / cancelled_by. The row is kept.
-- -----------------------------------------------------------------------------
create or replace function public.admin_cancel_booking(p_booking_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v        public.bookings;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  v := public.admin_lock_booking(p_booking_id);

  if v.status not in ('pending', 'confirmed') then
    raise exception 'INVALID_STATUS_CHANGE' using
      hint = format('Only pending or confirmed bookings can be cancelled here (this one is %s).', replace(v.status::text, '_', ' '));
  end if;
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED' using hint = 'Please enter a reason for the cancellation.';
  end if;
  if length(v_reason) > 500 then
    raise exception 'REASON_REQUIRED' using hint = 'Please keep the reason under 500 characters.';
  end if;

  update public.bookings
     set status = 'cancelled', cancellation_reason = v_reason
   where id = v.id;

  return public.admin_booking_result(v.id);
end;
$$;

-- -----------------------------------------------------------------------------
-- Privileges
-- -----------------------------------------------------------------------------
revoke execute on function public.room_problem(uuid, date, date, uuid)     from public, anon, authenticated;
revoke execute on function public.raise_room_problem(jsonb, text)          from public, anon, authenticated;
revoke execute on function public.admin_lock_booking(uuid)                 from public, anon, authenticated;
revoke execute on function public.admin_booking_result(uuid)               from public, anon, authenticated;

revoke execute on function public.admin_room_options(uuid)                 from public, anon;
revoke execute on function public.admin_assign_room(uuid, uuid)            from public, anon;
revoke execute on function public.admin_confirm_booking(uuid, uuid)        from public, anon;
revoke execute on function public.admin_cancel_booking(uuid, text)         from public, anon;
grant  execute on function public.admin_room_options(uuid)                 to authenticated;
grant  execute on function public.admin_assign_room(uuid, uuid)            to authenticated;
grant  execute on function public.admin_confirm_booking(uuid, uuid)        to authenticated;
grant  execute on function public.admin_cancel_booking(uuid, text)         to authenticated;
