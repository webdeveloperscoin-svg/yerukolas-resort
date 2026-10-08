-- =============================================================================
-- Yerukola’s Resort — 0012 operations, Function Hall admin, guests, analytics
--
-- Builds only on what exists; no table is duplicated and no RLS is weakened.
--
--  1. guests            + is_archived / archived_at / archived_by / anonymized_at
--  2. activity_log      who did what, when (written by triggers / functions, admin read-only)
--  3. Staff bookings    admin_room_availability, admin_create_booking, admin_mark_no_show,
--                       admin_create_hall_booking (same overlap / block / status rules as the
--                       website; the ONLINE-only limits — longest stay, booking window,
--                       pending requests per phone — don't apply to staff bookings)
--  4. Function Hall     admin_confirm_hall_booking, admin_cancel_hall_booking,
--                       admin_start_hall_event, admin_complete_hall_event,
--                       admin_mark_hall_no_show, admin_set_hall_agreed_amount,
--                       admin_hall_billing, admin_add_hall_charge, admin_remove_hall_charge,
--                       admin_record_hall_payment, admin_void_hall_payment
--                       (invoices: existing issue_hall_invoice / void_invoice, shared sequence)
--  5. Guests            admin_create_guest, admin_update_guest, admin_archive_guest,
--                       admin_anonymize_guest, admin_delete_guest (delete only without history)
--  6. Analytics         admin_kpis(), admin_analytics(from, to) — aggregated in the database
--  7. Views             admin_guests (+ history & spend), admin_hall_bookings (+ totals & audit),
--                       admin_payments (cash collections), admin_activity (log + staff names) — all security_invoker, admin only
--  8. Indexes for the common filters
--
-- Definitions used by the analytics (shown on the reports too):
--   Revenue       = totals of ACTIVE (not void) invoices, by issue date (resort time zone)
--   Cash          = payments − refunds (not void), by date received
--   GST/discounts = from those invoices
--   Outstanding   = current balance due on open bills (checked-in / recently checked-out
--                   stays; confirmed / running / recently completed hall events)
--   Occupancy     = room-nights of confirmed / checked-in / checked-out bookings ÷ room-nights
--                   available (the 7 physical rooms that are not inactive, minus maintenance
--                   blocks; rooms currently in maintenance are unavailable from today on).
--                   The Function Hall is never part of room occupancy.
--
-- Error codes: NOT_AUTHORIZED, INVALID_SOURCE, INVALID_DATES, STAY_TOO_LONG, INVALID_GUESTS,
--   TOO_MANY_GUESTS, ROOM_TYPE_NOT_FOUND, NO_AVAILABILITY, ROOM_* (0005), GUEST_ARCHIVED,
--   HALL_* (0003), INVALID_RATE, HALL_BOOKING_NOT_FOUND, INVALID_STATUS_CHANGE, EVENT_NOT_YET,
--   EVENT_OVER, HAS_PAYMENTS, BILLING_NOT_ALLOWED, BALANCE_DUE, GUEST_NOT_FOUND,
--   GUEST_HAS_HISTORY, GUEST_HAS_OPEN_BOOKINGS, INVALID_RANGE, RANGE_TOO_LONG
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Guests: archive / anonymise instead of destroying history
-- -----------------------------------------------------------------------------
alter table public.guests
  add column if not exists is_archived   boolean not null default false,
  add column if not exists archived_at   timestamptz,
  add column if not exists archived_by   uuid references public.staff (id) on delete set null,
  add column if not exists anonymized_at timestamptz;
create index if not exists guests_email_idx    on public.guests (lower(email));
create index if not exists guests_archived_idx on public.guests (is_archived, created_at desc);

-- -----------------------------------------------------------------------------
-- 2. Activity log (lightweight audit trail; the stamps on each record stay the source of truth)
-- -----------------------------------------------------------------------------
create table if not exists public.activity_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  actor       uuid        references public.staff (id) on delete set null,
  action      text        not null check (length(action) <= 60),
  entity      text        not null check (entity in ('booking', 'hall_booking', 'payment', 'charge', 'invoice', 'settings', 'room_type', 'guest')),
  entity_id   uuid,
  reference   text,
  details     jsonb       not null default '{}' check (jsonb_typeof(details) = 'object')
);
create index if not exists activity_log_at_idx     on public.activity_log (at desc);
create index if not exists activity_log_entity_idx on public.activity_log (entity_id, at desc);
comment on table public.activity_log is 'Who did what and when (admin actions). Written by triggers/functions only; admins read it.';

alter table public.activity_log enable row level security;
drop policy if exists "Admin reads activity" on public.activity_log;
create policy "Admin reads activity" on public.activity_log for select to authenticated using (public.is_admin());
revoke all on table public.activity_log from anon, authenticated;
grant select on table public.activity_log to authenticated;

create or replace function public.log_activity(p_action text, p_entity text, p_entity_id uuid, p_reference text, p_details jsonb default '{}')
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.activity_log (actor, action, entity, entity_id, reference, details)
  select s.id, p_action, p_entity, p_entity_id, p_reference, coalesce(p_details, '{}')
  from (select auth.uid() as uid) u
  left join public.staff s on s.id = u.uid;
$$;

create or replace function public.activity_bookings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform public.log_activity('booking_created', 'booking', new.id, new.reference,
      jsonb_build_object('status', new.status, 'source', new.source));
    return new;
  end if;
  if new.status is distinct from old.status then
    perform public.log_activity('booking_' || new.status, 'booking', new.id, new.reference,
      jsonb_build_object('from', old.status, 'to', new.status, 'reason', new.cancellation_reason));
  end if;
  if new.room_id is distinct from old.room_id then
    perform public.log_activity('room_assigned', 'booking', new.id, new.reference, jsonb_build_object(
      'from', (select r.name from public.rooms r where r.id = old.room_id),
      'to',   (select r.name from public.rooms r where r.id = new.room_id)));
  end if;
  return new;
end;
$$;
drop trigger if exists activity_bookings on public.bookings;
create trigger activity_bookings after insert or update of status, room_id on public.bookings
  for each row execute function public.activity_bookings();

create or replace function public.activity_hall_bookings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform public.log_activity('hall_booking_created', 'hall_booking', new.id, new.reference,
      jsonb_build_object('status', new.status, 'source', new.source));
    return new;
  end if;
  if new.status is distinct from old.status then
    perform public.log_activity('hall_' || new.status, 'hall_booking', new.id, new.reference,
      jsonb_build_object('from', old.status, 'to', new.status, 'reason', new.cancellation_reason));
  end if;
  if new.agreed_amount is distinct from old.agreed_amount then
    perform public.log_activity('hall_amount_set', 'hall_booking', new.id, new.reference,
      jsonb_build_object('from', old.agreed_amount, 'to', new.agreed_amount));
  end if;
  return new;
end;
$$;
drop trigger if exists activity_hall_bookings on public.hall_bookings;
create trigger activity_hall_bookings after insert or update of status, agreed_amount on public.hall_bookings
  for each row execute function public.activity_hall_bookings();

create or replace function public.activity_money()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ref text;
  v_owner uuid;
begin
  if tg_table_name = 'booking_charges' then
    v_owner := coalesce(case when tg_op = 'DELETE' then old.booking_id else new.booking_id end,
                        case when tg_op = 'DELETE' then old.hall_booking_id else new.hall_booking_id end);
    select coalesce((select reference from public.bookings where id = v_owner), (select reference from public.hall_bookings where id = v_owner)) into v_ref;
    if tg_op = 'INSERT' then
      perform public.log_activity(case when new.kind = 'discount' then 'discount_added' else 'charge_added' end, 'charge', v_owner, v_ref,
        jsonb_build_object('description', new.description, 'amount', new.amount));
    else
      perform public.log_activity('charge_removed', 'charge', v_owner, v_ref,
        jsonb_build_object('description', old.description, 'amount', old.amount));
    end if;
  elsif tg_table_name = 'payments' then
    v_owner := coalesce(new.booking_id, new.hall_booking_id);
    select coalesce((select reference from public.bookings where id = v_owner), (select reference from public.hall_bookings where id = v_owner)) into v_ref;
    if tg_op = 'INSERT' then
      perform public.log_activity(case when new.kind = 'refund' then 'refund_recorded' else 'payment_recorded' end, 'payment', v_owner, v_ref,
        jsonb_build_object('amount', new.amount));
    elsif new.is_void and not old.is_void then
      perform public.log_activity('payment_voided', 'payment', v_owner, v_ref,
        jsonb_build_object('amount', new.amount, 'reason', new.void_reason));
    end if;
  else  -- invoices
    v_owner := coalesce(new.booking_id, new.hall_booking_id);
    if tg_op = 'INSERT' then
      perform public.log_activity('invoice_issued', 'invoice', v_owner, new.booking_reference,
        jsonb_build_object('invoice_number', new.invoice_number, 'total', new.total));
    elsif new.is_void and not old.is_void then
      perform public.log_activity('invoice_voided', 'invoice', v_owner, new.booking_reference,
        jsonb_build_object('invoice_number', new.invoice_number, 'reason', new.void_reason));
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
drop trigger if exists activity_charges on public.booking_charges;
create trigger activity_charges after insert or delete on public.booking_charges
  for each row execute function public.activity_money();
drop trigger if exists activity_payments on public.payments;
create trigger activity_payments after insert or update of is_void on public.payments
  for each row execute function public.activity_money();
drop trigger if exists activity_invoices on public.invoices;
create trigger activity_invoices after insert or update of is_void on public.invoices
  for each row execute function public.activity_money();

create or replace function public.activity_settings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fields text[];
begin
  select array_agg(n.key order by n.key) into v_fields
  from jsonb_each(to_jsonb(new)) n
  join jsonb_each(to_jsonb(old)) o on o.key = n.key
  where n.value is distinct from o.value and n.key not in ('updated_at');
  if v_fields is not null then
    perform public.log_activity('settings_changed', 'settings', null, null, jsonb_build_object('fields', to_jsonb(v_fields)));
  end if;
  return new;
end;
$$;
drop trigger if exists activity_settings on public.settings;
create trigger activity_settings after update on public.settings
  for each row execute function public.activity_settings();

create or replace function public.activity_room_types()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.base_price is distinct from old.base_price then
    perform public.log_activity('price_changed', 'room_type', new.id, new.name,
      jsonb_build_object('from', old.base_price, 'to', new.base_price));
  end if;
  return new;
end;
$$;
drop trigger if exists activity_room_types on public.room_types;
create trigger activity_room_types after update of base_price on public.room_types
  for each row execute function public.activity_room_types();

-- -----------------------------------------------------------------------------
-- 3. Staff (walk-in / phone) bookings
-- -----------------------------------------------------------------------------
create or replace function public.admin_assert(p_ok boolean default true)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'NOT_AUTHORIZED' using errcode = '42501';
  end if;
end;
$$;

-- Staff stay validation: same date logic as the website; no online-only limits.
create or replace function public.admin_valid_stay(p_check_in date, p_check_out date, p_guests int)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_check_in is null or p_check_out is null then
    raise exception 'INVALID_DATES' using hint = 'Choose the check-in and check-out dates.';
  end if;
  if p_check_in < public.resort_today() then
    raise exception 'INVALID_DATES' using hint = 'Check-in cannot be in the past.';
  end if;
  if p_check_out <= p_check_in then
    raise exception 'INVALID_DATES' using hint = 'Check-out must be after check-in.';
  end if;
  if p_check_out - p_check_in > 365 then
    raise exception 'STAY_TOO_LONG' using hint = 'A single booking can be at most 365 nights.';
  end if;
  if p_guests is null or p_guests < 1 or p_guests > 20 then
    raise exception 'INVALID_GUESTS' using hint = 'Enter between 1 and 20 guests.';
  end if;
end;
$$;

-- Every physical room with its availability for the stay (for the staff booking form)
create or replace function public.admin_room_availability(p_check_in date, p_check_out date, p_guests int default 1)
returns table (
  room_id uuid, room_name text, room_status public.facility_status,
  room_type_id uuid, room_type_name text, room_type_active boolean, max_guests int, base_price numeric,
  available boolean, availability text, detail text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.admin_assert();
  perform public.admin_valid_stay(p_check_in, p_check_out, coalesce(p_guests, 1));
  return query
  select r.id, r.name, r.status, t.id, t.name, t.is_active, t.max_guests, t.base_price,
         (pr is null and coalesce(p_guests, 1) <= t.max_guests),
         case when pr is not null then pr->>'availability'
              when coalesce(p_guests, 1) > t.max_guests then 'too_small'
              else 'available' end,
         case when pr is not null then pr->>'detail'
              when coalesce(p_guests, 1) > t.max_guests then format('Sleeps up to %s', t.max_guests)
              else null end
  from public.rooms r
  join public.room_types t on t.id = r.room_type_id
  cross join lateral (select public.room_problem(r.id, p_check_in, p_check_out, null) as pr) x
  order by r.sort_order, r.name;
end;
$$;

create or replace function public.admin_create_booking(
  p_room_type_id     uuid,
  p_room_id          uuid,
  p_check_in         date,
  p_check_out        date,
  p_guests           int,
  p_full_name        text,
  p_phone            text,
  p_email            text default null,
  p_special_request  text default null,
  p_internal_notes   text default null,
  p_source           public.booking_source default 'walk_in',
  p_confirm          boolean default true,
  p_guest_id         uuid default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_type    public.room_types;
  v_room    public.rooms;
  v_room_id uuid := p_room_id;
  v_problem jsonb;
  g         public.guests;
  v_req     text := nullif(trim(coalesce(p_special_request, '')), '');
  v_notes   text := nullif(trim(coalesce(p_internal_notes, '')), '');
  b         public.bookings;
begin
  perform public.admin_assert();
  if p_source is null or p_source = 'website' then
    raise exception 'INVALID_SOURCE' using hint = 'Staff bookings are walk-in or phone bookings.';
  end if;
  perform public.admin_valid_stay(p_check_in, p_check_out, p_guests);
  if v_req is not null and length(v_req) > 1000 then
    raise exception 'REQUEST_TOO_LONG' using hint = 'Special requests are limited to 1000 characters.';
  end if;

  select * into v_type from public.room_types t where t.id = p_room_type_id;
  if v_type.id is null then
    raise exception 'ROOM_TYPE_NOT_FOUND' using hint = 'Choose a room type.';
  end if;
  if p_guests > v_type.max_guests then
    raise exception 'TOO_MANY_GUESTS' using hint = format('%s sleeps up to %s guests.', v_type.name, v_type.max_guests);
  end if;

  perform pg_advisory_xact_lock(hashtext('yr_room_type_' || v_type.id::text));

  if v_room_id is null then      -- first free room of the type, like the website
    select r.id into v_room_id
    from public.rooms r
    where r.room_type_id = v_type.id and public.room_problem(r.id, p_check_in, p_check_out, null) is null
    order by r.sort_order, r.name
    limit 1;
    if v_room_id is null then
      raise exception 'NO_AVAILABILITY' using hint = format('No %s room is free for these dates.', v_type.name);
    end if;
  else
    select * into v_room from public.rooms r where r.id = v_room_id;
    if v_room.id is null then
      raise exception 'ROOM_NOT_FOUND' using hint = 'That room no longer exists.';
    end if;
    if v_room.room_type_id <> v_type.id then
      raise exception 'WRONG_ROOM_TYPE' using hint = format('%s is not a %s room.', v_room.name, v_type.name);
    end if;
    perform pg_advisory_xact_lock(hashtext('yr_room_' || v_room.id::text));
    v_problem := public.room_problem(v_room.id, p_check_in, p_check_out, null);
    if v_problem is not null then
      perform public.raise_room_problem(v_problem, v_room.name);
    end if;
  end if;

  if p_guest_id is not null then
    select * into g from public.guests where id = p_guest_id;
    if g.id is null then
      raise exception 'GUEST_NOT_FOUND' using hint = 'That guest no longer exists.';
    end if;
    if g.anonymized_at is not null then
      raise exception 'GUEST_ARCHIVED' using hint = 'This guest record was anonymised. Create a new guest instead.';
    end if;
  else
    g := public.resolve_guest(p_full_name, p_phone, p_email);
    if g.email is null and nullif(trim(coalesce(p_email, '')), '') is not null then
      update public.guests set email = lower(trim(p_email)) where id = g.id returning * into g;
    end if;
  end if;
  if g.is_archived then
    update public.guests set is_archived = false, archived_at = null, archived_by = null where id = g.id;
  end if;

  begin
    insert into public.bookings (
      reference, guest_id, room_type_id, room_id, check_in, check_out, guests,
      price_per_night, currency, status, source, special_request, internal_notes
    ) values (
      public.new_reference('YR'), g.id, v_type.id, v_room_id, p_check_in, p_check_out, p_guests,
      v_type.base_price, v_type.currency, (case when coalesce(p_confirm, true) then 'confirmed' else 'pending' end)::public.booking_status,
      p_source, v_req, v_notes
    )
    returning * into b;
  exception
    when exclusion_violation then
      raise exception 'ROOM_TAKEN' using hint = 'That room was just booked by someone else. Choose another room.';
  end;

  return jsonb_build_object(
    'id', b.id, 'reference', b.reference, 'status', b.status, 'source', b.source,
    'room_name', (select name from public.rooms where id = b.room_id), 'room_type_name', v_type.name,
    'check_in', b.check_in, 'check_out', b.check_out, 'nights', b.check_out - b.check_in,
    'price_per_night', b.price_per_night, 'estimated_total', b.price_per_night * (b.check_out - b.check_in),
    'guest_id', g.id, 'guest_name', g.full_name);
end;
$$;

-- confirmed → no_show once the arrival date has passed without a check-in
create or replace function public.admin_mark_no_show(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bookings;
begin
  v := public.admin_lock_booking(p_booking_id);
  if v.status <> 'confirmed' then
    raise exception 'INVALID_STATUS_CHANGE' using hint = 'Only confirmed bookings can be marked as no-show.';
  end if;
  if public.resort_today() <= v.check_in then
    raise exception 'EVENT_NOT_YET' using hint = format('A no-show can be recorded from the day after arrival (%s).', to_char(v.check_in, 'DD Mon YYYY'));
  end if;
  update public.bookings set status = 'no_show' where id = v.id;
  return public.admin_booking_result(v.id);
end;
$$;

-- Hall slot checks for staff: as the website (closed hall, past start, minimum hours,
-- blocks, other events incl. the buffer) without the online booking window.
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
  if exists (select 1 from public.hall_bookings hb
             where hb.hall_id = h.id and hb.id is distinct from p_ignore
               and hb.status in ('pending', 'confirmed', 'in_progress') and hb.blocked_period && v_slot) then
    code := 'HALL_BOOKED';
    hint := format('The hall is already booked around this time (a %s-minute setup/cleaning gap is kept between events).', s.hall_buffer_minutes);
    return;
  end if;
end;
$$;

create or replace function public.admin_create_hall_booking(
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
  p_pricing_unit          public.hall_pricing_unit default null,
  p_rate                  numeric default null,
  p_agreed_amount         numeric default null,
  p_confirm               boolean default true,
  p_guest_id              uuid default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  s     public.settings;
  h     public.function_halls;
  p     record;
  g     public.guests;
  hb    public.hall_bookings;
  v_type text := nullif(trim(coalesce(p_event_type, '')), '');
  v_org  text := nullif(trim(coalesce(p_organisation, '')), '');
  v_req  text := nullif(trim(coalesce(p_special_requirements, '')), '');
  v_note text := nullif(trim(coalesce(p_internal_notes, '')), '');
begin
  perform public.admin_assert();
  if p_source is null or p_source = 'website' then
    raise exception 'INVALID_SOURCE' using hint = 'Staff bookings are walk-in or phone bookings.';
  end if;
  select * into s from public.settings limit 1;
  select * into h from public.function_halls limit 1;
  if p_expected_attendees is null or p_expected_attendees < 1 or p_expected_attendees > 10000 then
    raise exception 'INVALID_ATTENDEES' using hint = 'Enter the expected number of guests.';
  end if;
  if h.capacity is not null and p_expected_attendees > h.capacity then
    raise exception 'TOO_MANY_ATTENDEES' using hint = format('The hall holds up to %s guests.', h.capacity);
  end if;
  if (v_type is not null and length(v_type) > 60) or (v_org is not null and length(v_org) > 120) or (v_req is not null and length(v_req) > 1000) then
    raise exception 'TEXT_TOO_LONG' using hint = 'Please shorten the event type, organisation or requirements.';
  end if;
  if (p_rate is not null and (p_rate < 0 or p_rate <> round(p_rate, 2))) or (p_agreed_amount is not null and (p_agreed_amount < 0 or p_agreed_amount <> round(p_agreed_amount, 2))) then
    raise exception 'INVALID_RATE' using hint = 'Rates and amounts must be zero or more, with at most two decimals.';
  end if;

  perform pg_advisory_xact_lock(hashtext('yr_hall_' || h.id::text));
  select * into p from public.admin_hall_slot_problem(p_event_date, p_start_time, p_end_time, null);
  if p.code is not null then
    raise exception '%', p.code using hint = p.hint;
  end if;

  if p_guest_id is not null then
    select * into g from public.guests where id = p_guest_id;
    if g.id is null then raise exception 'GUEST_NOT_FOUND' using hint = 'That guest no longer exists.'; end if;
    if g.anonymized_at is not null then raise exception 'GUEST_ARCHIVED' using hint = 'This guest record was anonymised. Create a new guest instead.'; end if;
  else
    g := public.resolve_guest(p_full_name, p_phone, p_email);
  end if;
  if g.is_archived then
    update public.guests set is_archived = false, archived_at = null, archived_by = null where id = g.id;
  end if;

  begin
    insert into public.hall_bookings (
      reference, guest_id, hall_id, event_date, start_time, end_time, buffer_minutes,
      expected_attendees, event_type, organisation, special_requirements, internal_notes,
      pricing_unit, rate, agreed_amount, currency, status, source
    ) values (
      public.new_reference('YH'), g.id, h.id, p_event_date, p_start_time, p_end_time, s.hall_buffer_minutes,
      p_expected_attendees, v_type, v_org, v_req, v_note,
      coalesce(p_pricing_unit, h.pricing_unit), coalesce(p_rate, h.rate), p_agreed_amount, h.currency,
      (case when coalesce(p_confirm, true) then 'confirmed' else 'pending' end)::public.hall_booking_status, p_source
    )
    returning * into hb;
  exception
    when exclusion_violation then
      raise exception 'HALL_BOOKED' using hint = 'That time was just taken. Choose another time.';
  end;

  return jsonb_build_object('id', hb.id, 'reference', hb.reference, 'status', hb.status,
    'estimated_charge', public.hall_charge(hb.pricing_unit, hb.rate, hb.booked_hours, hb.agreed_amount),
    'hours', hb.booked_hours, 'guest_id', g.id);
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Function Hall workflow and billing
-- -----------------------------------------------------------------------------
create or replace function public.admin_lock_hall_booking(p_id uuid)
returns public.hall_bookings
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.hall_bookings;
begin
  perform public.admin_assert();
  select * into v from public.hall_bookings hb where hb.id = p_id for update;
  if v.id is null then
    raise exception 'HALL_BOOKING_NOT_FOUND' using hint = 'This hall booking no longer exists.';
  end if;
  return v;
end;
$$;

create or replace function public.admin_hall_result(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', hb.id, 'reference', hb.reference, 'status', hb.status, 'updated_at', hb.updated_at)
  from public.hall_bookings hb where hb.id = p_id;
$$;

create or replace function public.admin_confirm_hall_booking(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.hall_bookings;
  h public.function_halls;
begin
  v := public.admin_lock_hall_booking(p_id);
  if v.status <> 'pending' then
    raise exception 'INVALID_STATUS_CHANGE' using hint = format('Only pending requests can be confirmed (this one is %s).', replace(v.status::text, '_', ' '));
  end if;
  if upper(v.event_period) <= public.resort_now() then
    raise exception 'EVENT_OVER' using hint = 'This event’s time has already passed. Cancel the request instead.';
  end if;
  select * into h from public.function_halls where id = v.hall_id;
  if h.status <> 'active' then
    raise exception 'HALL_CLOSED' using hint = 'The hall is not active. Set its status to Active before confirming events.';
  end if;
  if h.capacity is not null and v.expected_attendees > h.capacity then
    raise exception 'TOO_MANY_ATTENDEES' using hint = format('The request is for %s guests; the hall holds %s.', v.expected_attendees, h.capacity);
  end if;
  if exists (select 1 from public.hall_blocks b where b.hall_id = v.hall_id and b.during && v.blocked_period) then
    raise exception 'HALL_BLOCKED' using hint = 'The hall is closed during part of this event.';
  end if;
  update public.hall_bookings set status = 'confirmed' where id = v.id;
  return public.admin_hall_result(v.id);
end;
$$;

create or replace function public.admin_cancel_hall_booking(p_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.hall_bookings;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  tot record;
begin
  v := public.admin_lock_hall_booking(p_id);
  if v.status not in ('pending', 'confirmed') then
    raise exception 'INVALID_STATUS_CHANGE' using hint = format('Only pending or confirmed events can be cancelled (this one is %s).', replace(v.status::text, '_', ' '));
  end if;
  if v_reason is null or length(v_reason) < 3 or length(v_reason) > 500 then
    raise exception 'REASON_REQUIRED' using hint = 'Enter a reason for the cancellation (3–500 characters).';
  end if;
  select * into tot from public.folio_totals('hall', v.id);
  if tot.amount_paid > 0 then
    raise exception 'HAS_PAYMENTS' using hint = format('₹%s has been received for this event. Void those payments first (refunds aren’t supported yet).', tot.amount_paid);
  end if;
  update public.hall_bookings set status = 'cancelled', cancellation_reason = v_reason where id = v.id;
  return public.admin_hall_result(v.id);
end;
$$;

create or replace function public.admin_start_hall_event(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.hall_bookings;
begin
  v := public.admin_lock_hall_booking(p_id);
  if v.status <> 'confirmed' then
    raise exception 'INVALID_STATUS_CHANGE' using hint = format('Only confirmed events can be started (this one is %s).', replace(v.status::text, '_', ' '));
  end if;
  if public.resort_today() < v.event_date then
    raise exception 'EVENT_NOT_YET' using hint = format('The event can be started on its date (%s).', to_char(v.event_date, 'DD Mon YYYY'));
  end if;
  update public.hall_bookings set status = 'in_progress' where id = v.id;
  return public.admin_hall_result(v.id);
end;
$$;

create or replace function public.admin_complete_hall_event(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.hall_bookings;
  tot record;
begin
  v := public.admin_lock_hall_booking(p_id);
  if v.status <> 'in_progress' then
    raise exception 'INVALID_STATUS_CHANGE' using hint = 'Only an event in progress can be completed.';
  end if;
  select * into tot from public.folio_totals('hall', v.id);
  if tot.total is null then
    raise exception 'HALL_CHARGE_NOT_SET' using hint = 'The bill can’t be calculated yet: set an agreed amount (no hall rate) or the hall GST rate in Settings.';
  end if;
  if tot.balance_due > 0 then
    raise exception 'BALANCE_DUE' using hint = format('₹%s is still due. Record the payment before completing the event.', tot.balance_due);
  end if;
  update public.hall_bookings set status = 'completed' where id = v.id;
  return public.admin_hall_result(v.id);
end;
$$;

create or replace function public.admin_mark_hall_no_show(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.hall_bookings;
  tot record;
begin
  v := public.admin_lock_hall_booking(p_id);
  if v.status <> 'confirmed' then
    raise exception 'INVALID_STATUS_CHANGE' using hint = 'Only confirmed events can be marked as no-show.';
  end if;
  if lower(v.event_period) > public.resort_now() then
    raise exception 'EVENT_NOT_YET' using hint = 'A no-show can be recorded once the event’s start time has passed.';
  end if;
  select * into tot from public.folio_totals('hall', v.id);
  if tot.amount_paid > 0 then
    raise exception 'HAS_PAYMENTS' using hint = 'Payments were received for this event; keep it confirmed or void them first.';
  end if;
  update public.hall_bookings set status = 'no_show' where id = v.id;
  return public.admin_hall_result(v.id);
end;
$$;

-- Negotiated amount (overrides rate × hours). null = back to the rate.
create or replace function public.admin_set_hall_agreed_amount(p_id uuid, p_amount numeric)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.hall_bookings;
  tot record;
begin
  v := public.admin_lock_hall_booking(p_id);
  if v.status in ('cancelled', 'no_show') then
    raise exception 'BILLING_NOT_ALLOWED' using hint = 'This event is closed.';
  end if;
  if exists (select 1 from public.invoices i where i.hall_booking_id = v.id and not i.is_void) then
    raise exception 'INVOICE_ISSUED' using hint = 'An invoice has been issued. Void it first to change the amount.';
  end if;
  if p_amount is not null and (p_amount < 0 or p_amount > 10000000 or p_amount <> round(p_amount, 2)) then
    raise exception 'INVALID_AMOUNT' using hint = 'Enter the agreed amount in rupees (at most two decimals), or clear it to use the hall rate.';
  end if;
  update public.hall_bookings set agreed_amount = p_amount where id = v.id;
  select * into tot from public.folio_totals('hall', v.id);
  if tot.total is not null and tot.balance_due < 0 then
    raise exception 'BALANCE_NEGATIVE' using hint = format('The bill (₹%s) would be less than the cash already received (₹%s).', tot.total, tot.amount_paid);
  end if;
  return public.admin_hall_result(v.id);
end;
$$;

-- Charges/payments: confirmed, running or completed events (advance payments allowed)
create or replace function public.admin_billing_hall(p_id uuid)
returns public.hall_bookings
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.hall_bookings;
begin
  v := public.admin_lock_hall_booking(p_id);
  if v.status not in ('confirmed', 'in_progress', 'completed') then
    raise exception 'BILLING_NOT_ALLOWED' using
      hint = format('Charges and payments can be recorded once the event is confirmed (this one is %s).', replace(v.status::text, '_', ' '));
  end if;
  return v;
end;
$$;

create or replace function public.admin_hall_billing(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v      public.hall_bookings;
  s      public.settings;
  tot    record;
  v_inv  public.invoices;
  v_open boolean;
begin
  perform public.admin_assert();
  select * into v from public.hall_bookings hb where hb.id = p_id;
  if v.id is null then
    raise exception 'HALL_BOOKING_NOT_FOUND' using hint = 'This hall booking no longer exists.';
  end if;
  select * into s from public.settings limit 1;
  select * into tot from public.folio_totals('hall', v.id);
  select * into v_inv from public.invoices i where i.hall_booking_id = v.id and not i.is_void;
  v_open := v.status in ('confirmed', 'in_progress', 'completed');
  return jsonb_build_object(
    'hall_booking_id', v.id,
    'status', v.status,
    'pricing_unit', v.pricing_unit, 'rate', v.rate, 'agreed_amount', v.agreed_amount, 'hours', v.booked_hours,
    'totals', jsonb_build_object(
      'hall_total', tot.base_total, 'extras_total', tot.extras_total, 'discount_total', tot.discount_total,
      'non_taxable_total', tot.non_taxable_total,
      'subtotal', case when tot.base_total is null then null else round(tot.base_total + tot.extras_total - tot.discount_total, 2) end,
      'taxable_amount', tot.taxable_amount, 'gst_enabled', tot.gst_enabled, 'gst_rate', tot.gst_rate,
      'prices_include_gst', tot.prices_include_gst, 'cgst_amount', tot.cgst_amount, 'sgst_amount', tot.sgst_amount,
      'gst_amount', tot.gst_amount, 'total', tot.total, 'amount_paid', tot.amount_paid, 'balance_due', tot.balance_due),
    'gst', jsonb_build_object('enabled', s.gst_enabled, 'hall_rate', s.hall_gst_rate,
      'rate_missing', s.gst_enabled and s.hall_gst_rate is null, 'gstin', s.gstin, 'prices_include_gst', s.prices_include_gst),
    'charge_missing', tot.base_total is null,
    'charges', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'description', c.description, 'amount', c.amount,
        'unit_price', c.unit_price, 'quantity', c.quantity, 'gst_applicable', c.gst_applicable, 'charge_date', c.charge_date,
        'created_at', c.created_at, 'created_by_name', st.full_name) order by c.created_at)
      from public.booking_charges c left join public.staff st on st.id = c.created_by
      where c.hall_booking_id = v.id), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'amount', p.amount, 'method', p.method, 'note', p.note,
        'received_at', p.received_at, 'received_by_name', rs.full_name, 'is_void', p.is_void, 'voided_at', p.voided_at,
        'void_reason', p.void_reason, 'voided_by_name', vs.full_name,
        'on_invoice', v_inv.id is not null and v_inv.issued_at >= p.received_at) order by p.received_at)
      from public.payments p
      left join public.staff rs on rs.id = p.received_by
      left join public.staff vs on vs.id = p.voided_by
      where p.hall_booking_id = v.id), '[]'::jsonb),
    'invoice', case when v_inv.id is null then null else jsonb_build_object(
      'id', v_inv.id, 'invoice_number', v_inv.invoice_number, 'issued_at', v_inv.issued_at,
      'total', v_inv.total, 'amount_paid', v_inv.amount_paid, 'balance_due', v_inv.balance_due) end,
    'void_invoices', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'invoice_number', i.invoice_number, 'issued_at', i.issued_at,
        'voided_at', i.voided_at, 'void_reason', i.void_reason) order by i.issued_at)
      from public.invoices i where i.hall_booking_id = v.id and i.is_void), '[]'::jsonb),
    'can', jsonb_build_object(
      'add_charges', v_open and v_inv.id is null,
      'set_amount', v.status in ('pending', 'confirmed', 'in_progress', 'completed') and v_inv.id is null,
      'record_payment', v_open and tot.total is not null and tot.balance_due > 0,
      'issue_invoice', v.status in ('in_progress', 'completed') and v_inv.id is null and tot.total is not null,
      'complete', v.status = 'in_progress' and tot.total is not null and tot.balance_due <= 0)
  );
end;
$$;

create or replace function public.admin_add_hall_charge(
  p_id uuid, p_kind public.charge_kind, p_description text, p_amount numeric, p_gst_applicable boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v      public.hall_bookings;
  v_desc text := nullif(trim(coalesce(p_description, '')), '');
  tot    record;
  v_cid  uuid;
begin
  v := public.admin_billing_hall(p_id);
  perform public.assert_money(p_amount);
  if v_desc is null or length(v_desc) > 200 then
    raise exception 'INVALID_DESCRIPTION' using hint = 'Enter a short description (up to 200 characters), e.g. Decoration, Sound system.';
  end if;
  insert into public.booking_charges (hall_booking_id, kind, description, quantity, unit_price, gst_applicable, charge_date, created_by)
  values (v.id, coalesce(p_kind, 'extra'), v_desc, 1, p_amount,
          case when p_kind = 'discount' then true else coalesce(p_gst_applicable, true) end, public.resort_today(), auth.uid())
  returning id into v_cid;                                -- invoice guard trigger applies
  select * into tot from public.folio_totals('hall', v.id);
  if p_kind = 'discount' and tot.base_total is not null
     and tot.base_total + tot.extras_total - tot.non_taxable_total - tot.discount_total < 0 then
    raise exception 'DISCOUNT_TOO_LARGE' using hint = 'Discounts can’t be larger than the hall charge and taxable extras.';
  end if;
  if tot.total is not null and tot.balance_due < 0 then
    raise exception 'BALANCE_NEGATIVE' using hint = format('This would make the bill (₹%s) less than the cash already received (₹%s).', tot.total, tot.amount_paid);
  end if;
  return jsonb_build_object('id', v_cid);
end;
$$;

create or replace function public.admin_remove_hall_charge(p_charge_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c   public.booking_charges;
  tot record;
begin
  perform public.admin_assert();
  select * into c from public.booking_charges bc where bc.id = p_charge_id and bc.hall_booking_id is not null;
  if c.id is null then
    raise exception 'CHARGE_NOT_FOUND' using hint = 'This charge no longer exists.';
  end if;
  perform public.admin_billing_hall(c.hall_booking_id);
  delete from public.booking_charges where id = c.id;
  select * into tot from public.folio_totals('hall', c.hall_booking_id);
  if tot.total is not null and tot.balance_due < 0 then
    raise exception 'BALANCE_NEGATIVE' using hint = 'Removing this charge would make the bill less than the cash already received.';
  end if;
  return jsonb_build_object('id', c.id);
end;
$$;

create or replace function public.admin_record_hall_payment(p_id uuid, p_amount numeric, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v      public.hall_bookings;
  tot    record;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_pid  uuid;
begin
  v := public.admin_billing_hall(p_id);
  perform public.assert_money(p_amount);
  if v_note is not null and length(v_note) > 200 then
    raise exception 'INVALID_DESCRIPTION' using hint = 'Keep the note under 200 characters.';
  end if;
  select * into tot from public.folio_totals('hall', v.id);
  if tot.total is null then
    raise exception 'HALL_CHARGE_NOT_SET' using hint = 'The bill can’t be calculated yet: set an agreed amount (no hall rate) or the hall GST rate in Settings.';
  end if;
  if tot.balance_due <= 0 then
    raise exception 'NOTHING_DUE' using hint = 'This bill is already fully paid.';
  end if;
  if p_amount > tot.balance_due then
    raise exception 'OVERPAYMENT' using hint = format('The balance due is ₹%s. Record at most that amount.', tot.balance_due);
  end if;
  insert into public.payments (hall_booking_id, kind, amount, method, received_by, note)
  values (v.id, 'payment', p_amount, 'cash', auth.uid(), v_note)
  returning id into v_pid;
  return jsonb_build_object('id', v_pid, 'balance_due', tot.balance_due - p_amount);
end;
$$;

create or replace function public.admin_void_hall_payment(p_payment_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  p        public.payments;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  perform public.admin_assert();
  select * into p from public.payments py where py.id = p_payment_id and py.hall_booking_id is not null;
  if p.id is null then
    raise exception 'PAYMENT_NOT_FOUND' using hint = 'This payment no longer exists.';
  end if;
  perform public.admin_lock_hall_booking(p.hall_booking_id);
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED' using hint = 'Enter a reason for voiding this payment.';
  end if;
  update public.payments set is_void = true, voided_at = now(), voided_by = auth.uid(), void_reason = left(v_reason, 200)
   where id = p.id;                                      -- invoice guard + immutability triggers apply
  return jsonb_build_object('id', p.id);
end;
$$;

-- -----------------------------------------------------------------------------
-- 5. Guests
-- -----------------------------------------------------------------------------
create or replace function public.admin_guest_fields(p_full_name text, p_phone text, p_email text, out v_name text, out v_phone text, out v_email text)
language plpgsql
immutable
set search_path = ''
as $$
begin
  v_name  := regexp_replace(trim(coalesce(p_full_name, '')), '\s+', ' ', 'g');
  v_phone := public.normalize_indian_mobile(p_phone);
  v_email := nullif(lower(trim(coalesce(p_email, ''))), '');
  if length(v_name) < 2 or length(v_name) > 120 then
    raise exception 'INVALID_NAME' using hint = 'Enter the guest’s full name (2–120 characters).';
  end if;
  if v_phone is null then
    raise exception 'INVALID_PHONE' using hint = 'Enter a valid 10-digit Indian mobile number.';
  end if;
  if v_email is not null and v_email !~* '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    raise exception 'INVALID_EMAIL' using hint = 'Enter a valid email address, or leave it empty.';
  end if;
end;
$$;

create or replace function public.admin_create_guest(p_full_name text, p_phone text, p_email text default null, p_address text default null, p_notes text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  f record;
  g public.guests;
begin
  perform public.admin_assert();
  select * into f from public.admin_guest_fields(p_full_name, p_phone, p_email);
  if exists (select 1 from public.guests x where x.phone = f.v_phone and lower(x.full_name) = lower(f.v_name) and x.anonymized_at is null) then
    raise exception 'GUEST_EXISTS' using hint = 'A guest with this name and phone number already exists. Search for them instead.';
  end if;
  insert into public.guests (full_name, phone, email, address, notes)
  values (f.v_name, f.v_phone, f.v_email, nullif(trim(coalesce(p_address, '')), ''), nullif(trim(coalesce(p_notes, '')), ''))
  returning * into g;
  perform public.log_activity('guest_created', 'guest', g.id, g.full_name);
  return jsonb_build_object('id', g.id);
end;
$$;

create or replace function public.admin_update_guest(
  p_id uuid, p_full_name text, p_phone text, p_email text, p_address text, p_notes text, p_expected_updated_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  f record;
  g public.guests;
begin
  perform public.admin_assert();
  select * into g from public.guests where id = p_id for update;
  if g.id is null then raise exception 'GUEST_NOT_FOUND' using hint = 'This guest no longer exists.'; end if;
  if g.anonymized_at is not null then raise exception 'GUEST_ARCHIVED' using hint = 'This guest record was anonymised and can’t be edited.'; end if;
  if p_expected_updated_at is not null and g.updated_at <> p_expected_updated_at then
    raise exception 'NOT_SAVED' using hint = 'This guest was changed somewhere else in the meantime. Reload the page and try again.';
  end if;
  select * into f from public.admin_guest_fields(p_full_name, p_phone, p_email);
  if (p_notes is not null and length(p_notes) > 2000) or (p_address is not null and length(p_address) > 300) then
    raise exception 'TEXT_TOO_LONG' using hint = 'Notes are limited to 2000 characters and the address to 300.';
  end if;
  update public.guests
     set full_name = f.v_name, phone = f.v_phone, email = f.v_email,
         address = nullif(trim(coalesce(p_address, '')), ''), notes = nullif(trim(coalesce(p_notes, '')), '')
   where id = g.id
  returning * into g;
  return jsonb_build_object('id', g.id, 'updated_at', g.updated_at);
end;
$$;

create or replace function public.admin_archive_guest(p_id uuid, p_archived boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.guests;
begin
  perform public.admin_assert();
  select * into g from public.guests where id = p_id for update;
  if g.id is null then raise exception 'GUEST_NOT_FOUND' using hint = 'This guest no longer exists.'; end if;
  if not coalesce(p_archived, true) and g.anonymized_at is not null then
    raise exception 'GUEST_ARCHIVED' using hint = 'An anonymised guest stays archived.';
  end if;
  update public.guests
     set is_archived = coalesce(p_archived, true),
         archived_at = case when coalesce(p_archived, true) then now() end,
         archived_by = case when coalesce(p_archived, true) then auth.uid() end
   where id = g.id;
  perform public.log_activity(case when coalesce(p_archived, true) then 'guest_archived' else 'guest_restored' end, 'guest', g.id, g.full_name);
  return jsonb_build_object('id', g.id, 'is_archived', coalesce(p_archived, true));
end;
$$;

-- Has the guest any history that must be kept?
create or replace function public.guest_history_count(p_id uuid)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select (select count(*) from public.bookings where guest_id = p_id)::int
       + (select count(*) from public.hall_bookings where guest_id = p_id)::int;
$$;

-- Only a guest with no bookings, hall bookings, payments or invoices can be deleted.
create or replace function public.admin_delete_guest(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.guests;
  n int;
begin
  perform public.admin_assert();
  select * into g from public.guests where id = p_id for update;
  if g.id is null then raise exception 'GUEST_NOT_FOUND' using hint = 'This guest no longer exists.'; end if;
  n := public.guest_history_count(g.id);
  if n > 0 then
    raise exception 'GUEST_HAS_HISTORY' using
      hint = format('%s has %s booking%s on record. Bookings, payments and invoices are kept, so this guest can only be archived or anonymised.', g.full_name, n, case when n = 1 then '' else 's' end);
  end if;
  delete from public.guests where id = g.id;
  perform public.log_activity('guest_deleted', 'guest', g.id, null);
  return jsonb_build_object('id', g.id, 'deleted', true);
end;
$$;

-- Removes personal details but keeps every booking / payment / invoice (invoices keep their own snapshot).
create or replace function public.admin_anonymize_guest(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.guests;
begin
  perform public.admin_assert();
  select * into g from public.guests where id = p_id for update;
  if g.id is null then raise exception 'GUEST_NOT_FOUND' using hint = 'This guest no longer exists.'; end if;
  if g.anonymized_at is not null then
    return jsonb_build_object('id', g.id, 'anonymized', true);
  end if;
  if exists (select 1 from public.bookings b where b.guest_id = g.id and b.status in ('pending', 'confirmed', 'checked_in'))
     or exists (select 1 from public.hall_bookings hb where hb.guest_id = g.id and hb.status in ('pending', 'confirmed', 'in_progress')) then
    raise exception 'GUEST_HAS_OPEN_BOOKINGS' using hint = 'This guest has bookings that are still open. Finish or cancel them first.';
  end if;
  update public.guests
     set full_name = 'Former guest', phone = '+00000000', email = null, address = null,
         id_type = null, id_number = null, notes = null,
         is_archived = true, archived_at = coalesce(archived_at, now()), archived_by = coalesce(archived_by, auth.uid()),
         anonymized_at = now()
   where id = g.id;
  perform public.log_activity('guest_anonymized', 'guest', g.id, null);
  return jsonb_build_object('id', g.id, 'anonymized', true);
end;
$$;

-- Everything the guest profile needs (admin only)
create or replace function public.admin_guest_detail(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  g public.guests;
  v_rooms jsonb;
  v_halls jsonb;
begin
  perform public.admin_assert();
  select * into g from public.guests where id = p_id;
  if g.id is null then raise exception 'GUEST_NOT_FOUND' using hint = 'This guest no longer exists.'; end if;

  select coalesce(jsonb_agg(x order by x->>'sort' desc), '[]'::jsonb) into v_rooms from (
    select jsonb_build_object(
      'kind', 'room', 'id', b.id, 'reference', b.reference, 'status', b.status, 'source', b.source,
      'check_in', b.check_in, 'check_out', b.check_out, 'nights', b.nights, 'guests', b.guests,
      'room_type_name', t.name, 'room_name', r.name, 'price_per_night', b.price_per_night,
      'total', case when b.status in ('checked_in', 'checked_out') then tot.total end,
      'estimated_total', b.price_per_night * b.nights,
      'amount_paid', tot.amount_paid,
      'balance_due', case when b.status in ('checked_in', 'checked_out') then tot.balance_due end,
      'invoice_number', (select i.invoice_number from public.invoices i where i.booking_id = b.id and not i.is_void),
      'created_at', b.created_at, 'sort', b.check_in::text) as x
    from public.bookings b
    join public.room_types t on t.id = b.room_type_id
    join public.rooms r on r.id = b.room_id
    cross join lateral public.folio_totals('room', b.id) tot
    where b.guest_id = g.id) s;

  select coalesce(jsonb_agg(x order by x->>'sort' desc), '[]'::jsonb) into v_halls from (
    select jsonb_build_object(
      'kind', 'hall', 'id', hb.id, 'reference', hb.reference, 'status', hb.status, 'source', hb.source,
      'event_date', hb.event_date, 'start_time', hb.start_time, 'end_time', hb.end_time, 'hours', hb.booked_hours,
      'event_type', hb.event_type, 'expected_attendees', hb.expected_attendees,
      'total', case when hb.status in ('confirmed', 'in_progress', 'completed') then tot.total end,
      'amount_paid', tot.amount_paid,
      'balance_due', case when hb.status in ('confirmed', 'in_progress', 'completed') then tot.balance_due end,
      'invoice_number', (select i.invoice_number from public.invoices i where i.hall_booking_id = hb.id and not i.is_void),
      'created_at', hb.created_at, 'sort', hb.event_date::text) as x
    from public.hall_bookings hb
    cross join lateral public.folio_totals('hall', hb.id) tot
    where hb.guest_id = g.id) s;

  return jsonb_build_object(
    'guest', jsonb_build_object('id', g.id, 'full_name', g.full_name, 'phone', g.phone, 'email', g.email,
      'address', g.address, 'notes', g.notes, 'created_at', g.created_at, 'updated_at', g.updated_at,
      'is_archived', g.is_archived, 'archived_at', g.archived_at, 'anonymized_at', g.anonymized_at,
      'archived_by_name', (select full_name from public.staff where id = g.archived_by)),
    'stats', jsonb_build_object(
      'room_bookings', jsonb_array_length(v_rooms),
      'completed_stays', (select count(*) from jsonb_array_elements(v_rooms) e where e->>'status' = 'checked_out'),
      'cancelled', (select count(*) from jsonb_array_elements(v_rooms) e where e->>'status' = 'cancelled')
                 + (select count(*) from jsonb_array_elements(v_halls) e where e->>'status' = 'cancelled'),
      'no_shows', (select count(*) from jsonb_array_elements(v_rooms) e where e->>'status' = 'no_show')
                + (select count(*) from jsonb_array_elements(v_halls) e where e->>'status' = 'no_show'),
      'hall_events', jsonb_array_length(v_halls),
      'total_billed', (select coalesce(sum((e->>'total')::numeric), 0) from jsonb_array_elements(v_rooms || v_halls) e where e->>'total' is not null),
      'total_paid', (select coalesce(sum((e->>'amount_paid')::numeric), 0) from jsonb_array_elements(v_rooms || v_halls) e),
      'balance_due', (select coalesce(sum(greatest((e->>'balance_due')::numeric, 0)), 0) from jsonb_array_elements(v_rooms || v_halls) e where e->>'balance_due' is not null),
      'can_delete', public.guest_history_count(g.id) = 0),
    'room_bookings', v_rooms,
    'hall_bookings', v_halls,
    'activity', coalesce((
      select jsonb_agg(jsonb_build_object('at', a.at, 'action', a.action, 'reference', a.reference, 'details', a.details,
                                          'actor_name', st.full_name) order by a.at desc)
      from (select * from public.activity_log al
            where al.entity_id = g.id
               or al.entity_id in (select id from public.bookings where guest_id = g.id)
               or al.entity_id in (select id from public.hall_bookings where guest_id = g.id)
            order by al.at desc limit 40) a
      left join public.staff st on st.id = a.actor), '[]'::jsonb));
end;
$$;

-- -----------------------------------------------------------------------------
-- 6. Analytics
-- -----------------------------------------------------------------------------
create or replace function public.resort_tz()
returns text
language sql
stable
security definer
set search_path = ''
as $$ select coalesce((select s.timezone from public.settings s limit 1), 'Asia/Kolkata'); $$;

-- Current balance due on open bills (rooms + hall), live
create or replace function public.admin_outstanding()
returns table (rooms_due numeric, hall_due numeric, open_bills int)
language sql
stable
security definer
set search_path = ''
as $$
  with r as (
    select greatest(t.balance_due, 0) as due
    from public.bookings b cross join lateral public.folio_totals('room', b.id) t
    where b.status = 'checked_in' or (b.status = 'checked_out' and b.check_out >= public.resort_today() - 120)
  ), h as (
    select greatest(t.balance_due, 0) as due
    from public.hall_bookings hb cross join lateral public.folio_totals('hall', hb.id) t
    where hb.status in ('confirmed', 'in_progress') or (hb.status = 'completed' and hb.event_date >= public.resort_today() - 180)
  )
  select coalesce((select sum(due) from r), 0), coalesce((select sum(due) from h), 0),
         ((select count(*) from r where due > 0) + (select count(*) from h where due > 0))::int;
$$;

create or replace function public.admin_kpis()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tz    text := public.resort_tz();
  v_today date := public.resort_today();
  v_month date := date_trunc('month', public.resort_today())::date;
  v_out   record;
  v_rooms int;
begin
  perform public.admin_assert();
  select * into v_out from public.admin_outstanding();
  select count(*) into v_rooms from public.rooms where status <> 'inactive';
  return jsonb_build_object(
    'today', v_today,
    'revenue_today', (select coalesce(sum(total), 0) from public.invoices where not is_void and (issued_at at time zone v_tz)::date = v_today),
    'revenue_month', (select coalesce(sum(total), 0) from public.invoices where not is_void and (issued_at at time zone v_tz)::date >= v_month),
    'cash_today', (select coalesce(sum(case when kind = 'refund' then -amount else amount end), 0) from public.payments
                   where not is_void and (received_at at time zone v_tz)::date = v_today),
    'cash_month', (select coalesce(sum(case when kind = 'refund' then -amount else amount end), 0) from public.payments
                   where not is_void and (received_at at time zone v_tz)::date >= v_month),
    'bookings_today', (select count(*) from public.bookings where (created_at at time zone v_tz)::date = v_today),
    'bookings_month', (select count(*) from public.bookings where (created_at at time zone v_tz)::date >= v_month),
    'hall_bookings_month', (select count(*) from public.hall_bookings where (created_at at time zone v_tz)::date >= v_month),
    'pending_rooms', (select count(*) from public.bookings where status = 'pending'),
    'pending_hall', (select count(*) from public.hall_bookings where status = 'pending'),
    'arrivals_today', (select count(*) from public.bookings where check_in = v_today and status in ('pending', 'confirmed', 'checked_in')),
    'arrivals_waiting', (select count(*) from public.bookings where check_in = v_today and status = 'confirmed'),
    'departures_today', (select count(*) from public.bookings where check_out = v_today and status in ('checked_in', 'checked_out')),
    'departures_waiting', (select count(*) from public.bookings where check_out <= v_today and status = 'checked_in'),
    'guests_staying', (select coalesce(sum(guests), 0) from public.bookings where status = 'checked_in'),
    'rooms_total', v_rooms,
    'rooms_occupied', (select count(distinct room_id) from public.bookings where status = 'checked_in'),
    'rooms_maintenance', (select count(*) from public.rooms r where r.status = 'maintenance'
                            or (r.status = 'active' and exists (select 1 from public.room_blocks b where b.room_id = r.id and b.during @> v_today))),
    'rooms_reserved_tonight', (select count(distinct b.room_id) from public.bookings b join public.rooms r on r.id = b.room_id
                                where b.status in ('pending', 'confirmed') and b.check_in <= v_today and b.check_out > v_today and r.status = 'active'),
    'rooms_available', (select count(*) from public.rooms r where r.status = 'active'
                          and not exists (select 1 from public.room_blocks b where b.room_id = r.id and b.during @> v_today)
                          and not exists (select 1 from public.bookings b where b.room_id = r.id
                                          and (b.status = 'checked_in' or (b.status in ('pending', 'confirmed') and b.check_in <= v_today and b.check_out > v_today)))),
    'outstanding', v_out.rooms_due + v_out.hall_due,
    'open_bills', v_out.open_bills,
    'hall_today', coalesce((select jsonb_agg(jsonb_build_object('id', hb.id, 'reference', hb.reference, 'status', hb.status,
                    'start_time', hb.start_time, 'end_time', hb.end_time, 'event_type', hb.event_type, 'guest_name', g.full_name) order by hb.start_time)
                  from public.hall_bookings hb join public.guests g on g.id = hb.guest_id
                  where hb.event_date = v_today and hb.status in ('pending', 'confirmed', 'in_progress', 'completed')), '[]'::jsonb),
    'hall_upcoming', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'reference', x.reference, 'status', x.status, 'event_date', x.event_date,
                    'start_time', x.start_time, 'end_time', x.end_time, 'event_type', x.event_type, 'guest_name', x.full_name) order by x.event_date, x.start_time)
                  from (select hb.*, g.full_name from public.hall_bookings hb join public.guests g on g.id = hb.guest_id
                        where hb.event_date > v_today and hb.event_date <= v_today + 14 and hb.status in ('pending', 'confirmed')
                        order by hb.event_date, hb.start_time limit 8) x), '[]'::jsonb)
  );
end;
$$;

create or replace function public.admin_analytics(p_from date, p_to date)
returns jsonb
language plpgsql
volatile   -- uses transaction-scoped temp tables
security definer
set search_path = ''
as $$
declare
  v_tz      text := public.resort_tz();
  v_today   date := public.resort_today();
  v_days    int;
  v_out     record;
  v_summary jsonb;
  v_daily   jsonb;
  v_monthly jsonb;
  v_types   jsonb;
  v_rooms   jsonb;
  v_book    jsonb;
  v_occ     jsonb;
  v_hall    jsonb;
  v_gst     jsonb;
begin
  perform public.admin_assert();
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'INVALID_RANGE' using hint = 'Choose a start date on or before the end date.';
  end if;
  v_days := p_to - p_from + 1;
  if v_days > 1100 then
    raise exception 'RANGE_TOO_LONG' using hint = 'Choose a range of at most three years.';
  end if;
  select * into v_out from public.admin_outstanding();

  create temp table if not exists _inv (id uuid, d date, subject text, total numeric, taxable numeric, gst numeric, cgst numeric, sgst numeric,
    rate numeric, discount numeric, base numeric, extras numeric, booking_id uuid, room_type text, room_name text) on commit drop;
  create temp table if not exists _pay (d date, net numeric, subject text) on commit drop;
  truncate _inv; truncate _pay;
  insert into _inv
  select i.id, (i.issued_at at time zone v_tz)::date, i.subject::text, i.total, i.taxable_amount, i.gst_amount, i.cgst_amount, i.sgst_amount,
         i.gst_rate, i.discount_total, i.base_total, i.extras_total, i.booking_id, i.room_type_name, i.room_name
  from public.invoices i
  where not i.is_void and (i.issued_at at time zone v_tz)::date between p_from and p_to;
  insert into _pay
  select (p.received_at at time zone v_tz)::date, case when p.kind = 'refund' then -p.amount else p.amount end,
         case when p.booking_id is not null then 'room' else 'hall' end
  from public.payments p
  where not p.is_void and (p.received_at at time zone v_tz)::date between p_from and p_to;

  select jsonb_build_object(
    'revenue', coalesce(sum(total), 0),
    'room_revenue', coalesce(sum(total) filter (where subject = 'room'), 0),
    'hall_revenue', coalesce(sum(total) filter (where subject = 'hall'), 0),
    'taxable', coalesce(sum(taxable), 0),
    'gst', coalesce(sum(gst), 0),
    'discounts', coalesce(sum(discount), 0),
    'invoices', count(*),
    'cash', (select coalesce(sum(net), 0) from _pay),
    'room_cash', (select coalesce(sum(net), 0) from _pay where subject = 'room'),
    'hall_cash', (select coalesce(sum(net), 0) from _pay where subject = 'hall'),
    'outstanding', v_out.rooms_due + v_out.hall_due,
    'outstanding_rooms', v_out.rooms_due,
    'outstanding_hall', v_out.hall_due,
    'open_bills', v_out.open_bills)
  into v_summary from _inv;

  select coalesce(jsonb_agg(jsonb_build_object('date', d.d::date,
      'revenue', coalesce(i.rev, 0), 'room_revenue', coalesce(i.room, 0), 'hall_revenue', coalesce(i.hall, 0),
      'cash', coalesce(p.cash, 0)) order by d.d), '[]'::jsonb)
  into v_daily
  from generate_series(p_from, p_to, interval '1 day') as d(d)
  left join (select d, sum(total) rev, sum(total) filter (where subject = 'room') room, sum(total) filter (where subject = 'hall') hall from _inv group by d) i on i.d = d.d::date
  left join (select d, sum(net) cash from _pay group by d) p on p.d = d.d::date;

  select coalesce(jsonb_agg(jsonb_build_object('month', to_char(m.m, 'YYYY-MM'),
      'revenue', coalesce(i.rev, 0), 'cash', coalesce(p.cash, 0), 'gst', coalesce(i.gst, 0)) order by m.m), '[]'::jsonb)
  into v_monthly
  from generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month') as m(m)
  left join (select date_trunc('month', d) mm, sum(total) rev, sum(gst) gst from _inv group by 1) i on i.mm = m.m
  left join (select date_trunc('month', d) mm, sum(net) cash from _pay group by 1) p on p.mm = m.m;

  -- nights sold inside the range (confirmed / checked-in / checked-out stays)
  create temp table if not exists _nights (booking_id uuid, room_id uuid, room_type_id uuid, nights int, guests int) on commit drop;
  truncate _nights;
  insert into _nights
  select b.id, b.room_id, b.room_type_id,
         (least(b.check_out, p_to + 1) - greatest(b.check_in, p_from)), b.guests
  from public.bookings b
  where b.status in ('confirmed', 'checked_in', 'checked_out')
    and b.check_in <= p_to and b.check_out > p_from;

  select coalesce(jsonb_agg(x order by (x->>'revenue')::numeric desc, x->>'name'), '[]'::jsonb) into v_types from (
    select jsonb_build_object(
      'id', t.id, 'name', t.name,
      'revenue', coalesce((select sum(i.total) from _inv i join public.bookings b on b.id = i.booking_id where b.room_type_id = t.id), 0),
      'invoices', (select count(*) from _inv i join public.bookings b on b.id = i.booking_id where b.room_type_id = t.id),
      'bookings', (select count(*) from _nights n where n.room_type_id = t.id),
      'nights', coalesce((select sum(n.nights) from _nights n where n.room_type_id = t.id), 0),
      'rooms', (select count(*) from public.rooms r where r.room_type_id = t.id and r.status <> 'inactive')) as x
    from public.room_types t
    where exists (select 1 from public.rooms r where r.room_type_id = t.id) or exists (select 1 from public.bookings b where b.room_type_id = t.id)) s;

  select coalesce(jsonb_agg(x order by (x->>'sort')::int, x->>'name'), '[]'::jsonb) into v_rooms from (
    select jsonb_build_object(
      'id', r.id, 'name', r.name, 'room_type', t.name, 'status', r.status, 'sort', r.sort_order,
      'revenue', coalesce((select sum(i.total) from _inv i join public.bookings b on b.id = i.booking_id where b.room_id = r.id), 0),
      'bookings', (select count(*) from _nights n where n.room_id = r.id),
      'nights', coalesce((select sum(n.nights) from _nights n where n.room_id = r.id), 0),
      'occupancy', round(100.0 * coalesce((select sum(n.nights) from _nights n where n.room_id = r.id), 0) / v_days, 1)) as x
    from public.rooms r join public.room_types t on t.id = r.room_type_id) s;

  select jsonb_build_object(
    'created', (select count(*) from public.bookings b where (b.created_at at time zone v_tz)::date between p_from and p_to),
    'by_status', coalesce((select jsonb_object_agg(st, n) from (
        select b.status::text st, count(*) n from public.bookings b
        where (b.created_at at time zone v_tz)::date between p_from and p_to group by 1) x), '{}'::jsonb),
    'by_source', coalesce((select jsonb_object_agg(src, n) from (
        select b.source::text src, count(*) n from public.bookings b
        where (b.created_at at time zone v_tz)::date between p_from and p_to group by 1) x), '{}'::jsonb),
    'arrivals', (select count(*) from public.bookings b where b.check_in between p_from and p_to and b.status in ('confirmed', 'checked_in', 'checked_out')),
    'nights_sold', coalesce((select sum(nights) from _nights), 0),
    'trend', coalesce((select jsonb_agg(jsonb_build_object('date', d.d::date, 'bookings', coalesce(x.n, 0), 'cancelled', coalesce(x.c, 0)) order by d.d)
        from generate_series(p_from, p_to, interval '1 day') d(d)
        left join (select (b.created_at at time zone v_tz)::date dd, count(*) n, count(*) filter (where b.status = 'cancelled') c
                   from public.bookings b where (b.created_at at time zone v_tz)::date between p_from and p_to group by 1) x on x.dd = d.d::date), '[]'::jsonb))
  into v_book;

  -- Occupancy per night (7 physical rooms only; the hall is never included)
  with nights as (
    select d.d::date as d,
      (select count(*) from public.bookings b
        where b.status in ('confirmed', 'checked_in', 'checked_out') and b.check_in <= d.d::date and b.check_out > d.d::date) as occupied,
      (select count(*) from public.rooms r
        where r.status <> 'inactive'
          and not (r.status = 'maintenance' and d.d::date >= v_today)
          and not exists (select 1 from public.room_blocks rb where rb.room_id = r.id and rb.during @> d.d::date)) as capacity
    from generate_series(p_from, p_to, interval '1 day') d(d)
  )
  select jsonb_build_object(
    'average', case when sum(capacity) > 0 then round(100.0 * sum(least(occupied, capacity)) / sum(capacity), 1) else 0 end,
    'room_nights_sold', sum(occupied), 'room_nights_available', sum(capacity),
    'daily', jsonb_agg(jsonb_build_object('date', d, 'occupied', occupied, 'capacity', capacity,
                       'pct', case when capacity > 0 then round(100.0 * least(occupied, capacity) / capacity, 1) else 0 end) order by d),
    'upcoming', (select jsonb_build_object(
        'confirmed_nights', coalesce(sum(least(b.check_out, v_today + 30) - greatest(b.check_in, v_today)) filter (where b.status in ('confirmed', 'checked_in')), 0),
        'pending_nights', coalesce(sum(least(b.check_out, v_today + 30) - greatest(b.check_in, v_today)) filter (where b.status = 'pending'), 0),
        'capacity_nights', 30 * (select count(*) from public.rooms r where r.status = 'active'))
      from public.bookings b where b.status in ('pending', 'confirmed', 'checked_in') and b.check_in < v_today + 30 and b.check_out > v_today))
  into v_occ from nights;

  select jsonb_build_object(
    'bookings', count(*),
    'by_status', coalesce((select jsonb_object_agg(st, n) from (select hb.status::text st, count(*) n from public.hall_bookings hb
                 where hb.event_date between p_from and p_to group by 1) x), '{}'::jsonb),
    'confirmed_events', count(*) filter (where status in ('confirmed', 'in_progress', 'completed')),
    'cancelled', count(*) filter (where status = 'cancelled'),
    'hours', coalesce(sum(booked_hours) filter (where status in ('confirmed', 'in_progress', 'completed')), 0),
    'revenue', (select coalesce(sum(total), 0) from _inv where subject = 'hall'),
    'cash', (select coalesce(sum(net), 0) from _pay where subject = 'hall'),
    'outstanding', v_out.hall_due)
  into v_hall from public.hall_bookings where event_date between p_from and p_to;

  select jsonb_build_object(
    'taxable', coalesce(sum(taxable), 0), 'cgst', coalesce(sum(cgst), 0), 'sgst', coalesce(sum(sgst), 0), 'gst', coalesce(sum(gst), 0),
    'by_rate', coalesce((select jsonb_agg(jsonb_build_object('rate', rate, 'subject', subject, 'invoices', n, 'taxable', tx, 'gst', g) order by subject, rate)
                from (select rate, subject, count(*) n, sum(taxable) tx, sum(gst) g from _inv group by rate, subject) x), '[]'::jsonb))
  into v_gst from _inv;

  return jsonb_build_object('from', p_from, 'to', p_to, 'days', v_days, 'summary', v_summary, 'daily', v_daily, 'monthly', v_monthly,
    'room_types', v_types, 'rooms', v_rooms, 'bookings', v_book, 'occupancy', v_occ, 'hall', v_hall, 'gst', v_gst);
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. Views (security_invoker → RLS of the base tables: admins only)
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
  (select count(*) from public.bookings b where b.guest_id = g.id)::int as booking_count,
  (select count(*) from public.bookings b where b.guest_id = g.id and b.status in ('pending', 'confirmed'))::int as open_booking_count,
  (select max(b.check_in) from public.bookings b where b.guest_id = g.id) as last_check_in,
  (select count(*) from public.hall_bookings hb where hb.guest_id = g.id)::int as hall_booking_count,
  (select count(*) from public.bookings b where b.guest_id = g.id and b.status = 'checked_out')::int as completed_stays,
  (select coalesce(sum(case when p.kind = 'refund' then -p.amount else p.amount end), 0) from public.payments p
    where not p.is_void and (p.booking_id in (select id from public.bookings where guest_id = g.id)
                             or p.hall_booking_id in (select id from public.hall_bookings where guest_id = g.id))) as total_paid,
  greatest((select max(b.check_in) from public.bookings b where b.guest_id = g.id and b.status not in ('cancelled')),
           (select max(hb.event_date) from public.hall_bookings hb where hb.guest_id = g.id and hb.status not in ('cancelled'))) as last_visit,
  g.is_archived,
  g.archived_at,
  g.anonymized_at,
  g.address,
  g.notes,
  g.updated_at
from public.guests g;
comment on view public.admin_guests is 'Admin list of guests with booking counts, visits and cash paid. security_invoker: admin only.';
revoke all on public.admin_guests from public, anon, authenticated;
grant select on public.admin_guests to authenticated;

create or replace view public.admin_hall_bookings
with (security_invoker = true)
as
select
  hb.id, hb.reference, hb.status, hb.source, hb.event_date, hb.start_time, hb.end_time, hb.ends_next_day,
  hb.booked_hours, hb.expected_attendees, hb.event_type, hb.organisation, hb.special_requirements,
  hb.pricing_unit, hb.rate,
  public.hall_charge(hb.pricing_unit, hb.rate, hb.booked_hours, hb.agreed_amount) as estimated_charge,
  hb.currency, hb.created_at,
  g.full_name as guest_name, g.phone as guest_phone, g.email as guest_email,
  hb.guest_id,
  hb.hall_id,
  hb.agreed_amount,
  hb.internal_notes,
  hb.buffer_minutes,
  lower(hb.event_period) as starts_at,
  upper(hb.event_period) as ends_at,
  upper(hb.blocked_period) as buffer_ends_at,
  hb.confirmed_at, cs.full_name as confirmed_by_name,
  hb.cancelled_at, xs.full_name as cancelled_by_name, hb.cancellation_reason,
  hb.actual_start_at, ss.full_name as started_by_name,
  hb.actual_end_at, es.full_name as ended_by_name,
  crs.full_name as created_by_name,
  tot.total, tot.amount_paid, tot.balance_due,
  inv.id as invoice_id, inv.invoice_number,
  hb.updated_at
from public.hall_bookings hb
join public.guests g on g.id = hb.guest_id
left join public.staff cs on cs.id = hb.confirmed_by
left join public.staff xs on xs.id = hb.cancelled_by
left join public.staff ss on ss.id = hb.started_by
left join public.staff es on es.id = hb.ended_by
left join public.staff crs on crs.id = hb.created_by
left join public.invoices inv on inv.hall_booking_id = hb.id and not inv.is_void
cross join lateral public.folio_totals('hall', hb.id) tot;
comment on view public.admin_hall_bookings is 'Admin view of function hall bookings with totals and who did what. security_invoker: admin only.';
revoke all on public.admin_hall_bookings from public, anon, authenticated;
grant select on public.admin_hall_bookings to authenticated;

create or replace view public.admin_payments
with (security_invoker = true)
as
select
  p.id, p.kind, p.amount,
  case when p.kind = 'refund' then -p.amount else p.amount end as net_amount,
  p.method, p.received_at, (p.received_at at time zone public.resort_tz())::date as received_on,
  p.note, p.is_void, p.voided_at, p.void_reason,
  case when p.booking_id is not null then 'room' else 'hall' end as subject,
  p.booking_id, p.hall_booking_id,
  coalesce(b.reference, hb.reference) as reference,
  g.full_name as guest_name, g.phone as guest_phone,
  rs.full_name as received_by_name, vs.full_name as voided_by_name
from public.payments p
left join public.bookings b on b.id = p.booking_id
left join public.hall_bookings hb on hb.id = p.hall_booking_id
left join public.guests g on g.id = coalesce(b.guest_id, hb.guest_id)
left join public.staff rs on rs.id = p.received_by
left join public.staff vs on vs.id = p.voided_by;
comment on view public.admin_payments is 'Cash collections (rooms and hall). security_invoker: admin only.';
revoke all on public.admin_payments from public, anon, authenticated;
grant select on public.admin_payments to authenticated;

create or replace view public.admin_activity
with (security_invoker = true)
as
select a.id, a.at, a.action, a.entity, a.entity_id, a.reference, a.details, a.actor, st.full_name as actor_name
from public.activity_log a
left join public.staff st on st.id = a.actor;
comment on view public.admin_activity is 'Activity log with staff names. security_invoker: admin only.';
revoke all on public.admin_activity from public, anon, authenticated;
grant select on public.admin_activity to authenticated;

-- -----------------------------------------------------------------------------
-- 8. Indexes for common filters
-- -----------------------------------------------------------------------------
create index if not exists bookings_check_in_idx          on public.bookings (check_in);
create index if not exists bookings_source_idx            on public.bookings (source, created_at desc);
create index if not exists invoices_issued_at_idx         on public.invoices (issued_at desc);
create index if not exists booking_charges_charge_date_idx on public.booking_charges (charge_date);
create index if not exists hall_bookings_event_date_idx   on public.hall_bookings (event_date);

-- -----------------------------------------------------------------------------
-- Function privileges
-- -----------------------------------------------------------------------------
-- internal helpers
revoke execute on function public.log_activity(text, text, uuid, text, jsonb)       from public, anon, authenticated;
revoke execute on function public.activity_bookings()                                from public, anon, authenticated;
revoke execute on function public.activity_hall_bookings()                           from public, anon, authenticated;
revoke execute on function public.activity_money()                                   from public, anon, authenticated;
revoke execute on function public.activity_settings()                                from public, anon, authenticated;
revoke execute on function public.activity_room_types()                              from public, anon, authenticated;
revoke execute on function public.admin_assert(boolean)                              from public, anon, authenticated;
revoke execute on function public.admin_valid_stay(date, date, int)                  from public, anon, authenticated;
revoke execute on function public.admin_hall_slot_problem(date, time, time, uuid)    from public, anon, authenticated;
revoke execute on function public.admin_lock_hall_booking(uuid)                      from public, anon, authenticated;
revoke execute on function public.admin_hall_result(uuid)                            from public, anon, authenticated;
revoke execute on function public.admin_billing_hall(uuid)                           from public, anon, authenticated;
revoke execute on function public.admin_guest_fields(text, text, text)               from public, anon, authenticated;
revoke execute on function public.guest_history_count(uuid)                          from public, anon, authenticated;
revoke execute on function public.admin_outstanding()                                from public, anon, authenticated;
revoke execute on function public.resort_tz()                                        from public, anon;
grant  execute on function public.resort_tz()                                        to authenticated;   -- used inside admin_payments (no data)

-- admin entry points (each checks is_admin() itself)
do $grants$
declare
  f text;
begin
  foreach f in array array[
    'public.admin_room_availability(date, date, int)',
    'public.admin_create_booking(uuid, uuid, date, date, int, text, text, text, text, text, public.booking_source, boolean, uuid)',
    'public.admin_mark_no_show(uuid)',
    'public.admin_create_hall_booking(date, time, time, int, text, text, text, text, text, text, text, public.booking_source, public.hall_pricing_unit, numeric, numeric, boolean, uuid)',
    'public.admin_confirm_hall_booking(uuid)',
    'public.admin_cancel_hall_booking(uuid, text)',
    'public.admin_start_hall_event(uuid)',
    'public.admin_complete_hall_event(uuid)',
    'public.admin_mark_hall_no_show(uuid)',
    'public.admin_set_hall_agreed_amount(uuid, numeric)',
    'public.admin_hall_billing(uuid)',
    'public.admin_add_hall_charge(uuid, public.charge_kind, text, numeric, boolean)',
    'public.admin_remove_hall_charge(uuid)',
    'public.admin_record_hall_payment(uuid, numeric, text)',
    'public.admin_void_hall_payment(uuid, text)',
    'public.admin_create_guest(text, text, text, text, text)',
    'public.admin_update_guest(uuid, text, text, text, text, text, timestamptz)',
    'public.admin_archive_guest(uuid, boolean)',
    'public.admin_delete_guest(uuid)',
    'public.admin_anonymize_guest(uuid)',
    'public.admin_guest_detail(uuid)',
    'public.admin_kpis()',
    'public.admin_analytics(date, date)'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$grants$;
