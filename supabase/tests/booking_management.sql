-- =============================================================================
-- Yerukola’s Resort — booking management tests (migration 0005)
--
-- Run AFTER migrations 0001–0005. Paste into the Supabase SQL editor, or:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/booking_management.sql
--
-- One transaction, ROLLED BACK at the end — no test data is left behind.
-- A failing check stops with "FAIL ...".
-- Success ends with: ALL BOOKING MANAGEMENT TESTS PASSED
-- =============================================================================

begin;

-- Fixture (rolled back): the owner's stay times, which bookings need (0014). Not a real resort value.
update public.settings set check_in_time = coalesce(check_in_time, time '14:00'), check_out_time = coalesce(check_out_time, time '11:00'),
  day_out_start_time = coalesce(day_out_start_time, time '10:00'), day_out_end_time = coalesce(day_out_end_time, time '17:00');

-- ---------------------------------------------------------------------------
-- Fixtures (as the database owner)
--   ZZ Mgmt Type: Room A, Room B (active), Room C (maintenance), Room D (blocked on d1)
--   ZZ Other Type: Room E
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('00000000-0000-4000-c000-000000000001', 'mgmt-admin@example.invalid'),
  ('00000000-0000-4000-c000-000000000002', 'mgmt-visitor@example.invalid');
insert into public.staff (id, full_name, email)
values ('00000000-0000-4000-c000-000000000001', 'Mgmt Admin', 'mgmt-admin@example.invalid');

update public.settings set max_physical_rooms = (select count(*) from public.rooms) + 5;
insert into public.room_types (slug, name, base_price, max_guests, is_active, sort_order) values
  ('zz-mgmt-type', 'ZZ Mgmt Type', 2000, 2, true, 998),
  ('zz-other-type', 'ZZ Other Type', 3000, 2, true, 999);
insert into public.rooms (room_type_id, name, sort_order, status)
select t.id, v.name, v.sort, v.status::public.facility_status
from (values ('zz-mgmt-type', 'ZZ Room A', 1, 'active'), ('zz-mgmt-type', 'ZZ Room B', 2, 'active'),
             ('zz-mgmt-type', 'ZZ Room C', 3, 'maintenance'), ('zz-mgmt-type', 'ZZ Room D', 4, 'active'),
             ('zz-other-type', 'ZZ Room E', 1, 'active')) v(slug, name, sort, status)
join public.room_types t on t.slug = v.slug;

do $$
declare d1 date := public.resort_today() + 40; r jsonb;
begin
  perform set_config('test.d1', d1::text, true);
  perform set_config('test.admin', '00000000-0000-4000-c000-000000000001', true);
  perform set_config('test.roomA', (select id::text from public.rooms where name = 'ZZ Room A'), true);
  perform set_config('test.roomB', (select id::text from public.rooms where name = 'ZZ Room B'), true);
  perform set_config('test.roomC', (select id::text from public.rooms where name = 'ZZ Room C'), true);
  perform set_config('test.roomD', (select id::text from public.rooms where name = 'ZZ Room D'), true);
  perform set_config('test.roomE', (select id::text from public.rooms where name = 'ZZ Room E'), true);
  insert into public.room_blocks (room_id, start_date, end_date, reason)
  values (current_setting('test.roomD')::uuid, d1, d1 + 1, 'Painting');
  -- two public requests for the same stay → Room A and Room B
  r := public.create_booking('zz-mgmt-type', d1, d1 + 2, 2, 'Mgmt Guest One', '9000000101', null, null);
  perform set_config('test.r1', (select id::text from public.bookings where reference = r->>'reference'), true);
  r := public.create_booking('zz-mgmt-type', d1, d1 + 2, 1, 'Mgmt Guest Two', '9000000102', null, null);
  perform set_config('test.r2', (select id::text from public.bookings where reference = r->>'reference'), true);
end $$;

-- expect(sql, code): the statement must fail with exactly this error code
create function pg_temp.expect(p_sql text, p_code text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'FAIL expected % from: %', p_code, p_sql;
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
  if sqlerrm <> p_code then raise exception 'FAIL expected %, got % — %', p_code, sqlerrm, p_sql; end if;
end $$;

create function pg_temp.login(p_user text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p_user, true),
         set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', p_user), true);
$$;

create function pg_temp.room_of(p_booking text) returns text language sql as $$
  select r.name from public.bookings b join public.rooms r on r.id = b.room_id where b.id = current_setting(p_booking)::uuid;
$$;

-- =============================================================================
-- M1–M2  Only active admins can use the actions
-- =============================================================================
set local role anon;
do $$
declare r1 text := current_setting('test.r1'); a text := current_setting('test.roomA');
begin
  perform pg_temp.expect(format('select public.admin_room_options(%L)', r1), 'permission denied for function admin_room_options');
  perform pg_temp.expect(format('select public.admin_assign_room(%L, %L)', r1, a), 'permission denied for function admin_assign_room');
  perform pg_temp.expect(format('select public.admin_confirm_booking(%L)', r1), 'permission denied for function admin_confirm_booking');
  perform pg_temp.expect(format('select public.admin_cancel_booking(%L, %L)', r1, 'x'), 'permission denied for function admin_cancel_booking');
  raise notice 'PASS M1  public visitors cannot call any booking-management function';
end $$;
reset role;

set local role authenticated;
do $$
declare r1 text := current_setting('test.r1'); a text := current_setting('test.roomA');
begin
  perform pg_temp.login('00000000-0000-4000-c000-000000000002');
  perform pg_temp.expect(format('select public.admin_room_options(%L)', r1), 'NOT_AUTHORIZED');
  perform pg_temp.expect(format('select public.admin_assign_room(%L, %L)', r1, a), 'NOT_AUTHORIZED');
  perform pg_temp.expect(format('select public.admin_confirm_booking(%L)', r1), 'NOT_AUTHORIZED');
  perform pg_temp.expect(format('select public.admin_cancel_booking(%L, %L)', r1, 'No longer needed'), 'NOT_AUTHORIZED');
  if (select status from public.bookings where id = r1::uuid) is not null then
    raise exception 'FAIL M2: non-staff could see the booking';
  end if;
  raise notice 'PASS M2  signed-in non-staff get NOT_AUTHORIZED and see nothing';
end $$;

-- =============================================================================
-- Admin
-- =============================================================================
do $$ begin perform pg_temp.login(current_setting('test.admin')); end $$;

-- M3  Room options show every room of the type with the right availability
do $$
declare got text;
begin
  select string_agg(format('%s=%s%s', room_name, availability, case when is_current then '*' else '' end), ' ' order by room_name)
    into got from public.admin_room_options(current_setting('test.r1')::uuid);
  if got <> 'ZZ Room A=available* ZZ Room B=booked ZZ Room C=maintenance ZZ Room D=blocked' then
    raise exception 'FAIL M3: %', got;
  end if;
  if (select conflict_reference from public.admin_room_options(current_setting('test.r1')::uuid) where room_name = 'ZZ Room B')
     is distinct from (select reference from public.bookings where id = current_setting('test.r2')::uuid) then
    raise exception 'FAIL M3: booked room does not name the conflicting booking';
  end if;
  raise notice 'PASS M3  room options: available / booked (with reference) / maintenance / blocked, current room marked';
end $$;

-- M4  Unavailable rooms cannot be assigned
do $$
declare r1 text := current_setting('test.r1');
begin
  perform pg_temp.expect(format('select public.admin_assign_room(%L, %L)', r1, current_setting('test.roomB')), 'ROOM_TAKEN');
  perform pg_temp.expect(format('select public.admin_assign_room(%L, %L)', r1, current_setting('test.roomC')), 'ROOM_UNAVAILABLE');
  perform pg_temp.expect(format('select public.admin_assign_room(%L, %L)', r1, current_setting('test.roomD')), 'ROOM_BLOCKED');
  perform pg_temp.expect(format('select public.admin_assign_room(%L, %L)', r1, current_setting('test.roomE')), 'WRONG_ROOM_TYPE');
  perform pg_temp.expect(format('select public.admin_assign_room(%L, %L)', r1, gen_random_uuid()), 'ROOM_NOT_FOUND');
  if pg_temp.room_of('test.r1') <> 'ZZ Room A' then raise exception 'FAIL M4: room changed to %', pg_temp.room_of('test.r1'); end if;
  raise notice 'PASS M4  booked, maintenance, blocked, other-type and unknown rooms are refused; booking unchanged';
end $$;

-- M5  Cancel a pending booking: reason required, stamped, row kept
do $$
declare r2 text := current_setting('test.r2'); b public.bookings;
begin
  perform pg_temp.expect(format('select public.admin_cancel_booking(%L, %L)', r2, '  '), 'REASON_REQUIRED');
  perform public.admin_cancel_booking(r2::uuid, 'Guest called to cancel');
  select * into b from public.bookings where id = r2::uuid;
  if b.status <> 'cancelled' or b.cancelled_at is null or b.cancelled_by <> current_setting('test.admin')::uuid
     or b.cancellation_reason <> 'Guest called to cancel' then
    raise exception 'FAIL M5: %', row_to_json(b);
  end if;
  raise notice 'PASS M5  pending → cancelled with reason, cancelled_at and cancelled_by; record kept';
end $$;

-- M6  The freed room can now be assigned
do $$
begin
  perform public.admin_assign_room(current_setting('test.r1')::uuid, current_setting('test.roomB')::uuid);
  if pg_temp.room_of('test.r1') <> 'ZZ Room B' then raise exception 'FAIL M6: %', pg_temp.room_of('test.r1'); end if;
  if (select status from public.bookings where id = current_setting('test.r1')::uuid) <> 'pending' then
    raise exception 'FAIL M6: assigning a room changed the status';
  end if;
  raise notice 'PASS M6  a free room of the same type can be assigned (status unchanged)';
end $$;

-- M7  Confirm: pending → confirmed, stamped; can't confirm twice
do $$
declare r1 text := current_setting('test.r1'); b public.bookings;
begin
  perform public.admin_confirm_booking(r1::uuid);
  select * into b from public.bookings where id = r1::uuid;
  if b.status <> 'confirmed' or b.confirmed_at is null or b.confirmed_by <> current_setting('test.admin')::uuid then
    raise exception 'FAIL M7: %', row_to_json(b);
  end if;
  perform pg_temp.expect(format('select public.admin_confirm_booking(%L)', r1), 'INVALID_STATUS_CHANGE');
  raise notice 'PASS M7  pending → confirmed with confirmed_at and confirmed_by; second confirm refused';
end $$;

-- M8  A confirmed booking can be cancelled; a cancelled one can't be confirmed or cancelled again
do $$
declare r1 text := current_setting('test.r1');
begin
  perform public.admin_cancel_booking(r1::uuid, 'Plans changed');
  if (select status from public.bookings where id = r1::uuid) <> 'cancelled' then raise exception 'FAIL M8'; end if;
  perform pg_temp.expect(format('select public.admin_cancel_booking(%L, %L)', r1, 'again'), 'INVALID_STATUS_CHANGE');
  perform pg_temp.expect(format('select public.admin_confirm_booking(%L)', r1), 'INVALID_STATUS_CHANGE');
  perform pg_temp.expect(format('select public.admin_assign_room(%L, %L)', r1, current_setting('test.roomA')), 'INVALID_STATUS_CHANGE');
  raise notice 'PASS M8  confirmed → cancelled; cancelled bookings cannot be confirmed, re-cancelled or moved';
end $$;

-- M9  Confirm while choosing a room: a bad choice changes nothing, a good one moves and confirms
reset role;
do $$
declare r jsonb;
begin
  r := public.create_booking('zz-mgmt-type', current_setting('test.d1')::date, current_setting('test.d1')::date + 2, 2, 'Mgmt Guest Three', '9000000103', null, null);
  perform set_config('test.r3', (select id::text from public.bookings where reference = r->>'reference'), true);
end $$;
set local role authenticated;
do $$
declare r3 text := current_setting('test.r3'); b public.bookings;
begin
  perform pg_temp.login(current_setting('test.admin'));
  perform pg_temp.expect(format('select public.admin_confirm_booking(%L, %L)', r3, current_setting('test.roomD')), 'ROOM_BLOCKED');
  select * into b from public.bookings where id = r3::uuid;
  if b.status <> 'pending' or pg_temp.room_of('test.r3') <> 'ZZ Room A' then raise exception 'FAIL M9: failed confirm changed the booking'; end if;
  perform public.admin_confirm_booking(r3::uuid, current_setting('test.roomB')::uuid);
  if (select status from public.bookings where id = r3::uuid) <> 'confirmed' or pg_temp.room_of('test.r3') <> 'ZZ Room B' then
    raise exception 'FAIL M9: not confirmed on Room B';
  end if;
  raise notice 'PASS M9  confirm with a room choice: refused choice changes nothing; valid choice moves and confirms';
end $$;

-- M10  The server re-checks the assigned room at confirmation time
reset role;
do $$
declare r jsonb;
begin
  r := public.create_booking('zz-mgmt-type', current_setting('test.d1')::date + 10, current_setting('test.d1')::date + 11, 1, 'Mgmt Guest Four', '9000000104', null, null);
  perform set_config('test.r4', (select id::text from public.bookings where reference = r->>'reference'), true);
  -- the room goes into maintenance after the request was made
  update public.rooms set status = 'maintenance' where id = (select room_id from public.bookings where id = current_setting('test.r4')::uuid);
end $$;
set local role authenticated;
do $$
begin
  perform pg_temp.login(current_setting('test.admin'));
  perform pg_temp.expect(format('select public.admin_confirm_booking(%L)', current_setting('test.r4')), 'ROOM_UNAVAILABLE');
  if (select status from public.bookings where id = current_setting('test.r4')::uuid) <> 'pending' then raise exception 'FAIL M10'; end if;
  raise notice 'PASS M10 confirming re-checks the assigned room on the server (maintenance → refused)';
end $$;
reset role;
update public.rooms set status = 'active' where name = 'ZZ Room A';

-- M11  Past check-in can't be confirmed; checked-in bookings can't be cancelled or moved here
do $$
declare g uuid; t uuid; d date := public.resort_today();
begin
  select guest_id, room_type_id into g, t from public.bookings where id = current_setting('test.r3')::uuid;
  insert into public.bookings (reference, guest_id, room_type_id, room_id, check_in, check_out, guests, price_per_night)
  values ('ZZ-PAST', g, t, current_setting('test.roomA')::uuid, d - 2, d - 1, 1, 2000),
         ('ZZ-INHOUSE', g, t, current_setting('test.roomA')::uuid, d, d + 1, 1, 2000);
end $$;
set local role authenticated;
do $$
begin
  perform pg_temp.login(current_setting('test.admin'));
  perform pg_temp.expect(format('select public.admin_confirm_booking(%L)', (select id from public.bookings where reference = 'ZZ-PAST')), 'BOOKING_IN_PAST');
  update public.bookings set status = 'confirmed' where reference = 'ZZ-INHOUSE';
  update public.bookings set status = 'checked_in' where reference = 'ZZ-INHOUSE';
  perform pg_temp.expect(format('select public.admin_cancel_booking(%L, %L)', (select id from public.bookings where reference = 'ZZ-INHOUSE'), 'test'), 'INVALID_STATUS_CHANGE');
  perform pg_temp.expect(format('select public.admin_confirm_booking(%L)', (select id from public.bookings where reference = 'ZZ-INHOUSE')), 'INVALID_STATUS_CHANGE');
  raise notice 'PASS M11 past check-in cannot be confirmed; checked-in bookings cannot be cancelled or re-confirmed';
end $$;

-- M12  admin_bookings shows who confirmed / cancelled; nothing was deleted
do $$
declare v record;
begin
  select * into v from public.admin_bookings where id = current_setting('test.r1')::uuid;
  if v.confirmed_by_name <> 'Mgmt Admin' or v.cancelled_by_name <> 'Mgmt Admin' or v.cancellation_reason <> 'Plans changed' then
    raise exception 'FAIL M12: %', row_to_json(v);
  end if;
  if (select count(*) from public.bookings where guest_id in (select id from public.guests where full_name like 'Mgmt Guest%')) <> 6 then
    raise exception 'FAIL M12: booking rows missing';
  end if;
  raise notice 'PASS M12 admin_bookings names who confirmed/cancelled; all booking records kept';
end $$;

do $$ begin raise notice 'ALL BOOKING MANAGEMENT TESTS PASSED'; end $$;
rollback;
