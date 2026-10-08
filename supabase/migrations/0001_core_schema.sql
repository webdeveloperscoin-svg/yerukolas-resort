-- =============================================================================
-- Yerukola’s Resort — 0001 core schema
--
-- Accommodation:  room_types, rooms (7 physical rooms), room_blocks, bookings
-- Function hall:  function_halls (exactly 1, NOT a room), hall_blocks, hall_bookings
-- Shared:         settings, staff, guests, booking_charges, payments,
--                 invoices (+ invoice_counters), amenities, gallery_images
--
-- Rules enforced by the database itself:
--   * Room TYPES (what guests choose) are separate from physical ROOMS, and
--     the function hall is a separate entity — never one of the rooms.
--   * Bookings store their own price, so later price changes never alter them.
--   * Planned dates/times are separate from actual operational check-in /
--     check-out (rooms) and start / end (hall), each stamped with the admin.
--   * Rooms: no two active bookings overlap on the same room; stays are
--     half-open date ranges [check_in, check_out) so back-to-back is allowed.
--   * Hall: no two active bookings overlap, including a setup/cleaning buffer
--     after each event; events may run past midnight (never multi-day).
--   * Charges, payments and invoices belong to exactly ONE room booking or
--     hall booking, and share one gapless invoice sequence (YR/2026-27/0001).
--
-- All hall times are resort-local wall-clock times (timestamp without time zone).
-- Security (RLS, grants) is in 0002; functions are in 0003.
-- =============================================================================

create extension if not exists btree_gist with schema extensions;

-- -----------------------------------------------------------------------------
-- Enumerated types
-- -----------------------------------------------------------------------------
create type public.booking_status as enum (
  'pending', 'confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show'
);
create type public.hall_booking_status as enum (
  'pending', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show'
);
create type public.booking_source    as enum ('website', 'walk_in', 'phone');   -- rooms and hall
create type public.hall_pricing_unit as enum ('per_hour', 'per_event');
create type public.facility_status   as enum ('active', 'maintenance', 'inactive'); -- rooms and hall
create type public.charge_kind       as enum ('extra', 'discount');               -- add 'deposit' later
create type public.payment_kind      as enum ('payment', 'refund');               -- add 'deposit', 'deposit_refund' later
create type public.payment_method    as enum ('cash');
create type public.invoice_subject   as enum ('room', 'hall');
create type public.staff_role        as enum ('admin');

-- -----------------------------------------------------------------------------
-- Shared trigger: keep updated_at current
-- -----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- settings — exactly one row (id = true)
-- -----------------------------------------------------------------------------
create table public.settings (
  id                    boolean primary key default true check (id),
  resort_name           text        not null,
  phone                 text,
  whatsapp_number       text,                       -- digits with country code, e.g. 916371535835
  email                 text,
  address               text,
  map_url               text,
  map_embed_url         text,
  timezone              text        not null default 'Asia/Kolkata',
  currency              text        not null default 'INR' check (currency = 'INR'),
  check_in_time         time,                       -- set by admin
  check_out_time        time,                       -- set by admin
  -- GST
  gst_enabled           boolean     not null default true,
  room_gst_rate         numeric(5,2) check (room_gst_rate is null or (room_gst_rate >= 0 and room_gst_rate <= 100)),
  hall_gst_rate         numeric(5,2) check (hall_gst_rate is null or (hall_gst_rate >= 0 and hall_gst_rate <= 100)),
  gstin                 text        check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  sac_code              text,
  prices_include_gst    boolean     not null default false,
  -- Invoices
  invoice_prefix        text        not null default 'YR' check (invoice_prefix ~ '^[A-Z0-9-]{1,10}$'),
  invoice_footer        text,
  -- Function hall
  hall_buffer_minutes   int         not null default 30 check (hall_buffer_minutes between 0 and 240),
  -- Inventory guard
  max_physical_rooms    int         not null default 7 check (max_physical_rooms between 1 and 100),
  -- Limits for the public booking functions (rooms and hall counted separately)
  max_nights            int         not null default 30  check (max_nights between 1 and 365),
  booking_window_days   int         not null default 365 check (booking_window_days between 1 and 1095),
  max_pending_per_phone int         not null default 3   check (max_pending_per_phone between 1 and 50),
  updated_at            timestamptz not null default now()
);
comment on table public.settings is 'Single-row resort settings, edited by the admin.';
comment on column public.settings.room_gst_rate is 'GST % on room bookings. Required before room invoices can be issued while GST is enabled.';
comment on column public.settings.hall_gst_rate is 'GST % on function hall bookings. Required before hall invoices can be issued while GST is enabled.';
comment on column public.settings.hall_buffer_minutes is 'Setup/cleaning gap after every hall event. Copied onto each booking when it is made.';

create trigger settings_updated_at before update on public.settings
  for each row execute function public.set_updated_at();

insert into public.settings (resort_name, phone, whatsapp_number, address, map_url)
values (
  'Yerukola’s Resort',
  '+91 6371535835',
  '916371535835',
  'Ranipeta Junction, Paralakhemundi, Gajapati, Odisha, India',
  'https://www.google.com/maps/search/?api=1&query=Ranipeta%20Junction%2C%20Paralakhemundi%2C%20Gajapati%2C%20Odisha'
)
on conflict (id) do nothing;

-- -----------------------------------------------------------------------------
-- staff — admin logins (auth.users)
-- -----------------------------------------------------------------------------
create table public.staff (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text        not null check (length(trim(full_name)) between 1 and 120),
  email       text,
  role        public.staff_role not null default 'admin',
  is_active   boolean     not null default true,
  created_at  timestamptz not null default now()
);
comment on table public.staff is 'Admin accounts. Add rows from the SQL editor only (see README).';

-- -----------------------------------------------------------------------------
-- guests — customers for rooms AND the hall
-- -----------------------------------------------------------------------------
create table public.guests (
  id          uuid primary key default gen_random_uuid(),
  full_name   text        not null check (length(trim(full_name)) between 2 and 120),
  phone       text        not null check (phone ~ '^\+[0-9]{8,15}$'),   -- stored as +91XXXXXXXXXX
  email       text        check (email is null or email ~* '^[^\s@]+@[^\s@]+\.[^\s@]+$'),
  address     text,
  id_type     text,
  id_number   text,
  notes       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index guests_phone_idx on public.guests (phone);
create index guests_name_idx  on public.guests (lower(full_name));
create trigger guests_updated_at before update on public.guests
  for each row execute function public.set_updated_at();

-- =============================================================================
-- ACCOMMODATION
-- =============================================================================

-- room_types — what the public website shows and guests choose
create table public.room_types (
  id                 uuid primary key default gen_random_uuid(),
  slug               text        not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name               text        not null check (length(trim(name)) between 1 and 120),
  category           text,
  short_description  text,
  description        text[]      not null default '{}',
  base_price         numeric(10,2) not null check (base_price >= 0),   -- current nightly rate
  currency           text        not null default 'INR' check (currency = 'INR'),
  max_guests         int         not null check (max_guests between 1 and 20),
  amenities          text[]      not null default '{}',
  images             jsonb       not null default '[]' check (jsonb_typeof(images) = 'array'),  -- [{src, alt}]
  is_featured        boolean     not null default false,
  is_active          boolean     not null default true,
  is_placeholder     boolean     not null default false,
  sort_order         int         not null default 0,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create trigger room_types_updated_at before update on public.room_types
  for each row execute function public.set_updated_at();

-- rooms — the physical guest rooms (7). The function hall is NOT stored here.
create table public.rooms (
  id            uuid primary key default gen_random_uuid(),
  room_type_id  uuid        not null references public.room_types (id) on delete restrict,
  name          text        not null unique check (length(trim(name)) between 1 and 60),  -- e.g. 'Room 1'
  status        public.facility_status not null default 'active',
  sort_order    int         not null default 0,
  notes         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index rooms_room_type_id_idx on public.rooms (room_type_id);
create trigger rooms_updated_at before update on public.rooms
  for each row execute function public.set_updated_at();

-- Guard: never more physical rooms than settings.max_physical_rooms (7).
create or replace function public.rooms_enforce_limit()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_max int;
begin
  perform pg_advisory_xact_lock(hashtext('yr_rooms_limit'));
  select s.max_physical_rooms into v_max from public.settings s limit 1;
  if (select count(*) from public.rooms) >= coalesce(v_max, 7) then
    raise exception 'ROOM_LIMIT_REACHED' using
      hint = format('The resort is set up for %s physical rooms. Change max_physical_rooms in Settings to add more.', coalesce(v_max, 7));
  end if;
  return new;
end;
$$;

create trigger rooms_enforce_limit
  before insert on public.rooms
  for each row execute function public.rooms_enforce_limit();

-- room_blocks — dates a physical room is closed (maintenance etc.)
create table public.room_blocks (
  id          uuid primary key default gen_random_uuid(),
  room_id     uuid        not null references public.rooms (id) on delete cascade,
  start_date  date        not null,
  end_date    date        not null,                -- first date the room is usable again
  during      daterange   generated always as (daterange(start_date, end_date, '[)')) stored,
  reason      text,
  created_by  uuid        references public.staff (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  constraint room_blocks_dates_valid check (end_date > start_date)
);
create index room_blocks_room_during_idx on public.room_blocks using gist (room_id, during);

-- bookings — overnight room bookings
create table public.bookings (
  id                    uuid primary key default gen_random_uuid(),
  reference             text        not null unique,                 -- YR-YYMMDD-XXXXXX
  guest_id              uuid        not null references public.guests (id) on delete restrict,
  room_type_id          uuid        not null references public.room_types (id) on delete restrict,
  room_id               uuid        not null references public.rooms (id) on delete restrict,
  -- Planned stay (chosen by the guest)
  check_in              date        not null,
  check_out             date        not null,
  stay                  daterange   generated always as (daterange(check_in, check_out, '[)')) stored,
  nights                int         generated always as (check_out - check_in) stored,
  guests                int         not null check (guests between 1 and 20),
  -- Price frozen at booking time
  price_per_night       numeric(10,2) not null check (price_per_night >= 0),
  currency              text        not null default 'INR' check (currency = 'INR'),
  status                public.booking_status not null default 'pending',
  source                public.booking_source not null default 'website',
  special_request       text        check (special_request is null or length(special_request) <= 1000),
  internal_notes        text,
  confirmed_at          timestamptz,
  confirmed_by          uuid        references public.staff (id) on delete set null,
  cancelled_at          timestamptz,
  cancelled_by          uuid        references public.staff (id) on delete set null,
  cancellation_reason   text,
  -- Actual operational check-in / check-out
  actual_check_in_at    timestamptz,
  checked_in_by         uuid        references public.staff (id) on delete restrict,
  actual_check_out_at   timestamptz,
  checked_out_by        uuid        references public.staff (id) on delete restrict,
  created_by            uuid        references public.staff (id) on delete set null default auth.uid(),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),

  constraint bookings_dates_valid check (check_out > check_in),
  constraint bookings_check_in_stamped check (
    (status in ('checked_in', 'checked_out')) = (actual_check_in_at is not null and checked_in_by is not null)
  ),
  constraint bookings_check_out_stamped check (
    (status = 'checked_out') = (actual_check_out_at is not null and checked_out_by is not null)
  ),
  constraint bookings_actual_order check (actual_check_out_at is null or actual_check_out_at >= actual_check_in_at),
  constraint bookings_cancel_stamped check (status <> 'cancelled' or cancelled_at is not null),

  -- Double-booking guard for rooms
  constraint bookings_no_overlap exclude using gist (room_id with =, stay with &&)
    where (status in ('pending', 'confirmed', 'checked_in'))
);
comment on constraint bookings_no_overlap on public.bookings is
  'No two pending/confirmed/checked_in bookings may share a room on the same night. Back-to-back stays are allowed.';

create index bookings_guest_id_idx      on public.bookings (guest_id);
create index bookings_room_type_id_idx  on public.bookings (room_type_id);
create index bookings_status_dates_idx  on public.bookings (status, check_in);
create index bookings_check_out_idx     on public.bookings (check_out);
create index bookings_created_at_idx    on public.bookings (created_at desc);

create trigger bookings_updated_at before update on public.bookings
  for each row execute function public.set_updated_at();

-- Room status workflow: validates transitions and stamps who/when.
create or replace function public.bookings_status_workflow()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_allowed boolean;
begin
  if tg_op = 'INSERT' then
    if new.status not in ('pending', 'confirmed', 'checked_in') then
      raise exception 'INVALID_STATUS' using hint = 'New bookings start as pending, confirmed or checked_in.';
    end if;
  elsif new.status is distinct from old.status then
    v_allowed := case old.status
      when 'pending'     then new.status in ('confirmed', 'cancelled', 'checked_in')
      when 'confirmed'   then new.status in ('pending', 'checked_in', 'cancelled', 'no_show')
      when 'checked_in'  then new.status in ('checked_out', 'confirmed')   -- 'confirmed' = undo check-in
      when 'checked_out' then new.status in ('checked_in')                 -- undo check-out (blocked if invoiced)
      when 'cancelled'   then new.status in ('pending')                    -- reinstate
      when 'no_show'     then new.status in ('cancelled', 'confirmed')
      else false
    end;
    if not v_allowed then
      raise exception 'INVALID_STATUS_CHANGE' using
        hint = format('A booking cannot move from %s to %s.', old.status, new.status);
    end if;

    if old.status = 'checked_in' and new.status = 'confirmed' then
      new.actual_check_in_at := null;
      new.checked_in_by := null;
    end if;
    if old.status = 'checked_out' and new.status = 'checked_in' then
      if exists (select 1 from public.invoices i where i.booking_id = new.id and not i.is_void) then
        raise exception 'BOOKING_INVOICED' using hint = 'Void the invoice before undoing the check-out.';
      end if;
      new.actual_check_out_at := null;
      new.checked_out_by := null;
    end if;
    if old.status = 'cancelled' and new.status = 'pending' then
      new.cancelled_at := null;
      new.cancelled_by := null;
      new.cancellation_reason := null;
    end if;
  end if;

  if tg_op = 'INSERT' or new.status is distinct from old.status then
    if new.status = 'confirmed' or (new.status = 'checked_in' and new.confirmed_at is null) then
      new.confirmed_at := coalesce(new.confirmed_at, now());
      new.confirmed_by := coalesce(new.confirmed_by, v_actor);
    end if;
    if new.status = 'checked_in' then
      new.actual_check_in_at := coalesce(new.actual_check_in_at, now());
      new.checked_in_by := coalesce(v_actor, new.checked_in_by);
    elsif new.status = 'checked_out' then
      new.actual_check_out_at := coalesce(new.actual_check_out_at, now());
      new.checked_out_by := coalesce(v_actor, new.checked_out_by);
    elsif new.status = 'cancelled' then
      new.cancelled_at := coalesce(new.cancelled_at, now());
      new.cancelled_by := coalesce(new.cancelled_by, v_actor);
    end if;
  end if;
  return new;
end;
$$;

create trigger bookings_status_workflow
  before insert or update on public.bookings
  for each row execute function public.bookings_status_workflow();

-- Room blocks vs room bookings: neither may be placed over the other.
create or replace function public.bookings_check_room_blocks()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status not in ('pending', 'confirmed', 'checked_in') then
    return new;
  end if;
  -- generated columns are not yet computed in BEFORE triggers: compare raw dates
  if tg_op = 'UPDATE'
     and new.room_id = old.room_id and new.check_in = old.check_in
     and new.check_out = old.check_out and new.status = old.status then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('yr_room_' || new.room_id::text));
  if exists (
    select 1 from public.room_blocks b
    where b.room_id = new.room_id and b.during && daterange(new.check_in, new.check_out, '[)')
  ) then
    raise exception 'ROOM_BLOCKED' using hint = 'This room is closed for some of these dates.';
  end if;
  return new;
end;
$$;

create trigger bookings_check_room_blocks
  before insert or update on public.bookings
  for each row execute function public.bookings_check_room_blocks();

create or replace function public.room_blocks_check_bookings()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtext('yr_room_' || new.room_id::text));
  if exists (
    select 1 from public.bookings bk
    where bk.room_id = new.room_id
      and bk.status in ('pending', 'confirmed', 'checked_in')
      and bk.stay && daterange(new.start_date, new.end_date, '[)')
  ) then
    raise exception 'BOOKING_CONFLICT' using hint = 'Move or cancel the bookings on these dates before blocking the room.';
  end if;
  return new;
end;
$$;

create trigger room_blocks_check_bookings
  before insert or update on public.room_blocks
  for each row execute function public.room_blocks_check_bookings();

-- =============================================================================
-- FUNCTION HALL — a separate entity, never one of the rooms
-- =============================================================================

-- Time range of a hall slot in resort-local time. If end_time is earlier than
-- start_time the event ends the next day. p_buffer_minutes extends the end.
create or replace function public.hall_slot_range(
  p_date date, p_start time, p_end time, p_buffer_minutes int default 0
)
returns tsrange
language sql
immutable
set search_path = ''
as $$
  select tsrange(
    p_date + p_start,
    p_date + p_end
      + case when p_end < p_start then interval '1 day' else interval '0' end
      + coalesce(p_buffer_minutes, 0) * interval '1 minute',
    '[)');
$$;

-- function_halls — exactly ONE row (singleton guard), created here.
create table public.function_halls (
  id                 uuid primary key default gen_random_uuid(),
  singleton          boolean     not null default true unique check (singleton),  -- a 2nd row is impossible
  slug               text        not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name               text        not null check (length(trim(name)) between 1 and 120),
  short_description  text,
  description        text[]      not null default '{}',
  capacity           int         check (capacity is null or capacity between 1 and 10000),  -- null = not yet provided
  capacity_note      text,
  amenities          text[]      not null default '{}',
  images             jsonb       not null default '[]' check (jsonb_typeof(images) = 'array'),
  pricing_unit       public.hall_pricing_unit not null default 'per_hour',
  rate               numeric(10,2) check (rate is null or rate >= 0),                       -- null = rate on request
  min_hours          numeric(4,2)  check (min_hours is null or (min_hours > 0 and min_hours <= 24)),
  currency           text        not null default 'INR' check (currency = 'INR'),
  status             public.facility_status not null default 'active',
  is_placeholder     boolean     not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
comment on table public.function_halls is 'The resort''s single function hall. Exactly one row; not a guest room.';
create trigger function_halls_updated_at before update on public.function_halls
  for each row execute function public.set_updated_at();

insert into public.function_halls (slug, name, is_placeholder)
values ('function-hall', 'Function Hall', true)
on conflict do nothing;

-- hall_blocks — periods the hall is closed (maintenance etc.), resort-local time
create table public.hall_blocks (
  id          uuid primary key default gen_random_uuid(),
  hall_id     uuid        not null references public.function_halls (id) on delete cascade,
  starts_at   timestamp   not null,
  ends_at     timestamp   not null,
  during      tsrange     generated always as (tsrange(starts_at, ends_at, '[)')) stored,
  reason      text,
  created_by  uuid        references public.staff (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  constraint hall_blocks_times_valid check (ends_at > starts_at)
);
create index hall_blocks_hall_during_idx on public.hall_blocks using gist (hall_id, during);

-- hall_bookings — events
create table public.hall_bookings (
  id                    uuid primary key default gen_random_uuid(),
  reference             text        not null unique,                 -- YH-YYMMDD-XXXXXX
  guest_id              uuid        not null references public.guests (id) on delete restrict,
  hall_id               uuid        not null references public.function_halls (id) on delete restrict,
  -- Planned event (resort-local time). end_time < start_time → ends the next day.
  event_date            date        not null,
  start_time            time        not null,
  end_time              time        not null,
  buffer_minutes        int         not null default 0 check (buffer_minutes between 0 and 240),  -- copied from settings
  ends_next_day         boolean     generated always as (end_time < start_time) stored,
  event_period          tsrange     generated always as (public.hall_slot_range(event_date, start_time, end_time, 0)) stored,
  blocked_period        tsrange     generated always as (public.hall_slot_range(event_date, start_time, end_time, buffer_minutes)) stored,
  booked_hours          numeric(5,2) generated always as (
                          round((extract(epoch from (end_time - start_time
                            + case when end_time < start_time then interval '24 hours' else interval '0' end)) / 3600)::numeric, 2)
                        ) stored,
  expected_attendees    int         not null check (expected_attendees between 1 and 10000),
  event_type            text        check (event_type is null or length(event_type) <= 60),
  organisation          text        check (organisation is null or length(organisation) <= 120),
  special_requirements  text        check (special_requirements is null or length(special_requirements) <= 1000),
  internal_notes        text,
  -- Price frozen at booking time
  pricing_unit          public.hall_pricing_unit not null,
  rate                  numeric(10,2) check (rate is null or rate >= 0),
  agreed_amount         numeric(12,2) check (agreed_amount is null or agreed_amount >= 0),   -- admin override
  currency              text        not null default 'INR' check (currency = 'INR'),
  status                public.hall_booking_status not null default 'pending',
  source                public.booking_source not null default 'website',
  confirmed_at          timestamptz,
  confirmed_by          uuid        references public.staff (id) on delete set null,
  cancelled_at          timestamptz,
  cancelled_by          uuid        references public.staff (id) on delete set null,
  cancellation_reason   text,
  -- Actual operational start / end
  actual_start_at       timestamptz,
  started_by            uuid        references public.staff (id) on delete restrict,
  actual_end_at         timestamptz,
  ended_by              uuid        references public.staff (id) on delete restrict,
  created_by            uuid        references public.staff (id) on delete set null default auth.uid(),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),

  constraint hall_bookings_times_valid check (end_time <> start_time),
  constraint hall_bookings_start_stamped check (
    (status in ('in_progress', 'completed')) = (actual_start_at is not null and started_by is not null)
  ),
  constraint hall_bookings_end_stamped check (
    (status = 'completed') = (actual_end_at is not null and ended_by is not null)
  ),
  constraint hall_bookings_actual_order check (actual_end_at is null or actual_end_at >= actual_start_at),
  constraint hall_bookings_cancel_stamped check (status <> 'cancelled' or cancelled_at is not null),

  -- Double-booking guard for the hall (event + its trailing buffer)
  constraint hall_bookings_no_overlap exclude using gist (hall_id with =, blocked_period with &&)
    where (status in ('pending', 'confirmed', 'in_progress'))
);
comment on constraint hall_bookings_no_overlap on public.hall_bookings is
  'No two pending/confirmed/in_progress hall bookings may overlap, counting each event''s setup/cleaning buffer.';

create index hall_bookings_guest_id_idx    on public.hall_bookings (guest_id);
create index hall_bookings_status_date_idx on public.hall_bookings (status, event_date);
create index hall_bookings_created_at_idx  on public.hall_bookings (created_at desc);

create trigger hall_bookings_updated_at before update on public.hall_bookings
  for each row execute function public.set_updated_at();

-- Hall status workflow. An event can only start after the admin has confirmed it.
create or replace function public.hall_bookings_status_workflow()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_allowed boolean;
begin
  if tg_op = 'INSERT' then
    if new.status not in ('pending', 'confirmed') then
      raise exception 'INVALID_STATUS' using hint = 'New hall bookings start as pending or confirmed.';
    end if;
  elsif new.status is distinct from old.status then
    v_allowed := case old.status
      when 'pending'     then new.status in ('confirmed', 'cancelled')
      when 'confirmed'   then new.status in ('pending', 'in_progress', 'cancelled', 'no_show')
      when 'in_progress' then new.status in ('completed', 'confirmed')   -- 'confirmed' = undo start
      when 'completed'   then new.status in ('in_progress')              -- undo end (blocked if invoiced)
      when 'cancelled'   then new.status in ('pending')                  -- reinstate
      when 'no_show'     then new.status in ('cancelled', 'confirmed')
      else false
    end;
    if not v_allowed then
      raise exception 'INVALID_STATUS_CHANGE' using
        hint = format('A hall booking cannot move from %s to %s.', old.status, new.status);
    end if;

    if old.status = 'in_progress' and new.status = 'confirmed' then
      new.actual_start_at := null;
      new.started_by := null;
    end if;
    if old.status = 'completed' and new.status = 'in_progress' then
      if exists (select 1 from public.invoices i where i.hall_booking_id = new.id and not i.is_void) then
        raise exception 'BOOKING_INVOICED' using hint = 'Void the invoice before reopening the event.';
      end if;
      new.actual_end_at := null;
      new.ended_by := null;
    end if;
    if old.status = 'cancelled' and new.status = 'pending' then
      new.cancelled_at := null;
      new.cancelled_by := null;
      new.cancellation_reason := null;
    end if;
  end if;

  if tg_op = 'INSERT' or new.status is distinct from old.status then
    if new.status = 'confirmed' then
      new.confirmed_at := coalesce(new.confirmed_at, now());
      new.confirmed_by := coalesce(new.confirmed_by, v_actor);
    elsif new.status = 'in_progress' then
      new.actual_start_at := coalesce(new.actual_start_at, now());
      new.started_by := coalesce(v_actor, new.started_by);
    elsif new.status = 'completed' then
      new.actual_end_at := coalesce(new.actual_end_at, now());
      new.ended_by := coalesce(v_actor, new.ended_by);
    elsif new.status = 'cancelled' then
      new.cancelled_at := coalesce(new.cancelled_at, now());
      new.cancelled_by := coalesce(new.cancelled_by, v_actor);
    end if;
  end if;
  return new;
end;
$$;

create trigger hall_bookings_status_workflow
  before insert or update on public.hall_bookings
  for each row execute function public.hall_bookings_status_workflow();

-- Hall blocks vs hall bookings: neither may be placed over the other.
create or replace function public.hall_bookings_check_blocks()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status not in ('pending', 'confirmed', 'in_progress') then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and new.hall_id = old.hall_id and new.event_date = old.event_date
     and new.start_time = old.start_time and new.end_time = old.end_time
     and new.buffer_minutes = old.buffer_minutes and new.status = old.status then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('yr_hall_' || new.hall_id::text));
  if exists (
    select 1 from public.hall_blocks b
    where b.hall_id = new.hall_id
      and b.during && public.hall_slot_range(new.event_date, new.start_time, new.end_time, new.buffer_minutes)
  ) then
    raise exception 'HALL_BLOCKED' using hint = 'The hall is closed during part of this time.';
  end if;
  return new;
end;
$$;

create trigger hall_bookings_check_blocks
  before insert or update on public.hall_bookings
  for each row execute function public.hall_bookings_check_blocks();

create or replace function public.hall_blocks_check_bookings()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtext('yr_hall_' || new.hall_id::text));
  if exists (
    select 1 from public.hall_bookings hb
    where hb.hall_id = new.hall_id
      and hb.status in ('pending', 'confirmed', 'in_progress')
      and hb.blocked_period && tsrange(new.starts_at, new.ends_at, '[)')
  ) then
    raise exception 'BOOKING_CONFLICT' using hint = 'Move or cancel the hall bookings in this period before blocking it.';
  end if;
  return new;
end;
$$;

create trigger hall_blocks_check_bookings
  before insert or update on public.hall_blocks
  for each row execute function public.hall_blocks_check_bookings();

-- =============================================================================
-- BILLING — shared by rooms and hall. Every row belongs to exactly one of them.
-- =============================================================================

-- booking_charges — extras and discounts (the base charge comes from the booking)
create table public.booking_charges (
  id               uuid primary key default gen_random_uuid(),
  booking_id       uuid        references public.bookings (id) on delete cascade,
  hall_booking_id  uuid        references public.hall_bookings (id) on delete cascade,
  kind             public.charge_kind not null default 'extra',
  description      text        not null check (length(trim(description)) between 1 and 200),
  quantity         numeric(10,2) not null default 1 check (quantity > 0),
  unit_price       numeric(10,2) not null check (unit_price >= 0),
  amount           numeric(12,2) generated always as (round(quantity * unit_price, 2)) stored,  -- kind sets the sign
  gst_applicable   boolean     not null default true,
  charge_date      date        not null default current_date,
  created_by       uuid        references public.staff (id) on delete set null default auth.uid(),
  created_at       timestamptz not null default now(),
  constraint booking_charges_one_owner check (num_nonnulls(booking_id, hall_booking_id) = 1)
);
create index booking_charges_booking_id_idx      on public.booking_charges (booking_id);
create index booking_charges_hall_booking_id_idx on public.booking_charges (hall_booking_id);

-- payments — cash received (refunds as kind = 'refund')
create table public.payments (
  id               uuid primary key default gen_random_uuid(),
  booking_id       uuid        references public.bookings (id) on delete restrict,
  hall_booking_id  uuid        references public.hall_bookings (id) on delete restrict,
  kind             public.payment_kind not null default 'payment',
  amount           numeric(12,2) not null check (amount > 0),
  method           public.payment_method not null default 'cash',
  received_at      timestamptz not null default now(),
  received_by      uuid        not null references public.staff (id) on delete restrict default auth.uid(),
  note             text,
  is_void          boolean     not null default false,
  voided_at        timestamptz,
  voided_by        uuid        references public.staff (id) on delete set null,
  void_reason      text,
  constraint payments_one_owner check (num_nonnulls(booking_id, hall_booking_id) = 1),
  constraint payments_void_stamped check (not is_void or voided_at is not null)
);
create index payments_booking_id_idx      on public.payments (booking_id);
create index payments_hall_booking_id_idx on public.payments (hall_booking_id);
create index payments_received_at_idx     on public.payments (received_at);

-- Cash records are permanent: a payment can only be voided (with a reason).
create or replace function public.payments_protect()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'PAYMENT_IMMUTABLE' using hint = 'Payments cannot be deleted. Void it instead.';
  end if;
  if old.is_void then
    raise exception 'PAYMENT_IMMUTABLE' using hint = 'This payment is already void.';
  end if;
  if (to_jsonb(new) - array['is_void', 'voided_at', 'voided_by', 'void_reason'])
     is distinct from (to_jsonb(old) - array['is_void', 'voided_at', 'voided_by', 'void_reason']) then
    raise exception 'PAYMENT_IMMUTABLE' using hint = 'Payments cannot be edited. Void it and record a new one.';
  end if;
  if new.is_void then
    new.voided_at := coalesce(new.voided_at, now());
    new.voided_by := coalesce(new.voided_by, auth.uid());
  end if;
  return new;
end;
$$;

create trigger payments_protect
  before update or delete on public.payments
  for each row execute function public.payments_protect();

-- invoices — one shared, gapless sequence per Indian financial year
create table public.invoice_counters (
  financial_year  text primary key check (financial_year ~ '^[0-9]{4}-[0-9]{2}$'),
  last_number     int  not null check (last_number >= 0)
);
comment on table public.invoice_counters is 'Gapless invoice sequence per financial year (April–March), shared by rooms and hall.';

create table public.invoices (
  id                  uuid primary key default gen_random_uuid(),
  subject             public.invoice_subject not null,
  booking_id          uuid        references public.bookings (id) on delete restrict,
  hall_booking_id     uuid        references public.hall_bookings (id) on delete restrict,
  invoice_number      text        not null unique,
  financial_year      text        not null,
  sequence_number     int         not null,
  issued_at           timestamptz not null default now(),
  issued_by           uuid        not null references public.staff (id) on delete restrict,
  -- Snapshots (an invoice never changes after it is issued)
  resort_name         text        not null,
  resort_address      text,
  resort_gstin        text,
  sac_code            text,
  guest_name          text        not null,
  guest_phone         text,
  guest_address       text,
  item_label          text        not null,      -- 'Garden Cottage · Room 3' / 'Function Hall'
  period_start        timestamp   not null,      -- resort-local
  period_end          timestamp   not null,
  quantity            numeric(10,2) not null,    -- nights / hours / 1 event
  unit_label          text        not null,      -- 'night' | 'hour' | 'event'
  lines               jsonb       not null default '[]' check (jsonb_typeof(lines) = 'array'),
  base_total          numeric(12,2) not null,    -- room nights or hall charge
  extras_total        numeric(12,2) not null,
  discount_total      numeric(12,2) not null,
  taxable_amount      numeric(12,2) not null,
  gst_enabled         boolean     not null,
  gst_rate            numeric(5,2) not null,
  prices_include_gst  boolean     not null,
  cgst_amount         numeric(12,2) not null,
  sgst_amount         numeric(12,2) not null,
  gst_amount          numeric(12,2) not null,
  non_taxable_total   numeric(12,2) not null,
  total               numeric(12,2) not null,
  amount_paid         numeric(12,2) not null,
  balance_due         numeric(12,2) not null,
  payment_method      text        not null default 'Direct cash at resort',
  is_void             boolean     not null default false,
  voided_at           timestamptz,
  voided_by           uuid        references public.staff (id) on delete set null,
  void_reason         text,
  constraint invoices_one_owner check (num_nonnulls(booking_id, hall_booking_id) = 1),
  constraint invoices_subject_matches check ((subject = 'room') = (booking_id is not null)),
  constraint invoices_seq_unique unique (financial_year, sequence_number),
  constraint invoices_void_stamped check (not is_void or voided_at is not null)
);
create unique index invoices_one_active_per_booking      on public.invoices (booking_id)      where (not is_void and booking_id is not null);
create unique index invoices_one_active_per_hall_booking on public.invoices (hall_booking_id) where (not is_void and hall_booking_id is not null);

-- Issued invoices are immutable; the only allowed change is voiding them.
create or replace function public.invoices_protect()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'INVOICE_IMMUTABLE' using hint = 'Invoices cannot be deleted. Void it instead.';
  end if;
  if old.is_void then
    raise exception 'INVOICE_IMMUTABLE' using hint = 'This invoice is already void.';
  end if;
  if (to_jsonb(new) - array['is_void', 'voided_at', 'voided_by', 'void_reason'])
     is distinct from (to_jsonb(old) - array['is_void', 'voided_at', 'voided_by', 'void_reason']) then
    raise exception 'INVOICE_IMMUTABLE' using hint = 'Issued invoices cannot be edited. Void it and issue a new one.';
  end if;
  return new;
end;
$$;

create trigger invoices_protect
  before update or delete on public.invoices
  for each row execute function public.invoices_protect();

-- =============================================================================
-- WEBSITE CONTENT
-- =============================================================================
create table public.amenities (
  id              uuid primary key default gen_random_uuid(),
  key             text        not null unique check (key ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name            text        not null,
  description     text,
  icon            text,                     -- lucide-react icon name
  image_src       text,
  image_alt       text,
  sort_order      int         not null default 0,
  is_active       boolean     not null default true,
  is_placeholder  boolean     not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create trigger amenities_updated_at before update on public.amenities
  for each row execute function public.set_updated_at();

create table public.gallery_images (
  id          uuid primary key default gen_random_uuid(),
  src         text        not null unique,    -- site path or Supabase Storage public URL
  alt         text        not null,
  caption     text,
  category    text,
  layout      text        not null default 'third'
              check (layout in ('feature', 'third', 'medium', 'wide', 'tall', 'panorama', 'full')),
  width       int         check (width is null or width > 0),
  sort_order  int         not null default 0,
  is_active   boolean     not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger gallery_images_updated_at before update on public.gallery_images
  for each row execute function public.set_updated_at();
