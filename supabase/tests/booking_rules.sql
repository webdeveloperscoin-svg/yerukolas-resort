-- =============================================================================
-- Yerukola’s Resort — booking rules & security tests (rooms + function hall)
--
-- Run AFTER the three migrations (seed optional). Paste into the Supabase SQL
-- editor, or: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/booking_rules.sql
--
-- Everything happens inside one transaction that is ROLLED BACK at the end,
-- so no test data is left behind. Rooms use their own test room type/room;
-- hall tests pick a future date range with no existing hall bookings.
-- A failing check stops with "FAIL ...".
-- Success ends with: ALL BOOKING RULE TESTS PASSED
-- =============================================================================

begin;

-- Fixture (rolled back): the owner's stay times, which bookings need (0014). Not a real resort value.
update public.settings set check_in_time = coalesce(check_in_time, time '14:00'), check_out_time = coalesce(check_out_time, time '11:00'),
  day_out_start_time = coalesce(day_out_start_time, time '10:00'), day_out_end_time = coalesce(day_out_end_time, time '17:00');

-- ---------------------------------------------------------------------------
-- Fixtures (as the database owner)
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('00000000-0000-4000-a000-000000000001', 'test-admin@example.invalid'),
  ('00000000-0000-4000-a000-000000000002', 'not-staff@example.invalid');
insert into public.staff (id, full_name, email)
values ('00000000-0000-4000-a000-000000000001', 'Test Admin', 'test-admin@example.invalid');

-- Room fixtures: a private test type with ONE room (room cap raised for the test only)
update public.settings set max_physical_rooms = (select count(*) from public.rooms) + 2;
insert into public.room_types (slug, name, base_price, max_guests, is_active, sort_order)
values ('zz-test-type', 'ZZ Test Type', 1000, 2, true, 999);
insert into public.rooms (room_type_id, name, sort_order)
select id, 'ZZ Test Room', 999 from public.room_types where slug = 'zz-test-type';

-- Hall fixtures: known pricing for the test (rolled back afterwards)
update public.settings set hall_buffer_minutes = 30, room_gst_rate = null, hall_gst_rate = null;
update public.function_halls set status = 'active', pricing_unit = 'per_hour', rate = 2000, capacity = 200, min_hours = null;

select set_config('test.d1', (public.resort_today() + 30)::text, true);
select set_config('test.room_id', (select r.id::text from public.rooms r where r.name = 'ZZ Test Room'), true);
select set_config('test.type_id', (select t.id::text from public.room_types t where t.slug = 'zz-test-type'), true);
select set_config('test.hall_id', (select h.id::text from public.function_halls h), true);
select set_config('test.admin', '00000000-0000-4000-a000-000000000001', true);
select set_config('test.fy', public.financial_year_for(public.resort_today()), true);
-- Hall test date: first day ≥ 200 days ahead with an empty hall from the day before to 13 days after
select set_config('test.hd', (
  select d::date::text
  from generate_series(public.resort_today() + 200, public.resort_today() + 330, interval '1 day') d
  where not exists (
          select 1 from public.hall_bookings hb
          where hb.status in ('pending', 'confirmed', 'in_progress')
            and hb.blocked_period && tsrange((d - interval '1 day')::timestamp, (d + interval '14 days')::timestamp))
    and not exists (
          select 1 from public.hall_blocks b
          where b.during && tsrange((d - interval '1 day')::timestamp, (d + interval '14 days')::timestamp))
  order by d limit 1), true);

-- =============================================================================
-- PUBLIC (anon) — website visitor
-- =============================================================================
set local role anon;

-- T1  Visitors can read room types and check room availability
do $$
declare n int; d1 date := current_setting('test.d1')::date;
begin
  select count(*) into n from public.room_types where slug = 'zz-test-type';
  if n <> 1 then raise exception 'FAIL T1: anon cannot read active room types'; end if;
  select available_rooms into n from public.get_availability(d1, d1 + 2, 1) where slug = 'zz-test-type';
  if n is distinct from 1 then raise exception 'FAIL T1: expected 1 free room, got %', n; end if;
  raise notice 'PASS T1  public can read room types and room availability';
end $$;

-- T2  Room requests only through create_booking → PENDING, price frozen
do $$
declare r jsonb; d1 date := current_setting('test.d1')::date;
begin
  r := public.create_booking('zz-test-type', d1, d1 + 2, 2, 'Test Guest One', '+91 98765 43210', 'one@example.com', 'Late arrival');
  if r->>'status' <> 'pending' or r->>'kind' <> 'room' then raise exception 'FAIL T2: %', r; end if;
  if (r->>'estimated_total')::numeric <> 2000 then raise exception 'FAIL T2: total %', r->>'estimated_total'; end if;
  perform set_config('test.ref1', r->>'reference', true);
  raise notice 'PASS T2  create_booking made pending room booking %', r->>'reference';
end $$;

-- T3  Visitors can never read or write private tables directly
do $$
declare tbl text; n int;
begin
  foreach tbl in array array['bookings', 'guests', 'payments', 'invoices', 'booking_charges', 'rooms',
                             'room_blocks', 'staff', 'hall_bookings', 'hall_blocks', 'invoice_counters'] loop
    begin
      execute format('select count(*) from public.%I', tbl) into n;
      raise exception 'FAIL T3: anon could read %', tbl;
    exception when insufficient_privilege then null;
    end;
  end loop;
  begin
    insert into public.bookings (reference, guest_id, room_type_id, room_id, check_in, check_out, guests, price_per_night)
    values ('HACK', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), current_date + 1, current_date + 2, 1, 0);
    raise exception 'FAIL T3: anon inserted a room booking directly';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.hall_bookings (reference, guest_id, hall_id, event_date, start_time, end_time, expected_attendees, pricing_unit)
    values ('HACK', gen_random_uuid(), gen_random_uuid(), current_date + 1, '10:00', '11:00', 1, 'per_hour');
    raise exception 'FAIL T3: anon inserted a hall booking directly';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.function_halls set rate = 1;
    raise exception 'FAIL T3: anon updated the hall';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.issue_invoice(gen_random_uuid());
    raise exception 'FAIL T3: anon could call issue_invoice';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.issue_hall_invoice(gen_random_uuid());
    raise exception 'FAIL T3: anon could call issue_hall_invoice';
  exception when insufficient_privilege then null;
  end;
  raise notice 'PASS T3  public cannot read/write private tables (rooms or hall) or call admin functions';
end $$;

-- T4  Double booking through the website is refused (only one test room)
do $$
declare d1 date := current_setting('test.d1')::date;
begin
  begin
    perform public.create_booking('zz-test-type', d1 + 1, d1 + 3, 1, 'Test Guest Two', '9876500002');
    raise exception 'FAIL T4: overlapping website booking was accepted';
  exception when raise_exception then
    if sqlerrm <> 'NO_AVAILABILITY' then raise; end if;
  end;
  raise notice 'PASS T4  overlapping room request rejected (NO_AVAILABILITY)';
end $$;

-- T5  Back-to-back stay: check-in on the day the previous guest checks out
do $$
declare r jsonb; d1 date := current_setting('test.d1')::date;
begin
  r := public.create_booking('zz-test-type', d1 + 2, d1 + 4, 1, 'Test Guest Three', '9876500003');
  perform set_config('test.ref3', r->>'reference', true);
  raise notice 'PASS T5  back-to-back room booking accepted (% → %)', r->>'check_in', r->>'check_out';
end $$;

-- T6  Validation: past dates, too many guests, bad phone
do $$
begin
  begin
    perform public.create_booking('zz-test-type', current_date - 1, current_date + 1, 1, 'Test Guest', '9876500004');
    raise exception 'FAIL T6: past check-in accepted';
  exception when raise_exception then if sqlerrm <> 'INVALID_DATES' then raise; end if;
  end;
  begin
    perform public.create_booking('zz-test-type', current_setting('test.d1')::date + 50, current_setting('test.d1')::date + 51, 3, 'Test Guest', '9876500004');
    raise exception 'FAIL T6: 3 guests accepted for a 2-guest room';
  exception when raise_exception then if sqlerrm <> 'TOO_MANY_GUESTS' then raise; end if;
  end;
  begin
    perform public.create_booking('zz-test-type', current_setting('test.d1')::date + 50, current_setting('test.d1')::date + 51, 1, 'Test Guest', '12345');
    raise exception 'FAIL T6: invalid phone accepted';
  exception when raise_exception then if sqlerrm <> 'INVALID_PHONE' then raise; end if;
  end;
  raise notice 'PASS T6  invalid dates, guest count and phone rejected';
end $$;

-- T7  Room booking lookup needs the matching phone number
do $$
declare r jsonb;
begin
  r := public.get_booking_summary(current_setting('test.ref1'), '9999999999');
  if r is not null then raise exception 'FAIL T7: summary returned with wrong phone'; end if;
  r := public.get_booking_summary(current_setting('test.ref1'), '98765 43210');
  if r->>'reference' is distinct from current_setting('test.ref1') or r->>'kind' <> 'room' then
    raise exception 'FAIL T7: summary not found with right phone';
  end if;
  if r ? 'guest_phone' then raise exception 'FAIL T7: summary leaks phone'; end if;
  raise notice 'PASS T7  room booking summary requires reference + phone';
end $$;

-- H1  Visitors can see the one hall and its (empty) day
do $$
declare n int; a jsonb; hd date := current_setting('test.hd')::date;
begin
  select count(*) into n from public.function_halls;
  if n <> 1 then raise exception 'FAIL H1: anon sees % halls', n; end if;
  a := public.get_hall_availability(hd);
  if (a->>'is_open')::boolean is not true or jsonb_array_length(a->'busy') <> 0 or (a->>'buffer_minutes')::int <> 30 then
    raise exception 'FAIL H1: unexpected availability %', a;
  end if;
  raise notice 'PASS H1  public sees exactly one hall; % is free; buffer 30 min', hd;
end $$;

-- H2  Hall requests only through create_hall_booking → PENDING, per-hour price
do $$
declare r jsonb; hd date := current_setting('test.hd')::date;
begin
  r := public.create_hall_booking(hd, '10:00', '14:00', 150, 'Hall Guest A', '9811100001', null, 'Birthday');
  if r->>'status' <> 'pending' or r->>'kind' <> 'hall' then raise exception 'FAIL H2: %', r; end if;
  if (r->>'hours')::numeric <> 4 or (r->>'estimated_charge')::numeric <> 8000 then
    raise exception 'FAIL H2: wrong charge %', r;
  end if;
  if r->>'reference' not like 'YH-%' then raise exception 'FAIL H2: reference %', r->>'reference'; end if;
  perform set_config('test.href1', r->>'reference', true);
  raise notice 'PASS H2  pending hall request % (4 h × ₹2000 = ₹8000)', r->>'reference';
end $$;

-- H3  30-minute buffer: 14:15 refused, 14:30 allowed
do $$
declare c jsonb; r jsonb; hd date := current_setting('test.hd')::date;
begin
  c := public.check_hall_availability(hd, '14:15', '17:00');
  if (c->>'available')::boolean or c->>'code' <> 'HALL_BOOKED' then raise exception 'FAIL H3: 14:15 should be refused %', c; end if;
  c := public.check_hall_availability(hd, '14:30', '18:00');
  if not (c->>'available')::boolean or (c->>'estimated_charge')::numeric <> 7000 then
    raise exception 'FAIL H3: 14:30 should be free %', c;
  end if;
  r := public.create_hall_booking(hd, '14:30', '18:00', 80, 'Hall Guest B', '9811100002');
  perform set_config('test.href2', r->>'reference', true);
  raise notice 'PASS H3  start inside the 30-min buffer refused; start at buffer end accepted';
end $$;

-- H4  Overlapping hall request refused
do $$
declare hd date := current_setting('test.hd')::date;
begin
  begin
    perform public.create_hall_booking(hd, '12:00', '13:00', 20, 'Hall Guest C', '9811100003');
    raise exception 'FAIL H4: overlapping hall request accepted';
  exception when raise_exception then if sqlerrm <> 'HALL_BOOKED' then raise; end if;
  end;
  raise notice 'PASS H4  overlapping hall request rejected (HALL_BOOKED)';
end $$;

-- H5  Past-midnight event blocks the next morning (plus buffer)
do $$
declare r jsonb; c jsonb; hd date := current_setting('test.hd')::date;
begin
  r := public.create_hall_booking(hd, '19:00', '01:00', 120, 'Hall Guest D', '9811100004', null, 'Reception');
  if (r->>'ends_next_day')::boolean is not true or (r->>'hours')::numeric <> 6 then raise exception 'FAIL H5: %', r; end if;
  perform set_config('test.href3', r->>'reference', true);
  c := public.check_hall_availability(hd + 1, '01:00', '03:00');
  if (c->>'available')::boolean then raise exception 'FAIL H5: 01:00 next day should be refused'; end if;
  c := public.check_hall_availability(hd + 1, '01:30', '03:00');
  if not (c->>'available')::boolean then raise exception 'FAIL H5: 01:30 next day should be free %', c; end if;
  raise notice 'PASS H5  19:00–01:00 event accepted; blocks next day until 01:30';
end $$;

-- H6  Hall validation
do $$
declare hd date := current_setting('test.hd')::date;
begin
  begin
    perform public.create_hall_booking(hd + 2, '10:00', '12:00', 500, 'Hall Guest', '9811100005');
    raise exception 'FAIL H6: 500 attendees accepted for capacity 200';
  exception when raise_exception then if sqlerrm <> 'TOO_MANY_ATTENDEES' then raise; end if;
  end;
  begin
    perform public.create_hall_booking(hd + 2, '10:00', '10:00', 10, 'Hall Guest', '9811100005');
    raise exception 'FAIL H6: zero-length event accepted';
  exception when raise_exception then if sqlerrm <> 'INVALID_TIMES' then raise; end if;
  end;
  begin
    perform public.create_hall_booking(current_date - 1, '10:00', '12:00', 10, 'Hall Guest', '9811100005');
    raise exception 'FAIL H6: past event accepted';
  exception when raise_exception then if sqlerrm <> 'IN_THE_PAST' then raise; end if;
  end;
  raise notice 'PASS H6  over-capacity, zero-length and past hall requests rejected';
end $$;

-- H7  Pending limit (3 per phone) is counted separately for hall and rooms
do $$
declare hd date := current_setting('test.hd')::date; r jsonb;
begin
  perform public.create_hall_booking(hd + 5, '10:00', '11:00', 10, 'Busy Booker', '9811100009');
  perform public.create_hall_booking(hd + 6, '10:00', '11:00', 10, 'Busy Booker', '9811100009');
  perform public.create_hall_booking(hd + 7, '10:00', '11:00', 10, 'Busy Booker', '9811100009');
  begin
    perform public.create_hall_booking(hd + 8, '10:00', '11:00', 10, 'Busy Booker', '9811100009');
    raise exception 'FAIL H7: 4th pending hall request accepted';
  exception when raise_exception then if sqlerrm <> 'TOO_MANY_PENDING' then raise; end if;
  end;
  r := public.create_booking('zz-test-type', current_setting('test.d1')::date + 60, current_setting('test.d1')::date + 61, 1, 'Busy Booker', '9811100009');
  if r->>'status' <> 'pending' then raise exception 'FAIL H7: room request blocked by hall limit'; end if;
  raise notice 'PASS H7  4th pending hall request refused; room requests counted separately';
end $$;

-- H8  Hall booking lookup needs reference + phone
do $$
declare r jsonb;
begin
  if public.get_booking_summary(current_setting('test.href1'), '9999999999') is not null then
    raise exception 'FAIL H8: hall summary returned with wrong phone';
  end if;
  r := public.get_booking_summary(current_setting('test.href1'), '9811100001');
  if r->>'kind' <> 'hall' or r->>'reference' <> current_setting('test.href1') then raise exception 'FAIL H8: %', r; end if;
  raise notice 'PASS H8  hall booking summary requires reference + phone';
end $$;

reset role;

-- =============================================================================
-- LOGGED IN BUT NOT STAFF — sees nothing private
-- =============================================================================
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-a000-000000000002', true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-a000-000000000002","role":"authenticated"}', true);

do $$
declare n int; tbl text;
begin
  foreach tbl in array array['bookings', 'guests', 'payments', 'invoices', 'hall_bookings', 'hall_blocks', 'rooms'] loop
    execute format('select count(*) from public.%I', tbl) into n;
    if n <> 0 then raise exception 'FAIL T8: non-staff sees % rows in %', n, tbl; end if;
  end loop;
  begin
    perform public.issue_invoice(gen_random_uuid());
    raise exception 'FAIL T8: non-staff could issue invoices';
  exception when insufficient_privilege then null;
  end;
  update public.function_halls set rate = 1;
  if (select rate from public.function_halls) = 1 then raise exception 'FAIL T8: non-staff changed the hall'; end if;
  raise notice 'PASS T8  signed-in non-staff user sees no private data and cannot edit the hall';
end $$;

reset role;

-- =============================================================================
-- ADMIN
-- =============================================================================
set local role authenticated;
select set_config('request.jwt.claim.sub', current_setting('test.admin'), true);
select set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', current_setting('test.admin')), true);

-- T9  The database refuses overlapping room bookings (exclusion constraint)
do $$
declare d1 date := current_setting('test.d1')::date; v_guest uuid;
begin
  select guest_id into v_guest from public.bookings where reference = current_setting('test.ref1');
  begin
    insert into public.bookings (reference, guest_id, room_type_id, room_id, check_in, check_out, guests, price_per_night, source)
    values ('ZZ-OVERLAP', v_guest, current_setting('test.type_id')::uuid, current_setting('test.room_id')::uuid, d1 + 1, d1 + 2, 1, 1000, 'phone');
    raise exception 'FAIL T9: overlapping booking inserted directly';
  exception when exclusion_violation then null;
  end;
  insert into public.bookings (reference, guest_id, room_type_id, room_id, check_in, check_out, guests, price_per_night, source)
  values ('ZZ-BEFORE', v_guest, current_setting('test.type_id')::uuid, current_setting('test.room_id')::uuid, d1 - 1, d1, 1, 1000, 'walk_in');
  raise notice 'PASS T9  room exclusion constraint blocks overlap; back-to-back allowed on both sides';
end $$;

-- T10 Cancelling frees the room; price changes never alter existing bookings
do $$
declare d1 date := current_setting('test.d1')::date; v_price numeric;
begin
  update public.bookings set status = 'cancelled', cancellation_reason = 'test' where reference = current_setting('test.ref1');
  update public.room_types set base_price = 5000 where slug = 'zz-test-type';
  select price_per_night into v_price from public.bookings where reference = current_setting('test.ref3');
  if v_price <> 1000 then raise exception 'FAIL T10: old booking price changed to %', v_price; end if;
  insert into public.bookings (reference, guest_id, room_type_id, room_id, check_in, check_out, guests, price_per_night, source)
  select 'ZZ-REUSE', guest_id, room_type_id, room_id, d1, d1 + 2, 1, 5000, 'phone'
  from public.bookings where reference = current_setting('test.ref1');
  raise notice 'PASS T10 cancelled booking frees the room; price snapshot kept at 1000';
end $$;

-- T11 Room workflow: confirm → actual check-in, stamped with the admin; planned dates untouched
do $$
declare b public.bookings; d1 date := current_setting('test.d1')::date;
begin
  update public.bookings set status = 'confirmed' where reference = current_setting('test.ref3');
  update public.bookings set status = 'checked_in' where reference = current_setting('test.ref3');
  select * into b from public.bookings where reference = current_setting('test.ref3');
  if b.actual_check_in_at is null or b.checked_in_by <> current_setting('test.admin')::uuid then
    raise exception 'FAIL T11: check-in not stamped';
  end if;
  if b.check_in <> d1 + 2 or b.check_out <> d1 + 4 then raise exception 'FAIL T11: planned dates changed'; end if;
  begin
    update public.bookings set status = 'pending' where reference = current_setting('test.ref3');
    raise exception 'FAIL T11: checked_in → pending was allowed';
  exception when raise_exception then if sqlerrm <> 'INVALID_STATUS_CHANGE' then raise; end if;
  end;
  raise notice 'PASS T11 actual check-in stamped with time and admin; planned dates unchanged';
end $$;

-- T12 Room billing + invoice YR/2026-27/0001 style
do $$
declare v_id uuid; inv1 public.invoices; inv2 public.invoices; tot record;
begin
  select id into v_id from public.bookings where reference = current_setting('test.ref3');
  begin
    perform public.issue_invoice(v_id);
    raise exception 'FAIL T12: invoice issued without a room GST rate';
  exception when raise_exception then if sqlerrm <> 'GST_RATE_NOT_SET' then raise; end if;
  end;
  update public.settings set room_gst_rate = 12;   -- test value only

  insert into public.booking_charges (booking_id, description, quantity, unit_price) values (v_id, 'Dinner', 2, 250);
  insert into public.booking_charges (booking_id, kind, description, unit_price) values (v_id, 'discount', 'Returning guest', 100);
  insert into public.payments (booking_id, amount, received_by) values (v_id, 1000, current_setting('test.admin')::uuid);

  select * into tot from public.booking_totals(v_id);
  -- 2 × 1000 + 500 − 100 = 2400; GST 12% = 288; total 2688; paid 1000
  if tot.base_total <> 2000 or tot.taxable_amount <> 2400 or tot.gst_amount <> 288
     or tot.cgst_amount <> 144 or tot.total <> 2688 or tot.balance_due <> 1688 then
    raise exception 'FAIL T12: totals wrong %', row_to_json(tot);
  end if;

  inv1 := public.issue_invoice(v_id);
  if inv1.invoice_number !~ '^YR/[0-9]{4}-[0-9]{2}/[0-9]{4,}$' or inv1.subject <> 'room' then
    raise exception 'FAIL T12: bad invoice %', inv1.invoice_number;
  end if;
  if inv1.financial_year <> current_setting('test.fy') then raise exception 'FAIL T12: wrong FY'; end if;
  if inv1.unit_label <> 'night' or inv1.quantity <> 2 then raise exception 'FAIL T12: wrong quantity'; end if;
  begin
    update public.invoices set total = 1 where id = inv1.id;
    raise exception 'FAIL T12: issued invoice was edited';
  exception
    when insufficient_privilege then null;
    when raise_exception then if sqlerrm <> 'INVOICE_IMMUTABLE' then raise; end if;
  end;
  perform public.void_invoice(inv1.id, 'test reissue');
  inv2 := public.issue_invoice(v_id);
  if inv2.sequence_number <> inv1.sequence_number + 1 then
    raise exception 'FAIL T12: numbers not sequential (% then %)', inv1.invoice_number, inv2.invoice_number;
  end if;
  perform set_config('test.room_seq', inv2.sequence_number::text, true);
  begin
    update public.payments set amount = 1 where booking_id = v_id;
    raise exception 'FAIL T12: payment was edited';
  exception when raise_exception then if sqlerrm <> 'PAYMENT_IMMUTABLE' then raise; end if;
  end;
  update public.bookings set status = 'checked_out' where id = v_id;
  if (select checked_out_by from public.bookings where id = v_id) <> current_setting('test.admin')::uuid then
    raise exception 'FAIL T12: check-out not stamped';
  end if;
  raise notice 'PASS T12 room totals with GST correct; invoices % then %; payments immutable', inv1.invoice_number, inv2.invoice_number;
end $$;

-- T13 Room blocks stop bookings, and cannot be placed over bookings
do $$
declare d1 date := current_setting('test.d1')::date; n int;
begin
  insert into public.room_blocks (room_id, start_date, end_date, reason)
  values (current_setting('test.room_id')::uuid, d1 + 20, d1 + 22, 'test maintenance');
  select available_rooms into n from public.get_availability(d1 + 21, d1 + 23, 1) where slug = 'zz-test-type';
  if n <> 0 then raise exception 'FAIL T13: blocked room shown as free'; end if;
  begin
    insert into public.bookings (reference, guest_id, room_type_id, room_id, check_in, check_out, guests, price_per_night, source)
    select 'ZZ-BLOCKED', guest_id, room_type_id, room_id, d1 + 21, d1 + 23, 1, 1000, 'phone'
    from public.bookings where reference = current_setting('test.ref1');
    raise exception 'FAIL T13: booking accepted on a blocked room';
  exception when raise_exception then if sqlerrm <> 'ROOM_BLOCKED' then raise; end if;
  end;
  begin
    insert into public.room_blocks (room_id, start_date, end_date) values (current_setting('test.room_id')::uuid, d1, d1 + 1);
    raise exception 'FAIL T13: block placed over an active booking';
  exception when raise_exception then if sqlerrm <> 'BOOKING_CONFLICT' then raise; end if;
  end;
  raise notice 'PASS T13 room blocks respected by availability and bookings';
end $$;

-- H9  The database refuses overlapping hall bookings (exclusion constraint incl. buffer)
do $$
declare hd date := current_setting('test.hd')::date; v_guest uuid;
begin
  select guest_id into v_guest from public.hall_bookings where reference = current_setting('test.href1');
  begin
    insert into public.hall_bookings (reference, guest_id, hall_id, event_date, start_time, end_time, buffer_minutes, expected_attendees, pricing_unit, rate, source)
    values ('ZZ-H-OVERLAP', v_guest, current_setting('test.hall_id')::uuid, hd, '13:00', '15:00', 30, 10, 'per_hour', 2000, 'phone');
    raise exception 'FAIL H9: overlapping hall booking inserted directly';
  exception when raise_exception then if sqlerrm <> 'HALL_BOOKED' then raise; end if;
  end;
  begin
    insert into public.hall_bookings (reference, guest_id, hall_id, event_date, start_time, end_time, buffer_minutes, expected_attendees, pricing_unit, rate, source)
    values ('ZZ-H-GAP', v_guest, current_setting('test.hall_id')::uuid, hd, '18:15', '18:45', 0, 10, 'per_hour', 2000, 'phone');
    raise exception 'FAIL H9: booking inside the 30-min cleaning gap inserted directly';
  exception when raise_exception then if sqlerrm <> 'HALL_BOOKED' then raise; end if;
  end;
  -- exactly at the end of the previous buffer (18:30) and ending as the next event starts (19:00): allowed
  insert into public.hall_bookings (reference, guest_id, hall_id, event_date, start_time, end_time, buffer_minutes, expected_attendees, pricing_unit, rate, source)
  values ('ZZ-H-FIT', v_guest, current_setting('test.hall_id')::uuid, hd, '18:30', '19:00', 0, 10, 'per_hour', 2000, 'phone');
  raise notice 'PASS H9  hall exclusion constraint blocks overlap and buffer intrusion; exact fit allowed';
end $$;

-- H10 Hall workflow: must be confirmed before it starts; start/end stamped with the admin
do $$
declare hb public.hall_bookings;
begin
  begin
    update public.hall_bookings set status = 'in_progress' where reference = current_setting('test.href1');
    raise exception 'FAIL H10: pending event started without confirmation';
  exception when raise_exception then if sqlerrm <> 'INVALID_STATUS_CHANGE' then raise; end if;
  end;
  update public.hall_bookings set status = 'confirmed'   where reference = current_setting('test.href1');
  update public.hall_bookings set status = 'in_progress' where reference = current_setting('test.href1');
  update public.hall_bookings set status = 'completed'   where reference = current_setting('test.href1');
  select * into hb from public.hall_bookings where reference = current_setting('test.href1');
  if hb.confirmed_by <> current_setting('test.admin')::uuid or hb.started_by <> current_setting('test.admin')::uuid
     or hb.ended_by <> current_setting('test.admin')::uuid or hb.actual_start_at is null or hb.actual_end_at is null then
    raise exception 'FAIL H10: stamps missing';
  end if;
  if hb.start_time <> '10:00' or hb.end_time <> '14:00' then raise exception 'FAIL H10: planned times changed'; end if;
  raise notice 'PASS H10 hall: pending cannot start; confirm → start → complete stamped with admin';
end $$;

-- H11 Pricing: per-event and agreed amount; old bookings keep their per-hour snapshot
do $$
declare hd date := current_setting('test.hd')::date; r jsonb; v_id uuid; tot record;
begin
  update public.function_halls set pricing_unit = 'per_event', rate = 15000;
  if (select pricing_unit from public.hall_bookings where reference = current_setting('test.href1')) <> 'per_hour'
     or (select rate from public.hall_bookings where reference = current_setting('test.href1')) <> 2000 then
    raise exception 'FAIL H11: existing booking pricing changed';
  end if;
  r := public.create_hall_booking(hd + 3, '10:00', '12:00', 50, 'Hall Guest E', '9811100006');
  if r->>'pricing_unit' <> 'per_event' or (r->>'estimated_charge')::numeric <> 15000 then raise exception 'FAIL H11: %', r; end if;
  select id into v_id from public.hall_bookings where reference = r->>'reference';
  select * into tot from public.hall_booking_totals(v_id);
  if tot.base_total <> 15000 then raise exception 'FAIL H11: per-event base %', tot.base_total; end if;
  update public.hall_bookings set agreed_amount = 12000 where id = v_id;
  select * into tot from public.hall_booking_totals(v_id);
  if tot.base_total <> 12000 then raise exception 'FAIL H11: agreed amount ignored'; end if;
  update public.function_halls set pricing_unit = 'per_hour', rate = 2000;
  raise notice 'PASS H11 per-event ₹15000 and agreed ₹12000 applied; old per-hour snapshot kept';
end $$;

-- H12 Changing the buffer setting affects new bookings only
do $$
declare hd date := current_setting('test.hd')::date; c jsonb; r jsonb;
begin
  update public.settings set hall_buffer_minutes = 60;
  if (select buffer_minutes from public.hall_bookings where reference = current_setting('test.href2')) <> 30
     or upper((select blocked_period from public.hall_bookings where reference = current_setting('test.href2'))) <> hd + time '18:30' then
    raise exception 'FAIL H12: existing booking buffer changed';
  end if;
  r := public.create_hall_booking(hd + 4, '10:00', '11:00', 20, 'Hall Guest F', '9811100007');
  if (select buffer_minutes from public.hall_bookings where reference = r->>'reference') <> 60 then
    raise exception 'FAIL H12: new booking did not take the 60-min buffer';
  end if;
  c := public.check_hall_availability(hd + 4, '11:30', '12:00');
  if (c->>'available')::boolean then raise exception 'FAIL H12: 11:30 should be inside the new 60-min gap'; end if;
  c := public.check_hall_availability(hd + 4, '12:00', '13:00');
  if not (c->>'available')::boolean then raise exception 'FAIL H12: 12:00 should be free'; end if;
  update public.settings set hall_buffer_minutes = 30;
  raise notice 'PASS H12 buffer change (30 → 60) applies to new bookings only';
end $$;

-- H13 Hall blocks
do $$
declare hd date := current_setting('test.hd')::date; c jsonb; a jsonb; v_guest uuid;
begin
  insert into public.hall_blocks (hall_id, starts_at, ends_at, reason)
  values (current_setting('test.hall_id')::uuid, hd + 10 + time '09:00', hd + 10 + time '17:00', 'test maintenance');
  c := public.check_hall_availability(hd + 10, '10:00', '11:00');
  if c->>'code' is distinct from 'HALL_BLOCKED' then raise exception 'FAIL H13: block not detected %', c; end if;
  a := public.get_hall_availability(hd + 10);
  if not exists (select 1 from jsonb_array_elements(a->'busy') e where e->>'kind' = 'closed') then
    raise exception 'FAIL H13: block missing from day view';
  end if;
  select guest_id into v_guest from public.hall_bookings where reference = current_setting('test.href1');
  begin
    insert into public.hall_bookings (reference, guest_id, hall_id, event_date, start_time, end_time, expected_attendees, pricing_unit, source)
    values ('ZZ-H-BLOCKED', v_guest, current_setting('test.hall_id')::uuid, hd + 10, '12:00', '13:00', 10, 'per_hour', 'phone');
    raise exception 'FAIL H13: hall booking accepted during a block';
  exception when raise_exception then if sqlerrm <> 'HALL_BLOCKED' then raise; end if;
  end;
  begin
    insert into public.hall_blocks (hall_id, starts_at, ends_at)
    values (current_setting('test.hall_id')::uuid, hd + time '15:00', hd + time '16:00');
    raise exception 'FAIL H13: block placed over a hall booking';
  exception when raise_exception then if sqlerrm <> 'BOOKING_CONFLICT' then raise; end if;
  end;
  raise notice 'PASS H13 hall blocks respected by availability and bookings';
end $$;

-- X1 Rooms and hall are independent; the hall is never a room
do $$
declare hd date := current_setting('test.hd')::date; n int; c jsonb;
begin
  if exists (select 1 from public.get_availability(hd, hd + 1, 1) where slug = 'function-hall') then
    raise exception 'FAIL X1: hall appears in room availability';
  end if;
  select available_rooms into n from public.get_availability(hd, hd + 1, 1) where slug = 'zz-test-type';
  if n <> 1 then raise exception 'FAIL X1: hall bookings affected room availability'; end if;
  insert into public.bookings (reference, guest_id, room_type_id, room_id, check_in, check_out, guests, price_per_night, source)
  select 'ZZ-HALLDAY', guest_id, current_setting('test.type_id')::uuid, current_setting('test.room_id')::uuid, hd + 2, hd + 3, 1, 1000, 'phone'
  from public.bookings where reference = current_setting('test.ref1');
  c := public.check_hall_availability(hd + 2, '10:00', '12:00');
  if not (c->>'available')::boolean then raise exception 'FAIL X1: room booking affected hall availability'; end if;
  if exists (select 1 from public.rooms r join public.function_halls h on h.id = r.id) then
    raise exception 'FAIL X1: hall id found among rooms';
  end if;
  raise notice 'PASS X1 room and hall availability are independent; hall never listed as a room';
end $$;

-- X2 Hall billing shares the invoice sequence with rooms
do $$
declare v_id uuid; v_none uuid; inv public.invoices; tot record; hd date := current_setting('test.hd')::date;
begin
  select id into v_id from public.hall_bookings where reference = current_setting('test.href1');
  begin
    perform public.issue_hall_invoice(v_id);
    raise exception 'FAIL X2: hall invoice issued without hall GST rate';
  exception when raise_exception then if sqlerrm <> 'GST_RATE_NOT_SET' then raise; end if;
  end;
  update public.settings set hall_gst_rate = 18;   -- test value only
  insert into public.booking_charges (hall_booking_id, description, quantity, unit_price) values (v_id, 'Sound system', 1, 1000);
  insert into public.payments (hall_booking_id, amount, received_by) values (v_id, 5000, current_setting('test.admin')::uuid);
  select * into tot from public.hall_booking_totals(v_id);
  -- 4 h × 2000 = 8000 + 1000 = 9000; GST 18% = 1620; total 10620; paid 5000
  if tot.base_total <> 8000 or tot.gst_amount <> 1620 or tot.total <> 10620 or tot.balance_due <> 5620 then
    raise exception 'FAIL X2: hall totals wrong %', row_to_json(tot);
  end if;
  inv := public.issue_hall_invoice(v_id);
  if inv.subject <> 'hall' or inv.sequence_number <> current_setting('test.room_seq')::int + 1
     or inv.unit_label <> 'hour' or inv.quantity <> 4 or inv.gst_rate <> 18 then
    raise exception 'FAIL X2: hall invoice % (seq %, expected %)', inv.invoice_number, inv.sequence_number, current_setting('test.room_seq')::int + 1;
  end if;
  begin
    update public.hall_bookings set status = 'in_progress' where id = v_id;
    raise exception 'FAIL X2: invoiced event was reopened';
  exception when raise_exception then if sqlerrm <> 'BOOKING_INVOICED' then raise; end if;
  end;
  begin
    insert into public.payments (booking_id, hall_booking_id, amount, received_by)
    select b.id, v_id, 1, current_setting('test.admin')::uuid from public.bookings b limit 1;
    raise exception 'FAIL X2: payment linked to both a room and the hall';
  exception when check_violation then null;
  end;
  -- no rate and no agreed amount → cannot invoice
  update public.function_halls set rate = null;
  insert into public.hall_bookings (reference, guest_id, hall_id, event_date, start_time, end_time, expected_attendees, pricing_unit, rate, status, source)
  select 'ZZ-H-NORATE', guest_id, hall_id, hd + 12, '10:00', '12:00', 10, 'per_hour', null, 'confirmed', 'phone'
  from public.hall_bookings where id = v_id
  returning id into v_none;
  update public.hall_bookings set status = 'in_progress' where id = v_none;
  begin
    perform public.issue_hall_invoice(v_none);
    raise exception 'FAIL X2: invoiced a hall booking with no charge';
  exception when raise_exception then if sqlerrm <> 'HALL_CHARGE_NOT_SET' then raise; end if;
  end;
  raise notice 'PASS X2 hall invoice % follows room invoice in one sequence; GST 18%% on hall', inv.invoice_number;
end $$;

-- X3 Never more than max_physical_rooms rooms
do $$
begin
  update public.settings set max_physical_rooms = (select count(*) from public.rooms);
  begin
    insert into public.rooms (room_type_id, name) values (current_setting('test.type_id')::uuid, 'ZZ Extra Room');
    raise exception 'FAIL X3: room added beyond max_physical_rooms';
  exception when raise_exception then if sqlerrm <> 'ROOM_LIMIT_REACHED' then raise; end if;
  end;
  raise notice 'PASS X3 room limit enforced (max_physical_rooms)';
end $$;

-- X4a Admin cannot create or delete the hall
do $$
begin
  begin
    insert into public.function_halls (slug, name, singleton) values ('second-hall', 'Second Hall', true);
    raise exception 'FAIL X4: admin created a second hall';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.function_halls;
    raise exception 'FAIL X4: admin deleted the hall';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;

-- X4b Not even the database owner can add a second hall
do $$
begin
  begin
    insert into public.function_halls (slug, name) values ('second-hall', 'Second Hall');
    raise exception 'FAIL X4: second hall created';
  exception when unique_violation then null;
  end;
  if (select count(*) from public.function_halls) <> 1 then raise exception 'FAIL X4: hall count is not 1'; end if;
  raise notice 'PASS X4 exactly one function hall: a second cannot be created, and admin cannot delete it';
end $$;

-- T14 Both double-booking rules are real database constraints
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'bookings_no_overlap' and contype = 'x') then
    raise exception 'FAIL T14: room exclusion constraint missing';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'hall_bookings_section_guard') then
    raise exception 'FAIL T14: hall exclusion constraint missing';
  end if;
  raise notice 'PASS T14 bookings_no_overlap constraint and hall_bookings_section_guard trigger present';
end $$;

do $$ begin raise notice 'ALL BOOKING RULE TESTS PASSED'; end $$;

rollback;
