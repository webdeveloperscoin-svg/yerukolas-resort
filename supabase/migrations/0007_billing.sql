-- =============================================================================
-- Yerukola’s Resort — 0007 room billing, cash payments, settlement, invoices
--
-- Step 7 builds on what 0001/0003 already provide — it does NOT duplicate them:
--   tables     booking_charges, payments, invoices, invoice_counters
--   totals     folio_totals() / booking_totals()   (frozen price × planned nights,
--              extras, discounts, GST from settings.room_gst_rate)
--   invoices   issue_invoice() → issue_invoice_for()  (gapless shared YR/2026-27/0001
--              sequence for rooms and hall, one active invoice per booking)
--              void_invoice()   (correction = void + re-issue with the next number)
--
-- New here:
--   admin_booking_billing(booking)          everything the billing page needs, one call
--   admin_add_charge(booking, kind, …)      extra charge or discount (admin enters the amount)
--   admin_remove_charge(charge)             only before an invoice is issued
--   admin_record_payment(booking, amount)   cash payment; never more than the balance due
--   admin_void_payment(payment, reason)     correct a mistaken entry (record kept, marked void)
--   admin_check_out(booking)                now also requires the bill to be settled
--   invoices: extra snapshot columns (resort phone/email, booking reference, room type, room)
--   admin_invoices view                     invoice list / print view (admin only)
--   guards (triggers): no charge changes while a booking has an active invoice;
--                      a payment already on an active invoice can't be voided
--
-- Rules
--   Billing actions need an active admin and a booking that is checked_in or
--   checked_out. Totals can't be calculated while GST is enabled but the room
--   GST rate is not set — payments, invoices and check-out then wait for it
--   (no value is ever invented).
--   Payments: method cash, kind payment; amount > 0 and ≤ balance due (no
--   overpayment); refunds stay possible in the schema (kind 'refund') but have
--   no workflow yet.
--   Check-out: balance due must be 0.
--
-- Error codes (message) with a readable hint:
--   NOT_AUTHORIZED, BOOKING_NOT_FOUND, BILLING_NOT_ALLOWED, INVALID_AMOUNT,
--   INVALID_DESCRIPTION, INVOICE_ISSUED, DISCOUNT_TOO_LARGE, BALANCE_NEGATIVE,
--   GST_RATE_NOT_SET, NOTHING_DUE, OVERPAYMENT, CHARGE_NOT_FOUND,
--   PAYMENT_NOT_FOUND, PAYMENT_INVOICED, REASON_REQUIRED, BALANCE_DUE
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Invoice snapshot: more of the booking and resort frozen on the invoice
-- -----------------------------------------------------------------------------
alter table public.invoices
  add column if not exists resort_phone      text,
  add column if not exists resort_email      text,
  add column if not exists booking_reference text,
  add column if not exists room_type_name    text,
  add column if not exists room_name         text;

create or replace function public.invoices_snapshot_extra()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  s public.settings;
begin
  select * into s from public.settings limit 1;
  new.resort_phone := coalesce(new.resort_phone, s.phone);
  new.resort_email := coalesce(new.resort_email, s.email);
  if new.booking_id is not null then
    select b.reference, t.name, r.name
      into new.booking_reference, new.room_type_name, new.room_name
    from public.bookings b
    join public.room_types t on t.id = b.room_type_id
    join public.rooms r on r.id = b.room_id
    where b.id = new.booking_id;
  elsif new.hall_booking_id is not null then
    select hb.reference into new.booking_reference from public.hall_bookings hb where hb.id = new.hall_booking_id;
  end if;
  return new;
end;
$$;

drop trigger if exists invoices_snapshot_extra on public.invoices;
create trigger invoices_snapshot_extra
  before insert on public.invoices
  for each row execute function public.invoices_snapshot_extra();

-- -----------------------------------------------------------------------------
-- Guards that hold whichever way the data is changed
-- -----------------------------------------------------------------------------

-- Charges can't be added, changed or removed while the booking has an active invoice.
create or replace function public.booking_charges_invoice_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_booking uuid := case when tg_op = 'DELETE' then old.booking_id else new.booking_id end;
  v_hall    uuid := case when tg_op = 'DELETE' then old.hall_booking_id else new.hall_booking_id end;
  v_number  text;
begin
  select i.invoice_number into v_number
  from public.invoices i
  where not i.is_void
    and ((v_booking is not null and i.booking_id = v_booking) or (v_hall is not null and i.hall_booking_id = v_hall))
  limit 1;
  if v_number is null and tg_op = 'UPDATE' then
    select i.invoice_number into v_number
    from public.invoices i
    where not i.is_void
      and ((old.booking_id is not null and i.booking_id = old.booking_id) or (old.hall_booking_id is not null and i.hall_booking_id = old.hall_booking_id))
    limit 1;
  end if;
  if v_number is not null then
    raise exception 'INVOICE_ISSUED' using
      hint = format('Invoice %s has already been issued for this booking. Void it first to change the charges.', v_number);
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists booking_charges_invoice_guard on public.booking_charges;
create trigger booking_charges_invoice_guard
  before insert or update or delete on public.booking_charges
  for each row execute function public.booking_charges_invoice_guard();

-- A payment already counted on an active invoice can't be voided (void the invoice first).
create or replace function public.payments_invoice_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_number text;
begin
  if new.is_void and not old.is_void then
    select i.invoice_number into v_number
    from public.invoices i
    where not i.is_void and i.issued_at >= old.received_at
      and ((old.booking_id is not null and i.booking_id = old.booking_id)
        or (old.hall_booking_id is not null and i.hall_booking_id = old.hall_booking_id))
    limit 1;
    if v_number is not null then
      raise exception 'PAYMENT_INVOICED' using
        hint = format('This payment is included on invoice %s. Void the invoice first.', v_number);
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists payments_invoice_guard on public.payments;
create trigger payments_invoice_guard          -- runs before payments_protect (alphabetical)
  before update on public.payments
  for each row execute function public.payments_invoice_guard();

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------

-- Lock a room booking for a billing action and check it may be billed.
create or replace function public.admin_billing_booking(p_booking_id uuid)
returns public.bookings
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bookings;
begin
  v := public.admin_lock_booking(p_booking_id);          -- NOT_AUTHORIZED / BOOKING_NOT_FOUND
  if v.status not in ('checked_in', 'checked_out') then
    raise exception 'BILLING_NOT_ALLOWED' using
      hint = format('Charges and payments can be recorded once the guest has checked in (this booking is %s).', replace(v.status::text, '_', ' '));
  end if;
  return v;
end;
$$;

-- Money input: positive, at most 2 decimals, sensible upper bound.
create or replace function public.assert_money(p_amount numeric)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_amount is null or p_amount <= 0 or p_amount > 10000000 or p_amount <> round(p_amount, 2) then
    raise exception 'INVALID_AMOUNT' using hint = 'Enter an amount greater than zero, with at most two decimals (paise).';
  end if;
  return p_amount;
end;
$$;

create or replace function public.gst_rate_missing()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select coalesce((select s.gst_enabled and s.room_gst_rate is null from public.settings s limit 1), false); $$;

-- -----------------------------------------------------------------------------
-- admin_booking_billing — the whole bill for one room booking
-- -----------------------------------------------------------------------------
create or replace function public.admin_booking_billing(p_booking_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v       public.bookings;
  s       public.settings;
  tot     record;
  v_inv   public.invoices;
  v_open  boolean;
  v_missing boolean;
begin
  if not public.is_admin() then
    raise exception 'NOT_AUTHORIZED' using errcode = '42501';
  end if;
  select * into v from public.bookings b where b.id = p_booking_id;
  if v.id is null then
    raise exception 'BOOKING_NOT_FOUND' using hint = 'This booking no longer exists.';
  end if;
  select * into s from public.settings limit 1;
  select * into tot from public.folio_totals('room', v.id);
  select * into v_inv from public.invoices i where i.booking_id = v.id and not i.is_void;
  v_open := v.status in ('checked_in', 'checked_out');
  v_missing := s.gst_enabled and s.room_gst_rate is null;

  return jsonb_build_object(
    'booking_id', v.id,
    'status', v.status,
    'price_per_night', v.price_per_night,
    'nights', v.nights,
    'totals', jsonb_build_object(
      'room_total', tot.base_total,
      'extras_total', tot.extras_total,
      'discount_total', tot.discount_total,
      'non_taxable_total', tot.non_taxable_total,
      'subtotal', round(tot.base_total + tot.extras_total - tot.discount_total, 2),
      'taxable_amount', tot.taxable_amount,
      'gst_enabled', tot.gst_enabled,
      'gst_rate', tot.gst_rate,
      'prices_include_gst', tot.prices_include_gst,
      'cgst_amount', tot.cgst_amount,
      'sgst_amount', tot.sgst_amount,
      'gst_amount', tot.gst_amount,
      'total', tot.total,
      'amount_paid', tot.amount_paid,
      'balance_due', tot.balance_due),
    'gst', jsonb_build_object(
      'enabled', s.gst_enabled, 'room_rate', s.room_gst_rate, 'rate_missing', v_missing,
      'gstin', s.gstin, 'prices_include_gst', s.prices_include_gst),
    'charges', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'kind', c.kind, 'description', c.description, 'quantity', c.quantity,
        'unit_price', c.unit_price, 'amount', c.amount, 'gst_applicable', c.gst_applicable,
        'charge_date', c.charge_date, 'created_at', c.created_at, 'created_by_name', st.full_name)
        order by c.created_at)
      from public.booking_charges c left join public.staff st on st.id = c.created_by
      where c.booking_id = v.id), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'kind', p.kind, 'amount', p.amount, 'method', p.method, 'note', p.note,
        'received_at', p.received_at, 'received_by_name', rs.full_name,
        'is_void', p.is_void, 'voided_at', p.voided_at, 'void_reason', p.void_reason, 'voided_by_name', vs.full_name,
        'on_invoice', v_inv.id is not null and v_inv.issued_at >= p.received_at)
        order by p.received_at)
      from public.payments p
      left join public.staff rs on rs.id = p.received_by
      left join public.staff vs on vs.id = p.voided_by
      where p.booking_id = v.id), '[]'::jsonb),
    'invoice', case when v_inv.id is null then null else jsonb_build_object(
      'id', v_inv.id, 'invoice_number', v_inv.invoice_number, 'issued_at', v_inv.issued_at,
      'total', v_inv.total, 'amount_paid', v_inv.amount_paid, 'balance_due', v_inv.balance_due) end,
    'void_invoices', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'invoice_number', i.invoice_number, 'issued_at', i.issued_at,
                                          'voided_at', i.voided_at, 'void_reason', i.void_reason) order by i.issued_at)
      from public.invoices i where i.booking_id = v.id and i.is_void), '[]'::jsonb),
    'can', jsonb_build_object(
      'add_charges', v_open and v_inv.id is null,
      'record_payment', v_open and tot.total is not null and tot.balance_due > 0,
      'issue_invoice', v_open and v_inv.id is null and tot.total is not null,
      'check_out', v.status = 'checked_in' and tot.total is not null and tot.balance_due = 0)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- admin_add_charge — extra charge or discount; the admin enters the actual amount
-- -----------------------------------------------------------------------------
create or replace function public.admin_add_charge(
  p_booking_id     uuid,
  p_kind           public.charge_kind,
  p_description    text,
  p_amount         numeric,
  p_gst_applicable boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v      public.bookings;
  v_desc text := nullif(trim(coalesce(p_description, '')), '');
  tot    record;
  v_id   uuid;
begin
  v := public.admin_billing_booking(p_booking_id);
  perform public.assert_money(p_amount);
  if v_desc is null or length(v_desc) > 200 then
    raise exception 'INVALID_DESCRIPTION' using hint = 'Enter a short description (up to 200 characters), e.g. Food, Laundry, Extra bed.';
  end if;
  if exists (select 1 from public.invoices i where i.booking_id = v.id and not i.is_void) then
    raise exception 'INVOICE_ISSUED' using hint = 'An invoice has already been issued for this booking. Void it first to change the charges.';
  end if;

  insert into public.booking_charges (booking_id, kind, description, quantity, unit_price, gst_applicable, charge_date, created_by)
  values (v.id, coalesce(p_kind, 'extra'), v_desc, 1, p_amount,
          case when p_kind = 'discount' then true else coalesce(p_gst_applicable, true) end,
          public.resort_today(), auth.uid())
  returning id into v_id;

  -- A discount may not take the bill below zero, nor below what has already been paid
  select * into tot from public.folio_totals('room', v.id);
  if p_kind = 'discount'
     and tot.base_total + tot.extras_total - tot.non_taxable_total - tot.discount_total < 0 then
    raise exception 'DISCOUNT_TOO_LARGE' using hint = 'Discounts can’t be larger than the room and taxable extra charges.';
  end if;
  if tot.total is not null and tot.balance_due < 0 then
    raise exception 'BALANCE_NEGATIVE' using
      hint = format('This would make the bill (₹%s) less than the cash already received (₹%s). Refunds aren’t supported yet.', tot.total, tot.amount_paid);
  end if;

  return jsonb_build_object('id', v_id);
end;
$$;

-- -----------------------------------------------------------------------------
-- admin_remove_charge — mistakes can be removed until an invoice is issued
-- -----------------------------------------------------------------------------
create or replace function public.admin_remove_charge(p_charge_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c   public.booking_charges;
  tot record;
begin
  if not public.is_admin() then
    raise exception 'NOT_AUTHORIZED' using errcode = '42501';
  end if;
  select * into c from public.booking_charges bc where bc.id = p_charge_id and bc.booking_id is not null;
  if c.id is null then
    raise exception 'CHARGE_NOT_FOUND' using hint = 'This charge no longer exists.';
  end if;
  perform public.admin_billing_booking(c.booking_id);    -- lock + status check
  delete from public.booking_charges where id = c.id;   -- invoice guard trigger applies
  select * into tot from public.folio_totals('room', c.booking_id);
  if tot.total is not null and tot.balance_due < 0 then
    raise exception 'BALANCE_NEGATIVE' using
      hint = 'Removing this charge would make the bill less than the cash already received. Refunds aren’t supported yet.';
  end if;
  return jsonb_build_object('id', c.id);
end;
$$;

-- -----------------------------------------------------------------------------
-- admin_record_payment — cash received; never more than the balance due
-- -----------------------------------------------------------------------------
create or replace function public.admin_record_payment(p_booking_id uuid, p_amount numeric, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v      public.bookings;
  tot    record;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_id   uuid;
begin
  v := public.admin_billing_booking(p_booking_id);
  perform public.assert_money(p_amount);
  if v_note is not null and length(v_note) > 200 then
    raise exception 'INVALID_DESCRIPTION' using hint = 'Keep the note under 200 characters.';
  end if;
  select * into tot from public.folio_totals('room', v.id);
  if tot.total is null then
    raise exception 'GST_RATE_NOT_SET' using
      hint = 'GST is turned on but the room GST rate is not set, so the bill can’t be calculated. Set the rate (or turn GST off) in Settings first.';
  end if;
  if tot.balance_due <= 0 then
    raise exception 'NOTHING_DUE' using hint = 'This bill is already fully paid.';
  end if;
  if p_amount > tot.balance_due then
    raise exception 'OVERPAYMENT' using
      hint = format('The balance due is ₹%s. Record at most that amount.', tot.balance_due);
  end if;

  insert into public.payments (booking_id, kind, amount, method, received_by, note)
  values (v.id, 'payment', p_amount, 'cash', auth.uid(), v_note)
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'balance_due', tot.balance_due - p_amount);
end;
$$;

-- -----------------------------------------------------------------------------
-- admin_void_payment — correct a mistaken entry (kept on record, marked void)
-- -----------------------------------------------------------------------------
create or replace function public.admin_void_payment(p_payment_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  p        public.payments;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if not public.is_admin() then
    raise exception 'NOT_AUTHORIZED' using errcode = '42501';
  end if;
  select * into p from public.payments py where py.id = p_payment_id and py.booking_id is not null;
  if p.id is null then
    raise exception 'PAYMENT_NOT_FOUND' using hint = 'This payment no longer exists.';
  end if;
  perform public.admin_billing_booking(p.booking_id);
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED' using hint = 'Enter a reason for voiding this payment.';
  end if;
  update public.payments
     set is_void = true, voided_at = now(), voided_by = auth.uid(), void_reason = left(v_reason, 200)
   where id = p.id;                                       -- invoice guard + immutability triggers apply
  return jsonb_build_object('id', p.id);
end;
$$;

-- -----------------------------------------------------------------------------
-- admin_check_out — same as 0006, plus: the bill must be settled first
-- -----------------------------------------------------------------------------
create or replace function public.admin_check_out(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v   public.bookings;
  tot record;
begin
  v := public.admin_lock_booking(p_booking_id);

  if v.status <> 'checked_in' then
    case v.status
      when 'checked_out' then
        raise exception 'ALREADY_CHECKED_OUT' using
          hint = format('This guest was already checked out at %s.', to_char(v.actual_check_out_at at time zone 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI am'));
      when 'confirmed' then
        raise exception 'NOT_CHECKED_IN' using hint = 'The guest hasn’t been checked in yet.';
      when 'pending' then
        raise exception 'NOT_CHECKED_IN' using hint = 'This booking is still pending — it was never checked in.';
      else
        raise exception 'INVALID_STATUS_CHANGE' using
          hint = format('A %s booking cannot be checked out.', replace(v.status::text, '_', '-'));
    end case;
  end if;

  -- Settlement: the bill must be calculable and fully paid
  select * into tot from public.folio_totals('room', v.id);
  if tot.total is null then
    raise exception 'GST_RATE_NOT_SET' using
      hint = 'GST is turned on but the room GST rate is not set, so the bill can’t be settled. Set the rate (or turn GST off) in Settings first.';
  end if;
  if tot.balance_due > 0 then
    raise exception 'BALANCE_DUE' using
      hint = format('₹%s is still due. Record the cash payment in Billing before checking out.', tot.balance_due);
  end if;

  update public.bookings set status = 'checked_out' where id = v.id;    -- trigger stamps time + admin

  select * into v from public.bookings b where b.id = v.id;
  return public.admin_booking_result(v.id)
    || jsonb_build_object('actual_check_in_at', v.actual_check_in_at, 'actual_check_out_at', v.actual_check_out_at,
                          'checked_out_by', v.checked_out_by, 'total', tot.total, 'amount_paid', tot.amount_paid)
    || public.stay_timing(v);
end;
$$;

-- -----------------------------------------------------------------------------
-- admin_invoices — invoice list and print view (admin only via RLS)
-- -----------------------------------------------------------------------------
create or replace view public.admin_invoices
with (security_invoker = true)
as
select
  i.*,
  iss.full_name as issued_by_name,
  vs.full_name  as voided_by_name,
  b.status      as booking_status
from public.invoices i
left join public.staff iss on iss.id = i.issued_by
left join public.staff vs  on vs.id  = i.voided_by
left join public.bookings b on b.id = i.booking_id;

revoke all on public.admin_invoices from public, anon, authenticated;
grant select on public.admin_invoices to authenticated;

-- -----------------------------------------------------------------------------
-- Privileges
-- -----------------------------------------------------------------------------
revoke execute on function public.invoices_snapshot_extra()           from public, anon, authenticated;
revoke execute on function public.booking_charges_invoice_guard()     from public, anon, authenticated;
revoke execute on function public.payments_invoice_guard()            from public, anon, authenticated;
revoke execute on function public.admin_billing_booking(uuid)         from public, anon, authenticated;
revoke execute on function public.assert_money(numeric)               from public, anon, authenticated;
revoke execute on function public.gst_rate_missing()                  from public, anon, authenticated;

revoke execute on function public.admin_booking_billing(uuid)                                          from public, anon;
revoke execute on function public.admin_add_charge(uuid, public.charge_kind, text, numeric, boolean)   from public, anon;
revoke execute on function public.admin_remove_charge(uuid)                                            from public, anon;
revoke execute on function public.admin_record_payment(uuid, numeric, text)                            from public, anon;
revoke execute on function public.admin_void_payment(uuid, text)                                       from public, anon;
revoke execute on function public.admin_check_out(uuid)                                                from public, anon;
grant  execute on function public.admin_booking_billing(uuid)                                          to authenticated;
grant  execute on function public.admin_add_charge(uuid, public.charge_kind, text, numeric, boolean)   to authenticated;
grant  execute on function public.admin_remove_charge(uuid)                                            to authenticated;
grant  execute on function public.admin_record_payment(uuid, numeric, text)                            to authenticated;
grant  execute on function public.admin_void_payment(uuid, text)                                       to authenticated;
grant  execute on function public.admin_check_out(uuid)                                                to authenticated;
