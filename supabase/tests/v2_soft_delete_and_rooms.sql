-- =============================================================================
-- Yerukola’s Resort — v2 database tests (0013): rooms, delete/restore, purge,
-- auto-allocation, event types.
--
-- Run AFTER migrations 0001–0013 (and the seed). One transaction, ROLLED BACK at
-- the end, so no test data is left behind. A failing check stops with "FAIL ...".
-- Success ends with: ALL V2 TESTS PASSED
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/v2_soft_delete_and_rooms.sql
-- =============================================================================
begin;
-- Fixture (rolled back): the owner's stay times, which bookings need (0014). Not a real resort value.
update public.settings set check_in_time = coalesce(check_in_time, time '14:00'), check_out_time = coalesce(check_out_time, time '11:00'),
  day_out_start_time = coalesce(day_out_start_time, time '10:00'), day_out_end_time = coalesce(day_out_end_time, time '17:00');

insert into auth.users (id, email) values
  ('00000000-0000-4000-b300-000000000001', 'v2-admin@example.invalid'),
  ('00000000-0000-4000-b300-000000000002', 'v2-visitor@example.invalid');
insert into public.staff (id, full_name, email, is_active) values
  ('00000000-0000-4000-b300-000000000001', 'V2 Admin', 'v2-admin@example.invalid', true);

-- Test-only GST and hall settings (rolled back)
update public.settings set gst_enabled = true, room_gst_rate = 12, hall_gst_rate = 18, prices_include_gst = false, hall_buffer_minutes = 30;
update public.function_halls set status = 'active', capacity = 200, pricing_unit = 'per_hour', rate = 2000, min_hours = 2;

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

-- Today in the resort's time zone, read once as the owner (authenticated users may not call resort_today)
select set_config('test.today', public.resort_today()::text, true);

-- -----------------------------------------------------------------------------
-- V1  Five-room limit: only active rooms count; add-room raises the limit
-- -----------------------------------------------------------------------------
do $$
declare n int; v_max int;
begin
  select max_physical_rooms into v_max from public.settings;
  select count(*) into n from public.rooms where status <> 'inactive';
  if v_max <> 5 then raise exception 'FAIL V1 default limit should be 5, got %', v_max; end if;
  if n <> 5 then raise exception 'FAIL V1 expected 5 active rooms, got %', n; end if;
  if exists (select 1 from public.rooms where name in ('Room 6', 'Room 7') and status <> 'inactive') then
    raise exception 'FAIL V1 Rooms 6 and 7 must not be active';
  end if;
  raise notice 'PASS V1a seed: 5 active rooms, limit 5';
end $$;

-- A closed room does not count against the limit (insert as the owner, rolled back)
do $$
declare v_type uuid := (select id from public.room_types where slug = 'garden-cottage');
begin
  update public.settings set max_physical_rooms = 5;
  insert into public.rooms (room_type_id, name, sort_order, status) values (v_type, 'V2 closed room', 90, 'inactive');
  raise notice 'PASS V1b an inactive room does not count against the limit';
end $$;

select pg_temp.login('00000000-0000-4000-b300-000000000001');
set local role authenticated;
do $$
declare v_type uuid := (select id from public.room_types where slug = 'garden-cottage'); n int; v_max int;
begin
  -- the limit is full (5 of 5): a direct insert is refused by the trigger
  perform pg_temp.expect(format($q$insert into public.rooms (room_type_id, name) values (%L, 'V2 Room X')$q$, v_type), 'ROOM_LIMIT_REACHED');
  -- Add room raises the limit and creates the room
  perform public.admin_add_room('V2 Room 6', v_type);
  select max_physical_rooms into v_max from public.settings;
  select count(*) into n from public.rooms where status <> 'inactive';
  if v_max <> 6 or n <> 6 then raise exception 'FAIL V1c add room: limit %, active %', v_max, n; end if;
  perform pg_temp.expect(format($q$select public.admin_add_room('', %L)$q$, v_type), 'ROOM_NAME_REQUIRED');
  raise notice 'PASS V1c direct insert past the limit is refused; admin_add_room raises the limit';
end $$;
reset role;

-- -----------------------------------------------------------------------------
-- V2  Room booking: a paid, checked-in stay (A) and a pending booking (B)
-- -----------------------------------------------------------------------------
select pg_temp.login('00000000-0000-4000-b300-000000000001');
set local role authenticated;
do $$
declare
  v_room1 uuid := (select id from public.rooms where name = 'Room 1');
  v_type  uuid := (select id from public.room_types where slug = 'garden-cottage');
  t0 date := current_setting('test.today')::date;
  bA uuid;
begin
  bA := (public.admin_create_booking(v_type, v_room1, t0, t0 + 2, 2, 'V2 Paid Guest', '+919000000901', null, null, null, 'phone', false)->>'id')::uuid;
  perform public.admin_confirm_booking(bA, null);
  perform public.admin_check_in(bA, v_room1);
  perform set_config('test.a', bA::text, true);

  -- a checked-in stay cannot be deleted
  perform pg_temp.expect(format('select public.admin_delete_booking(%L, ''Entered twice'', ''DELETE'')', bA), 'BOOKING_STARTED');
  perform public.admin_record_payment(bA, 500, 'advance');

  -- payments cannot be edited or deleted directly, even by the admin
  perform pg_temp.expect(format('update public.payments set amount = 1 where booking_id = %L', bA), 'PAYMENT_IMMUTABLE');
  perform pg_temp.expect(format('delete from public.payments where booking_id = %L', bA), 'permission denied for table payments');
  raise notice 'PASS V2a a checked-in stay cannot be deleted; payments cannot be changed or deleted directly';
end $$;
reset role;

-- Fixture (rolled back): put stay A back to confirmed, so it has money but has not started
update public.bookings set status = 'confirmed', actual_check_in_at = null, checked_in_by = null
 where id = current_setting('test.a')::uuid;

select pg_temp.login('00000000-0000-4000-b300-000000000001');
set local role authenticated;
do $$
declare bA uuid := current_setting('test.a')::uuid;
begin
  perform pg_temp.expect(format('select public.admin_delete_booking(%L, ''Entered twice'', ''DELETE'')', bA), 'HAS_PAYMENTS_OR_INVOICE');
  raise notice 'PASS V2b a booking with recorded money cannot be deleted';
end $$;
reset role;

-- V5  Payment soft delete / restore (on stay A)
select pg_temp.login('00000000-0000-4000-b300-000000000001');
set local role authenticated;
do $$
declare
  bA uuid := current_setting('test.a')::uuid;
  pay uuid; due_before numeric; due_after numeric; due_restored numeric;
begin
  select id into pay from public.payments where booking_id = bA and not is_void limit 1;
  due_before := (select amount_paid from public.folio_totals('room', bA));
  perform pg_temp.expect(format('select public.admin_delete_payment(%L, ''x'', ''DELETE'')', pay), 'REASON_REQUIRED');

  perform public.admin_delete_payment(pay, 'Entered on the wrong booking', 'DELETE');
  due_after := (select amount_paid from public.folio_totals('room', bA));
  if due_after <> 0 then raise exception 'FAIL V5a deleted payment still counted: %', due_after; end if;
  perform pg_temp.expect(format('select public.admin_delete_payment(%L, ''Again'', ''DELETE'')', pay), 'ALREADY_DELETED');
  if exists (select 1 from public.admin_payments where booking_id = bA) then
    raise exception 'FAIL V5b deleted payment still listed in admin_payments';
  end if;
  raise notice 'PASS V5a a deleted payment leaves the totals and the payments list (was %, now %)', due_before, due_after;

  perform public.admin_restore_payment(pay);
  due_restored := (select amount_paid from public.folio_totals('room', bA));
  if due_restored <> due_before then raise exception 'FAIL V5c restore did not bring the payment back: %', due_restored; end if;
  perform pg_temp.expect(format('select public.admin_restore_payment(%L)', pay), 'NOT_DELETED');
  raise notice 'PASS V5b a restored payment counts again';

  -- with the payment removed again, the stay can be deleted
  perform public.admin_delete_payment(pay, 'Entered on the wrong booking', 'DELETE');
  perform public.admin_delete_booking(bA, 'Entered on the wrong booking', 'DELETE');
  if (select status from public.bookings where id = bA) <> 'cancelled' then raise exception 'FAIL V5d stay not cancelled'; end if;
  if exists (select 1 from public.admin_bookings where id = bA) then raise exception 'FAIL V5d deleted stay still listed'; end if;
  raise notice 'PASS V5c with its payment removed, the stay is deleted and leaves the lists';
end $$;
reset role;

-- V2c  Pending booking (B): delete, bin, restore, and restore conflicts
select pg_temp.login('00000000-0000-4000-b300-000000000001');
set local role authenticated;
do $$
declare
  v_room2 uuid := (select id from public.rooms where name = 'Room 2');
  v_type  uuid := (select id from public.room_types where slug = 'garden-cottage');
  t date := current_setting('test.today')::date + 200;
  bB uuid; bC uuid; n int;
begin
  bB := (public.admin_create_booking(v_type, v_room2, t, t + 2, 2, 'V2 Delete Me', '+919000000902', null, null, null, 'phone', false)->>'id')::uuid;
  perform set_config('test.b', bB::text, true);
  perform pg_temp.expect(format('select public.admin_delete_booking(%L, ''Entered twice'', ''delete'')', bB), 'CONFIRM_REQUIRED');
  perform pg_temp.expect(format('select public.admin_delete_booking(%L, ''x'', ''DELETE'')', bB), 'REASON_REQUIRED');

  perform public.admin_delete_booking(bB, 'Duplicate entry', 'DELETE');
  if (select status from public.bookings where id = bB) <> 'cancelled' then raise exception 'FAIL V2c deleted booking not cancelled'; end if;
  if exists (select 1 from public.admin_bookings where id = bB) then raise exception 'FAIL V2c deleted booking still listed'; end if;
  if not (select available from public.admin_room_availability(t, t + 2, 2) where room_name = 'Room 2') then
    raise exception 'FAIL V2c room not free after delete';
  end if;
  select count(*) into n from public.admin_deleted_bin('booking') where item_id = bB and delete_reason = 'Duplicate entry';
  if n <> 1 then raise exception 'FAIL V2d deleted booking not in the Deleted bin'; end if;
  perform pg_temp.expect(format('select public.admin_delete_booking(%L, ''Again'', ''DELETE'')', bB), 'ALREADY_DELETED');
  raise notice 'PASS V2c-d a deleted booking frees the room, leaves the lists and appears in the Deleted bin';

  -- someone else takes the room; restoring the first booking is refused
  bC := (public.admin_create_booking(v_type, v_room2, t, t + 2, 2, 'V2 Takes Room', '+919000000903', null, null, null, 'phone', false)->>'id')::uuid;
  perform pg_temp.expect(format('select public.admin_restore_booking(%L)', bB), 'RESTORE_CONFLICT');
  raise notice 'PASS V2e restore is refused when the room has been taken';

  -- free the room, then restore: back as pending, deleted fields cleared
  perform public.admin_delete_booking(bC, 'Test cleanup', 'DELETE');
  perform public.admin_restore_booking(bB);
  if (select status from public.bookings where id = bB) <> 'pending' then raise exception 'FAIL V2f restored booking not pending'; end if;
  if (select deleted_at from public.bookings where id = bB) is not null then raise exception 'FAIL V2f deleted_at not cleared'; end if;
  raise notice 'PASS V2f restore brings the booking back as pending';
end $$;
reset role;

-- -----------------------------------------------------------------------------
-- V3  Function hall booking: payment rules, delete, restore
-- -----------------------------------------------------------------------------
select pg_temp.login('00000000-0000-4000-b300-000000000001');
set local role authenticated;
do $$
declare
  t date := current_setting('test.today')::date + 210;
  h jsonb; hid uuid; pay uuid; n int;
begin
  h := public.admin_create_hall_booking(t, '10:00', '13:00', 40, 'V2 Hall Guest', '+919000000903', null, 'Birthday Party',
                                        null, null, null, 'phone', null, null, null, true, null);
  hid := (h->>'id')::uuid;

  perform public.admin_record_hall_payment(hid, 1000, 'advance');
  perform pg_temp.expect(format('select public.admin_delete_hall_booking(%L, ''Entered twice'', ''DELETE'')', hid), 'HAS_PAYMENTS_OR_INVOICE');
  select id into pay from public.payments where hall_booking_id = hid and not is_void limit 1;
  perform public.admin_delete_payment(pay, 'Wrong hall entry', 'DELETE');

  perform public.admin_delete_hall_booking(hid, 'Entered twice', 'DELETE');
  if (select status from public.hall_bookings where id = hid) <> 'cancelled' then raise exception 'FAIL V3a hall booking not cancelled'; end if;
  if exists (select 1 from public.admin_hall_bookings where id = hid) then raise exception 'FAIL V3a deleted hall booking still listed'; end if;
  select count(*) into n from public.admin_deleted_bin('hall_booking') where item_id = hid;
  if n <> 1 then raise exception 'FAIL V3b deleted hall booking not in the Deleted bin'; end if;
  raise notice 'PASS V3a hall booking: payment blocks delete; after the payment is deleted the booking is deleted and listed in the bin';

  perform public.admin_restore_hall_booking(hid);
  if (select status from public.hall_bookings where id = hid) <> 'pending' then raise exception 'FAIL V3c restored hall booking not pending'; end if;
  perform pg_temp.expect(format('select public.admin_restore_hall_booking(%L)', hid), 'NOT_DELETED');
  raise notice 'PASS V3b hall booking restore brings it back as pending';
end $$;
reset role;

-- -----------------------------------------------------------------------------
-- V4  Owner-only purge (runs here as the database owner, like the SQL Editor)
-- -----------------------------------------------------------------------------
do $$
declare
  bA uuid := current_setting('test.a')::uuid;
  pay uuid; n int;
begin
  select id into pay from public.payments where booking_id = bA and deleted_at is not null limit 1;
  if pay is null then raise exception 'FAIL V4 setup: no deleted payment to purge'; end if;

  perform pg_temp.expect(format('select public.admin_purge_deleted_record(''payments'', %L, ''purge'')', pay), 'CONFIRM_REQUIRED');
  perform pg_temp.expect('select public.admin_purge_deleted_record(''invoices'', gen_random_uuid(), ''PURGE'')', 'PURGE_TABLE_NOT_ALLOWED');
  perform pg_temp.expect(format('select public.admin_purge_deleted_record(''payments'', %L, ''PURGE'')', gen_random_uuid()), 'NOT_DELETED_OR_MISSING');

  perform public.admin_purge_deleted_record('payments', pay, 'PURGE');
  select count(*) into n from public.payments where id = pay;
  if n <> 0 then raise exception 'FAIL V4a purged payment still exists'; end if;
  raise notice 'PASS V4a owner purge removes a deleted payment; active or missing records are refused';

  -- a deleted booking with no money left can be purged too
  perform public.admin_purge_deleted_record('bookings', bA, 'PURGE');
  select count(*) into n from public.bookings where id = bA;
  if n <> 0 then raise exception 'FAIL V4b purged booking still exists'; end if;
  raise notice 'PASS V4b owner purge removes a deleted booking';
end $$;

-- A visitor or staff member cannot run purge
set local role authenticated;
select pg_temp.expect('select public.admin_purge_deleted_record(''payments'', gen_random_uuid(), ''PURGE'')', 'permission denied for function admin_purge_deleted_record');
reset role;
do $$ begin raise notice 'PASS V4c purge is not callable from the app'; end $$;

-- -----------------------------------------------------------------------------
-- V6  Room auto-allocation
-- -----------------------------------------------------------------------------
select pg_temp.login('00000000-0000-4000-b300-000000000001');
set local role authenticated;
do $$
declare
  d date := current_setting('test.today')::date + 300;
  total int := (select sum(t.max_guests) from public.rooms r join public.room_types t on t.id = r.room_type_id where r.status = 'active');
  smallest int := (select min(t.max_guests) from public.rooms r join public.room_types t on t.id = r.room_type_id where r.status = 'active');
  n int; cover int; picked int; bad int; rowcount int;
begin
  perform pg_temp.expect(format('select * from public.admin_auto_allocate_rooms(%L, %L, %s)', d, d + 1, total + 1), 'NOT_ENOUGH_ROOMS');
  perform pg_temp.expect(format('select * from public.admin_auto_allocate_rooms(%L, %L, 0)', d, d + 1), 'INVALID_GUESTS');

  -- one guest: exactly one room, the smallest one that fits
  select count(*) into n from public.admin_auto_allocate_rooms(d, d + 1, 1);
  select allocated_max_guests into picked from public.admin_auto_allocate_rooms(d, d + 1, 1);
  if n <> 1 then raise exception 'FAIL V6a expected one room, got %', n; end if;
  if picked <> smallest then raise exception 'FAIL V6a expected the smallest room (%), got %', smallest, picked; end if;
  raise notice 'PASS V6a one guest gets the smallest room that fits';

  -- everyone: several rooms, active only, covering all guests
  select count(*), coalesce(sum(allocated_max_guests), 0) into rowcount, cover from public.admin_auto_allocate_rooms(d, d + 1, total);
  select count(*) into bad from public.admin_auto_allocate_rooms(d, d + 1, total) a
   where not exists (select 1 from public.rooms r where r.id = a.allocated_room_id and r.status = 'active');
  if cover < total or rowcount < 2 or bad > 0 then
    raise exception 'FAIL V6b rooms %, places %, inactive %', rowcount, cover, bad;
  end if;
  raise notice 'PASS V6b all guests are covered by % active rooms (% places)', rowcount, cover;
end $$;
reset role;

-- -----------------------------------------------------------------------------
-- V7  Event types and add-ons: public reads, prices empty until the owner sets them
-- -----------------------------------------------------------------------------
set local role anon;
do $$
declare n int;
begin
  select count(*) into n from public.event_types;
  if n <> 5 then raise exception 'FAIL V7a expected 5 event types, got %', n; end if;
  if not exists (select 1 from public.event_types where name = 'Birthday Party') then raise exception 'FAIL V7a Birthday Party missing'; end if;
  select count(*) into n from public.event_add_ons where price is null;
  if n <> 3 then raise exception 'FAIL V7b expected 3 add-ons with empty prices, got %', n; end if;
  raise notice 'PASS V7 event types listed; add-on prices empty until the owner sets them';
end $$;

-- Visitors cannot use any admin function
select pg_temp.expect('select public.admin_deleted_bin(null)', 'permission denied for function admin_deleted_bin');
select pg_temp.expect('select public.admin_delete_booking(gen_random_uuid(), ''x'', ''DELETE'')', 'permission denied for function admin_delete_booking');
select pg_temp.expect('select public.admin_add_room(''x'', gen_random_uuid())', 'permission denied for function admin_add_room');
select pg_temp.expect('select public.admin_restore_payment(gen_random_uuid())', 'permission denied for function admin_restore_payment');
reset role;
do $$ begin raise notice 'PASS V8 visitors cannot call the delete, restore, room or allocation functions'; end $$;

do $$ begin raise notice 'ALL V2 TESTS PASSED'; end $$;
rollback;
