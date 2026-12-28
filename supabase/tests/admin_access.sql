-- =============================================================================
-- Yerukola’s Resort — admin read access tests (migration 0004)
--
-- Run AFTER migrations 0001–0004. Paste into the Supabase SQL editor, or:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/admin_access.sql
--
-- One transaction, ROLLED BACK at the end — no test data is left behind.
-- A failing check stops with "FAIL ...".
-- Success ends with: ALL ADMIN ACCESS TESTS PASSED
-- =============================================================================

begin;

-- Fixture (rolled back): the owner's stay times, which bookings need (0014). Not a real resort value.
update public.settings set check_in_time = coalesce(check_in_time, time '14:00'), check_out_time = coalesce(check_out_time, time '11:00'),
  day_out_start_time = coalesce(day_out_start_time, time '10:00'), day_out_end_time = coalesce(day_out_end_time, time '17:00');

-- ---------------------------------------------------------------------------
-- Fixtures (as the database owner)
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('00000000-0000-4000-b000-000000000001', 'test-admin@example.invalid'),
  ('00000000-0000-4000-b000-000000000002', 'not-staff@example.invalid'),
  ('00000000-0000-4000-b000-000000000003', 'former-staff@example.invalid');
insert into public.staff (id, full_name, email, is_active) values
  ('00000000-0000-4000-b000-000000000001', 'Test Admin', 'test-admin@example.invalid', true),
  ('00000000-0000-4000-b000-000000000003', 'Former Staff', 'former-staff@example.invalid', false);

update public.settings set max_physical_rooms = (select count(*) from public.rooms) + 2;
insert into public.room_types (slug, name, base_price, max_guests, is_active, sort_order)
values ('zz-admin-type', 'ZZ Admin Type', 1000, 4, true, 999);
insert into public.rooms (room_type_id, name, sort_order)
select id, n, 999 from public.room_types, unnest(array['ZZ Room A', 'ZZ Room B']) n where slug = 'zz-admin-type';
insert into public.guests (full_name, phone, email) values ('ZZ Admin Guest', '+919000000001', 'zz@example.invalid');

do $$ begin
  perform set_config('test.today', public.resort_today()::text, true);
  perform set_config('test.admin', '00000000-0000-4000-b000-000000000001', true);
end $$;

-- Shortcut for switching to a logged-in user
create function pg_temp.login(p_user text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p_user, true),
         set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', p_user), true);
$$;

-- =============================================================================
-- A1–A2  Public visitors (anon) cannot touch any admin view or function
-- =============================================================================
set local role anon;
do $$
declare v text;
begin
  foreach v in array array['admin_bookings', 'admin_rooms', 'admin_guests'] loop
    begin
      execute format('select count(*) from public.%I', v);
      raise exception 'FAIL A1: anon could read %', v;
    exception when insufficient_privilege then null;
    end;
  end loop;
  raise notice 'PASS A1  anon cannot read admin_bookings, admin_rooms or admin_guests';
  begin
    perform public.admin_dashboard();
    raise exception 'FAIL A2: anon could run admin_dashboard()';
  exception when insufficient_privilege then null;
  end;
  raise notice 'PASS A2  anon cannot run admin_dashboard()';
end $$;
reset role;

-- =============================================================================
-- A3–A4  Logged-in users who are not active admins see nothing
-- =============================================================================
set local role authenticated;
do $$
declare u text; n int; ok boolean;
begin
  foreach u in array array['00000000-0000-4000-b000-000000000002', '00000000-0000-4000-b000-000000000003'] loop
    perform pg_temp.login(u);
    select (select count(*) from public.admin_bookings) + (select count(*) from public.admin_rooms)
         + (select count(*) from public.admin_guests) into n;
    if n <> 0 then raise exception 'FAIL A3: user % saw % admin rows', u, n; end if;
    ok := false;
    begin
      perform public.admin_dashboard();
    exception when insufficient_privilege then ok := sqlerrm = 'NOT_AUTHORIZED';
    end;
    if not ok then raise exception 'FAIL A4: user % could run admin_dashboard()', u; end if;
  end loop;
  raise notice 'PASS A3  non-staff and inactive staff see no rows in the admin views';
  raise notice 'PASS A4  non-staff and inactive staff get NOT_AUTHORIZED from admin_dashboard()';
end $$;

-- A5  The login check: a user can read their own staff row (and inactive is visible as inactive)
do $$
declare r record;
begin
  perform pg_temp.login('00000000-0000-4000-b000-000000000003');
  select * into r from public.staff where id = auth.uid();
  if r.id is null or r.is_active then raise exception 'FAIL A5: inactive staff row not readable as inactive'; end if;
  if (select count(*) from public.staff) <> 1 then raise exception 'FAIL A5: non-admin saw other staff rows'; end if;
  perform pg_temp.login('00000000-0000-4000-b000-000000000002');
  if exists (select 1 from public.staff) then raise exception 'FAIL A5: non-staff saw staff rows'; end if;
  raise notice 'PASS A5  staff can read only their own staff row (used by the admin login check)';
end $$;

-- =============================================================================
-- Admin
-- =============================================================================
-- Baseline dashboard before the fixtures
do $$ begin
  perform pg_temp.login(current_setting('test.admin'));
  perform set_config('test.before', public.admin_dashboard()::text, true);
end $$;
reset role;

-- Bookings around today (as owner; past stays can't be made through create_booking)
--   b1 pending    [T,   T+2)  Room A   arrival
--   b2 checked_in [T,   T+1)  Room B   arrival already in, 2 guests
--   b3 checked_in [T-2, T  )  Room A   due out today, 3 guests
--   b4 checked_out[T-3, T  )  Room B   departed today
--   b5 cancelled  [T+5, T+6)  Room B
do $$
declare t date := current_setting('test.today')::date; g uuid; ty uuid; ra uuid; rb uuid;
begin
  select id into g from public.guests where phone = '+919000000001';
  select id into ty from public.room_types where slug = 'zz-admin-type';
  select id into ra from public.rooms where name = 'ZZ Room A';
  select id into rb from public.rooms where name = 'ZZ Room B';
  insert into public.bookings (reference, guest_id, room_type_id, room_id, check_in, check_out, guests, price_per_night, source) values
    ('ZZ-B1', g, ty, ra, t,     t + 2, 1, 1000, 'website'),
    ('ZZ-B2', g, ty, rb, t,     t + 1, 2, 1500, 'phone'),
    ('ZZ-B3', g, ty, ra, t - 2, t,     3, 1000, 'walk_in'),
    ('ZZ-B4', g, ty, rb, t - 3, t,     1, 1000, 'website'),
    ('ZZ-B5', g, ty, rb, t + 5, t + 6, 1, 1000, 'website');
end $$;

set local role authenticated;
do $$ begin perform pg_temp.login(current_setting('test.admin')); end $$;
update public.bookings set status = 'confirmed'   where reference in ('ZZ-B2', 'ZZ-B3', 'ZZ-B4');
update public.bookings set status = 'checked_in'  where reference in ('ZZ-B2', 'ZZ-B3', 'ZZ-B4');
update public.bookings set status = 'checked_out' where reference = 'ZZ-B4';
update public.bookings set status = 'cancelled', cancellation_reason = 'test' where reference = 'ZZ-B5';

-- Cash today on b2: 3000 received, 500 refunded, 1000 entered then voided → 2500
insert into public.payments (booking_id, kind, amount)
select id, k, a from public.bookings, (values ('payment'::public.payment_kind, 3000), ('refund', 500), ('payment', 1000)) v(k, a)
where reference = 'ZZ-B2';
update public.payments set is_void = true, voided_at = now(), voided_by = auth.uid(), void_reason = 'test'
where amount = 1000 and booking_id = (select id from public.bookings where reference = 'ZZ-B2');

-- A6  admin_bookings joins guest, room and type; amount = rate × nights
do $$
declare r record;
begin
  select * into r from public.admin_bookings where reference = 'ZZ-B1';
  if r.guest_name <> 'ZZ Admin Guest' or r.guest_phone <> '+919000000001' or r.room_name <> 'ZZ Room A'
     or r.room_type_name <> 'ZZ Admin Type' or r.nights <> 2 or r.estimated_total <> 2000 or r.status <> 'pending' then
    raise exception 'FAIL A6: %', row_to_json(r);
  end if;
  if (select count(*) from public.admin_bookings where reference like 'ZZ-B%') <> 5 then
    raise exception 'FAIL A6: admin does not see all statuses';
  end if;
  raise notice 'PASS A6  admin_bookings shows every status with guest, room, type and amount';
end $$;

-- A7  Dashboard figures move by exactly the fixtures
do $$
declare b jsonb := current_setting('test.before')::jsonb; a jsonb := public.admin_dashboard();
  k text; expected jsonb := '{"arrivals_today":2,"arrivals_checked_in":1,"departures_today":2,"departures_checked_out":1,
    "in_house_guests":5,"in_house_rooms":2,"pending_requests":1,"cash_today":2500,"cash_today_count":2}';
begin
  if a->>'today' <> current_setting('test.today') then raise exception 'FAIL A7: today %', a->>'today'; end if;
  for k in select jsonb_object_keys(expected) loop
    if (a->>k)::numeric - (b->>k)::numeric <> (expected->>k)::numeric then
      raise exception 'FAIL A7: % moved by % (expected %)', k, (a->>k)::numeric - (b->>k)::numeric, expected->>k;
    end if;
  end loop;
  if coalesce((a->'status_counts'->>'cancelled')::int, 0) - coalesce((b->'status_counts'->>'cancelled')::int, 0) <> 1 then
    raise exception 'FAIL A7: status_counts %', a->'status_counts';
  end if;
  raise notice 'PASS A7  admin_dashboard(): arrivals, departures, in-house, pending, cash today, status counts';
end $$;

-- A8  admin_rooms shows who holds each room today
do $$
declare a record; b record;
begin
  select * into a from public.admin_rooms where name = 'ZZ Room A';
  select * into b from public.admin_rooms where name = 'ZZ Room B';
  if a.current_reference <> 'ZZ-B3' or a.current_status <> 'checked_in' then raise exception 'FAIL A8: room A %', row_to_json(a); end if;
  if b.current_reference <> 'ZZ-B2' or b.next_reference is not null then raise exception 'FAIL A8: room B %', row_to_json(b); end if;
  if a.today::text <> current_setting('test.today') then raise exception 'FAIL A8: today %', a.today; end if;
  raise notice 'PASS A8  admin_rooms shows the current guest per room (checked-in first)';
end $$;

-- A9  admin_guests counts bookings
do $$
declare r record;
begin
  select * into r from public.admin_guests where phone = '+919000000001';
  if r.booking_count <> 5 or r.open_booking_count <> 1 or r.last_check_in <> current_setting('test.today')::date + 5 then
    raise exception 'FAIL A9: %', row_to_json(r);
  end if;
  raise notice 'PASS A9  admin_guests shows booking counts and latest stay';
end $$;
reset role;

-- A10  The views run with the caller's rights (RLS applies)
do $$
begin
  if exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname in ('admin_bookings', 'admin_rooms', 'admin_guests')
      and not coalesce(c.reloptions @> array['security_invoker=true'], false)) then
    raise exception 'FAIL A10: an admin view is not security_invoker';
  end if;
  raise notice 'PASS A10 admin views are security_invoker';
end $$;

do $$ begin raise notice 'ALL ADMIN ACCESS TESTS PASSED'; end $$;
rollback;
