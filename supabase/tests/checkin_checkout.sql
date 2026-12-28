-- =============================================================================
-- Yerukola’s Resort — check-in / check-out tests (migration 0006)
--
-- Run AFTER migrations 0001–0006. Paste into the Supabase SQL editor, or:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/checkin_checkout.sql
--
-- One transaction, ROLLED BACK at the end — no test data is left behind.
-- A failing check stops with "FAIL ...".
-- Success ends with: ALL CHECK-IN/CHECK-OUT TESTS PASSED
-- =============================================================================

begin;

-- Fixture (rolled back): the owner's stay times, which bookings need (0014). Not a real resort value.
update public.settings set check_in_time = coalesce(check_in_time, time '14:00'), check_out_time = coalesce(check_out_time, time '11:00'),
  day_out_start_time = coalesce(day_out_start_time, time '10:00'), day_out_end_time = coalesce(day_out_end_time, time '17:00');

-- ---------------------------------------------------------------------------
-- Fixtures (as the database owner).  T = today in resort time.
--   ZZ CI Type: rooms A–F
--   c1 confirmed  [T,   T+2) A   → can check in, later check out (early departure)
--   fa confirmed  [T+5, T+6) A   → future booking on the same room, must stay untouched
--   p1 pending    [T,   T+1) B   → cannot check in (not confirmed)
--   f1 confirmed  [T+2, T+4) B   → cannot check in yet (arrival date in the future)
--   e1 confirmed  [T-3, T  ) B   → cannot check in (planned stay already over)
--   x1 cancelled  [T+6, T+7) B   → cannot check in
--   l1 confirmed  [T-1, T+1) C   → late arrival, can check in
--   o1 checked_in [T-2, T  ) D   → overstaying guest still in Room D
--   o2 confirmed  [T,   T+1) D   → blocked by o1 until o1 checks out
--   c2 confirmed  [T,   T+1) E   → wrong expected room is refused
--   m1 confirmed  [T,   T+1) F   → Room F goes into maintenance
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('00000000-0000-4000-d000-000000000001', 'ci-admin@example.invalid'),
  ('00000000-0000-4000-d000-000000000002', 'ci-visitor@example.invalid'),
  ('00000000-0000-4000-d000-000000000003', 'ci-former@example.invalid');
insert into public.staff (id, full_name, email, is_active) values
  ('00000000-0000-4000-d000-000000000001', 'Front Desk Admin', 'ci-admin@example.invalid', true),
  ('00000000-0000-4000-d000-000000000003', 'Former Staff', 'ci-former@example.invalid', false);

update public.settings set max_physical_rooms = (select count(*) from public.rooms) + 6,
                           check_in_time = '23:59', check_out_time = '00:01',   -- makes "early"/"late" flags predictable
                           gst_enabled = true, room_gst_rate = 12;             -- test value only (bill must be settled before check-out, 0007)
insert into public.room_types (slug, name, base_price, max_guests, is_active, sort_order)
values ('zz-ci-type', 'ZZ CI Type', 1500, 3, true, 999);
insert into public.rooms (room_type_id, name, sort_order)
select t.id, 'ZZ CI Room ' || l, ascii(l) from public.room_types t, unnest(array['A','B','C','D','E','F']) l where t.slug = 'zz-ci-type';
insert into public.guests (full_name, phone) values ('CI Guest', '+919000000201');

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
-- settle(ref): pay the full balance in cash (check-out requires a settled bill since 0007)
create function pg_temp.settle(p_ref text) returns void language plpgsql as $$
declare v_id uuid := (select id from public.bookings where reference = p_ref); v_due numeric;
begin
  select balance_due into v_due from public.booking_totals(v_id);
  if v_due > 0 then perform public.admin_record_payment(v_id, v_due); end if;
end $$;
create function pg_temp.bid(p_ref text) returns uuid language sql as $$ select id from public.bookings where reference = p_ref $$;
create function pg_temp.b(p_ref text) returns public.bookings language sql as $$ select * from public.bookings where reference = p_ref $$;

do $$
declare t date := public.resort_today(); g uuid; ty uuid;
begin
  perform pg_temp.login('00000000-0000-4000-d000-000000000001');   -- the workflow trigger stamps this admin
  select id into g from public.guests where phone = '+919000000201';
  select id into ty from public.room_types where slug = 'zz-ci-type';
  insert into public.bookings (reference, guest_id, room_type_id, room_id, check_in, check_out, guests, price_per_night)
  select v.ref, g, ty, (select id from public.rooms where name = 'ZZ CI Room ' || v.room), t + v.a, t + v.b, 2, 1500
  from (values ('ZZ-C1','A',0,2), ('ZZ-FA','A',5,6), ('ZZ-P1','B',0,1), ('ZZ-F1','B',2,4), ('ZZ-E1','B',-3,0), ('ZZ-X1','B',6,7),
               ('ZZ-L1','C',-1,1), ('ZZ-O1','D',-2,0), ('ZZ-O2','D',0,1), ('ZZ-C2','E',0,1), ('ZZ-M1','F',0,1)) v(ref, room, a, b);
  update public.bookings set status = 'confirmed' where reference in ('ZZ-C1','ZZ-FA','ZZ-F1','ZZ-E1','ZZ-L1','ZZ-O1','ZZ-O2','ZZ-C2','ZZ-M1');
  update public.bookings set status = 'checked_in' where reference = 'ZZ-O1';
  update public.bookings set status = 'cancelled', cancellation_reason = 'test' where reference = 'ZZ-X1';
  update public.rooms set status = 'maintenance' where name = 'ZZ CI Room F';
  perform set_config('test.today', t::text, true);
  perform set_config('test.c1', pg_temp.bid('ZZ-C1')::text, true);
  perform set_config('test.o1', pg_temp.bid('ZZ-O1')::text, true);
  -- snapshots for the "nothing else changed" checks
  perform set_config('test.hall', (select md5(coalesce(string_agg(x::text, '|' order by x::text), ''))
                                   from (select h::text x from public.function_halls h
                                         union all select hb::text from public.hall_bookings hb
                                         union all select hk::text from public.hall_blocks hk) s), true);
  perform set_config('test.rooms', (select md5(string_agg(r::text, '|' order by r.id)) from public.rooms r), true);
  perform set_config('test.fa', (select row(b.status, b.room_id, b.check_in, b.check_out, b.updated_at)::text from public.bookings b where reference = 'ZZ-FA'), true);
  perform set_config('test.free_before',
    (select available_rooms::text from public.get_availability(t, t + 2, 1) where slug = 'zz-ci-type'), true);
end $$;

-- =============================================================================
-- Unauthorized users
-- =============================================================================
set local role anon;
do $$
begin
  perform pg_temp.expect(format('select public.admin_check_in(%L)', current_setting('test.c1')), 'permission denied for function admin_check_in');
  perform pg_temp.expect(format('select public.admin_check_out(%L)', current_setting('test.o1')), 'permission denied for function admin_check_out');
  raise notice 'PASS CI1 public visitors cannot check guests in or out';
end $$;
reset role;

set local role authenticated;
do $$
declare u text;
begin
  foreach u in array array['00000000-0000-4000-d000-000000000002', '00000000-0000-4000-d000-000000000003'] loop
    perform pg_temp.login(u);
    perform pg_temp.expect(format('select public.admin_check_in(%L)', current_setting('test.c1')), 'NOT_AUTHORIZED');
    perform pg_temp.expect(format('select public.admin_check_out(%L)', current_setting('test.o1')), 'NOT_AUTHORIZED');
    perform pg_temp.expect(format('select public.admin_check_in(%L)', gen_random_uuid()), 'NOT_AUTHORIZED');
    perform pg_temp.expect(format('select public.admin_check_out(%L)', gen_random_uuid()), 'NOT_AUTHORIZED');
  end loop;
  raise notice 'PASS CI2 signed-in non-staff and deactivated staff get NOT_AUTHORIZED';
end $$;
reset role;
do $$
begin
  if (pg_temp.b('ZZ-C1')).status <> 'confirmed' or (pg_temp.b('ZZ-O1')).status <> 'checked_in' then
    raise exception 'FAIL CI2: a refused call changed a booking';
  end if;
end $$;

-- =============================================================================
-- Admin
-- =============================================================================
set local role authenticated;
do $$ begin perform pg_temp.login('00000000-0000-4000-d000-000000000001'); end $$;

-- CI3  Confirmed booking can be checked in: status, time, admin recorded; planned dates unchanged
do $$
declare r jsonb; b public.bookings;
begin
  r := public.admin_check_in(pg_temp.bid('ZZ-C1'), (select room_id from public.admin_bookings where reference = 'ZZ-C1'));
  b := pg_temp.b('ZZ-C1');
  if b.status <> 'checked_in' or b.actual_check_in_at is distinct from now()
     or b.checked_in_by <> '00000000-0000-4000-d000-000000000001'::uuid then
    raise exception 'FAIL CI3: %', row_to_json(b);
  end if;
  if b.check_in <> current_setting('test.today')::date or b.check_out <> current_setting('test.today')::date + 2 then
    raise exception 'FAIL CI3: planned dates were changed';
  end if;
  if not (r->>'early_check_in')::boolean or (r->>'late_arrival')::boolean then
    raise exception 'FAIL CI3: timing flags %', r;
  end if;
  raise notice 'PASS CI3 confirmed → checked_in; actual_check_in_at = now(), checked_in_by = admin; planned dates unchanged; early check-in flagged';
end $$;

-- CI4  Room shows as occupied; no room row changed
do $$
declare v record;
begin
  select * into v from public.admin_rooms where name = 'ZZ CI Room A';
  if v.current_reference <> 'ZZ-C1' or v.current_status <> 'checked_in' then raise exception 'FAIL CI4: %', row_to_json(v); end if;
  if (select md5(string_agg(r::text, '|' order by r.id)) from public.rooms r) <> current_setting('test.rooms') then
    raise exception 'FAIL CI4: rooms table changed';
  end if;
  raise notice 'PASS CI4 assigned room shows as occupied (derived from the booking); no room records changed';
end $$;

-- CI5  Invalid check-ins are refused and change nothing
do $$
begin
  perform pg_temp.expect(format('select public.admin_check_in(%L)', pg_temp.bid('ZZ-C1')), 'ALREADY_CHECKED_IN');
  perform pg_temp.expect(format('select public.admin_check_in(%L)', pg_temp.bid('ZZ-P1')), 'NOT_CONFIRMED');
  perform pg_temp.expect(format('select public.admin_check_in(%L)', pg_temp.bid('ZZ-X1')), 'INVALID_STATUS_CHANGE');
  perform pg_temp.expect(format('select public.admin_check_in(%L)', pg_temp.bid('ZZ-F1')), 'CHECK_IN_TOO_EARLY');
  perform pg_temp.expect(format('select public.admin_check_in(%L)', pg_temp.bid('ZZ-E1')), 'STAY_ENDED');
  perform pg_temp.expect(format('select public.admin_check_in(%L)', pg_temp.bid('ZZ-M1')), 'ROOM_UNAVAILABLE');
  perform pg_temp.expect(format('select public.admin_check_in(%L, %L)', pg_temp.bid('ZZ-C2'), (select id from public.rooms where name = 'ZZ CI Room A')), 'ROOM_CHANGED');
  if (pg_temp.b('ZZ-P1')).status <> 'pending' or (pg_temp.b('ZZ-X1')).status <> 'cancelled' or (pg_temp.b('ZZ-F1')).status <> 'confirmed'
     or (pg_temp.b('ZZ-E1')).status <> 'confirmed' or (pg_temp.b('ZZ-M1')).status <> 'confirmed' or (pg_temp.b('ZZ-C2')).status <> 'confirmed' then
    raise exception 'FAIL CI5: a refused check-in changed a booking';
  end if;
  raise notice 'PASS CI5 refused: already checked in, pending, cancelled, before arrival date, stay over, room in maintenance, room changed';
end $$;

-- CI6  A room still occupied by an overstaying guest can't be checked into
do $$
declare r jsonb;
begin
  perform pg_temp.expect(format('select public.admin_check_in(%L)', pg_temp.bid('ZZ-O2')), 'ROOM_OCCUPIED');
  perform pg_temp.expect(format('select public.admin_check_out(%L)', pg_temp.bid('ZZ-O1')), 'BALANCE_DUE');   -- not paid yet
  perform pg_temp.settle('ZZ-O1');
  r := public.admin_check_out(pg_temp.bid('ZZ-O1'));
  if not (r->>'late_check_out')::boolean then raise exception 'FAIL CI6: late check-out not flagged %', r; end if;
  perform public.admin_check_in(pg_temp.bid('ZZ-O2'));
  if (pg_temp.b('ZZ-O2')).status <> 'checked_in' then raise exception 'FAIL CI6'; end if;
  raise notice 'PASS CI6 room still occupied → refused; check-out waits for payment; after the previous guest settles and checks out (late, flagged) the new guest can check in';
end $$;

-- CI7  Late arrival is allowed while the stay is still running
do $$
declare r jsonb;
begin
  r := public.admin_check_in(pg_temp.bid('ZZ-L1'));
  if (pg_temp.b('ZZ-L1')).status <> 'checked_in' or not (r->>'late_arrival')::boolean then raise exception 'FAIL CI7: %', r; end if;
  raise notice 'PASS CI7 late arrival (day after the planned check-in) can still be checked in, and is flagged';
end $$;

-- CO1  Checked-in booking can be checked out: time and admin recorded, planned dates unchanged
do $$
declare r jsonb; b public.bookings;
begin
  perform pg_temp.settle('ZZ-C1');
  r := public.admin_check_out(pg_temp.bid('ZZ-C1'));
  b := pg_temp.b('ZZ-C1');
  if b.status <> 'checked_out' or b.actual_check_out_at is distinct from now()
     or b.checked_out_by <> '00000000-0000-4000-d000-000000000001'::uuid
     or b.actual_check_in_at is null or b.checked_in_by is null then
    raise exception 'FAIL CO1: %', row_to_json(b);
  end if;
  if b.check_out <> current_setting('test.today')::date + 2 then raise exception 'FAIL CO1: planned check-out changed'; end if;
  if not (r->>'early_departure')::boolean then raise exception 'FAIL CO1: early departure not flagged %', r; end if;
  raise notice 'PASS CO1 checked_in → checked_out; actual_check_out_at = now(), checked_out_by = admin; check-in record kept; planned dates unchanged';
end $$;

-- CO2  Invalid check-outs are refused
do $$
begin
  perform pg_temp.expect(format('select public.admin_check_out(%L)', pg_temp.bid('ZZ-C1')), 'ALREADY_CHECKED_OUT');
  perform pg_temp.expect(format('select public.admin_check_out(%L)', pg_temp.bid('ZZ-F1')), 'NOT_CHECKED_IN');
  perform pg_temp.expect(format('select public.admin_check_out(%L)', pg_temp.bid('ZZ-P1')), 'NOT_CHECKED_IN');
  perform pg_temp.expect(format('select public.admin_check_out(%L)', pg_temp.bid('ZZ-X1')), 'INVALID_STATUS_CHANGE');
  raise notice 'PASS CO2 refused: checked out twice, confirmed (not in yet), pending, cancelled';
end $$;

-- CO3  The room is available again after check-out; future bookings untouched
do $$
declare free_now int;
begin
  select available_rooms into free_now from public.get_availability(current_setting('test.today')::date, current_setting('test.today')::date + 2, 1) where slug = 'zz-ci-type';
  if free_now <> current_setting('test.free_before')::int + 1 then
    raise exception 'FAIL CO3: free rooms % (before %)', free_now, current_setting('test.free_before');
  end if;
  if (select row(b.status, b.room_id, b.check_in, b.check_out, b.updated_at)::text from public.bookings b where reference = 'ZZ-FA') <> current_setting('test.fa') then
    raise exception 'FAIL CO3: future booking on the same room changed';
  end if;
  if (select current_reference from public.admin_rooms where name = 'ZZ CI Room A') is not null then
    raise exception 'FAIL CO3: room still shows a guest';
  end if;
  raise notice 'PASS CO3 after check-out the room is free again (availability +1); the future booking on that room is unchanged';
end $$;

-- CO4  who/when columns are written only by the database; bookings can't be deleted via the API
do $$
begin
  perform pg_temp.expect(format('update public.bookings set actual_check_in_at = now() - interval ''1 day'' where reference = %L', 'ZZ-C1'), 'permission denied for table bookings');
  perform pg_temp.expect(format('update public.bookings set checked_out_by = null where reference = %L', 'ZZ-C1'), 'permission denied for table bookings');
  perform pg_temp.expect(format('delete from public.bookings where reference = %L', 'ZZ-C1'), 'permission denied for table bookings');
  raise notice 'PASS CO4 check-in/out times and admin ids cannot be forged or deleted through the API';
end $$;

-- CO5  admin_bookings names who checked in / out
do $$
declare v record;
begin
  select * into v from public.admin_bookings where reference = 'ZZ-C1';
  if v.checked_in_by_name <> 'Front Desk Admin' or v.checked_out_by_name <> 'Front Desk Admin' or v.resort_today <> current_setting('test.today')::date then
    raise exception 'FAIL CO5: %', row_to_json(v);
  end if;
  raise notice 'PASS CO5 admin_bookings shows checked-in-by and checked-out-by names';
end $$;
reset role;

-- CO6  The function hall is untouched
do $$
begin
  if (select md5(coalesce(string_agg(x::text, '|' order by x::text), ''))
      from (select h::text x from public.function_halls h
            union all select hb::text from public.hall_bookings hb
            union all select hk::text from public.hall_blocks hk) s) <> current_setting('test.hall') then
    raise exception 'FAIL CO6: function hall data changed';
  end if;
  raise notice 'PASS CO6 function hall, hall bookings and hall blocks unchanged';
end $$;

do $$ begin raise notice 'ALL CHECK-IN/CHECK-OUT TESTS PASSED'; end $$;
rollback;
