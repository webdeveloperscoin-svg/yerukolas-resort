-- =============================================================================
-- Yerukola’s Resort — 0013 v2 changes (database part, phase a)
--
-- Run AFTER migrations 0001–0012. Safe to run on the live database:
-- every change is additive, or a create-or-replace of a function/view whose
-- existing behaviour is kept except where this file says otherwise.
--
-- What this file adds
--   1. Settings: day-out times, terms PDF path, invoice template, bank/UPI
--      details, authorised signatory, website URL (all empty until the owner
--      fills them in — nothing is invented).
--   2. Five-room limit: only ACTIVE rooms count. Rooms 6 and 7 are set to
--      'inactive' (never deleted, because old bookings reference them).
--      admin_add_room() creates a room and raises the limit when needed.
--   3. Delete and restore for bookings, function hall bookings and payments.
--      Deletion is a SOFT delete: the record stays, is marked with who, when
--      and why, and drops out of every total, calendar and list. Payments are
--      flagged as void (with a "Deleted:" reason) so every existing total
--      already leaves them out. Restore reverses it and re-runs the checks.
--   4. Owner-only permanent purge (SQL only, not callable from the app).
--   5. Event types (Birthday Party, Wedding, …) and event add-ons (catalogue,
--      prices empty until the owner sets them).
--   6. admin_auto_allocate_rooms(): picks the smallest free room that fits the
--      guests, or the fewest rooms that together fit them.
--
-- What is NOT in this file yet (next phases)
--   day-out bookings, hall sections, whole-resort group bookings.
--
-- Security: every new table has RLS. Admin write functions check admin_assert().
-- Nothing here is callable by anon. Public visitors still read only what
-- public_rooms() and the public website functions expose.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Settings
-- -----------------------------------------------------------------------------
alter table public.settings
  add column if not exists day_out_start_time   time,
  add column if not exists day_out_end_time     time,
  add column if not exists terms_pdf_path       text,
  add column if not exists invoice_template     text not null default 'modern'
    check (invoice_template in ('modern', 'classic', 'minimal')),
  add column if not exists bank_name            text,
  add column if not exists bank_account_no      text,
  add column if not exists bank_account_name    text,
  add column if not exists bank_ifsc            text,
  add column if not exists bank_branch          text,
  add column if not exists upi_id               text,
  add column if not exists authorized_signatory text,
  add column if not exists website_url          text;

comment on column public.settings.terms_pdf_path is 'Storage path (bucket "terms") of the Terms and Conditions PDF. Null = not uploaded yet.';
comment on column public.settings.invoice_template is 'Which invoice layout to print: modern, classic or minimal.';

-- -----------------------------------------------------------------------------
-- 2. Five-room limit (active rooms only)
-- -----------------------------------------------------------------------------
-- Rooms 6 and 7 stay in the table (old bookings point at them) but are closed.
update public.rooms
   set status = 'inactive', notes = coalesce(notes, '') || ' [Closed in v2: not in use]'
 where name in ('Room 6', 'Room 7') and status <> 'inactive';

alter table public.settings alter column max_physical_rooms set default 5;
update public.settings set max_physical_rooms = 5 where id = true;

-- The limit now counts only rooms that are not inactive (maintenance still counts:
-- it is a physical room that will come back).
create or replace function public.rooms_enforce_limit()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_max int;
begin
  -- a room created as inactive does not take a place
  if new.status = 'inactive' then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('yr_rooms_limit'));
  select s.max_physical_rooms into v_max from public.settings s limit 1;
  if (select count(*) from public.rooms r where r.status <> 'inactive') >= coalesce(v_max, 5) then
    raise exception 'ROOM_LIMIT_REACHED' using
      hint = format('The resort is set up for %s active rooms. Use Add room to raise the limit, or make a room inactive.', coalesce(v_max, 5));
  end if;
  return new;
end;
$$;

-- Add a room: raises the limit by one when the active rooms already fill it.
create or replace function public.admin_add_room(p_name text, p_room_type_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id     uuid;
  v_max    int;
  v_active int;
  v_sort   int;
  v_name   text := trim(coalesce(p_name, ''));
begin
  perform public.admin_assert();
  if length(v_name) = 0 then
    raise exception 'ROOM_NAME_REQUIRED' using hint = 'Give the new room a name, for example Room 8.';
  end if;
  if not exists (select 1 from public.room_types t where t.id = p_room_type_id) then
    raise exception 'ROOM_TYPE_NOT_FOUND';
  end if;

  perform pg_advisory_xact_lock(hashtext('yr_rooms_limit'));
  select s.max_physical_rooms into v_max from public.settings s limit 1;
  select count(*) into v_active from public.rooms r where r.status <> 'inactive';
  if v_active >= v_max then
    update public.settings set max_physical_rooms = v_max + 1 where id = true;
  end if;

  select coalesce(max(r.sort_order), 0) + 1 into v_sort from public.rooms r;
  insert into public.rooms (room_type_id, name, sort_order, status)
  values (p_room_type_id, v_name, v_sort, 'active')
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.admin_add_room(text, uuid) from public, anon;
grant  execute on function public.admin_add_room(text, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Soft-delete columns
-- -----------------------------------------------------------------------------
alter table public.bookings
  add column if not exists deleted_at          timestamptz,
  add column if not exists deleted_by          uuid references public.staff (id) on delete set null,
  add column if not exists delete_reason       text,
  add column if not exists deleted_from_status public.booking_status,
  add constraint bookings_delete_stamped check (
    (deleted_at is null) = (delete_reason is null and deleted_by is null and deleted_from_status is null)
  );

alter table public.hall_bookings
  add column if not exists deleted_at          timestamptz,
  add column if not exists deleted_by          uuid references public.staff (id) on delete set null,
  add column if not exists delete_reason       text,
  add column if not exists deleted_from_status public.hall_booking_status,
  add constraint hall_bookings_delete_stamped check (
    (deleted_at is null) = (delete_reason is null and deleted_by is null and deleted_from_status is null)
  );

alter table public.payments
  add column if not exists deleted_at    timestamptz,
  add column if not exists deleted_by    uuid references public.staff (id) on delete set null,
  add column if not exists delete_reason text,
  add constraint payments_delete_stamped check (
    (deleted_at is null) = (delete_reason is null and deleted_by is null)
  );

create index if not exists bookings_deleted_idx      on public.bookings (deleted_at)      where deleted_at is not null;
create index if not exists hall_bookings_deleted_idx on public.hall_bookings (deleted_at) where deleted_at is not null;
create index if not exists payments_deleted_idx      on public.payments (deleted_at)      where deleted_at is not null;

-- -----------------------------------------------------------------------------
-- Payments: only the delete/restore functions below may change the flags.
-- The flag is set for one transaction (set_config ... is_local = true) and
-- reset straight after. Direct UPDATEs and DELETEs from anywhere else still fail.
-- -----------------------------------------------------------------------------
create or replace function public.payments_protect()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_mode text := coalesce(current_setting('yr.payment_change', true), '');
  v_flags text[] := array['is_void', 'voided_at', 'voided_by', 'void_reason', 'deleted_at', 'deleted_by', 'delete_reason'];
begin
  if tg_op = 'DELETE' then
    if v_mode = 'purge' and old.deleted_at is not null then
      return old;
    end if;
    raise exception 'PAYMENT_IMMUTABLE' using hint = 'Payments cannot be deleted. Use Delete payment in the app, which keeps a record.';
  end if;

  if v_mode = 'soft_delete' then
    if old.is_void or old.deleted_at is not null or not new.is_void or new.deleted_at is null then
      raise exception 'PAYMENT_IMMUTABLE' using hint = 'Only an active payment can be deleted.';
    end if;
    if (to_jsonb(new) - v_flags) is distinct from (to_jsonb(old) - v_flags) then
      raise exception 'PAYMENT_IMMUTABLE' using hint = 'Only the deletion fields may change.';
    end if;
    return new;
  end if;

  if v_mode = 'restore' then
    if old.deleted_at is null or new.deleted_at is not null or new.is_void then
      raise exception 'PAYMENT_IMMUTABLE' using hint = 'Only a deleted payment can be restored.';
    end if;
    if (to_jsonb(new) - v_flags) is distinct from (to_jsonb(old) - v_flags) then
      raise exception 'PAYMENT_IMMUTABLE' using hint = 'Only the deletion fields may change.';
    end if;
    return new;
  end if;

  -- Ordinary rules (unchanged from 0001): a payment is void-only.
  if old.is_void then
    raise exception 'PAYMENT_IMMUTABLE' using hint = 'This payment is already void.';
  end if;
  if old.deleted_at is not null then
    raise exception 'PAYMENT_IMMUTABLE' using hint = 'This payment is deleted. Restore it first.';
  end if;
  if (to_jsonb(new) - array['is_void', 'voided_at', 'voided_by', 'void_reason'])
     is distinct from (to_jsonb(old) - array['is_void', 'voided_at', 'voided_by', 'void_reason']) then
    raise exception 'PAYMENT_IMMUTABLE' using hint = 'Payments cannot be edited. Void it and record a new one.';
  end if;
  if new.is_void then
    new.voided_at := coalesce(new.voided_at, now());
    new.voided_by := coalesce(new.voided_by, auth.uid());
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Delete / restore: room bookings
-- -----------------------------------------------------------------------------
create or replace function public.admin_delete_booking(p_booking_id uuid, p_reason text, p_confirm text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  b        public.bookings;
  v_reason text := trim(coalesce(p_reason, ''));
begin
  perform public.admin_assert();
  if p_confirm is distinct from 'DELETE' then
    raise exception 'CONFIRM_REQUIRED' using hint = 'Type DELETE to confirm.';
  end if;
  if length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED' using hint = 'Give a short reason for the deletion.';
  end if;

  select * into b from public.bookings where id = p_booking_id for update;
  if not found then raise exception 'BOOKING_NOT_FOUND'; end if;
  if b.deleted_at is not null then raise exception 'ALREADY_DELETED'; end if;
  if b.status in ('checked_in', 'checked_out') then
    raise exception 'BOOKING_STARTED' using hint = 'The guest has checked in. Check out or cancel the booking instead.';
  end if;
  if exists (select 1 from public.payments p where p.booking_id = b.id and p.deleted_at is null and not p.is_void)
     or exists (select 1 from public.invoices i where i.booking_id = b.id and not i.is_void) then
    raise exception 'HAS_PAYMENTS_OR_INVOICE' using
      hint = 'This booking has payments or an invoice. Void the invoice and remove the payments first.';
  end if;

  -- Cancel through the normal workflow (frees the room), then mark as deleted.
  update public.bookings
     set status = 'cancelled',
         cancelled_at = coalesce(cancelled_at, now()),
         cancelled_by = coalesce(cancelled_by, auth.uid()),
         cancellation_reason = coalesce(cancellation_reason, 'Deleted: ' || v_reason),
         deleted_at = now(),
         deleted_by = auth.uid(),
         delete_reason = v_reason,
         deleted_from_status = b.status
   where id = b.id;
end;
$$;

create or replace function public.admin_restore_booking(p_booking_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  b         public.bookings;
  v_target  public.booking_status;
begin
  perform public.admin_assert();
  select * into b from public.bookings where id = p_booking_id for update;
  if not found then raise exception 'BOOKING_NOT_FOUND'; end if;
  if b.deleted_at is null then raise exception 'NOT_DELETED'; end if;
  if exists (select 1 from public.rooms r where r.id = b.room_id and r.status = 'inactive') then
    raise exception 'ROOM_INACTIVE' using hint = 'This room is closed. Make it active or move the booking to another room first.';
  end if;

  -- A booking that was already cancelled comes back cancelled. Anything else
  -- comes back as pending (the workflow allows cancelled -> pending only).
  v_target := case when b.deleted_from_status = 'cancelled' then 'cancelled'::public.booking_status else 'pending'::public.booking_status end;

  begin
    update public.bookings
       set status = v_target,
           cancelled_at = case when v_target = 'cancelled' then cancelled_at else null end,
           cancelled_by = case when v_target = 'cancelled' then cancelled_by else null end,
           cancellation_reason = case when v_target = 'cancelled' then cancellation_reason else null end,
           deleted_at = null, deleted_by = null, delete_reason = null, deleted_from_status = null
     where id = b.id;
  exception when exclusion_violation then
    raise exception 'RESTORE_CONFLICT' using
      hint = 'The room is now booked for these dates. Move or cancel the other booking, then restore this one.';
  end;
end;
$$;

-- -----------------------------------------------------------------------------
-- Delete / restore: function hall bookings
-- -----------------------------------------------------------------------------
create or replace function public.admin_delete_hall_booking(p_hall_booking_id uuid, p_reason text, p_confirm text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  hb        public.hall_bookings;
  v_reason  text := trim(coalesce(p_reason, ''));
begin
  perform public.admin_assert();
  if p_confirm is distinct from 'DELETE' then
    raise exception 'CONFIRM_REQUIRED' using hint = 'Type DELETE to confirm.';
  end if;
  if length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED' using hint = 'Give a short reason for the deletion.';
  end if;

  select * into hb from public.hall_bookings where id = p_hall_booking_id for update;
  if not found then raise exception 'HALL_BOOKING_NOT_FOUND'; end if;
  if hb.deleted_at is not null then raise exception 'ALREADY_DELETED'; end if;
  if hb.status in ('in_progress', 'completed') then
    raise exception 'EVENT_STARTED' using hint = 'The event has started or finished. Cancel the booking instead.';
  end if;
  if exists (select 1 from public.payments p where p.hall_booking_id = hb.id and p.deleted_at is null and not p.is_void)
     or exists (select 1 from public.invoices i where i.hall_booking_id = hb.id and not i.is_void) then
    raise exception 'HAS_PAYMENTS_OR_INVOICE' using
      hint = 'This booking has payments or an invoice. Void the invoice and remove the payments first.';
  end if;

  update public.hall_bookings
     set status = 'cancelled',
         cancelled_at = coalesce(cancelled_at, now()),
         cancelled_by = coalesce(cancelled_by, auth.uid()),
         cancellation_reason = coalesce(cancellation_reason, 'Deleted: ' || v_reason),
         deleted_at = now(),
         deleted_by = auth.uid(),
         delete_reason = v_reason,
         deleted_from_status = hb.status
   where id = hb.id;
end;
$$;

create or replace function public.admin_restore_hall_booking(p_hall_booking_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  hb        public.hall_bookings;
  v_target  public.hall_booking_status;
begin
  perform public.admin_assert();
  select * into hb from public.hall_bookings where id = p_hall_booking_id for update;
  if not found then raise exception 'HALL_BOOKING_NOT_FOUND'; end if;
  if hb.deleted_at is null then raise exception 'NOT_DELETED'; end if;

  v_target := case when hb.deleted_from_status = 'cancelled' then 'cancelled'::public.hall_booking_status else 'pending'::public.hall_booking_status end;

  begin
    update public.hall_bookings
       set status = v_target,
           cancelled_at = case when v_target = 'cancelled' then cancelled_at else null end,
           cancelled_by = case when v_target = 'cancelled' then cancelled_by else null end,
           cancellation_reason = case when v_target = 'cancelled' then cancellation_reason else null end,
           deleted_at = null, deleted_by = null, delete_reason = null, deleted_from_status = null
     where id = hb.id;
  exception when exclusion_violation then
    raise exception 'RESTORE_CONFLICT' using
      hint = 'The function hall is now booked in that time. Move or cancel the other booking, then restore this one.';
  end;
end;
$$;

-- -----------------------------------------------------------------------------
-- Delete / restore: payments
-- -----------------------------------------------------------------------------
create or replace function public.admin_delete_payment(p_payment_id uuid, p_reason text, p_confirm text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  p        public.payments;
  v_reason text := trim(coalesce(p_reason, ''));
begin
  perform public.admin_assert();
  if p_confirm is distinct from 'DELETE' then
    raise exception 'CONFIRM_REQUIRED' using hint = 'Type DELETE to confirm.';
  end if;
  if length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED' using hint = 'Give a short reason for the deletion.';
  end if;

  select * into p from public.payments where id = p_payment_id for update;
  if not found then raise exception 'PAYMENT_NOT_FOUND'; end if;
  if p.deleted_at is not null then raise exception 'ALREADY_DELETED'; end if;
  if p.is_void then
    raise exception 'PAYMENT_ALREADY_VOID' using hint = 'A voided payment stays in the record.';
  end if;
  if exists (
    select 1 from public.invoices i
     where not i.is_void
       and ((p.booking_id is not null and i.booking_id = p.booking_id)
         or (p.hall_booking_id is not null and i.hall_booking_id = p.hall_booking_id))
  ) then
    raise exception 'PAYMENT_INVOICED' using hint = 'Void the invoice first, then delete this payment.';
  end if;

  perform set_config('yr.payment_change', 'soft_delete', true);
  update public.payments
     set is_void = true,
         voided_at = now(),
         voided_by = auth.uid(),
         void_reason = 'Deleted: ' || v_reason,
         deleted_at = now(),
         deleted_by = auth.uid(),
         delete_reason = v_reason
   where id = p.id;
  perform set_config('yr.payment_change', '', true);
end;
$$;

create or replace function public.admin_restore_payment(p_payment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.payments;
begin
  perform public.admin_assert();
  select * into p from public.payments where id = p_payment_id for update;
  if not found then raise exception 'PAYMENT_NOT_FOUND'; end if;
  if p.deleted_at is null then raise exception 'NOT_DELETED'; end if;

  if (p.booking_id is not null and exists (select 1 from public.bookings b where b.id = p.booking_id and b.deleted_at is not null))
     or (p.hall_booking_id is not null and exists (select 1 from public.hall_bookings h where h.id = p.hall_booking_id and h.deleted_at is not null)) then
    raise exception 'BOOKING_DELETED' using hint = 'Restore the booking first, then the payment.';
  end if;
  if exists (
    select 1 from public.invoices i
     where not i.is_void
       and ((p.booking_id is not null and i.booking_id = p.booking_id)
         or (p.hall_booking_id is not null and i.hall_booking_id = p.hall_booking_id))
  ) then
    raise exception 'PAYMENT_INVOICED' using hint = 'This booking now has an invoice. Void it before restoring this payment.';
  end if;

  perform set_config('yr.payment_change', 'restore', true);
  update public.payments
     set is_void = false, voided_at = null, voided_by = null, void_reason = null,
         deleted_at = null, deleted_by = null, delete_reason = null
   where id = p.id;
  perform set_config('yr.payment_change', '', true);
end;
$$;

-- -----------------------------------------------------------------------------
-- Owner-only permanent purge. NOT callable from the app: no grants to anon or
-- authenticated, and it refuses anyone except the database owner (postgres) or
-- a superuser. Only rows already soft-deleted can be purged. Invoices and the
-- activity log are never purged. Use for test data only; it cannot be undone.
-- -----------------------------------------------------------------------------
create or replace function public.admin_purge_deleted_record(p_table text, p_id uuid, p_confirm text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_super boolean;
  v_rows  int;
begin
  select rolsuper into v_super from pg_roles where rolname = current_user;
  if current_user <> 'postgres' and not coalesce(v_super, false) then
    raise exception 'OWNER_ONLY' using hint = 'Permanent purge can only be run by the database owner in the SQL Editor.';
  end if;
  if p_confirm is distinct from 'PURGE' then
    raise exception 'CONFIRM_REQUIRED' using hint = 'Type PURGE to confirm. This cannot be undone.';
  end if;

  if p_table = 'payments' then
    perform set_config('yr.payment_change', 'purge', true);
    delete from public.payments where id = p_id and deleted_at is not null;
    get diagnostics v_rows = row_count;
    perform set_config('yr.payment_change', '', true);
  elsif p_table = 'bookings' then
    delete from public.bookings where id = p_id and deleted_at is not null;
    get diagnostics v_rows = row_count;
  elsif p_table = 'hall_bookings' then
    delete from public.hall_bookings where id = p_id and deleted_at is not null;
    get diagnostics v_rows = row_count;
  else
    raise exception 'PURGE_TABLE_NOT_ALLOWED' using hint = 'Only payments, bookings and hall_bookings can be purged.';
  end if;

  if v_rows = 0 then
    raise exception 'NOT_DELETED_OR_MISSING' using hint = 'Only a deleted record can be purged. Check the id.';
  end if;
end;
$$;

revoke all on function public.admin_purge_deleted_record(text, uuid, text) from public, anon, authenticated;

-- Delete / restore grants (app calls these; each checks admin_assert()).
do $$
declare f text;
begin
  foreach f in array array[
    'admin_delete_booking(uuid, text, text)',
    'admin_restore_booking(uuid)',
    'admin_delete_hall_booking(uuid, text, text)',
    'admin_restore_hall_booking(uuid)',
    'admin_delete_payment(uuid, text, text)',
    'admin_restore_payment(uuid)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- Admin lists hide deleted records (they are visible only in the Deleted bin).
-- -----------------------------------------------------------------------------
create or replace view public.admin_payments
with (security_invoker = true)
as
select
  p.id, p.kind, p.amount,
  case when p.kind = 'refund' then -p.amount else p.amount end as net_amount,
  p.method, p.received_at, (p.received_at at time zone public.resort_tz())::date as received_on,
  p.note, p.is_void, p.voided_at, p.void_reason,
  case when p.booking_id is not null then 'room' else 'hall' end as subject,
  p.booking_id, p.hall_booking_id,
  coalesce(b.reference, hb.reference) as reference,
  g.full_name as guest_name, g.phone as guest_phone,
  rs.full_name as received_by_name, vs.full_name as voided_by_name
from public.payments p
left join public.bookings b on b.id = p.booking_id
left join public.hall_bookings hb on hb.id = p.hall_booking_id
left join public.guests g on g.id = coalesce(b.guest_id, hb.guest_id)
left join public.staff rs on rs.id = p.received_by
left join public.staff vs on vs.id = p.voided_by
where p.deleted_at is null;
comment on view public.admin_payments is 'Cash collections (rooms and hall), not deleted. security_invoker: admin only.';
revoke all on public.admin_payments from public, anon, authenticated;
grant select on public.admin_payments to authenticated;

create or replace view public.admin_hall_bookings
with (security_invoker = true)
as
select
  hb.id, hb.reference, hb.status, hb.source, hb.event_date, hb.start_time, hb.end_time, hb.ends_next_day,
  hb.booked_hours, hb.expected_attendees, hb.event_type, hb.organisation, hb.special_requirements,
  hb.pricing_unit, hb.rate,
  public.hall_charge(hb.pricing_unit, hb.rate, hb.booked_hours, hb.agreed_amount) as estimated_charge,
  hb.currency, hb.created_at,
  g.full_name as guest_name, g.phone as guest_phone, g.email as guest_email,
  hb.guest_id,
  hb.hall_id,
  hb.agreed_amount,
  hb.internal_notes,
  hb.buffer_minutes,
  lower(hb.event_period) as starts_at,
  upper(hb.event_period) as ends_at,
  upper(hb.blocked_period) as buffer_ends_at,
  hb.confirmed_at, cs.full_name as confirmed_by_name,
  hb.cancelled_at, xs.full_name as cancelled_by_name, hb.cancellation_reason,
  hb.actual_start_at, ss.full_name as started_by_name,
  hb.actual_end_at, es.full_name as ended_by_name,
  crs.full_name as created_by_name,
  tot.total, tot.amount_paid, tot.balance_due,
  inv.id as invoice_id, inv.invoice_number,
  hb.updated_at
from public.hall_bookings hb
join public.guests g on g.id = hb.guest_id
left join public.staff cs on cs.id = hb.confirmed_by
left join public.staff xs on xs.id = hb.cancelled_by
left join public.staff ss on ss.id = hb.started_by
left join public.staff es on es.id = hb.ended_by
left join public.staff crs on crs.id = hb.created_by
left join public.invoices inv on inv.hall_booking_id = hb.id and not inv.is_void
cross join lateral public.folio_totals('hall', hb.id) tot
where hb.deleted_at is null;
comment on view public.admin_hall_bookings is 'Admin view of function hall bookings with totals and who did what, not deleted. security_invoker: admin only.';
revoke all on public.admin_hall_bookings from public, anon, authenticated;
grant select on public.admin_hall_bookings to authenticated;

create or replace view public.admin_bookings
with (security_invoker = true)
as
select
  b.id,
  b.reference,
  b.status,
  b.source,
  b.check_in,
  b.check_out,
  b.nights,
  b.guests,
  b.price_per_night,
  b.currency,
  (b.price_per_night * b.nights)::numeric(12,2) as estimated_total,
  b.special_request,
  b.internal_notes,
  b.created_at,
  b.updated_at,
  b.confirmed_at,
  b.cancelled_at,
  b.cancellation_reason,
  b.actual_check_in_at,
  b.actual_check_out_at,
  g.id        as guest_id,
  g.full_name as guest_name,
  g.phone     as guest_phone,
  g.email     as guest_email,
  r.id        as room_id,
  r.name      as room_name,
  rt.id       as room_type_id,
  rt.name     as room_type_name,
  rt.slug     as room_type_slug,
  cs.full_name as confirmed_by_name,
  xs.full_name as cancelled_by_name,
  rt.max_guests as room_type_max_guests,
  ins.full_name as checked_in_by_name,
  outs.full_name as checked_out_by_name,
  (now() at time zone coalesce((select s.timezone from public.settings s limit 1), 'Asia/Kolkata'))::date as resort_today
from public.bookings b
join public.guests     g  on g.id  = b.guest_id
join public.rooms      r  on r.id  = b.room_id
join public.room_types rt on rt.id = b.room_type_id
left join public.staff cs   on cs.id   = b.confirmed_by
left join public.staff xs   on xs.id   = b.cancelled_by
left join public.staff ins  on ins.id  = b.checked_in_by
left join public.staff outs on outs.id = b.checked_out_by
where b.deleted_at is null;

revoke all on public.admin_bookings from public, anon, authenticated;
grant select on public.admin_bookings to authenticated;

-- -----------------------------------------------------------------------------
-- The deleted bin (admin only): everything soft-deleted, with who/when/why.
-- -----------------------------------------------------------------------------
create or replace function public.admin_deleted_bin(p_type text default null)
returns table (
  item_type     text,
  item_id       uuid,
  reference     text,
  description   text,
  deleted_at    timestamptz,
  deleted_by_name text,
  delete_reason text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.admin_assert();
  return query
  select 'booking'::text, b.id, b.reference::text, (g.full_name || ' · ' || r.name)::text,
         b.deleted_at, s.full_name, b.delete_reason
    from public.bookings b
    join public.guests g on g.id = b.guest_id
    join public.rooms r on r.id = b.room_id
    left join public.staff s on s.id = b.deleted_by
   where b.deleted_at is not null and (p_type is null or p_type = 'booking')
  union all
  select 'hall_booking', hb.id, hb.reference::text, (g.full_name || ' · ' || hb.event_date::text)::text,
         hb.deleted_at, s.full_name, hb.delete_reason
    from public.hall_bookings hb
    join public.guests g on g.id = hb.guest_id
    left join public.staff s on s.id = hb.deleted_by
   where hb.deleted_at is not null and (p_type is null or p_type = 'hall_booking')
  union all
  select 'payment', p.id, coalesce(b.reference, hb.reference)::text,
         (p.kind::text || ' · ₹' || p.amount::text)::text,
         p.deleted_at, s.full_name, p.delete_reason
    from public.payments p
    left join public.bookings b on b.id = p.booking_id
    left join public.hall_bookings hb on hb.id = p.hall_booking_id
    left join public.staff s on s.id = p.deleted_by
   where p.deleted_at is not null and (p_type is null or p_type = 'payment')
  order by 5 desc;
end;
$$;

revoke execute on function public.admin_deleted_bin(text) from public, anon;
grant  execute on function public.admin_deleted_bin(text) to authenticated;

-- -----------------------------------------------------------------------------
-- 5. Event types and event add-ons (catalogue; prices empty until the owner sets them)
-- -----------------------------------------------------------------------------
create table if not exists public.event_types (
  id           uuid primary key default gen_random_uuid(),
  name         text        not null unique check (length(trim(name)) between 1 and 60),
  sort_order   int         not null default 0,
  is_active    boolean     not null default true,
  deleted_at   timestamptz,
  deleted_by   uuid        references public.staff (id) on delete set null,
  delete_reason text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint event_types_delete_stamped check ((deleted_at is null) = (delete_reason is null))
);

create table if not exists public.event_add_ons (
  id           uuid primary key default gen_random_uuid(),
  name         text        not null check (length(trim(name)) between 1 and 80),
  price        numeric(10,2) check (price is null or price >= 0),   -- null = "To be provided by owner"
  sort_order   int         not null default 0,
  is_active    boolean     not null default true,
  deleted_at   timestamptz,
  deleted_by   uuid        references public.staff (id) on delete set null,
  delete_reason text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint event_add_ons_delete_stamped check ((deleted_at is null) = (delete_reason is null))
);

create trigger event_types_updated_at before update on public.event_types
  for each row execute function public.set_updated_at();
create trigger event_add_ons_updated_at before update on public.event_add_ons
  for each row execute function public.set_updated_at();

insert into public.event_types (name, sort_order) values
  ('Birthday Party', 1), ('Wedding', 2), ('Engagement', 3), ('Corporate Event', 4), ('Other', 5)
on conflict (name) do nothing;

insert into public.event_add_ons (name, sort_order) values
  ('Cake table', 1), ('Decoration', 2), ('Sound system', 3)
on conflict do nothing;

alter table public.event_types    enable row level security;
alter table public.event_add_ons  enable row level security;
revoke all on public.event_types, public.event_add_ons from public, anon, authenticated;
grant select on public.event_types, public.event_add_ons to anon, authenticated;

create policy "Public reads active event types" on public.event_types
  for select to anon, authenticated using (is_active and deleted_at is null);
create policy "Public reads active event add-ons" on public.event_add_ons
  for select to anon, authenticated using (is_active and deleted_at is null);
create policy "Admin reads all event types" on public.event_types
  for select to authenticated using (public.is_admin());
create policy "Admin reads all event add-ons" on public.event_add_ons
  for select to authenticated using (public.is_admin());

-- -----------------------------------------------------------------------------
-- 6. Room auto-allocation (read-only suggestion; staff confirm the booking)
-- -----------------------------------------------------------------------------
-- Active rooms with no live booking and no maintenance block overlapping the stay.
create or replace function public.admin_free_rooms(p_check_in date, p_check_out date)
returns table (room_id uuid, room_name text, max_guests int, sort_order int)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, r.name, t.max_guests, r.sort_order
    from public.rooms r
    join public.room_types t on t.id = r.room_type_id
   where r.status = 'active'
     and not exists (
       select 1 from public.bookings b
        where b.room_id = r.id and b.deleted_at is null
          and b.status in ('pending', 'confirmed', 'checked_in')
          and b.stay && daterange(p_check_in, p_check_out, '[)'))
     and not exists (
       select 1 from public.room_blocks rb
        where rb.room_id = r.id and rb.during && daterange(p_check_in, p_check_out, '[)'));
$$;
revoke all on function public.admin_free_rooms(date, date) from public, anon, authenticated;

create or replace function public.admin_auto_allocate_rooms(p_check_in date, p_check_out date, p_guests int)
returns table (
  allocated_room_id    uuid,
  allocated_room_name  text,
  allocated_max_guests int,
  allocation_reason    text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_free int;
begin
  perform public.admin_assert();
  if p_check_in is null or p_check_out is null or p_check_out <= p_check_in then
    raise exception 'INVALID_DATES';
  end if;
  if p_guests is null or p_guests < 1 then
    raise exception 'INVALID_GUESTS';
  end if;

  select coalesce(sum(f.max_guests), 0) into v_free from public.admin_free_rooms(p_check_in, p_check_out) f;
  if v_free < p_guests then
    raise exception 'NOT_ENOUGH_ROOMS' using
      hint = format('Only %s guest places are free on these dates; %s needed.', v_free, p_guests);
  end if;

  -- One room that fits everyone: the smallest free room that fits.
  if exists (select 1 from public.admin_free_rooms(p_check_in, p_check_out) f where f.max_guests >= p_guests) then
    return query
      select f.room_id, f.room_name, f.max_guests,
             format('%s fits %s guest%s', f.room_name, p_guests, case when p_guests = 1 then '' else 's' end)
        from public.admin_free_rooms(p_check_in, p_check_out) f
       where f.max_guests >= p_guests
       order by f.max_guests, f.sort_order
       limit 1;
    return;
  end if;

  -- Otherwise the fewest rooms: take the biggest free rooms until everyone is covered.
  return query
    with ranked as (
      select f.room_id, f.room_name, f.max_guests, f.sort_order,
             coalesce(sum(f.max_guests) over (
               order by f.max_guests desc, f.sort_order
               rows between unbounded preceding and 1 preceding), 0) as places_before
        from public.admin_free_rooms(p_check_in, p_check_out) f
    )
    select rk.room_id, rk.room_name, rk.max_guests,
           format('%s (sleeps %s) is needed to cover %s guests', rk.room_name, rk.max_guests, p_guests)
      from ranked rk
     where rk.places_before < p_guests
     order by rk.max_guests desc, rk.sort_order;
end;
$$;

revoke execute on function public.admin_auto_allocate_rooms(date, date, int) from public, anon;
grant  execute on function public.admin_auto_allocate_rooms(date, date, int) to authenticated;

-- -----------------------------------------------------------------------------
-- Notes for the owner
-- -----------------------------------------------------------------------------
comment on function public.admin_purge_deleted_record(text, uuid, text) is
  'OWNER ONLY, SQL editor only, TEST DATA. Permanently removes a soft-deleted payment, booking or hall booking. Cannot be undone. Never invoices or the activity log.';
