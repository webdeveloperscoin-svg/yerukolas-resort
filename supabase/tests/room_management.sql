-- =============================================================================
-- Yerukola’s Resort — room management tests (migration 0008)
--
-- Run AFTER migrations 0001–0008. Paste into the Supabase SQL editor, or:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/room_management.sql
--
-- One transaction, ROLLED BACK at the end — no test data is left behind.
-- A failing check stops with "FAIL ...".
-- Success ends with: ALL ROOM MANAGEMENT TESTS PASSED
-- =============================================================================

begin;

-- Fixture (rolled back): the owner's stay times, which bookings need (0014). Not a real resort value.
update public.settings set check_in_time = coalesce(check_in_time, time '14:00'), check_out_time = coalesce(check_out_time, time '11:00'),
  day_out_start_time = coalesce(day_out_start_time, time '10:00'), day_out_end_time = coalesce(day_out_end_time, time '17:00');

-- ---------------------------------------------------------------------------
-- Fixtures (as the database owner).  T = today in resort time.
--   ZZ RM Type (2 500, 4 guests): rooms A, B, C, D
--   up  confirmed  [T+10, T+12) A, 4 guests  → upcoming
--   pe  pending    [T+20, T+21) B, 2 guests  → upcoming
--   old checked_out[T-9,  T-7 ) C, 4 guests  → history
--   cx  cancelled  [T+30, T+31) C, 4 guests  → doesn't count
--   D has no bookings
--   ZZ RM Other: a second room type
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('00000000-0000-4000-e000-000000000001', 'rm-admin@example.invalid'),
  ('00000000-0000-4000-e000-000000000002', 'rm-visitor@example.invalid');
insert into public.staff (id, full_name, email, is_active) values
  ('00000000-0000-4000-e000-000000000001', 'Rooms Admin', 'rm-admin@example.invalid', true);

update public.settings set max_physical_rooms = (select count(*) from public.rooms) + 4;
insert into public.room_types (slug, name, base_price, max_guests, is_active, sort_order) values
  ('zz-rm-type', 'ZZ RM Type', 2500, 4, true, 998),
  ('zz-rm-other', 'ZZ RM Other', 1800, 2, true, 999);
insert into public.rooms (room_type_id, name, sort_order)
select t.id, 'ZZ RM Room ' || l, ascii(l) from public.room_types t, unnest(array['A','B','C','D']) l where t.slug = 'zz-rm-type';
insert into public.guests (full_name, phone) values ('RM Guest', '+919000000301');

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
  if sqlerrm <> p_code then raise exception 'FAIL expected %, got % — %', p_code, sqlerrm, p_sql; end if;
end $$;
-- expect_hint: like expect, also checks the hint contains some text
create function pg_temp.expect_hint(p_sql text, p_code text, p_hint text) returns void language plpgsql as $$
declare h text;
begin
  execute p_sql;
  raise exception 'FAIL expected % from: %', p_code, p_sql;
exception when others then
  get stacked diagnostics h = pg_exception_hint;
  if sqlerrm like 'FAIL%' then raise; end if;
  if sqlerrm <> p_code then raise exception 'FAIL expected %, got % — %', p_code, sqlerrm, p_sql; end if;
  if position(p_hint in coalesce(h, '')) = 0 then raise exception 'FAIL hint for % should mention "%", got: %', p_code, p_hint, h; end if;
end $$;
create function pg_temp.room(p_l text) returns uuid language sql as $$ select id from public.rooms where name = 'ZZ RM Room ' || p_l $$;

do $$
declare t date := public.resort_today(); g uuid; ty uuid;
begin
  perform pg_temp.login('00000000-0000-4000-e000-000000000001');
  select id into g from public.guests where phone = '+919000000301';
  select id into ty from public.room_types where slug = 'zz-rm-type';
  -- the past stay is inserted before the dates move into the past (bookings can't start in the past)
  insert into public.bookings (reference, guest_id, room_type_id, room_id, check_in, check_out, guests, price_per_night)
  select v.ref, g, ty, pg_temp.room(v.room), t + v.a, t + v.b, v.n, 2500
  from (values ('ZZ-UP','A',10,12,4), ('ZZ-PE','B',20,21,2), ('ZZ-OLD','C',1,3,4), ('ZZ-CX','C',30,31,4)) v(ref, room, a, b, n);
  update public.bookings set status = 'confirmed' where reference in ('ZZ-UP', 'ZZ-OLD');
  update public.bookings set status = 'cancelled', cancellation_reason = 'test' where reference = 'ZZ-CX';
  alter table public.bookings disable trigger user;
  update public.bookings set check_in = t - 9, check_out = t - 7, status = 'checked_out',
         actual_check_in_at = now() - interval '9 days', actual_check_out_at = now() - interval '7 days',
         checked_in_by = '00000000-0000-4000-e000-000000000001', checked_out_by = '00000000-0000-4000-e000-000000000001'
   where reference = 'ZZ-OLD';
  alter table public.bookings enable trigger user;
  perform set_config('test.today', t::text, true);
  perform set_config('test.type', ty::text, true);
  perform set_config('test.history', (select md5(string_agg(row(b.reference, b.room_type_id, b.room_id, b.price_per_night, b.status, b.check_in, b.check_out, b.guests)::text, '|' order by b.reference))
                                      from public.bookings b where reference like 'ZZ-%'), true);
end $$;

-- =============================================================================
-- R1  Public visitors can't change room data
-- =============================================================================
set local role anon;
do $$
begin
  perform pg_temp.expect($q$update public.room_types set base_price = 1 where slug = 'zz-rm-type'$q$, 'permission denied for table room_types');
  perform pg_temp.expect($q$update public.rooms set status = 'inactive'$q$, 'permission denied for table rooms');
  perform pg_temp.expect($q$insert into public.room_blocks (room_id, start_date, end_date) values (gen_random_uuid(), current_date, current_date + 1)$q$, 'permission denied for table room_blocks');
  perform pg_temp.expect($q$select 1 from public.admin_rooms$q$, 'permission denied for view admin_rooms');
  perform pg_temp.expect($q$delete from public.room_types where slug = 'zz-rm-type'$q$, 'permission denied for table room_types');
  raise notice 'PASS R1  public visitors cannot change room types, rooms, blocks or read admin_rooms';
end $$;
reset role;

-- R2  Logged-in non-staff: RLS hides and protects everything
set local role authenticated;
do $$
declare n int;
begin
  perform pg_temp.login('00000000-0000-4000-e000-000000000002');
  update public.room_types set base_price = 1 where slug = 'zz-rm-type';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL R2 non-staff changed a room type'; end if;
  update public.rooms set status = 'inactive' where name like 'ZZ RM Room %';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL R2 non-staff changed a room'; end if;
  if exists (select 1 from public.admin_rooms) then raise exception 'FAIL R2 non-staff sees admin_rooms'; end if;
  perform pg_temp.expect(format($q$insert into public.room_blocks (room_id, start_date, end_date) values (%L, current_date + 50, current_date + 51)$q$, pg_temp.room('D')),
                         'new row violates row-level security policy for table "room_blocks"');
  raise notice 'PASS R2  logged-in non-staff users cannot change rooms or room types';
end $$;
reset role;
do $$ begin
  if (select base_price from public.room_types where slug = 'zz-rm-type') <> 2500 then raise exception 'FAIL R2 price changed'; end if;
end $$;

-- =============================================================================
-- Admin
-- =============================================================================
set local role authenticated;
select pg_temp.login('00000000-0000-4000-e000-000000000001');

-- R3  Price change: new bookings / availability use it, existing bookings keep theirs
do $$
declare t date := current_setting('test.today')::date; p numeric;
begin
  update public.room_types set base_price = 2750 where slug = 'zz-rm-type';
  select price_per_night into p from public.get_availability(t + 40, t + 41, 1) where slug = 'zz-rm-type';
  if p <> 2750 then raise exception 'FAIL R3 availability shows %, expected 2750', p; end if;
  if exists (select 1 from public.bookings where reference like 'ZZ-%' and price_per_night <> 2500) then
    raise exception 'FAIL R3 an existing booking price changed';
  end if;
  if (select base_price from public.admin_rooms where name = 'ZZ RM Room A') <> 2750 then raise exception 'FAIL R3 admin_rooms price'; end if;
  perform pg_temp.expect($q$update public.room_types set base_price = -1 where slug = 'zz-rm-type'$q$,
                         'new row for relation "room_types" violates check constraint "room_types_base_price_check"');
  raise notice 'PASS R3  price change applies to availability; existing bookings keep their frozen price; negative refused';
end $$;

-- R4  Capacity can't drop below an upcoming booking's party size
do $$
begin
  perform pg_temp.expect_hint($q$update public.room_types set max_guests = 3 where slug = 'zz-rm-type'$q$, 'CAPACITY_CONFLICT', 'ZZ-UP');
  update public.room_types set max_guests = 6 where slug = 'zz-rm-type';       -- raising is fine
  update public.room_types set max_guests = 4 where slug = 'zz-rm-type';       -- equal to the largest upcoming party is fine
  perform pg_temp.expect($q$update public.room_types set max_guests = 0 where slug = 'zz-rm-other'$q$,
                         'new row for relation "room_types" violates check constraint "room_types_max_guests_check"');
  raise notice 'PASS R4  capacity: raising and equal allowed; below an upcoming 4-guest booking refused (past/cancelled ignored)';
end $$;

-- R5  Room type can't change under a current/upcoming booking
do $$
declare other uuid := (select id from public.room_types where slug = 'zz-rm-other');
begin
  perform pg_temp.expect_hint(format($q$update public.rooms set room_type_id = %L where id = %L$q$, other, pg_temp.room('A')), 'ROOM_HAS_BOOKINGS', 'ZZ-UP');
  perform pg_temp.expect_hint(format($q$update public.rooms set room_type_id = %L where id = %L$q$, other, pg_temp.room('B')), 'ROOM_HAS_BOOKINGS', 'ZZ-PE');
  -- C has only a past stay and a cancelled booking; D has none
  update public.rooms set room_type_id = other where id in (pg_temp.room('C'), pg_temp.room('D'));
  if (select count(*) from public.rooms where room_type_id = other) <> 2 then raise exception 'FAIL R5 type change'; end if;
  update public.rooms set room_type_id = current_setting('test.type')::uuid where id in (pg_temp.room('C'), pg_temp.room('D'));
  -- renaming / notes / order are always fine
  update public.rooms set name = 'ZZ RM Room A', notes = 'Sea-facing', sort_order = 70 where id = pg_temp.room('A');
  raise notice 'PASS R5  room type change refused while the room has upcoming bookings; allowed with only past/cancelled ones';
end $$;

-- R6  Maintenance / inactive take a room out of availability; back to active restores it
do $$
declare t date := current_setting('test.today')::date; before int; during int; after int;
begin
  select available_rooms into before from public.get_availability(t + 40, t + 41, 1) where slug = 'zz-rm-type';
  update public.rooms set status = 'maintenance' where id = pg_temp.room('D');
  update public.rooms set status = 'inactive' where id = pg_temp.room('C');
  select coalesce(max(available_rooms), 0) into during from public.get_availability(t + 40, t + 41, 1) where slug = 'zz-rm-type';
  if during <> before - 2 then raise exception 'FAIL R6 availability % → %, expected −2', before, during; end if;
  if (select availability from public.admin_room_options(
        (select id from public.bookings where reference = 'ZZ-PE')) where room_id = pg_temp.room('D')) <> 'maintenance' then
    raise exception 'FAIL R6 room options should show maintenance';
  end if;
  -- a room with an upcoming booking can still be put into maintenance (the admin page lists the booking to move)
  update public.rooms set status = 'maintenance' where id = pg_temp.room('B');
  perform pg_temp.expect(format('select public.admin_confirm_booking(%L)', (select id from public.bookings where reference = 'ZZ-PE')), 'ROOM_UNAVAILABLE');
  update public.rooms set status = 'active' where id in (pg_temp.room('B'), pg_temp.room('C'), pg_temp.room('D'));
  select available_rooms into after from public.get_availability(t + 40, t + 41, 1) where slug = 'zz-rm-type';
  if after <> before then raise exception 'FAIL R6 availability not restored'; end if;
  raise notice 'PASS R6  maintenance/inactive rooms leave availability and can''t be confirmed into; active restores';
end $$;

-- R7  Maintenance blocks: not over a booking (hint names it); free dates block availability
do $$
declare t date := current_setting('test.today')::date; before int; during int; blk uuid;
begin
  perform pg_temp.expect_hint(format($q$insert into public.room_blocks (room_id, start_date, end_date, reason) values (%L, %L, %L, 'paint')$q$,
                                     pg_temp.room('A'), t + 11, t + 13), 'BOOKING_CONFLICT', 'ZZ-UP');
  select available_rooms into before from public.get_availability(t + 40, t + 42, 1) where slug = 'zz-rm-type';
  insert into public.room_blocks (room_id, start_date, end_date, reason) values (pg_temp.room('D'), t + 41, t + 43, 'AC repair') returning id into blk;
  if (select created_by from public.room_blocks where id = blk) <> '00000000-0000-4000-e000-000000000001' then raise exception 'FAIL R7 created_by'; end if;
  select available_rooms into during from public.get_availability(t + 40, t + 42, 1) where slug = 'zz-rm-type';
  if during <> before - 1 then raise exception 'FAIL R7 block not reflected (% → %)', before, during; end if;
  -- the end date is the first usable day again
  if (select available_rooms from public.get_availability(t + 43, t + 44, 1) where slug = 'zz-rm-type') <> before then raise exception 'FAIL R7 end date should be free'; end if;
  perform pg_temp.expect(format($q$insert into public.room_blocks (room_id, start_date, end_date) values (%L, %L, %L)$q$, pg_temp.room('D'), t + 5, t + 5),
                         'new row for relation "room_blocks" violates check constraint "room_blocks_dates_valid"');
  delete from public.room_blocks where id = blk;
  if (select available_rooms from public.get_availability(t + 40, t + 42, 1) where slug = 'zz-rm-type') <> before then raise exception 'FAIL R7 removing block'; end if;
  raise notice 'PASS R7  maintenance blocks: refused over a booking (named), reduce availability, removable';
end $$;

-- R8  admin_rooms shows today's block and upcoming bookings
do $$
declare t date := current_setting('test.today')::date; r record;
begin
  insert into public.room_blocks (room_id, start_date, end_date, reason) values (pg_temp.room('D'), t, t + 2, 'Plumbing');
  select * into r from public.admin_rooms where name = 'ZZ RM Room D';
  if r.block_reason is distinct from 'Plumbing' or r.block_until <> t + 2 then raise exception 'FAIL R8 block columns %', row_to_json(r); end if;
  if (select upcoming_bookings from public.admin_rooms where name = 'ZZ RM Room A') <> 1 then raise exception 'FAIL R8 upcoming A'; end if;
  if (select upcoming_bookings from public.admin_rooms where name = 'ZZ RM Room C') <> 0 then raise exception 'FAIL R8 upcoming C (past/cancelled)'; end if;
  if not (select room_type_active from public.admin_rooms where name = 'ZZ RM Room A') then raise exception 'FAIL R8 type active'; end if;
  raise notice 'PASS R8  admin_rooms: today''s block, upcoming booking count, room type active';
end $$;

-- R9  No deleting rooms or room types — archive instead
do $$
begin
  perform pg_temp.expect(format('delete from public.rooms where id = %L', pg_temp.room('D')), 'permission denied for table rooms');
  perform pg_temp.expect($q$delete from public.room_types where slug = 'zz-rm-other'$q$, 'permission denied for table room_types');
  update public.room_types set is_active = false where slug = 'zz-rm-other';
  update public.rooms set status = 'inactive' where id = pg_temp.room('C');
  raise notice 'PASS R9  rooms and room types cannot be deleted; set inactive instead';
end $$;
reset role;

-- Inactive room type is hidden from the public
select set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
do $$ begin
  if exists (select 1 from public.room_types where slug = 'zz-rm-other') then raise exception 'FAIL R9 public sees inactive type'; end if;
  if not exists (select 1 from public.room_types where slug = 'zz-rm-type') then raise exception 'FAIL R9 public misses active type'; end if;
  raise notice 'PASS R10 the public sees active room types only';
end $$;
reset role;

-- R11  Room limit: no room beyond max_physical_rooms
update public.settings set max_physical_rooms = (select count(*) from public.rooms where status <> 'inactive');
set local role authenticated;
select pg_temp.login('00000000-0000-4000-e000-000000000001');
do $$ begin
  perform pg_temp.expect(format($q$insert into public.rooms (room_type_id, name) values (%L, 'ZZ RM Room E')$q$, current_setting('test.type')),
                         'ROOM_LIMIT_REACHED');
  raise notice 'PASS R11 adding a room beyond max_physical_rooms is refused';
end $$;
reset role;

-- R12  History intact after all of the above
do $$ begin
  if current_setting('test.history') <> (select md5(string_agg(row(b.reference, b.room_type_id, b.room_id, b.price_per_night, b.status, b.check_in, b.check_out, b.guests)::text, '|' order by b.reference))
                                         from public.bookings b where reference like 'ZZ-%') then
    raise exception 'FAIL R12 booking records changed';
  end if;
  raise notice 'PASS R12 bookings (price, room, type, dates, status) unchanged by room edits';
  raise notice 'ALL ROOM MANAGEMENT TESTS PASSED';
end $$;

rollback;
