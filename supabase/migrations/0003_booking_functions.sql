-- =============================================================================
-- Yerukola’s Resort — 0003 booking functions
--
-- PUBLIC (anon) — the only way the website touches bookings:
--   Rooms:  get_availability(check_in, check_out, guests)
--           create_booking(room_type, check_in, check_out, guests, name, phone, …)   → PENDING
--   Hall:   get_hall_availability(date)
--           check_hall_availability(date, start_time, end_time)
--           create_hall_booking(date, start, end, attendees, name, phone, …)          → PENDING
--   Both:   get_booking_summary(reference, phone)   (YR-… room, YH-… hall)
--
-- ADMIN:
--   booking_totals(id) / hall_booking_totals(id)   → base + extras − discounts, GST, paid, balance
--   issue_invoice(id)  / issue_hall_invoice(id)    → one shared gapless sequence YR/2026-27/0001
--   void_invoice(invoice_id, reason)
--
-- Errors carry a short machine-readable message (e.g. NO_AVAILABILITY, HALL_BOOKED)
-- and a human-readable HINT for the website to show.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Internal helpers
-- -----------------------------------------------------------------------------
create or replace function public.resort_now()
returns timestamp
language sql
stable
security definer
set search_path = ''
as $$
  select now() at time zone coalesce((select s.timezone from public.settings s limit 1), 'Asia/Kolkata');
$$;

create or replace function public.resort_today()
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select public.resort_now()::date;
$$;

-- Indian financial year label: 2026-10-04 → '2026-27', 2027-02-01 → '2026-27'
create or replace function public.financial_year_for(p_date date)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when extract(month from p_date) >= 4
      then extract(year from p_date)::int || '-' || lpad(((extract(year from p_date)::int + 1) % 100)::text, 2, '0')
    else (extract(year from p_date)::int - 1) || '-' || lpad((extract(year from p_date)::int % 100)::text, 2, '0')
  end;
$$;

-- '98765 43210', '+91 98765-43210', '098765 43210' → '+919876543210'; invalid → null
create or replace function public.normalize_indian_mobile(p_phone text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  d text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
begin
  if length(d) = 12 and left(d, 2) = '91' then d := substr(d, 3); end if;
  if length(d) = 11 and left(d, 1) = '0'  then d := substr(d, 2); end if;
  if d ~ '^[6-9][0-9]{9}$' then return '+91' || d; end if;
  return null;
end;
$$;

-- Hall charge: agreed amount wins; else per-hour rate × hours, or the flat per-event rate.
create or replace function public.hall_charge(
  p_unit public.hall_pricing_unit, p_rate numeric, p_hours numeric, p_agreed numeric
)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    p_agreed,
    case
      when p_rate is null then null
      when p_unit = 'per_hour' then round(p_rate * p_hours, 2)
      else p_rate
    end);
$$;

-- Validates guest details; reuses a guest only on an exact phone + name match
-- (public input never updates an existing guest record).
create or replace function public.resolve_guest(p_full_name text, p_phone text, p_email text)
returns public.guests
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_name  text := regexp_replace(trim(coalesce(p_full_name, '')), '\s+', ' ', 'g');
  v_phone text := public.normalize_indian_mobile(p_phone);
  v_email text := nullif(lower(trim(coalesce(p_email, ''))), '');
  g       public.guests;
begin
  if length(v_name) < 2 or length(v_name) > 120 then
    raise exception 'INVALID_NAME' using hint = 'Please enter your full name.';
  end if;
  if v_phone is null then
    raise exception 'INVALID_PHONE' using hint = 'Enter a valid 10-digit Indian mobile number.';
  end if;
  if v_email is not null and v_email !~* '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    raise exception 'INVALID_EMAIL' using hint = 'Enter a valid email address, or leave it empty.';
  end if;

  select * into g from public.guests
  where phone = v_phone and lower(full_name) = lower(v_name)
  order by created_at
  limit 1;

  if not found then
    insert into public.guests (full_name, phone, email)
    values (v_name, v_phone, v_email)
    returning * into g;
  end if;
  return g;
end;
$$;

-- Unique, non-sequential reference: YR-YYMMDD-XXXXXX (rooms) / YH-YYMMDD-XXXXXX (hall)
create or replace function public.new_reference(p_prefix text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ref text;
begin
  for i in 1..8 loop
    v_ref := p_prefix || '-' || to_char(public.resort_today(), 'YYMMDD') || '-'
             || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    exit when not exists (select 1 from public.bookings where reference = v_ref)
          and not exists (select 1 from public.hall_bookings where reference = v_ref);
  end loop;
  return v_ref;
end;
$$;

-- =============================================================================
-- ROOMS — public
-- =============================================================================
create or replace function public.assert_valid_stay(p_check_in date, p_check_out date, p_guests int)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s public.settings;
  v_today date := public.resort_today();
begin
  select * into s from public.settings limit 1;
  if p_check_in is null or p_check_out is null then
    raise exception 'INVALID_DATES' using hint = 'Choose your check-in and check-out dates.';
  end if;
  if p_check_in < v_today then
    raise exception 'INVALID_DATES' using hint = 'Check-in cannot be in the past.';
  end if;
  if p_check_out <= p_check_in then
    raise exception 'INVALID_DATES' using hint = 'Check-out must be after check-in.';
  end if;
  if p_check_out - p_check_in > s.max_nights then
    raise exception 'STAY_TOO_LONG' using hint = format('Online bookings are limited to %s nights. Please call us for longer stays.', s.max_nights);
  end if;
  if p_check_in > v_today + s.booking_window_days then
    raise exception 'TOO_FAR_AHEAD' using hint = format('Online bookings open %s days in advance.', s.booking_window_days);
  end if;
  if p_guests is null or p_guests < 1 or p_guests > 20 then
    raise exception 'INVALID_GUESTS' using hint = 'Add at least one guest.';
  end if;
end;
$$;

-- Every active room type that fits the party, with how many rooms are free.
create or replace function public.get_availability(
  p_check_in  date,
  p_check_out date,
  p_guests    int default 1
)
returns table (
  room_type_id     uuid,
  slug             text,
  name             text,
  max_guests       int,
  price_per_night  numeric,
  currency         text,
  nights           int,
  estimated_total  numeric,
  available_rooms  int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.assert_valid_stay(p_check_in, p_check_out, p_guests);

  return query
  select
    t.id, t.slug, t.name, t.max_guests, t.base_price, t.currency,
    (p_check_out - p_check_in)::int,
    t.base_price * (p_check_out - p_check_in),
    (
      select count(*)::int
      from public.rooms r
      where r.room_type_id = t.id
        and r.status = 'active'
        and not exists (
          select 1 from public.bookings b
          where b.room_id = r.id
            and b.status in ('pending', 'confirmed', 'checked_in')
            and b.stay && daterange(p_check_in, p_check_out, '[)')
        )
        and not exists (
          select 1 from public.room_blocks rb
          where rb.room_id = r.id
            and rb.during && daterange(p_check_in, p_check_out, '[)')
        )
    )
  from public.room_types t
  where t.is_active
    and t.max_guests >= p_guests
  order by t.sort_order, t.name;
end;
$$;

-- Creates a PENDING website room booking and assigns a free physical room.
create or replace function public.create_booking(
  p_room_type        text,          -- room type slug, e.g. 'garden-cottage'
  p_check_in         date,
  p_check_out        date,
  p_guests           int,
  p_full_name        text,
  p_phone            text,
  p_email            text default null,
  p_special_request  text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  s          public.settings;
  v_type     public.room_types;
  v_room_id  uuid;
  g          public.guests;
  v_phone    text := public.normalize_indian_mobile(p_phone);
  v_request  text := nullif(trim(coalesce(p_special_request, '')), '');
  v_booking  public.bookings;
begin
  select * into s from public.settings limit 1;

  if v_request is not null and length(v_request) > 1000 then
    raise exception 'REQUEST_TOO_LONG' using hint = 'Special requests are limited to 1000 characters.';
  end if;
  perform public.assert_valid_stay(p_check_in, p_check_out, p_guests);

  select * into v_type from public.room_types t where t.slug = p_room_type and t.is_active;
  if not found then
    raise exception 'ROOM_TYPE_NOT_FOUND' using hint = 'Please choose a room.';
  end if;
  if p_guests > v_type.max_guests then
    raise exception 'TOO_MANY_GUESTS' using hint = format('%s sleeps up to %s guests.', v_type.name, v_type.max_guests);
  end if;

  -- Anti-abuse: open website ROOM requests per phone number
  if v_phone is not null and (
    select count(*) from public.bookings b
    join public.guests gg on gg.id = b.guest_id
    where gg.phone = v_phone and b.status = 'pending' and b.source = 'website'
      and b.check_out >= public.resort_today()
  ) >= s.max_pending_per_phone then
    raise exception 'TOO_MANY_PENDING' using
      hint = 'You already have room requests waiting for confirmation. Please call us to make changes.';
  end if;

  -- One request at a time per room type, so concurrent requests pick rooms in turn
  perform pg_advisory_xact_lock(hashtext('yr_room_type_' || v_type.id::text));

  select r.id into v_room_id
  from public.rooms r
  where r.room_type_id = v_type.id
    and r.status = 'active'
    and not exists (
      select 1 from public.bookings b
      where b.room_id = r.id
        and b.status in ('pending', 'confirmed', 'checked_in')
        and b.stay && daterange(p_check_in, p_check_out, '[)')
    )
    and not exists (
      select 1 from public.room_blocks rb
      where rb.room_id = r.id and rb.during && daterange(p_check_in, p_check_out, '[)')
    )
  order by r.sort_order, r.name
  limit 1;

  if v_room_id is null then
    raise exception 'NO_AVAILABILITY' using hint = format('%s is fully booked for these dates. Please try other dates or another room.', v_type.name);
  end if;

  g := public.resolve_guest(p_full_name, p_phone, p_email);

  begin
    insert into public.bookings (
      reference, guest_id, room_type_id, room_id, check_in, check_out, guests,
      price_per_night, currency, status, source, special_request
    ) values (
      public.new_reference('YR'), g.id, v_type.id, v_room_id, p_check_in, p_check_out, p_guests,
      v_type.base_price, v_type.currency, 'pending', 'website', v_request
    )
    returning * into v_booking;
  exception
    when exclusion_violation then
      raise exception 'NO_AVAILABILITY' using hint = 'That room was just taken. Please try again.';
  end;

  return jsonb_build_object(
    'kind',             'room',
    'reference',        v_booking.reference,
    'status',           v_booking.status,
    'room_type',        v_type.slug,
    'room_type_name',   v_type.name,
    'check_in',         v_booking.check_in,
    'check_out',        v_booking.check_out,
    'nights',           v_booking.check_out - v_booking.check_in,
    'guests',           v_booking.guests,
    'price_per_night',  v_booking.price_per_night,
    'estimated_total',  v_booking.price_per_night * (v_booking.check_out - v_booking.check_in),
    'currency',         v_booking.currency,
    'guest_name',       g.full_name,
    'guest_phone',      g.phone,
    'payment_method',   'cash_at_resort',
    'created_at',       v_booking.created_at
  );
end;
$$;

-- =============================================================================
-- FUNCTION HALL — public
-- =============================================================================

-- Why a hall slot can't be booked (code + hint), or (null, null) when it can.
create or replace function public.hall_slot_problem(
  p_date date, p_start time, p_end time, out code text, out hint text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s       public.settings;
  h       public.function_halls;
  v_slot  tsrange;
  v_hours numeric;
begin
  select * into s from public.settings limit 1;
  select * into h from public.function_halls limit 1;

  if h.id is null or h.status <> 'active' then
    code := 'HALL_CLOSED'; hint := 'The function hall is not taking bookings at the moment. Please call us.'; return;
  end if;
  if p_date is null or p_start is null or p_end is null then
    code := 'INVALID_TIMES'; hint := 'Choose the event date, start time and end time.'; return;
  end if;
  if p_start = p_end then
    code := 'INVALID_TIMES'; hint := 'The end time must be different from the start time.'; return;
  end if;
  if p_date + p_start <= public.resort_now() then
    code := 'IN_THE_PAST'; hint := 'The event must start in the future.'; return;
  end if;
  if p_date > public.resort_today() + s.booking_window_days then
    code := 'TOO_FAR_AHEAD'; hint := format('Online hall requests open %s days in advance.', s.booking_window_days); return;
  end if;

  v_hours := extract(epoch from (p_end - p_start
             + case when p_end < p_start then interval '24 hours' else interval '0' end)) / 3600;
  if h.pricing_unit = 'per_hour' and h.min_hours is not null and v_hours < h.min_hours then
    code := 'BELOW_MIN_HOURS'; hint := format('The hall is booked for at least %s hours.', h.min_hours); return;
  end if;

  v_slot := public.hall_slot_range(p_date, p_start, p_end, s.hall_buffer_minutes);
  if exists (select 1 from public.hall_blocks b where b.hall_id = h.id and b.during && v_slot) then
    code := 'HALL_BLOCKED'; hint := 'The hall is closed during part of this time.'; return;
  end if;
  if exists (
    select 1 from public.hall_bookings hb
    where hb.hall_id = h.id
      and hb.status in ('pending', 'confirmed', 'in_progress')
      and hb.blocked_period && v_slot
  ) then
    code := 'HALL_BOOKED';
    hint := format('The hall is already booked around this time (a %s-minute setup/cleaning gap is kept between events).', s.hall_buffer_minutes);
    return;
  end if;
end;
$$;

-- Hall details and the busy windows (buffer included) touching one calendar date.
create or replace function public.get_hall_availability(p_date date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s     public.settings;
  h     public.function_halls;
  v_day tsrange := tsrange(p_date::timestamp, (p_date + 1)::timestamp, '[)');
begin
  if p_date is null or p_date < public.resort_today() then
    raise exception 'INVALID_DATES' using hint = 'Choose today or a future date.';
  end if;
  select * into s from public.settings limit 1;
  select * into h from public.function_halls limit 1;

  return jsonb_build_object(
    'date', p_date,
    'hall', jsonb_build_object(
      'name', h.name, 'status', h.status, 'capacity', h.capacity,
      'pricing_unit', h.pricing_unit, 'rate', h.rate, 'min_hours', h.min_hours, 'currency', h.currency),
    'buffer_minutes', s.hall_buffer_minutes,
    'is_open', h.status = 'active',
    'busy', coalesce((
      select jsonb_agg(x order by x->>'from')
      from (
        select jsonb_build_object('from', lower(hb.event_period), 'until', upper(hb.blocked_period), 'kind', 'booked') as x
        from public.hall_bookings hb
        where hb.hall_id = h.id
          and hb.status in ('pending', 'confirmed', 'in_progress')
          and hb.blocked_period && v_day
        union all
        select jsonb_build_object('from', b.starts_at, 'until', b.ends_at, 'kind', 'closed')
        from public.hall_blocks b
        where b.hall_id = h.id and b.during && v_day
      ) q
    ), '[]'::jsonb)
  );
end;
$$;

-- Quick yes/no for one slot, with the estimated hall charge.
create or replace function public.check_hall_availability(p_date date, p_start time, p_end time)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  p       record;
  h       public.function_halls;
  v_hours numeric;
begin
  select * into p from public.hall_slot_problem(p_date, p_start, p_end);
  select * into h from public.function_halls limit 1;
  if p_start is not null and p_end is not null then
    v_hours := round((extract(epoch from (p_end - p_start
               + case when p_end < p_start then interval '24 hours' else interval '0' end)) / 3600)::numeric, 2);
  end if;
  return jsonb_build_object(
    'available',        p.code is null,
    'code',             p.code,
    'hint',             p.hint,
    'hours',            v_hours,
    'ends_next_day',    p_end < p_start,
    'pricing_unit',     h.pricing_unit,
    'rate',             h.rate,
    'estimated_charge', public.hall_charge(h.pricing_unit, h.rate, v_hours, null),
    'currency',         h.currency
  );
end;
$$;

-- Creates a PENDING website hall request. The admin confirms it manually.
create or replace function public.create_hall_booking(
  p_event_date            date,
  p_start_time            time,
  p_end_time              time,
  p_expected_attendees    int,
  p_full_name             text,
  p_phone                 text,
  p_email                 text default null,
  p_event_type            text default null,
  p_organisation          text default null,
  p_special_requirements  text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  s        public.settings;
  h        public.function_halls;
  p        record;
  g        public.guests;
  v_phone  text := public.normalize_indian_mobile(p_phone);
  v_type   text := nullif(trim(coalesce(p_event_type, '')), '');
  v_org    text := nullif(trim(coalesce(p_organisation, '')), '');
  v_req    text := nullif(trim(coalesce(p_special_requirements, '')), '');
  hb       public.hall_bookings;
begin
  select * into s from public.settings limit 1;
  select * into h from public.function_halls limit 1;

  if p_expected_attendees is null or p_expected_attendees < 1 or p_expected_attendees > 10000 then
    raise exception 'INVALID_ATTENDEES' using hint = 'Enter the expected number of guests.';
  end if;
  if h.capacity is not null and p_expected_attendees > h.capacity then
    raise exception 'TOO_MANY_ATTENDEES' using hint = format('The hall holds up to %s guests.', h.capacity);
  end if;
  if (v_type is not null and length(v_type) > 60) or (v_org is not null and length(v_org) > 120) then
    raise exception 'TEXT_TOO_LONG' using hint = 'Please shorten the event type or organisation name.';
  end if;
  if v_req is not null and length(v_req) > 1000 then
    raise exception 'REQUEST_TOO_LONG' using hint = 'Special requirements are limited to 1000 characters.';
  end if;

  -- Anti-abuse: open website HALL requests per phone number (counted separately from rooms)
  if v_phone is not null and (
    select count(*) from public.hall_bookings x
    join public.guests gg on gg.id = x.guest_id
    where gg.phone = v_phone and x.status = 'pending' and x.source = 'website'
      and x.event_date >= public.resort_today() - 1
  ) >= s.max_pending_per_phone then
    raise exception 'TOO_MANY_PENDING' using
      hint = 'You already have hall requests waiting for confirmation. Please call us to make changes.';
  end if;

  -- One hall request at a time
  perform pg_advisory_xact_lock(hashtext('yr_hall_' || h.id::text));

  select * into p from public.hall_slot_problem(p_event_date, p_start_time, p_end_time);
  if p.code is not null then
    raise exception '%', p.code using hint = p.hint;
  end if;

  g := public.resolve_guest(p_full_name, p_phone, p_email);

  begin
    insert into public.hall_bookings (
      reference, guest_id, hall_id, event_date, start_time, end_time, buffer_minutes,
      expected_attendees, event_type, organisation, special_requirements,
      pricing_unit, rate, currency, status, source
    ) values (
      public.new_reference('YH'), g.id, h.id, p_event_date, p_start_time, p_end_time, s.hall_buffer_minutes,
      p_expected_attendees, v_type, v_org, v_req,
      h.pricing_unit, h.rate, h.currency, 'pending', 'website'
    )
    returning * into hb;
  exception
    when exclusion_violation then
      raise exception 'HALL_BOOKED' using hint = 'That time was just taken. Please choose another time.';
  end;

  return jsonb_build_object(
    'kind',               'hall',
    'reference',          hb.reference,
    'status',             hb.status,
    'hall_name',          h.name,
    'event_date',         hb.event_date,
    'start_time',         hb.start_time,
    'end_time',           hb.end_time,
    'ends_next_day',      hb.ends_next_day,
    'hours',              hb.booked_hours,
    'expected_attendees', hb.expected_attendees,
    'event_type',         hb.event_type,
    'pricing_unit',       hb.pricing_unit,
    'rate',               hb.rate,
    'estimated_charge',   public.hall_charge(hb.pricing_unit, hb.rate, hb.booked_hours, null),
    'currency',           hb.currency,
    'guest_name',         g.full_name,
    'guest_phone',        g.phone,
    'payment_method',     'cash_at_resort',
    'created_at',         hb.created_at
  );
end;
$$;

-- =============================================================================
-- Booking lookup — PUBLIC (needs reference AND phone; returns no private data)
-- =============================================================================
create or replace function public.get_booking_summary(p_reference text, p_phone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ref   text := upper(trim(coalesce(p_reference, '')));
  v_phone text := public.normalize_indian_mobile(p_phone);
  r       jsonb;
begin
  if v_phone is null then
    return null;
  end if;

  if v_ref like 'YH-%' then
    select jsonb_build_object(
      'kind', 'hall', 'reference', hb.reference, 'status', hb.status, 'hall_name', h.name,
      'event_date', hb.event_date, 'start_time', hb.start_time, 'end_time', hb.end_time,
      'ends_next_day', hb.ends_next_day, 'hours', hb.booked_hours,
      'expected_attendees', hb.expected_attendees, 'event_type', hb.event_type,
      'estimated_charge', public.hall_charge(hb.pricing_unit, hb.rate, hb.booked_hours, hb.agreed_amount),
      'currency', hb.currency, 'guest_name', g.full_name, 'payment_method', 'cash_at_resort')
    into r
    from public.hall_bookings hb
    join public.guests g on g.id = hb.guest_id
    join public.function_halls h on h.id = hb.hall_id
    where hb.reference = v_ref and g.phone = v_phone;
  else
    select jsonb_build_object(
      'kind', 'room', 'reference', b.reference, 'status', b.status, 'room_type_name', t.name,
      'check_in', b.check_in, 'check_out', b.check_out, 'nights', b.check_out - b.check_in,
      'guests', b.guests, 'price_per_night', b.price_per_night,
      'estimated_total', b.price_per_night * (b.check_out - b.check_in),
      'currency', b.currency, 'guest_name', g.full_name, 'payment_method', 'cash_at_resort')
    into r
    from public.bookings b
    join public.guests g     on g.id = b.guest_id
    join public.room_types t on t.id = b.room_type_id
    where b.reference = v_ref and g.phone = v_phone;
  end if;
  return r;
end;
$$;

-- =============================================================================
-- BILLING — admin (shared core for rooms and hall)
-- =============================================================================

-- Totals for one room booking or hall booking. SECURITY INVOKER: RLS applies,
-- so only the admin gets results. GST: room_gst_rate or hall_gst_rate; amounts
-- are null if GST is on but that rate is not set, or if a hall booking has no
-- rate and no agreed amount yet. Intra-state supply → GST split CGST/SGST.
create or replace function public.folio_totals(p_subject public.invoice_subject, p_id uuid)
returns table (
  base_total          numeric,
  extras_total        numeric,
  discount_total      numeric,
  non_taxable_total   numeric,
  taxable_amount      numeric,
  gst_enabled         boolean,
  gst_rate            numeric,
  prices_include_gst  boolean,
  cgst_amount         numeric,
  sgst_amount         numeric,
  gst_amount          numeric,
  total               numeric,
  amount_paid         numeric,
  balance_due         numeric
)
language plpgsql
stable
set search_path = ''
as $$
declare
  s           public.settings;
  v_base      numeric;
  v_extra_tax numeric;
  v_extra_non numeric;
  v_disc      numeric;
  v_sum       numeric;
  v_rate      numeric;
  v_gst       numeric;
  v_taxable   numeric;
  v_total     numeric;
  v_paid      numeric;
begin
  select * into s from public.settings limit 1;

  if p_subject = 'room' then
    select round(b.price_per_night * (b.check_out - b.check_in), 2) into v_base
    from public.bookings b where b.id = p_id;
    if not found then raise exception 'BOOKING_NOT_FOUND'; end if;
    v_rate := case when s.gst_enabled then s.room_gst_rate else 0 end;
  else
    select public.hall_charge(hb.pricing_unit, hb.rate, hb.booked_hours, hb.agreed_amount) into v_base
    from public.hall_bookings hb where hb.id = p_id;
    if not found then raise exception 'BOOKING_NOT_FOUND'; end if;
    v_rate := case when s.gst_enabled then s.hall_gst_rate else 0 end;
  end if;

  select
    coalesce(sum(c.amount) filter (where c.kind = 'extra' and c.gst_applicable), 0),
    coalesce(sum(c.amount) filter (where c.kind = 'extra' and not c.gst_applicable), 0),
    coalesce(sum(c.amount) filter (where c.kind = 'discount'), 0)
  into v_extra_tax, v_extra_non, v_disc
  from public.booking_charges c
  where (p_subject = 'room' and c.booking_id = p_id)
     or (p_subject = 'hall' and c.hall_booking_id = p_id);

  select coalesce(sum(case when py.kind = 'refund' then -py.amount else py.amount end), 0)
  into v_paid
  from public.payments py
  where not py.is_void
    and ((p_subject = 'room' and py.booking_id = p_id) or (p_subject = 'hall' and py.hall_booking_id = p_id));

  if v_base is not null and v_rate is not null then
    v_sum := greatest(v_base + v_extra_tax - v_disc, 0);
    if s.prices_include_gst then
      v_gst := round(v_sum * v_rate / (100 + v_rate), 2);
      v_taxable := v_sum - v_gst;
      v_total := v_sum + v_extra_non;
    else
      v_gst := round(v_sum * v_rate / 100, 2);
      v_taxable := v_sum;
      v_total := v_sum + v_gst + v_extra_non;
    end if;
  end if;

  return query select
    v_base, v_extra_tax + v_extra_non, v_disc, v_extra_non, v_taxable,
    s.gst_enabled, v_rate, s.prices_include_gst,
    round(v_gst / 2, 2), v_gst - round(v_gst / 2, 2), v_gst,
    v_total, v_paid, v_total - v_paid;
end;
$$;

create or replace function public.booking_totals(p_booking_id uuid)
returns table (
  base_total numeric, extras_total numeric, discount_total numeric, non_taxable_total numeric,
  taxable_amount numeric, gst_enabled boolean, gst_rate numeric, prices_include_gst boolean,
  cgst_amount numeric, sgst_amount numeric, gst_amount numeric, total numeric,
  amount_paid numeric, balance_due numeric
)
language sql stable set search_path = ''
as $$ select * from public.folio_totals('room', p_booking_id); $$;

create or replace function public.hall_booking_totals(p_hall_booking_id uuid)
returns table (
  base_total numeric, extras_total numeric, discount_total numeric, non_taxable_total numeric,
  taxable_amount numeric, gst_enabled boolean, gst_rate numeric, prices_include_gst boolean,
  cgst_amount numeric, sgst_amount numeric, gst_amount numeric, total numeric,
  amount_paid numeric, balance_due numeric
)
language sql stable set search_path = ''
as $$ select * from public.folio_totals('hall', p_hall_booking_id); $$;

-- Shared invoice issuing: gapless numbering per Indian financial year, one
-- sequence for rooms and hall. The counter row is locked for the transaction.
create or replace function public.issue_invoice_for(p_subject public.invoice_subject, p_id uuid)
returns public.invoices
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  s        public.settings;
  g        public.guests;
  tot      record;
  v_fy     text;
  v_seq    int;
  v_lines  jsonb;
  v_label  text;
  v_start  timestamp;
  v_end    timestamp;
  v_qty    numeric;
  v_unit   text;
  v_guest  uuid;
  v_inv    public.invoices;
  b        public.bookings;
  hb       public.hall_bookings;
  t        public.room_types;
  r        public.rooms;
  h        public.function_halls;
begin
  if not public.is_admin() then
    raise exception 'NOT_AUTHORIZED' using errcode = '42501';
  end if;
  select * into s from public.settings limit 1;

  if p_subject = 'room' then
    select * into b from public.bookings where id = p_id for update;
    if not found then raise exception 'BOOKING_NOT_FOUND'; end if;
    if b.status not in ('checked_in', 'checked_out') then
      raise exception 'INVOICE_NOT_ALLOWED' using hint = 'Room invoices can be issued once the guest has checked in.';
    end if;
    if exists (select 1 from public.invoices i where i.booking_id = b.id and not i.is_void) then
      raise exception 'ALREADY_INVOICED' using hint = 'This booking already has an invoice. Void it to issue a new one.';
    end if;
    if s.gst_enabled and s.room_gst_rate is null then
      raise exception 'GST_RATE_NOT_SET' using hint = 'Set the room GST rate in Settings before issuing room invoices.';
    end if;
    select * into t from public.room_types where id = b.room_type_id;
    select * into r from public.rooms where id = b.room_id;
    v_guest := b.guest_id;
    v_label := t.name || ' · ' || r.name;
    v_start := b.check_in  + coalesce(s.check_in_time,  time '00:00');
    v_end   := b.check_out + coalesce(s.check_out_time, time '00:00');
    v_qty   := b.check_out - b.check_in;
    v_unit  := 'night';
  else
    select * into hb from public.hall_bookings where id = p_id for update;
    if not found then raise exception 'BOOKING_NOT_FOUND'; end if;
    if hb.status not in ('in_progress', 'completed') then
      raise exception 'INVOICE_NOT_ALLOWED' using hint = 'Hall invoices can be issued once the event has started.';
    end if;
    if exists (select 1 from public.invoices i where i.hall_booking_id = hb.id and not i.is_void) then
      raise exception 'ALREADY_INVOICED' using hint = 'This event already has an invoice. Void it to issue a new one.';
    end if;
    if s.gst_enabled and s.hall_gst_rate is null then
      raise exception 'GST_RATE_NOT_SET' using hint = 'Set the hall GST rate in Settings before issuing hall invoices.';
    end if;
    if public.hall_charge(hb.pricing_unit, hb.rate, hb.booked_hours, hb.agreed_amount) is null then
      raise exception 'HALL_CHARGE_NOT_SET' using hint = 'Enter an agreed amount for this event (no hall rate is set).';
    end if;
    select * into h from public.function_halls where id = hb.hall_id;
    v_guest := hb.guest_id;
    v_label := h.name;
    v_start := lower(hb.event_period);
    v_end   := upper(hb.event_period);
    v_qty   := case when hb.agreed_amount is null and hb.pricing_unit = 'per_hour' then hb.booked_hours else 1 end;
    v_unit  := case when hb.agreed_amount is null and hb.pricing_unit = 'per_hour' then 'hour' else 'event' end;
  end if;

  select * into g from public.guests where id = v_guest;
  select * into tot from public.folio_totals(p_subject, p_id);

  v_lines := jsonb_build_array(jsonb_build_object(
      'kind', p_subject,
      'description', case
        when p_subject = 'room' then format('%s — %s night%s', v_label, v_qty, case when v_qty = 1 then '' else 's' end)
        when hb.agreed_amount is not null then v_label || ' — agreed amount'
        when hb.pricing_unit = 'per_hour' then format('%s — %s hours', v_label, hb.booked_hours)
        else v_label || ' — event' end,
      'quantity', v_qty,
      'unit_price', case
        when p_subject = 'room' then b.price_per_night
        when hb.agreed_amount is not null then hb.agreed_amount
        else hb.rate end,
      'amount', tot.base_total,
      'gst_applicable', true))
    || coalesce((
      select jsonb_agg(jsonb_build_object(
        'kind', c.kind, 'description', c.description, 'quantity', c.quantity,
        'unit_price', c.unit_price,
        'amount', case when c.kind = 'discount' then -c.amount else c.amount end,
        'gst_applicable', c.gst_applicable, 'date', c.charge_date)
        order by c.charge_date, c.created_at)
      from public.booking_charges c
      where (p_subject = 'room' and c.booking_id = p_id) or (p_subject = 'hall' and c.hall_booking_id = p_id)
    ), '[]'::jsonb);

  v_fy := public.financial_year_for(public.resort_today());
  insert into public.invoice_counters as ic (financial_year, last_number)
  values (v_fy, 1)
  on conflict (financial_year) do update set last_number = ic.last_number + 1
  returning ic.last_number into v_seq;

  insert into public.invoices (
    subject, booking_id, hall_booking_id,
    invoice_number, financial_year, sequence_number, issued_by,
    resort_name, resort_address, resort_gstin, sac_code,
    guest_name, guest_phone, guest_address,
    item_label, period_start, period_end, quantity, unit_label, lines,
    base_total, extras_total, discount_total, taxable_amount,
    gst_enabled, gst_rate, prices_include_gst, cgst_amount, sgst_amount, gst_amount,
    non_taxable_total, total, amount_paid, balance_due
  ) values (
    p_subject,
    case when p_subject = 'room' then p_id end,
    case when p_subject = 'hall' then p_id end,
    s.invoice_prefix || '/' || v_fy || '/' || lpad(v_seq::text, 4, '0'), v_fy, v_seq, auth.uid(),
    s.resort_name, s.address, s.gstin, s.sac_code,
    g.full_name, g.phone, g.address,
    v_label, v_start, v_end, v_qty, v_unit, v_lines,
    tot.base_total, tot.extras_total, tot.discount_total, tot.taxable_amount,
    tot.gst_enabled, tot.gst_rate, tot.prices_include_gst, tot.cgst_amount, tot.sgst_amount, tot.gst_amount,
    tot.non_taxable_total, tot.total, tot.amount_paid, tot.balance_due
  )
  returning * into v_inv;

  return v_inv;
end;
$$;

create or replace function public.issue_invoice(p_booking_id uuid)
returns public.invoices
language sql volatile security definer set search_path = ''
as $$ select public.issue_invoice_for('room', p_booking_id); $$;

create or replace function public.issue_hall_invoice(p_hall_booking_id uuid)
returns public.invoices
language sql volatile security definer set search_path = ''
as $$ select public.issue_invoice_for('hall', p_hall_booking_id); $$;

-- The number stays used; a new invoice gets the next one.
create or replace function public.void_invoice(p_invoice_id uuid, p_reason text)
returns public.invoices
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_inv public.invoices;
begin
  if not public.is_admin() then
    raise exception 'NOT_AUTHORIZED' using errcode = '42501';
  end if;
  if nullif(trim(coalesce(p_reason, '')), '') is null then
    raise exception 'REASON_REQUIRED' using hint = 'Give a reason for voiding the invoice.';
  end if;
  update public.invoices
     set is_void = true, voided_at = now(), voided_by = auth.uid(), void_reason = trim(p_reason)
   where id = p_invoice_id
  returning * into v_inv;
  if not found then
    raise exception 'INVOICE_NOT_FOUND';
  end if;
  return v_inv;
end;
$$;

-- =============================================================================
-- Function privileges
-- =============================================================================
-- Internal helpers: callable only from inside the functions above
revoke execute on function public.resort_now()                                  from public, anon, authenticated;
revoke execute on function public.resort_today()                                from public, anon, authenticated;
revoke execute on function public.financial_year_for(date)                      from public, anon, authenticated;
revoke execute on function public.normalize_indian_mobile(text)                 from public, anon, authenticated;
revoke execute on function public.resolve_guest(text, text, text)               from public, anon, authenticated;
revoke execute on function public.new_reference(text)                           from public, anon, authenticated;
revoke execute on function public.assert_valid_stay(date, date, int)            from public, anon, authenticated;
revoke execute on function public.hall_slot_problem(date, time, time)           from public, anon, authenticated;
revoke execute on function public.issue_invoice_for(public.invoice_subject, uuid) from public, anon, authenticated;
-- hall_charge() is a pure arithmetic helper; leave it callable.

-- Public website
revoke execute on function public.get_availability(date, date, int)                                   from public;
revoke execute on function public.create_booking(text, date, date, int, text, text, text, text)       from public;
revoke execute on function public.get_hall_availability(date)                                         from public;
revoke execute on function public.check_hall_availability(date, time, time)                           from public;
revoke execute on function public.create_hall_booking(date, time, time, int, text, text, text, text, text, text) from public;
revoke execute on function public.get_booking_summary(text, text)                                     from public;
grant  execute on function public.get_availability(date, date, int)                                   to anon, authenticated;
grant  execute on function public.create_booking(text, date, date, int, text, text, text, text)       to anon, authenticated;
grant  execute on function public.get_hall_availability(date)                                         to anon, authenticated;
grant  execute on function public.check_hall_availability(date, time, time)                           to anon, authenticated;
grant  execute on function public.create_hall_booking(date, time, time, int, text, text, text, text, text, text) to anon, authenticated;
grant  execute on function public.get_booking_summary(text, text)                                     to anon, authenticated;

-- Admin (each checks is_admin() itself, or relies on RLS)
revoke execute on function public.folio_totals(public.invoice_subject, uuid) from public, anon;
revoke execute on function public.booking_totals(uuid)                       from public, anon;
revoke execute on function public.hall_booking_totals(uuid)                  from public, anon;
revoke execute on function public.issue_invoice(uuid)                        from public, anon;
revoke execute on function public.issue_hall_invoice(uuid)                   from public, anon;
revoke execute on function public.void_invoice(uuid, text)                   from public, anon;
grant  execute on function public.folio_totals(public.invoice_subject, uuid) to authenticated;
grant  execute on function public.booking_totals(uuid)                       to authenticated;
grant  execute on function public.hall_booking_totals(uuid)                  to authenticated;
grant  execute on function public.issue_invoice(uuid)                        to authenticated;
grant  execute on function public.issue_hall_invoice(uuid)                   to authenticated;
grant  execute on function public.void_invoice(uuid, text)                   to authenticated;
