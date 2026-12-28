-- =============================================================================
-- Yerukola’s Resort — operations, Function Hall admin, guests & analytics (0012)
--
-- Run AFTER migrations 0001–0012. Paste into the Supabase SQL editor, or:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/operations.sql
--
-- One transaction, ROLLED BACK at the end — no test data is left behind
-- (the invoice counter rolls back too). A failing check stops with "FAIL ...".
-- Success ends with: ALL OPERATIONS TESTS PASSED
-- =============================================================================

begin;

-- Fixture (rolled back): the owner's stay times, which bookings need (0014). Not a real resort value.
update public.settings set check_in_time = coalesce(check_in_time, time '14:00'), check_out_time = coalesce(check_out_time, time '11:00'),
  day_out_start_time = coalesce(day_out_start_time, time '10:00'), day_out_end_time = coalesce(day_out_end_time, time '17:00');

insert into auth.users (id, email) values
  ('00000000-0000-4000-a200-000000000001', 'op-admin@example.invalid'),
  ('00000000-0000-4000-a200-000000000002', 'op-visitor@example.invalid');
insert into public.staff (id, full_name, email, is_active) values
  ('00000000-0000-4000-a200-000000000001', 'Ops Admin', 'op-admin@example.invalid', true);
-- test-only GST rates (rolled back) so bills can be computed
update public.settings set gst_enabled = true, room_gst_rate = 12, hall_gst_rate = 18, prices_include_gst = false, hall_buffer_minutes = 30;
update public.function_halls set status = 'active', capacity = 200, pricing_unit = 'per_hour', rate = 2000, min_hours = 2;

create function pg_temp.login(p_user text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p_user, true),
         set_config('request.jwt.claims', format('{"sub":"%s","role":"authenticated"}', p_user), true);
$$;
create function pg_temp.logout() returns void language sql as $$
  select set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '{"role":"anon"}', true);
$$;
create function pg_temp.expect(p_sql text, p_code text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'FAIL expected % from: %', p_code, p_sql;
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
  if sqlerrm not like p_code then raise exception 'FAIL expected %, got % — %', p_code, sqlerrm, p_sql; end if;
end $$;

-- A hall event that is happening today (inserted by the owner — staff can’t create past times)
do $$
declare t date := public.resort_today(); g uuid;
begin
  insert into public.guests (full_name, phone) values ('Hall Today Guest', '+919000000881') returning id into g;
  insert into public.hall_bookings (reference, guest_id, hall_id, event_date, start_time, end_time, buffer_minutes, expected_attendees,
                                    event_type, pricing_unit, rate, agreed_amount, status, source)
  select 'YH-ZZTODAY', g, h.id, t, '00:05', '00:35', 0, 50, 'Meeting', 'per_hour', 2000, 10000, 'confirmed', 'phone'
  from public.function_halls h;
  perform set_config('test.hall_today', (select id::text from public.hall_bookings where reference = 'YH-ZZTODAY'), true);
  perform set_config('test.today', t::text, true);
  perform set_config('test.fy', public.financial_year_for(t), true);
  perform set_config('test.next_seq', (coalesce((select last_number from public.invoice_counters where financial_year = public.financial_year_for(t)), 0) + 1)::text, true);
end $$;

-- =============================================================================
-- O1  Visitors and non-staff can’t use any of it
-- =============================================================================
select pg_temp.logout();
set local role anon;
do $$
begin
  perform pg_temp.expect('select public.admin_kpis()', 'permission denied for function admin_kpis');
  perform pg_temp.expect('select public.admin_analytics(current_date, current_date)', 'permission denied for function admin_analytics');
  perform pg_temp.expect($q$select public.admin_create_guest('X Y', '9876543210')$q$, 'permission denied for function admin_create_guest');
  perform pg_temp.expect('select 1 from public.activity_log', 'permission denied for table activity_log');
  perform pg_temp.expect('select 1 from public.admin_payments', 'permission denied for view admin_payments');
  perform pg_temp.expect('select 1 from public.admin_guests', 'permission denied for view admin_guests');
  perform pg_temp.expect('select 1 from public.admin_activity', 'permission denied for view admin_activity');
  perform pg_temp.expect('select 1 from public.admin_hall_bookings', 'permission denied for view admin_hall_bookings');
  perform pg_temp.expect('select public.log_activity(''x'', ''guest'', null, null)', 'permission denied for function log_activity');
  raise notice 'PASS O1a anon: no analytics, guests, payments, activity or staff functions';
end $$;
reset role;
select pg_temp.login('00000000-0000-4000-a200-000000000002');
set local role authenticated;
do $$
begin
  perform pg_temp.expect('select public.admin_kpis()', 'NOT_AUTHORIZED');
  perform pg_temp.expect('select public.admin_analytics(current_date, current_date)', 'NOT_AUTHORIZED');
  perform pg_temp.expect(format('select public.admin_create_booking(%L, null, current_date, current_date + 1, 1, ''A B'', ''9876543210'')',
                                (select gen_random_uuid())), 'NOT_AUTHORIZED');
  perform pg_temp.expect(format('select public.admin_guest_detail(%L)', gen_random_uuid()), 'NOT_AUTHORIZED');
  perform pg_temp.expect(format('select public.admin_start_hall_event(%L)', current_setting('test.hall_today')), 'NOT_AUTHORIZED');
  perform pg_temp.expect(format('select public.admin_delete_guest(%L)', gen_random_uuid()), 'NOT_AUTHORIZED');
  if exists (select 1 from public.activity_log) or exists (select 1 from public.admin_payments) or exists (select 1 from public.admin_guests) then
    raise exception 'FAIL O1b non-staff can see admin rows';
  end if;
  perform pg_temp.expect('insert into public.activity_log (action, entity) values (''x'', ''guest'')', 'permission denied for table activity_log');
  raise notice 'PASS O1b signed-in non-staff: NOT_AUTHORIZED, no rows';
end $$;
reset role;

-- =============================================================================
-- O2  Walk-in / phone room bookings use the same availability rules
-- =============================================================================
select pg_temp.login('00000000-0000-4000-a200-000000000001');
set local role authenticated;
-- Fixture (rolled back at the end): two family rooms, so the family-room cases below can run.
-- Room 6 and 7 are not in a fresh seed (5 rooms), so they are created here, after raising the limit.
update public.settings set max_physical_rooms = max_physical_rooms + 2;
update public.rooms set status = 'active' where name in ('Room 6', 'Room 7');
insert into public.rooms (room_type_id, name, sort_order)
select t.id, v.name, v.so from public.room_types t, (values ('Room 6', 6), ('Room 7', 7)) v(name, so)
 where t.slug = 'family-room' and not exists (select 1 from public.rooms r where r.name = v.name);

do $$
declare t date := current_setting('test.today')::date; gc uuid := (select id from public.room_types where slug = 'garden-cottage');
        fam uuid := (select id from public.room_types where slug = 'family-room');
        r1 uuid := (select id from public.rooms where name = 'Room 1'); r6 uuid := (select id from public.rooms where name = 'Room 6');
        res jsonb; res2 jsonb; b public.bookings; n int;
begin
  res := public.admin_create_booking(gc, null, t, t + 2, 2, 'Walk In Guest', '98765 43210', 'Walk@Example.com', 'Ground floor', 'Paid deposit at desk', 'walk_in', true);
  select * into b from public.bookings where id = (res->>'id')::uuid;
  if b.status <> 'confirmed' or b.source <> 'walk_in' or b.price_per_night <> 2500 or b.internal_notes <> 'Paid deposit at desk'
     or b.special_request <> 'Ground floor' or (res->>'nights')::int <> 2 or (res->>'estimated_total')::numeric <> 5000 then
    raise exception 'FAIL O2 walk-in booking %', res;
  end if;
  if (select phone from public.guests where id = b.guest_id) <> '+919876543210' then raise exception 'FAIL O2 phone not normalised'; end if;
  if b.room_id <> r1 then raise exception 'FAIL O2 expected first free room (Room 1)'; end if;
  perform set_config('test.walkin', b.id::text, true);
  perform set_config('test.walkin_guest', b.guest_id::text, true);

  -- chosen room, phone booking, pending
  res2 := public.admin_create_booking(fam, r6, t + 3, t + 4, 4, 'Phone Guest', '9876500001', null, null, null, 'phone', false);
  if res2->>'status' <> 'pending' or res2->>'source' <> 'phone' or res2->>'room_name' <> 'Room 6' then raise exception 'FAIL O2 phone booking %', res2; end if;
  perform set_config('test.phone_booking', res2->>'id', true);

  -- the same rules as online
  perform pg_temp.expect(format('select public.admin_create_booking(%L, %L, %L, %L, 2, ''X Guest'', ''9876500002'')', gc, r1, t, t + 1), 'ROOM_TAKEN');
  perform pg_temp.expect(format('select public.admin_create_booking(%L, %L, %L, %L, 2, ''X Guest'', ''9876500002'')', gc, r6, t + 5, t + 6), 'WRONG_ROOM_TYPE');
  perform pg_temp.expect(format('select public.admin_create_booking(%L, null, %L, %L, 2, ''X Guest'', ''9876500002'')', gc, t - 1, t + 1), 'INVALID_DATES');
  perform pg_temp.expect(format('select public.admin_create_booking(%L, null, %L, %L, 2, ''X Guest'', ''9876500002'')', gc, t + 2, t + 2), 'INVALID_DATES');
  perform pg_temp.expect(format('select public.admin_create_booking(%L, null, %L, %L, 3, ''X Guest'', ''9876500002'')', gc, t + 1, t + 2), 'TOO_MANY_GUESTS');
  perform pg_temp.expect(format('select public.admin_create_booking(%L, null, %L, %L, 2, ''X Guest'', ''9876500002'', null, null, null, ''website'')', gc, t + 1, t + 2), 'INVALID_SOURCE');
  perform pg_temp.expect(format('select public.admin_create_booking(%L, null, %L, %L, 2, ''X Guest'', ''12345'')', gc, t + 1, t + 2), 'INVALID_PHONE');
  -- fill the remaining Garden Cottages for tonight, then the type is full
  perform public.admin_create_booking(gc, null, t, t + 1, 1, 'Fill Two', '9876500003');
  perform public.admin_create_booking(gc, null, t, t + 1, 1, 'Fill Three', '9876500004');
  perform pg_temp.expect(format('select public.admin_create_booking(%L, null, %L, %L, 1, ''X Guest'', ''9876500005'')', gc, t, t + 1), 'NO_AVAILABILITY');
  -- staff aren’t bound by the online 30-night limit, but by 365
  res := public.admin_create_booking(fam, null, t + 40, t + 80, 2, 'Long Stay', '9876500006');
  if (res->>'nights')::int <> 40 then raise exception 'FAIL O2 long stay'; end if;
  perform pg_temp.expect(format('select public.admin_create_booking(%L, null, %L, %L, 2, ''X Guest'', ''9876500002'')', fam, t + 1, t + 400), 'STAY_TOO_LONG');
  -- maintenance block respected
  insert into public.room_blocks (room_id, start_date, end_date, reason) values (r6, t + 100, t + 103, 'Painting');
  perform pg_temp.expect(format('select public.admin_create_booking(%L, %L, %L, %L, 2, ''X Guest'', ''9876500002'')', fam, r6, t + 101, t + 102), 'ROOM_BLOCKED');
  raise notice 'PASS O2 walk-in/phone bookings: frozen price, auto/explicit room, same overlap & block rules, no double booking';

  -- availability list for the form: all 7 rooms, booked ones flagged
  select count(*) into n from public.admin_room_availability(t, t + 1, 2) where room_name like 'Room _';
  if n <> 7 then raise exception 'FAIL O3 expected 7 rooms, got %', n; end if;
  if (select available from public.admin_room_availability(t, t + 1, 2) where room_name = 'Room 1')
     or not (select available from public.admin_room_availability(t, t + 1, 2) where room_name = 'Room 4')
     or (select availability from public.admin_room_availability(t, t + 1, 4) where room_name = 'Room 4') <> 'too_small' then
    raise exception 'FAIL O3 availability flags';
  end if;
  raise notice 'PASS O3 admin_room_availability lists the 7 rooms with their availability';

  -- no-show only after the arrival day
  perform pg_temp.expect(format('select public.admin_mark_no_show(%L)', b.id), 'EVENT_NOT_YET');
  perform pg_temp.expect(format('select public.admin_mark_no_show(%L)', res2->>'id'), 'INVALID_STATUS_CHANGE');

  -- audit trail
  if not exists (select 1 from public.activity_log a where a.entity_id = b.id and a.action = 'booking_created'
                 and a.actor = '00000000-0000-4000-a200-000000000001') then
    raise exception 'FAIL O4 booking creation not logged with the admin';
  end if;
  perform public.admin_confirm_booking((res2->>'id')::uuid, null);
  if not exists (select 1 from public.activity_log a where a.entity_id = (res2->>'id')::uuid and a.action = 'booking_confirmed'
                 and a.details->>'from' = 'pending') then
    raise exception 'FAIL O4 confirmation not logged';
  end if;
  perform public.admin_assign_room((res2->>'id')::uuid, (select id from public.rooms where name = 'Room 7'));
  if not exists (select 1 from public.activity_log a where a.entity_id = (res2->>'id')::uuid and a.action = 'room_assigned'
                 and a.details->>'to' = 'Room 7' and a.details->>'from' = 'Room 6') then
    raise exception 'FAIL O4 room assignment not logged';
  end if;
  raise notice 'PASS O4 activity log records who created, confirmed and moved bookings';
end $$;
reset role;

-- =============================================================================
-- O5  Function Hall staff bookings and workflow
-- =============================================================================
select pg_temp.login('00000000-0000-4000-a200-000000000001');
set local role authenticated;
do $$
declare t date := current_setting('test.today')::date; res jsonb; hb public.hall_bookings; id2 uuid;
begin
  res := public.admin_create_hall_booking(t + 10, '10:00', '14:00', 120, 'Wedding Host', '9876511111', 'host@example.com',
           'Wedding', 'Host Family', 'Stage and chairs', 'VIP family', 'phone', 'per_event', 40000, null, false);
  select * into hb from public.hall_bookings where id = (res->>'id')::uuid;
  if hb.status <> 'pending' or hb.source <> 'phone' or hb.pricing_unit <> 'per_event' or hb.rate <> 40000 or hb.internal_notes <> 'VIP family'
     or hb.buffer_minutes <> 30 or (res->>'estimated_charge')::numeric <> 40000 or hb.booked_hours <> 4 then
    raise exception 'FAIL O5 hall booking %', row_to_json(hb);
  end if;
  perform set_config('test.hall_pending', hb.id::text, true);
  -- overlap incl. the 30-minute buffer; past; capacity; minimum hours
  perform pg_temp.expect(format('select public.admin_create_hall_booking(%L, ''14:15'', ''17:00'', 20, ''Other'', ''9876511112'')', t + 10), 'HALL_BOOKED');
  res := public.admin_create_hall_booking(t + 10, '14:30', '17:00', 20, 'Other Host', '9876511112');
  id2 := (res->>'id')::uuid;
  if res->>'status' <> 'confirmed' then raise exception 'FAIL O5 default confirmed'; end if;
  perform pg_temp.expect(format('select public.admin_create_hall_booking(%L, ''10:00'', ''12:00'', 20, ''Other'', ''9876511112'')', t - 1), 'IN_THE_PAST');
  perform pg_temp.expect(format('select public.admin_create_hall_booking(%L, ''18:00'', ''21:00'', 500, ''Other'', ''9876511112'')', t + 11), 'TOO_MANY_ATTENDEES');
  perform pg_temp.expect(format('select public.admin_create_hall_booking(%L, ''18:00'', ''19:00'', 20, ''Other'', ''9876511112'')', t + 11), 'BELOW_MIN_HOURS');
  -- staff are not limited by the online booking window
  perform public.admin_create_hall_booking(t + 400, '18:00', '23:30', 80, 'Far Future', '9876511113');
  -- past midnight
  res := public.admin_create_hall_booking(t + 12, '20:00', '01:00', 80, 'Late Party', '9876511114');
  if not (select ends_next_day from public.hall_bookings where id = (res->>'id')::uuid) then raise exception 'FAIL O5 past-midnight'; end if;
  perform pg_temp.expect(format('select public.admin_create_hall_booking(%L, ''00:30'', ''03:00'', 20, ''Other'', ''9876511112'')', t + 13), 'HALL_BOOKED');

  -- workflow
  perform pg_temp.expect(format('select public.admin_start_hall_event(%L)', hb.id), 'INVALID_STATUS_CHANGE');
  perform public.admin_confirm_hall_booking(hb.id);
  if (select status from public.hall_bookings where id = hb.id) <> 'confirmed'
     or (select confirmed_by from public.hall_bookings where id = hb.id) <> '00000000-0000-4000-a200-000000000001' then
    raise exception 'FAIL O5 confirm';
  end if;
  perform pg_temp.expect(format('select public.admin_confirm_hall_booking(%L)', hb.id), 'INVALID_STATUS_CHANGE');
  perform pg_temp.expect(format('select public.admin_start_hall_event(%L)', hb.id), 'EVENT_NOT_YET');
  perform pg_temp.expect(format('select public.admin_mark_hall_no_show(%L)', hb.id), 'EVENT_NOT_YET');
  perform pg_temp.expect(format('select public.admin_cancel_hall_booking(%L, '''')', id2), 'REASON_REQUIRED');
  perform public.admin_record_hall_payment(id2, 1000, 'Advance');
  perform pg_temp.expect(format('select public.admin_cancel_hall_booking(%L, ''Changed plans'')', id2), 'HAS_PAYMENTS');
  perform public.admin_void_hall_payment((select id from public.payments where hall_booking_id = id2), 'Returned advance');
  perform public.admin_cancel_hall_booking(id2, 'Changed plans');
  if (select status from public.hall_bookings where id = id2) <> 'cancelled' then raise exception 'FAIL O5 cancel'; end if;
  perform pg_temp.expect(format('select public.admin_add_hall_charge(%L, ''extra'', ''Decor'', 100)', id2), 'BILLING_NOT_ALLOWED');
  if (select count(*) from public.activity_log where entity_id = id2 and action in ('hall_booking_created', 'hall_cancelled', 'payment_recorded', 'payment_voided')) <> 4 then
    raise exception 'FAIL O5 hall audit entries';
  end if;
  raise notice 'PASS O5 hall staff bookings: buffer, past, capacity, min hours, past midnight; confirm/cancel workflow with audit';
end $$;
reset role;

-- =============================================================================
-- O6  Hall event day: start, charges, discount, cash, complete, invoice
-- =============================================================================
select pg_temp.login('00000000-0000-4000-a200-000000000001');
set local role authenticated;
do $$
declare h uuid := current_setting('test.hall_today')::uuid; bill jsonb; inv public.invoices; v_next int;
begin
  perform pg_temp.expect(format('select public.admin_complete_hall_event(%L)', h), 'INVALID_STATUS_CHANGE');
  perform public.admin_start_hall_event(h);
  if (select status from public.hall_bookings where id = h) <> 'in_progress' or (select started_by from public.hall_bookings where id = h) is null then
    raise exception 'FAIL O6 start';
  end if;
  perform public.admin_add_hall_charge(h, 'extra', 'Sound system', 2000, true);
  perform public.admin_add_hall_charge(h, 'discount', 'Regular customer', 1000);
  bill := public.admin_hall_billing(h);
  -- 10,000 agreed + 2,000 − 1,000 = 11,000; GST 18% = 1,980 → 12,980
  if (bill->'totals'->>'hall_total')::numeric <> 10000 or (bill->'totals'->>'taxable_amount')::numeric <> 11000
     or (bill->'totals'->>'gst_amount')::numeric <> 1980 or (bill->'totals'->>'total')::numeric <> 12980
     or (bill->'totals'->>'cgst_amount')::numeric <> 990 then
    raise exception 'FAIL O6 totals %', bill->'totals';
  end if;
  perform pg_temp.expect(format('select public.admin_add_hall_charge(%L, ''discount'', ''Too much'', 50000)', h), 'DISCOUNT_TOO_LARGE');
  perform pg_temp.expect(format('select public.admin_record_hall_payment(%L, 20000)', h), 'OVERPAYMENT');
  perform public.admin_record_hall_payment(h, 5000, 'Advance');
  perform pg_temp.expect(format('select public.admin_complete_hall_event(%L)', h), 'BALANCE_DUE');
  perform public.admin_record_hall_payment(h, 7980, 'Balance');
  perform pg_temp.expect(format('select public.admin_record_hall_payment(%L, 1)', h), 'NOTHING_DUE');
  perform public.admin_complete_hall_event(h);
  if (select status from public.hall_bookings where id = h) <> 'completed' then raise exception 'FAIL O6 complete'; end if;

  v_next := current_setting('test.next_seq')::int;
  inv := public.issue_hall_invoice(h);
  if inv.invoice_number <> format('YR/%s/%s', current_setting('test.fy'), lpad(v_next::text, 4, '0'))
     or inv.total <> 12980 or inv.balance_due <> 0 or inv.booking_reference <> 'YH-ZZTODAY' then
    raise exception 'FAIL O6 invoice % %', inv.invoice_number, inv.total;
  end if;
  perform pg_temp.expect(format('select public.admin_add_hall_charge(%L, ''extra'', ''Late'', 10)', h), 'INVOICE_ISSUED');
  perform pg_temp.expect(format('select public.admin_void_hall_payment(%L, ''oops'')', (select id from public.payments where hall_booking_id = h limit 1)), 'PAYMENT_INVOICED');
  perform pg_temp.expect(format('select public.admin_set_hall_agreed_amount(%L, 5)', h), 'INVOICE_ISSUED');
  if (select invoice_number from public.admin_hall_bookings where id = h) <> inv.invoice_number
     or (select balance_due from public.admin_hall_bookings where id = h) <> 0
     or (select started_by_name from public.admin_hall_bookings where id = h) <> 'Ops Admin' then
    raise exception 'FAIL O6 admin_hall_bookings view';
  end if;
  if (select count(*) from public.activity_log where entity_id = h and action in ('hall_in_progress', 'hall_completed', 'charge_added', 'discount_added', 'payment_recorded', 'invoice_issued')) <> 7 then
    raise exception 'FAIL O6 audit entries %', (select json_agg(action) from public.activity_log where entity_id = h);
  end if;
  perform set_config('test.hall_invoice', inv.id::text, true);
  raise notice 'PASS O6 hall event: start, extra + discount, GST 18%% (test rate), cash ≤ balance, complete only when paid, invoice in shared sequence';
end $$;
reset role;

-- =============================================================================
-- O7  Guests: create, edit, archive, delete only without history, anonymise
-- =============================================================================
select pg_temp.login('00000000-0000-4000-a200-000000000001');
set local role authenticated;
do $$
declare res jsonb; gid uuid; d jsonb; hg uuid := (select guest_id from public.hall_bookings where reference = 'YH-ZZTODAY');
        inv_name text;
begin
  res := public.admin_create_guest('  New   Guest ', '+91 98765 22222', 'NEW@example.com', 'Kakinada', 'Prefers ground floor');
  gid := (res->>'id')::uuid;
  if (select full_name || '|' || phone || '|' || email from public.guests where id = gid) <> 'New Guest|+919876522222|new@example.com' then
    raise exception 'FAIL O7 create normalisation';
  end if;
  perform pg_temp.expect('select public.admin_create_guest(''New Guest'', ''9876522222'')', 'GUEST_EXISTS');
  perform pg_temp.expect(format('select public.admin_update_guest(%L, ''New Guest'', ''123'', null, null, null)', gid), 'INVALID_PHONE');
  perform pg_temp.expect(format('select public.admin_update_guest(%L, ''New Guest'', ''9876522222'', ''bad@'', null, null)', gid), 'INVALID_EMAIL');
  perform public.admin_update_guest(gid, 'New Guest', '9876522222', null, 'Rajahmundry', 'VIP');
  if (select address from public.guests where id = gid) <> 'Rajahmundry' then raise exception 'FAIL O7 update'; end if;
  perform pg_temp.expect(format('select public.admin_update_guest(%L, ''New Guest'', ''9876522222'', null, null, null, %L)', gid, '2000-01-01'), 'NOT_SAVED');

  perform public.admin_archive_guest(gid, true);
  if not (select is_archived from public.admin_guests where id = gid) then raise exception 'FAIL O7 archive'; end if;
  perform public.admin_archive_guest(gid, false);
  d := public.admin_guest_detail(gid);
  if not (d->'stats'->>'can_delete')::boolean then raise exception 'FAIL O7 can_delete'; end if;
  perform public.admin_delete_guest(gid);
  if exists (select 1 from public.guests where id = gid) then raise exception 'FAIL O7 delete'; end if;

  -- guests with history: never deleted
  perform pg_temp.expect(format('select public.admin_delete_guest(%L)', current_setting('test.walkin_guest')), 'GUEST_HAS_HISTORY');
  perform pg_temp.expect(format('select public.admin_anonymize_guest(%L)', current_setting('test.walkin_guest')), 'GUEST_HAS_OPEN_BOOKINGS');
  -- the hall guest’s event is completed and invoiced → can be anonymised; the invoice keeps its snapshot
  inv_name := (select guest_name from public.invoices where id = current_setting('test.hall_invoice')::uuid);
  d := public.admin_guest_detail(hg);
  if (d->'stats'->>'hall_events')::int <> 1 or (d->'stats'->>'total_paid')::numeric <> 12980 or (d->'stats'->>'balance_due')::numeric <> 0
     or (d->'stats'->>'can_delete')::boolean or jsonb_array_length(d->'activity') < 5 then
    raise exception 'FAIL O8 guest detail %', d->'stats';
  end if;
  perform public.admin_anonymize_guest(hg);
  if (select full_name || '|' || phone || '|' || coalesce(email, '-') || '|' || is_archived from public.guests where id = hg) <> 'Former guest|+00000000|-|true'
     or (select guest_name from public.invoices where id = current_setting('test.hall_invoice')::uuid) <> inv_name
     or not exists (select 1 from public.hall_bookings where guest_id = hg) then
    raise exception 'FAIL O7 anonymise';
  end if;
  perform pg_temp.expect(format('select public.admin_archive_guest(%L, false)', hg), 'GUEST_ARCHIVED');
  perform pg_temp.expect(format('select public.admin_update_guest(%L, ''Back'', ''9876522223'', null, null, null)', hg), 'GUEST_ARCHIVED');
  perform pg_temp.expect('delete from public.bookings', 'permission denied for table bookings');
  raise notice 'PASS O7 guests: create/edit with validation, archive/restore, delete only without history, anonymise keeps invoices';
  raise notice 'PASS O8 guest profile: history, spend, paid, balance and activity';
end $$;
reset role;

-- =============================================================================
-- O9  Analytics & KPIs (aggregated in the database)
-- =============================================================================
select pg_temp.login('00000000-0000-4000-a200-000000000001');
set local role authenticated;
do $$
declare t date := current_setting('test.today')::date; a jsonb; k jsonb; v_rev numeric; v_cash numeric; v_occ int;
begin
  a := public.admin_analytics(t, t);
  select coalesce(sum(total), 0) into v_rev from public.invoices where not is_void and (issued_at at time zone 'Asia/Kolkata')::date = t;
  select coalesce(sum(case when kind = 'refund' then -amount else amount end), 0) into v_cash from public.payments
   where not is_void and (received_at at time zone 'Asia/Kolkata')::date = t;
  if (a->'summary'->>'revenue')::numeric <> v_rev or (a->'summary'->>'cash')::numeric <> v_cash
     or (a->'summary'->>'hall_revenue')::numeric < 12980 or (a->'summary'->>'gst')::numeric < 1980
     or (a->'summary'->>'discounts')::numeric < 1000 then
    raise exception 'FAIL O9 summary % (rev %, cash %)', a->'summary', v_rev, v_cash;
  end if;
  if (a->'hall'->>'revenue')::numeric < 12980 or (a->'hall'->>'confirmed_events')::int < 1 then raise exception 'FAIL O9 hall %', a->'hall'; end if;
  -- occupancy: 7 rooms tonight, hall never counted
  select count(*) into v_occ from public.bookings where status in ('confirmed', 'checked_in', 'checked_out') and check_in <= t and check_out > t;
  if (a->'occupancy'->'daily'->0->>'capacity')::int <> 7 or (a->'occupancy'->'daily'->0->>'occupied')::int <> v_occ then
    raise exception 'FAIL O9 occupancy %', a->'occupancy'->'daily';
  end if;
  if jsonb_array_length(a->'rooms') <> 7 or (select count(*) from jsonb_array_elements(a->'rooms') r where r->>'name' ilike '%hall%') > 0 then
    raise exception 'FAIL O9 room performance';
  end if;
  if (a->'bookings'->'by_source'->>'walk_in')::int < 1 or (a->'bookings'->'by_source'->>'phone')::int < 1 then
    raise exception 'FAIL O9 by source %', a->'bookings'->'by_source';
  end if;
  if jsonb_array_length(public.admin_analytics(t - 6, t)->'daily') <> 7 then raise exception 'FAIL O9 daily series'; end if;
  perform pg_temp.expect(format('select public.admin_analytics(%L, %L)', t, t - 1), 'INVALID_RANGE');
  perform pg_temp.expect(format('select public.admin_analytics(%L, %L)', t - 2000, t), 'RANGE_TOO_LONG');

  k := public.admin_kpis();
  if (k->>'rooms_total')::int <> 7 or (k->>'pending_rooms')::int <> (select count(*) from public.bookings where status = 'pending')
     or (k->>'pending_hall')::int <> (select count(*) from public.hall_bookings where status = 'pending')
     or (k->>'cash_today')::numeric <> v_cash or (k->>'revenue_today')::numeric <> v_rev
     or (k->>'arrivals_today')::int < 3 then
    raise exception 'FAIL O9 kpis %', k;
  end if;
  if (select count(*) from public.admin_payments where reference = 'YH-ZZTODAY' and not is_void) <> 2 then raise exception 'FAIL O9 admin_payments'; end if;
  raise notice 'PASS O9 analytics: revenue = active invoices, cash = payments, GST, discounts, occupancy over 7 rooms, KPIs';
end $$;
reset role;

-- =============================================================================
-- O10  Settings and price changes are audited; history keeps frozen prices
-- =============================================================================
do $$
declare b numeric := (select price_per_night from public.bookings where id = current_setting('test.walkin')::uuid);
begin
  perform pg_temp.login('00000000-0000-4000-a200-000000000001');
  update public.room_types set base_price = 9999 where slug = 'garden-cottage';
  update public.settings set hall_buffer_minutes = 45;
  if (select price_per_night from public.bookings where id = current_setting('test.walkin')::uuid) <> b then raise exception 'FAIL O10 frozen price'; end if;
  if not exists (select 1 from public.activity_log where action = 'price_changed' and details->>'to' = '9999.00')
     or not exists (select 1 from public.activity_log where action = 'settings_changed' and details->'fields' ? 'hall_buffer_minutes') then
    raise exception 'FAIL O10 audit %', (select json_agg(a) from public.activity_log a where entity in ('settings', 'room_type'));
  end if;
  raise notice 'PASS O10 price and settings changes logged; existing bookings keep their frozen price';
end $$;

select 'ALL OPERATIONS TESTS PASSED' as result;
rollback;
