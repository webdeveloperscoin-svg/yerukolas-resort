-- =============================================================================
-- Yerukola’s Resort — 0004 admin read access
--
-- Read-only building blocks for the admin area (Step 4). Nothing here changes
-- a table, a policy or a booking rule.
--
--   admin_bookings   one row per room booking, with guest, room and room type
--   admin_rooms      the physical rooms, with who is in each one today
--   admin_guests     guests with their booking count and latest stay
--   admin_dashboard() today's numbers for the dashboard
--
-- Security:
--   * The three views are `security_invoker`, so the row-level security of
--     bookings, guests, rooms and room_types applies to whoever queries them:
--     an active admin sees every row, any other logged-in user sees nothing.
--   * anon (public visitors) has no privilege on them at all.
--   * admin_dashboard() checks is_admin() itself and raises NOT_AUTHORIZED.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- admin_bookings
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
  (b.price_per_night * b.nights)::numeric(12,2) as estimated_total,   -- room rate × nights, before GST/extras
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
  rt.slug     as room_type_slug
from public.bookings b
join public.guests     g  on g.id  = b.guest_id
join public.rooms      r  on r.id  = b.room_id
join public.room_types rt on rt.id = b.room_type_id;

comment on view public.admin_bookings is
  'Admin list of room bookings with guest, room and room type. security_invoker: RLS of the base tables applies (admin only).';

-- -----------------------------------------------------------------------------
-- admin_rooms — each physical room and its booking for today (resort time)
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
  (select d from today) as today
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
) nxt on true;

comment on view public.admin_rooms is
  'Admin view of the physical rooms with today''s and the next booking. security_invoker: admin only.';

-- -----------------------------------------------------------------------------
-- admin_guests
-- -----------------------------------------------------------------------------
create or replace view public.admin_guests
with (security_invoker = true)
as
select
  g.id,
  g.full_name,
  g.phone,
  g.email,
  g.created_at,
  count(b.id)::int                                             as booking_count,
  count(b.id) filter (where b.status in ('pending', 'confirmed'))::int as open_booking_count,
  max(b.check_in)                                              as last_check_in
from public.guests g
left join public.bookings b on b.guest_id = g.id
group by g.id;

comment on view public.admin_guests is
  'Admin list of guests with booking counts. security_invoker: admin only.';

-- -----------------------------------------------------------------------------
-- Privileges: logged-in users only (RLS then limits rows to admins)
-- Supabase grants ALL on new public views to anon/authenticated by default.
-- -----------------------------------------------------------------------------
revoke all on public.admin_bookings, public.admin_rooms, public.admin_guests from public, anon, authenticated;
grant select on public.admin_bookings, public.admin_rooms, public.admin_guests to authenticated;

-- -----------------------------------------------------------------------------
-- admin_dashboard() — today's figures (resort time zone)
-- -----------------------------------------------------------------------------
create or replace function public.admin_dashboard()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date;
  v_tz    text;
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception 'NOT_AUTHORIZED' using errcode = '42501';
  end if;

  select coalesce(s.timezone, 'Asia/Kolkata') into v_tz from public.settings s limit 1;
  v_tz := coalesce(v_tz, 'Asia/Kolkata');
  v_today := public.resort_today();

  select jsonb_build_object(
    'today', v_today,
    -- expected today: still to arrive (pending/confirmed) plus those already checked in today
    'arrivals_today', (
      select count(*) from public.bookings b
      where b.check_in = v_today and b.status in ('pending', 'confirmed', 'checked_in')),
    'arrivals_checked_in', (
      select count(*) from public.bookings b
      where b.check_in = v_today and b.status = 'checked_in'),
    -- leaving today: in-house guests due out, plus those already checked out
    'departures_today', (
      select count(*) from public.bookings b
      where b.check_out = v_today and b.status in ('checked_in', 'checked_out')),
    'departures_checked_out', (
      select count(*) from public.bookings b
      where b.check_out = v_today and b.status = 'checked_out'),
    'in_house_guests', (
      select coalesce(sum(b.guests), 0) from public.bookings b where b.status = 'checked_in'),
    'in_house_rooms', (
      select count(*) from public.bookings b where b.status = 'checked_in'),
    'pending_requests', (
      select count(*) from public.bookings b where b.status = 'pending'),
    -- cash received today (room and hall), refunds subtracted, voided entries ignored
    'cash_today', (
      select coalesce(sum(case when p.kind = 'refund' then -p.amount else p.amount end), 0)
      from public.payments p
      where not p.is_void and (p.received_at at time zone v_tz)::date = v_today),
    'cash_today_count', (
      select count(*) from public.payments p
      where not p.is_void and (p.received_at at time zone v_tz)::date = v_today),
    'status_counts', (
      select coalesce(jsonb_object_agg(x.status, x.n), '{}'::jsonb)
      from (select b.status::text as status, count(*) as n from public.bookings b group by b.status) x),
    'rooms_total', (select count(*) from public.rooms),
    'rooms_active', (select count(*) from public.rooms r where r.status = 'active')
  ) into v_result;

  return v_result;
end;
$$;

comment on function public.admin_dashboard() is 'Dashboard figures for today (resort time). Admin only.';

revoke execute on function public.admin_dashboard() from public, anon;
grant  execute on function public.admin_dashboard() to authenticated;
