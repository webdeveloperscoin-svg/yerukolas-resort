-- =============================================================================
-- Yerukola's Resort — v3 database tests (0014): day-outs, partial hall
-- sections, whole-resort bookings and group delete/restore.
--
-- Run AFTER migrations 0001–0014 (and the seed). One transaction, ROLLED BACK at
-- the end. A failing check stops with "FAIL ...". Success ends with:
--   ALL V3 TESTS PASSED
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/v3_day_out_sections_whole_resort.sql
-- =============================================================================
begin;

-- Fixture (rolled back): the owner's stay and day-out times, plus test-only hall and GST values.
update public.settings set check_in_time = coalesce(check_in_time, time '14:00'), check_out_time = coalesce(check_out_time, time '11:00'),
  day_out_start_time = coalesce(day_out_start_time, time '10:00'), day_out_end_time = coalesce(day_out_end_time, time '17:00'),
  hall_buffer_minutes = 30, gst_enabled = false;
update public.function_halls set status = 'active', capacity = 200, pricing_unit = 'per_hour', rate = 2000, min_hours = 2;
update public.hall_sections set pricing_unit = 'per_hour', rate = 2000, min_hours = 2 where is_full_hall;

insert into auth.users (id, email) values ('00000000-0000-4000-b400-000000000001', 'v3-admin@example.invalid');
insert into public.staff (id, full_name, email, is_active) values
  ('00000000-0000-4000-b400-000000000001', 'V3 Admin', 'v3-admin@example.invalid', true);

create function pg_temp.login(p_user text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p_user, true),
         set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', p_user), true);
$$;
create function pg_temp.expect(p_sql text, p_code text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'FAIL expected % from: %', p_code, p_sql;
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
  if sqlerrm not like p_code then raise exception 'FAIL expected %, got % — %', p_code, sqlerrm, p_sql; end if;
end $$;

select pg_temp.login('00000000-0000-4000-b400-000000000001');

-- Shared test dates, far in the future so seed data never collides
select set_config('test.d1', '2029-03-01', true);   -- day-outs
select set_config('test.d2', '2029-03-10', true);   -- hall sections
select set_config('test.d3', '2029-04-01', true);   -- whole resort

-- -----------------------------------------------------------------------------
-- D1–D4  Day-outs
-- -----------------------------------------------------------------------------
do $$
declare v_type uuid := (select id from public.room_types where slug = 'garden-cottage');
        v_room uuid := (select id from public.rooms where room_type_id = (select id from public.room_types where slug = 'garden-cottage') and status = 'active' order by sort_order limit 1);
        d1 date := current_setting('test.d1')::date;
        r jsonb; b public.bookings;
begin
  -- Unpriced day-out cannot be switched on
  perform pg_temp.expect(format('select public.admin_set_day_out(%L, true, null)', v_type), 'DAY_OUT_PRICE_REQUIRED');
  perform public.admin_set_day_out(v_type, true, 1500);

  r := public.admin_create_day_out(v_room, d1, 2, 'Day Guest A', '9811200001', 'phone');
  select * into b from public.bookings where id = (r->>'id')::uuid;
  if b.booking_type <> 'day_out' or b.price_per_night <> 1500 then
    raise exception 'FAIL D1: day-out not stored as day_out at the day-out price: % %', b.booking_type, b.price_per_night;
  end if;
  if lower(b.stay_period::text) <> '["2029-03-01 10:00:00","2029-03-01 17:00:00")' then
    raise exception 'FAIL D1: day-out window wrong: %', b.stay_period;
  end if;
  raise notice 'PASS D1  day-out stored with day-out window (10:00–17:00) and price 1500';

  -- Same room, same day: refused
  perform pg_temp.expect(format('select public.admin_create_day_out(%L, %L, 2, ''Day Guest B'', ''9811200002'', ''phone'')', v_room, d1), 'ROOM_TAKEN');
  raise notice 'PASS D2  second day-out on the same room and day refused (ROOM_TAKEN from availability check)';

  -- Next day is free (day-out ends 17:00 the day before), so it is allowed
  perform public.admin_create_day_out(v_room, d1 + 1, 2, 'Day Guest C', '9811200003', 'phone');
  raise notice 'PASS D3  back-to-day day-out on the next day allowed';
end $$;

do $$
declare v_type uuid := (select id from public.room_types where slug = 'garden-cottage');
        v_room uuid := (select id from public.rooms where room_type_id = v_type and status = 'active' order by sort_order limit 1);
        d1 date := current_setting('test.d1')::date;
begin
  -- Overnight stay covering the day-out must be refused
  perform pg_temp.expect(format('select public.admin_create_booking(%L, %L, %L, %L, 2, ''Night'', ''9811200004'', null, null, null, ''phone'', false)', v_type, v_room, d1 - 1, d1 + 1), 'ROOM_TAKEN');
  raise notice 'PASS D4  overnight stay overlapping a day-out refused';
end $$;

-- -----------------------------------------------------------------------------
-- H1–H4  Partial hall sections
-- -----------------------------------------------------------------------------
do $$
declare hd date := current_setting('test.d2')::date;
        v_left uuid; v_right uuid; v_full uuid; r jsonb;
begin
  v_full := (select id from public.hall_sections where is_full_hall and deleted_at is null limit 1);
  v_left := public.admin_create_hall_section('Test Left', 'per_hour', 1000, 2);
  v_right := public.admin_create_hall_section('Test Right', 'per_hour', 1000, 2);

  perform pg_temp.expect(format('select public.admin_create_hall_section(%L, ''per_hour'', 1000, 2)', 'test left'), 'SECTION_NAME_TAKEN');

  -- Left and Right can both be booked at the same time (rates are set)
  r := public.admin_create_hall_booking_in_section(v_left, hd, '10:00', '12:00', 40, 'Left Party', '9811200011', null, null, null, null, null, 'phone', true);
  r := public.admin_create_hall_booking_in_section(v_right, hd, '10:00', '12:00', 40, 'Right Party', '9811200012', null, null, null, null, null, 'phone', true);
  raise notice 'PASS H1  two different sections booked at the same time';

  -- Same section inside the 30-min gap refused; after the gap allowed
  perform pg_temp.expect(format('select public.admin_create_hall_booking_in_section(%L, %L, ''12:15'', ''14:30'', 40, ''Late'', ''9811200013'', null, null, null, null, null, ''phone'', true)', v_left, hd), 'HALL_BOOKED');
  r := public.admin_create_hall_booking_in_section(v_left, hd, '12:30', '15:00', 40, 'Left Next', '9811200014', null, null, null, null, null, 'phone', true);
  raise notice 'PASS H2  section cleaning gap enforced; start at gap end allowed';

  -- Full hall (all sections) is blocked while sections are booked
  perform pg_temp.expect(format('select public.admin_create_hall_booking_in_section(%L, %L, ''10:00'', ''12:00'', 100, ''Full'', ''9811200015'', null, null, null, null, null, ''phone'', true)', v_full, hd), 'HALL_BOOKED');
  raise notice 'PASS H3  full hall refused while a section is booked at that time';

  -- A later full-hall booking on an empty slot is allowed
  r := public.admin_create_hall_booking_in_section(v_full, hd, '18:00', '20:00', 100, 'Full Evening', '9811200016', null, null, null, null, null, 'phone', true);
  raise notice 'PASS H4  full hall allowed on an empty slot';
end $$;

-- -----------------------------------------------------------------------------
-- W1–W4  Whole-resort booking, group rules, group delete and restore
-- -----------------------------------------------------------------------------
do $$
declare d3 date := current_setting('test.d3')::date;
        r jsonb; g uuid; n int; v_member uuid; active_before int; active_after int;
begin
  perform pg_temp.expect(format('select public.admin_create_whole_resort_booking(%L, %L, 200, ''Too Many'', ''9811200020'', ''phone'')', d3, d3 + 2), 'TOO_MANY_GUESTS');

  r := public.admin_create_whole_resort_booking(d3, d3 + 2, 10, 'Whole Group', '9811200021', 'phone');
  g := (r->>'group_id')::uuid;
  if (r->>'rooms')::int <> (select count(*) from public.rooms where status = 'active') then
    raise exception 'FAIL W1: whole-resort did not take every active room: %', r;
  end if;
  if (select count(*) from public.bookings where group_id = g and is_whole_resort) <> (r->>'rooms')::int then
    raise exception 'FAIL W1: group rows missing';
  end if;
  raise notice 'PASS W1  whole-resort booking created one booking per active room under one group';

  -- A second whole-resort on the same dates is refused
  perform pg_temp.expect(format('select public.admin_create_whole_resort_booking(%L, %L, 2, ''Clash'', ''9811200022'', ''phone'')', d3, d3 + 1), 'WHOLE_RESORT_NOT_FREE');
  raise notice 'PASS W2  second whole-resort on busy dates refused';

  -- A single member cannot be deleted on its own
  select id into v_member from public.bookings where group_id = g order by check_in limit 1;
  perform pg_temp.expect(format('select public.admin_delete_booking(%L, ''Test reason'', ''DELETE'')', v_member), 'WHOLE_RESORT_GROUP');
  raise notice 'PASS W3  single room of a whole-resort group cannot be deleted alone';

  -- Group delete needs confirmation and a reason
  perform pg_temp.expect(format('select public.admin_delete_whole_resort_group(%L, ''Test reason'', ''yes'')', g), 'CONFIRM_REQUIRED');
  perform pg_temp.expect(format('select public.admin_delete_whole_resort_group(%L, ''x'', ''DELETE'')', g), 'REASON_REQUIRED');

  active_before := (select count(*) from public.bookings where group_id = g and deleted_at is null);
  n := public.admin_delete_whole_resort_group(g, 'Guest cancelled whole resort', 'DELETE');
  active_after := (select count(*) from public.bookings where group_id = g and deleted_at is null);
  if n <> active_before or active_after <> 0 then raise exception 'FAIL W4: group delete incomplete: % of %', n, active_before; end if;
  raise notice 'PASS W4  whole-resort group deleted as one action (% rooms)', n;

  -- Restoring the group brings every room back
  n := public.admin_restore_whole_resort_group(g);
  if (select count(*) from public.bookings where group_id = g and deleted_at is null and status <> 'cancelled') <> n then
    raise exception 'FAIL W5: group restore did not bring rooms back';
  end if;
  raise notice 'PASS W5  whole-resort group restored (% rooms)', n;
end $$;

do $$ begin raise notice 'ALL V3 TESTS PASSED'; end $$;

rollback;
