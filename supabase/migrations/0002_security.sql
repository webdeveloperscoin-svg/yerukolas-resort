-- =============================================================================
-- Yerukola’s Resort — 0002 security
--
-- Model:
--   * anon (public website visitors) may READ only: active room types, the
--     function hall (unless inactive), amenities, gallery images and the
--     settings row. Nothing else.
--   * Guests, room & hall bookings, rooms, blocks, charges, payments,
--     invoices and staff are invisible to the public. Public room and hall
--     requests are created only through the SECURITY DEFINER functions in 0003.
--   * Logged-in users get access only if they are an active row in
--     public.staff (admin). A stray signed-up account sees nothing.
--   * Staff rows are managed from the SQL editor only.
--   * The function hall row can be edited by the admin but never created or
--     deleted through the API, so there is always exactly one.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Helper: is the current user an active admin?
-- -----------------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.staff s
    where s.id = auth.uid() and s.is_active and s.role = 'admin'
  );
$$;
comment on function public.is_admin() is 'True when the logged-in user is an active admin in public.staff.';

-- -----------------------------------------------------------------------------
-- Enable RLS everywhere
-- -----------------------------------------------------------------------------
alter table public.settings         enable row level security;
alter table public.staff            enable row level security;
alter table public.guests           enable row level security;
alter table public.room_types       enable row level security;
alter table public.rooms            enable row level security;
alter table public.room_blocks      enable row level security;
alter table public.bookings         enable row level security;
alter table public.function_halls   enable row level security;
alter table public.hall_blocks      enable row level security;
alter table public.hall_bookings    enable row level security;
alter table public.booking_charges  enable row level security;
alter table public.payments         enable row level security;
alter table public.invoice_counters enable row level security;
alter table public.invoices         enable row level security;
alter table public.amenities        enable row level security;
alter table public.gallery_images   enable row level security;

-- -----------------------------------------------------------------------------
-- Table privileges (defence in depth on top of RLS)
-- Supabase grants ALL on new public tables to anon/authenticated by default.
-- -----------------------------------------------------------------------------
revoke all on table
  public.staff, public.guests, public.rooms, public.room_blocks, public.bookings,
  public.hall_blocks, public.hall_bookings,
  public.booking_charges, public.payments, public.invoice_counters, public.invoices
from anon;

revoke insert, update, delete, truncate, references, trigger on table
  public.settings, public.room_types, public.function_halls, public.amenities, public.gallery_images
from anon;

-- Written only by functions in 0003 / the SQL editor
revoke all on table public.invoice_counters from authenticated;
revoke insert, update, delete, truncate on table public.invoices      from authenticated;
revoke insert, update, delete, truncate on table public.staff         from authenticated;
revoke insert, delete, truncate         on table public.function_halls from authenticated;  -- exactly one hall
revoke insert, delete, truncate         on table public.settings       from authenticated;  -- exactly one row

-- -----------------------------------------------------------------------------
-- Public content: readable by everyone, edited by admin
-- -----------------------------------------------------------------------------
create policy "Public can read settings"
  on public.settings for select to anon, authenticated using (true);
create policy "Admin can update settings"
  on public.settings for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy "Public can read active room types"
  on public.room_types for select to anon, authenticated
  using (is_active or public.is_admin());
create policy "Admin manages room types"
  on public.room_types for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy "Public can read the function hall"
  on public.function_halls for select to anon, authenticated
  using (status <> 'inactive' or public.is_admin());
create policy "Admin updates the function hall"
  on public.function_halls for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy "Public can read active amenities"
  on public.amenities for select to anon, authenticated
  using (is_active or public.is_admin());
create policy "Admin manages amenities"
  on public.amenities for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy "Public can read active gallery images"
  on public.gallery_images for select to anon, authenticated
  using (is_active or public.is_admin());
create policy "Admin manages gallery images"
  on public.gallery_images for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- -----------------------------------------------------------------------------
-- Private operational data: admin only
-- -----------------------------------------------------------------------------
create policy "Admin manages guests"
  on public.guests for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy "Admin manages rooms"
  on public.rooms for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy "Admin manages room blocks"
  on public.room_blocks for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy "Admin manages room bookings"
  on public.bookings for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy "Admin manages hall blocks"
  on public.hall_blocks for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy "Admin manages hall bookings"
  on public.hall_bookings for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy "Admin manages booking charges"
  on public.booking_charges for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Payments: admin may add and void, never delete (keeps the cash trail).
create policy "Admin reads payments"
  on public.payments for select to authenticated using (public.is_admin());
create policy "Admin records payments"
  on public.payments for insert to authenticated
  with check (public.is_admin() and received_by = auth.uid());
create policy "Admin voids payments"
  on public.payments for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
revoke delete, truncate on table public.payments from authenticated;

create policy "Admin reads invoices"
  on public.invoices for select to authenticated using (public.is_admin());

create policy "Staff can read own row; admin reads all"
  on public.staff for select to authenticated
  using (id = auth.uid() or public.is_admin());

-- invoice_counters: no policies → only SECURITY DEFINER functions touch it.

-- -----------------------------------------------------------------------------
-- Function privileges (functions are executable by PUBLIC by default)
-- -----------------------------------------------------------------------------
revoke execute on function public.set_updated_at()                  from public, anon, authenticated;
revoke execute on function public.rooms_enforce_limit()             from public, anon, authenticated;
revoke execute on function public.bookings_status_workflow()        from public, anon, authenticated;
revoke execute on function public.bookings_check_room_blocks()      from public, anon, authenticated;
revoke execute on function public.room_blocks_check_bookings()      from public, anon, authenticated;
revoke execute on function public.hall_bookings_status_workflow()   from public, anon, authenticated;
revoke execute on function public.hall_bookings_check_blocks()      from public, anon, authenticated;
revoke execute on function public.hall_blocks_check_bookings()      from public, anon, authenticated;
revoke execute on function public.payments_protect()                from public, anon, authenticated;
revoke execute on function public.invoices_protect()                from public, anon, authenticated;
grant  execute on function public.is_admin() to anon, authenticated;   -- used inside RLS policies
-- public.hall_slot_range() stays executable: a pure date/time helper used by generated columns.

-- -----------------------------------------------------------------------------
-- Storage buckets (public read, admin write)
-- -----------------------------------------------------------------------------
do $buckets$
begin
  insert into storage.buckets (id, name, public)
  values ('room-images', 'room-images', true),
         ('hall-images', 'hall-images', true),
         ('gallery', 'gallery', true)
  on conflict (id) do nothing;
exception
  when insufficient_privilege or undefined_table then
    raise notice 'Bucket creation skipped (%). Create public buckets "room-images", "hall-images" and "gallery" in the dashboard.', sqlerrm;
end;
$buckets$;

-- Wrapped so the migration still succeeds if your project restricts storage
-- policy DDL from SQL; then create the same policies in Dashboard → Storage → Policies.
do $storage$
begin
  execute $p$
    create policy "Public reads resort images" on storage.objects
      for select to anon, authenticated
      using (bucket_id in ('room-images', 'hall-images', 'gallery'))
  $p$;
  execute $p$
    create policy "Admin uploads resort images" on storage.objects
      for insert to authenticated
      with check (bucket_id in ('room-images', 'hall-images', 'gallery') and public.is_admin())
  $p$;
  execute $p$
    create policy "Admin updates resort images" on storage.objects
      for update to authenticated
      using (bucket_id in ('room-images', 'hall-images', 'gallery') and public.is_admin())
      with check (bucket_id in ('room-images', 'hall-images', 'gallery') and public.is_admin())
  $p$;
  execute $p$
    create policy "Admin deletes resort images" on storage.objects
      for delete to authenticated
      using (bucket_id in ('room-images', 'hall-images', 'gallery') and public.is_admin())
  $p$;
exception
  when insufficient_privilege or undefined_table or duplicate_object then
    raise notice 'Storage policies skipped (%). Create them in Dashboard → Storage → Policies — see README.', sqlerrm;
end;
$storage$;
