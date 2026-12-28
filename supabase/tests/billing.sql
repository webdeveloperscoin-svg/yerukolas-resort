-- =============================================================================
-- Yerukola’s Resort — billing, cash payments, settlement and invoice tests (0007)
--
-- Run AFTER migrations 0001–0007. Paste into the Supabase SQL editor, or:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/billing.sql
--
-- One transaction, ROLLED BACK at the end — no test data is left behind
-- (the invoice counter is rolled back too, so no invoice number is used up).
-- A failing check stops with "FAIL ...".
-- Success ends with: ALL BILLING TESTS PASSED
-- =============================================================================

begin;

-- Fixture (rolled back): the owner's stay times, which bookings need (0014). Not a real resort value.
update public.settings set check_in_time = coalesce(check_in_time, time '14:00'), check_out_time = coalesce(check_out_time, time '11:00'),
  day_out_start_time = coalesce(day_out_start_time, time '10:00'), day_out_end_time = coalesce(day_out_end_time, time '17:00');

-- ---------------------------------------------------------------------------
-- Fixtures (as the database owner).  T = today in resort time.
--   ZZ Bill Type at ₹2,000/night; rooms A, B
--   b1 checked_in [T, T+3) A  → 3 nights × 2,000 = 6,000
--   b2 checked_in [T, T+1) B  → second invoice (shared sequence)
--   b3 confirmed  [T+5, T+6) A → billing preview only
-- ---------------------------------------------------------------------------
insert into auth.users (id, email) values
  ('00000000-0000-4000-e000-000000000001', 'bill-admin@example.invalid'),
  ('00000000-0000-4000-e000-000000000002', 'bill-visitor@example.invalid');
insert into public.staff (id, full_name, email)
values ('00000000-0000-4000-e000-000000000001', 'Billing Admin', 'bill-admin@example.invalid');

update public.settings set max_physical_rooms = (select count(*) from public.rooms) + 2,
                           gst_enabled = true, room_gst_rate = null, prices_include_gst = false;
insert into public.room_types (slug, name, base_price, max_guests, is_active, sort_order)
values ('zz-bill-type', 'ZZ Bill Type', 2000, 3, true, 999);
insert into public.rooms (room_type_id, name, sort_order)
select t.id, 'ZZ Bill Room ' || l, ascii(l) from public.room_types t, unnest(array['A','B']) l where t.slug = 'zz-bill-type';
insert into public.guests (full_name, phone) values ('Bill Guest', '+919000000301');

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
create function pg_temp.tot(p_id text) returns jsonb language sql as $$
  select public.admin_booking_billing(p_id::uuid)->'totals'
$$;
create function pg_temp.hall_md5() returns text language sql as $$
  select md5(coalesce(string_agg(x, '|' order by x), ''))
  from (select h::text x from public.function_halls h union all select hb::text from public.hall_bookings hb
        union all select hk::text from public.hall_blocks hk
        union all select c::text from public.booking_charges c where c.hall_booking_id is not null
        union all select p::text from public.payments p where p.hall_booking_id is not null) s
$$;

do $$
declare t date := public.resort_today(); g uuid; ty uuid;
begin
  perform pg_temp.login('00000000-0000-4000-e000-000000000001');
  select id into g from public.guests where phone = '+919000000301';
  select id into ty from public.room_types where slug = 'zz-bill-type';
  insert into public.bookings (reference, guest_id, room_type_id, room_id, check_in, check_out, guests, price_per_night)
  select v.ref, g, ty, (select id from public.rooms where name = 'ZZ Bill Room ' || v.room), t + v.a, t + v.b, 2, 2000
  from (values ('ZZ-B1','A',0,3), ('ZZ-B2','B',0,1), ('ZZ-B3','A',5,6)) v(ref, room, a, b);
  update public.bookings set status = 'confirmed' where reference like 'ZZ-B_';
  update public.bookings set status = 'checked_in' where reference in ('ZZ-B1', 'ZZ-B2');
  perform set_config('test.b1', (select id::text from public.bookings where reference = 'ZZ-B1'), true);
  perform set_config('test.b2', (select id::text from public.bookings where reference = 'ZZ-B2'), true);
  perform set_config('test.b3', (select id::text from public.bookings where reference = 'ZZ-B3'), true);
  perform set_config('test.fy', public.financial_year_for(t), true);
  perform set_config('test.today', t::text, true);
  perform set_config('test.next_seq', (coalesce((select last_number from public.invoice_counters where financial_year = public.financial_year_for(t)), 0) + 1)::text, true);
  perform set_config('test.hall', pg_temp.hall_md5(), true);
end $$;

-- =============================================================================
-- Public visitors and signed-in non-staff
-- =============================================================================
set local role anon;
do $$
declare v text; b1 text := current_setting('test.b1');
begin
  foreach v in array array['booking_charges', 'payments', 'invoices', 'admin_invoices'] loop
    begin
      execute format('select count(*) from public.%I', v);
      raise exception 'FAIL B1: anon could read %', v;
    exception when insufficient_privilege then null;
    end;
  end loop;
  perform pg_temp.expect(format('select public.admin_booking_billing(%L)', b1), 'permission denied for function admin_booking_billing');
  perform pg_temp.expect(format('select public.admin_add_charge(%L, %L, %L, 100)', b1, 'extra', 'Food'), 'permission denied for function admin_add_charge');
  perform pg_temp.expect(format('select public.admin_record_payment(%L, 100)', b1), 'permission denied for function admin_record_payment');
  perform pg_temp.expect(format('select public.issue_invoice(%L)', b1), 'permission denied for function issue_invoice');
  raise notice 'PASS B1  public visitors cannot read charges, payments or invoices, or call any billing function';
end $$;
reset role;

set local role authenticated;
do $$
declare b1 text := current_setting('test.b1');
begin
  perform pg_temp.login('00000000-0000-4000-e000-000000000002');
  perform pg_temp.expect(format('select public.admin_booking_billing(%L)', b1), 'NOT_AUTHORIZED');
  perform pg_temp.expect(format('select public.admin_add_charge(%L, %L, %L, 100)', b1, 'extra', 'Food'), 'NOT_AUTHORIZED');
  perform pg_temp.expect(format('select public.admin_record_payment(%L, 100)', b1), 'NOT_AUTHORIZED');
  perform pg_temp.expect(format('select public.issue_invoice(%L)', b1), 'NOT_AUTHORIZED');
  if exists (select 1 from public.payments) or exists (select 1 from public.invoices) or exists (select 1 from public.booking_charges) then
    raise exception 'FAIL B2: non-staff can see billing rows';
  end if;
  raise notice 'PASS B2  signed-in non-staff get NOT_AUTHORIZED and see no billing rows';
end $$;

-- =============================================================================
-- Admin
-- =============================================================================
do $$ begin perform pg_temp.login('00000000-0000-4000-e000-000000000001'); end $$;

-- B3  Room charge uses the frozen price; GST rate not set → nothing invented, actions wait
do $$
declare bill jsonb := public.admin_booking_billing(current_setting('test.b1')::uuid); b1 text := current_setting('test.b1');
begin
  if (bill->'totals'->>'room_total')::numeric <> 6000 or (bill->>'nights')::int <> 3 then raise exception 'FAIL B3: %', bill->'totals'; end if;
  if not (bill->'gst'->>'rate_missing')::boolean or bill->'totals'->>'total' is not null or bill->'totals'->>'gst_amount' is not null then
    raise exception 'FAIL B3: GST rate missing should leave totals empty %', bill;
  end if;
  if (bill->'can'->>'record_payment')::boolean or (bill->'can'->>'issue_invoice')::boolean then raise exception 'FAIL B3: actions allowed'; end if;
  perform pg_temp.expect(format('select public.admin_record_payment(%L, 100)', b1), 'GST_RATE_NOT_SET');
  perform pg_temp.expect(format('select public.issue_invoice(%L)', b1), 'GST_RATE_NOT_SET');
  perform pg_temp.expect(format('select public.admin_check_out(%L)', b1), 'GST_RATE_NOT_SET');
  raise notice 'PASS B3  room charge = frozen ₹2,000 × 3 nights; with GST on but no rate, totals stay empty and payments/invoice/check-out wait';
end $$;
reset role;
update public.room_types set base_price = 9999 where slug = 'zz-bill-type';   -- price change after booking
update public.settings set room_gst_rate = 12;                                 -- test value only
set local role authenticated;
do $$ begin perform pg_temp.login('00000000-0000-4000-e000-000000000001'); end $$;

-- B4  Billing only for checked-in / checked-out bookings
do $$
declare b3 text := current_setting('test.b3');
begin
  if (pg_temp.tot(b3)->>'room_total')::numeric <> 2000 then raise exception 'FAIL B4: preview'; end if;
  perform pg_temp.expect(format('select public.admin_add_charge(%L, %L, %L, 100)', b3, 'extra', 'Food'), 'BILLING_NOT_ALLOWED');
  perform pg_temp.expect(format('select public.admin_record_payment(%L, 100)', b3), 'BILLING_NOT_ALLOWED');
  raise notice 'PASS B4  a confirmed booking can be previewed, but charges/payments wait until check-in';
end $$;

-- B5  Extras and a discount; validation; GST from the room GST rate; frozen price despite the price change
do $$
declare b1 text := current_setting('test.b1'); tt jsonb; c record;
begin
  perform pg_temp.expect(format('select public.admin_add_charge(%L, %L, %L, 0)', b1, 'extra', 'Food'), 'INVALID_AMOUNT');
  perform pg_temp.expect(format('select public.admin_add_charge(%L, %L, %L, 10.555)', b1, 'extra', 'Food'), 'INVALID_AMOUNT');
  perform pg_temp.expect(format('select public.admin_add_charge(%L, %L, %L, 100)', b1, 'extra', '  '), 'INVALID_DESCRIPTION');
  perform public.admin_add_charge(b1::uuid, 'extra', 'Food — dinner', 450);
  perform public.admin_add_charge(b1::uuid, 'extra', 'Laundry', 150);
  perform public.admin_add_charge(b1::uuid, 'extra', 'Extra bed', 500, false);      -- not GST-applicable
  perform pg_temp.expect(format('select public.admin_add_charge(%L, %L, %L, 99999)', b1, 'discount', 'Too much'), 'DISCOUNT_TOO_LARGE');
  perform public.admin_add_charge(b1::uuid, 'discount', 'Returning guest', 300);
  tt := pg_temp.tot(b1);
  -- 6000 + 600 taxable extras − 300 = 6300 taxable; GST 12% = 756 (378 + 378); + 500 non-taxable = 7556
  if (tt->>'room_total')::numeric <> 6000 or (tt->>'extras_total')::numeric <> 1100 or (tt->>'discount_total')::numeric <> 300
     or (tt->>'taxable_amount')::numeric <> 6300 or (tt->>'gst_amount')::numeric <> 756 or (tt->>'cgst_amount')::numeric <> 378
     or (tt->>'sgst_amount')::numeric <> 378 or (tt->>'total')::numeric <> 7556 or (tt->>'balance_due')::numeric <> 7556 then
    raise exception 'FAIL B5: %', tt;
  end if;
  select * into c from public.booking_charges where description = 'Laundry';
  if c.created_by <> '00000000-0000-4000-e000-000000000001'::uuid or c.charge_date <> current_setting('test.today')::date then
    raise exception 'FAIL B5: charge stamps %', row_to_json(c);
  end if;
  if (select count(*) from jsonb_array_elements(public.admin_booking_billing(b1::uuid)->'charges') x where x->>'created_by_name' = 'Billing Admin') <> 4 then
    raise exception 'FAIL B5: charges list';
  end if;
  raise notice 'PASS B5  extras + discount; invalid amounts/descriptions and oversized discounts refused; 12%% GST = ₹756 on ₹6,300; total ₹7,556 (frozen price kept)';
end $$;

-- B6  GST switched off → no GST added
reset role;
update public.settings set gst_enabled = false;
set local role authenticated;
do $$
declare tt jsonb;
begin
  perform pg_temp.login('00000000-0000-4000-e000-000000000001');
  tt := pg_temp.tot(current_setting('test.b1'));
  if (tt->>'gst_amount')::numeric <> 0 or (tt->>'total')::numeric <> 6800 then raise exception 'FAIL B6: %', tt; end if;
  raise notice 'PASS B6  with GST disabled the total is ₹6,800 (no GST)';
end $$;
reset role;
update public.settings set gst_enabled = true;
set local role authenticated;
do $$ begin perform pg_temp.login('00000000-0000-4000-e000-000000000001'); end $$;

-- B7  Cash payments: several, balance updates, no overpayment, check-out waits for settlement
do $$
declare b1 text := current_setting('test.b1'); p record; v_pay2 uuid;
begin
  perform public.admin_record_payment(b1::uuid, 3000, 'Advance at check-in');
  v_pay2 := (public.admin_record_payment(b1::uuid, 2000)->>'id')::uuid;
  if (pg_temp.tot(b1)->>'amount_paid')::numeric <> 5000 or (pg_temp.tot(b1)->>'balance_due')::numeric <> 2556 then
    raise exception 'FAIL B7: %', pg_temp.tot(b1);
  end if;
  select * into p from public.payments where id = v_pay2;
  if p.method <> 'cash' or p.kind <> 'payment' or p.received_by <> '00000000-0000-4000-e000-000000000001'::uuid or p.received_at is null then
    raise exception 'FAIL B7: payment record %', row_to_json(p);
  end if;
  perform pg_temp.expect(format('select public.admin_record_payment(%L, 3000)', b1), 'OVERPAYMENT');
  perform pg_temp.expect(format('select public.admin_record_payment(%L, -5)', b1), 'INVALID_AMOUNT');
  perform pg_temp.expect(format('select public.admin_check_out(%L)', b1), 'BALANCE_DUE');
  -- a mistaken entry is voided (kept on record), not deleted
  perform pg_temp.expect(format('select public.admin_void_payment(%L, %L)', v_pay2, ''), 'REASON_REQUIRED');
  perform public.admin_void_payment(v_pay2, 'Entered twice');
  if (pg_temp.tot(b1)->>'balance_due')::numeric <> 4556 or not (select is_void from public.payments where id = v_pay2) then
    raise exception 'FAIL B7: void';
  end if;
  perform public.admin_record_payment(b1::uuid, 4556);
  if (pg_temp.tot(b1)->>'balance_due')::numeric <> 0 then raise exception 'FAIL B7: not settled'; end if;
  perform pg_temp.expect(format('select public.admin_record_payment(%L, 1)', b1), 'NOTHING_DUE');
  raise notice 'PASS B7  cash payments (method cash, admin + time recorded); paid ₹5,000 → balance ₹2,556; overpayment refused; void kept on record; settled to ₹0';
end $$;

-- B8  Invoice: sequential number YR/FY/0001 style, frozen snapshot
do $$
declare inv public.invoices; b1 text := current_setting('test.b1');
begin
  inv := public.issue_invoice(b1::uuid);
  if inv.invoice_number <> format('YR/%s/%s', current_setting('test.fy'), lpad(current_setting('test.next_seq'), 4, '0')) then
    raise exception 'FAIL B8: number %', inv.invoice_number;
  end if;
  if inv.booking_reference <> 'ZZ-B1' or inv.room_type_name <> 'ZZ Bill Type' or inv.room_name <> 'ZZ Bill Room A'
     or inv.guest_name <> 'Bill Guest' or inv.guest_phone <> '+919000000301' or inv.resort_phone is distinct from (select phone from public.settings)
     or inv.base_total <> 6000 or inv.extras_total <> 1100 or inv.discount_total <> 300 or inv.gst_amount <> 756 or inv.gst_rate <> 12
     or inv.total <> 7556 or inv.amount_paid <> 7556 or inv.balance_due <> 0 or inv.quantity <> 3
     or inv.issued_by <> '00000000-0000-4000-e000-000000000001'::uuid or jsonb_array_length(inv.lines) <> 5 then
    raise exception 'FAIL B8: snapshot %', row_to_json(inv);
  end if;
  perform set_config('test.inv1', inv.id::text, true);
  perform set_config('test.inv1_seq', inv.sequence_number::text, true);
  perform pg_temp.expect(format('select public.issue_invoice(%L)', b1), 'ALREADY_INVOICED');
  raise notice 'PASS B8  invoice % issued from the frozen totals; one active invoice per booking', inv.invoice_number;
end $$;

-- B9  After issuing: charges locked (also for direct writes), included payments can't be voided
do $$
declare b1 text := current_setting('test.b1'); v_charge uuid := (select id from public.booking_charges where description = 'Laundry');
begin
  perform pg_temp.expect(format('select public.admin_add_charge(%L, %L, %L, 100)', b1, 'extra', 'Late snack'), 'INVOICE_ISSUED');
  perform pg_temp.expect(format('select public.admin_remove_charge(%L)', v_charge), 'INVOICE_ISSUED');
  perform pg_temp.expect(format('insert into public.booking_charges (booking_id, description, unit_price) values (%L, %L, 100)', b1, 'Sneaky'), 'INVOICE_ISSUED');
  perform pg_temp.expect(format('select public.admin_void_payment(%L, %L)', (select id from public.payments where booking_id = b1::uuid and not is_void limit 1), 'mistake'), 'PAYMENT_INVOICED');
  perform pg_temp.expect(format('update public.invoices set total = 1 where id = %L', current_setting('test.inv1')), 'permission denied for table invoices');
  raise notice 'PASS B9  after issuing, charges can’t be added/removed (even directly), included payments can’t be voided, the invoice can’t be edited';
end $$;
reset role;

-- B10  Old invoice stays frozen when prices, GST rate and contact details change
do $$
declare before text := (select row_to_json(i)::text from public.invoices i where id = current_setting('test.inv1')::uuid);
begin
  update public.room_types set base_price = 1 where slug = 'zz-bill-type';
  update public.settings set room_gst_rate = 18, phone = '+91 0000000000';
  if (select row_to_json(i)::text from public.invoices i where id = current_setting('test.inv1')::uuid) <> before then
    raise exception 'FAIL B10: issued invoice changed';
  end if;
  update public.settings set room_gst_rate = 12, phone = '+91 6371535835';
  raise notice 'PASS B10 the issued invoice is unchanged after room price, GST rate and phone changes';
end $$;
set local role authenticated;
do $$ begin perform pg_temp.login('00000000-0000-4000-e000-000000000001'); end $$;

-- B11  Correction = void + re-issue with the next number; check-out needs settlement
do $$
declare b1 text := current_setting('test.b1'); inv public.invoices; r jsonb;
begin
  perform public.void_invoice(current_setting('test.inv1')::uuid, 'Late snack missing');
  perform public.admin_add_charge(b1::uuid, 'extra', 'Late snack', 100);
  perform pg_temp.expect(format('select public.admin_check_out(%L)', b1), 'BALANCE_DUE');
  perform public.admin_record_payment(b1::uuid, (pg_temp.tot(b1)->>'balance_due')::numeric);
  r := public.admin_check_out(b1::uuid);
  if (select status from public.bookings where id = b1::uuid) <> 'checked_out' then raise exception 'FAIL B11: not checked out'; end if;
  inv := public.issue_invoice(b1::uuid);
  if inv.sequence_number <> current_setting('test.inv1_seq')::int + 1 or inv.total <> 7668 then
    raise exception 'FAIL B11: re-issue % total %', inv.invoice_number, inv.total;
  end if;
  if not (select is_void from public.invoices where id = current_setting('test.inv1')::uuid)
     or (select total from public.invoices where id = current_setting('test.inv1')::uuid) <> 7556 then
    raise exception 'FAIL B11: voided invoice was not kept as issued';
  end if;
  perform set_config('test.inv2_seq', inv.sequence_number::text, true);
  raise notice 'PASS B11 void + re-issue → % (next number, ₹7,668); the voided invoice is kept; check-out only after settling', inv.invoice_number;
end $$;

-- B12  The sequence is shared: the next booking's invoice continues it
do $$
declare b2 text := current_setting('test.b2'); inv public.invoices;
begin
  perform public.admin_record_payment(b2::uuid, (pg_temp.tot(b2)->>'balance_due')::numeric);
  inv := public.issue_invoice(b2::uuid);
  if inv.sequence_number <> current_setting('test.inv2_seq')::int + 1 then raise exception 'FAIL B12: %', inv.invoice_number; end if;
  if (select count(*) from public.admin_invoices where booking_reference like 'ZZ-B_') <> 3
     or (select issued_by_name from public.admin_invoices where id = inv.id) <> 'Billing Admin' then
    raise exception 'FAIL B12: admin_invoices';
  end if;
  raise notice 'PASS B12 the next booking gets % — one gapless sequence', inv.invoice_number;
end $$;
reset role;

-- B13  Function hall untouched
do $$
begin
  if pg_temp.hall_md5() <> current_setting('test.hall') then raise exception 'FAIL B13: function hall data changed'; end if;
  raise notice 'PASS B13 function hall, hall bookings, hall charges and hall payments unchanged';
end $$;

do $$ begin raise notice 'ALL BILLING TESTS PASSED'; end $$;
rollback;
