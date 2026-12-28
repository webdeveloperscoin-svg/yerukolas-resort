-- =============================================================================
-- Yerukola’s Resort — website content, amenities, gallery, room types and
-- function hall tests (migration 0010)
--
-- Run AFTER migrations 0001–0010 and seed.sql. Paste into the Supabase SQL editor, or:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/site_content.sql
--
-- One transaction, ROLLED BACK at the end — no test data is left behind.
-- Success ends with: ALL WEBSITE CONTENT TESTS PASSED
-- =============================================================================

begin;

-- Fixture (rolled back): the owner's stay times, which bookings need (0014). Not a real resort value.
update public.settings set check_in_time = coalesce(check_in_time, time '14:00'), check_out_time = coalesce(check_out_time, time '11:00'),
  day_out_start_time = coalesce(day_out_start_time, time '10:00'), day_out_end_time = coalesce(day_out_end_time, time '17:00');

insert into auth.users (id, email) values
  ('00000000-0000-4000-a100-000000000001', 'sc-admin@example.invalid'),
  ('00000000-0000-4000-a100-000000000002', 'sc-visitor@example.invalid');
insert into public.staff (id, full_name, email, is_active) values
  ('00000000-0000-4000-a100-000000000001', 'Content Admin', 'sc-admin@example.invalid', true);
update public.function_halls set status = 'active', rate = null, pricing_unit = 'per_hour', min_hours = null, capacity = null;
update public.settings set hall_buffer_minutes = 30;
select set_config('test.today', public.resort_today()::text, true),
       set_config('test.hall', (select id::text from public.function_halls), true);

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
create function pg_temp.amenity(p_key text) returns uuid language sql as $$ select id from public.amenities where key = p_key $$;
create function pg_temp.d(p_days int) returns date language sql as $$ select current_setting('test.today')::date + p_days $$;

-- =============================================================================
-- C1–C2  Website sections
-- =============================================================================
select pg_temp.logout();
set local role anon;
do $$ begin
  if (select count(*) from public.site_sections where key not in ('home_physical_rooms', 'appearance')) <> 8 then raise exception 'FAIL C1 public should see 8 active sections'; end if;   -- (+2 from 0011)
  if (select content->>'heading' from public.site_sections where key = 'hero') <> 'Yerukola’s' then raise exception 'FAIL C1 hero seed'; end if;
  perform pg_temp.expect($q$update public.site_sections set content = '{}' where key = 'hero'$q$, 'permission denied for table site_sections');
  perform pg_temp.expect($q$update public.amenities set name = 'x'$q$, 'permission denied for table amenities');
  perform pg_temp.expect($q$update public.gallery_images set is_active = false$q$, 'permission denied for table gallery_images');
  perform pg_temp.expect($q$update public.function_halls set rate = 1$q$, 'permission denied for table function_halls');
  perform pg_temp.expect($q$insert into public.room_types (slug, name, base_price, max_guests) values ('zz-x', 'X', 1, 1)$q$, 'permission denied for table room_types');
  perform pg_temp.expect('select 1 from public.admin_hall_bookings', 'permission denied for view admin_hall_bookings');
  perform pg_temp.expect('select 1 from public.room_type_amenities', 'permission denied for table room_type_amenities');
  raise notice 'PASS C1  public reads website sections; cannot change sections, amenities, gallery, hall or room types';
end $$;
reset role;

set local role authenticated;
select pg_temp.login('00000000-0000-4000-a100-000000000002');
do $$ declare n int; begin
  update public.site_sections set content = '{"heading":"hacked"}' where key = 'hero';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL C2 non-staff changed a section'; end if;
  perform pg_temp.expect('select public.admin_set_hall_amenities(''{}'')', 'NOT_AUTHORIZED');
  perform pg_temp.expect('select public.admin_reorder_gallery(''{}'')', 'NOT_AUTHORIZED');
  perform pg_temp.expect(format('select public.admin_delete_room_type(%L)', gen_random_uuid()), 'NOT_AUTHORIZED');
  raise notice 'PASS C2  signed-in non-staff: no section changes, no admin functions';
end $$;
reset role;

-- =============================================================================
-- Admin
-- =============================================================================
set local role authenticated;
select pg_temp.login('00000000-0000-4000-a100-000000000001');

do $$
declare v timestamptz;
begin
  update public.site_sections set content = content || '{"heading":"Test Heading"}' where key = 'hero' returning updated_at into v;
  if (select updated_by from public.site_sections where key = 'hero') <> '00000000-0000-4000-a100-000000000001' then raise exception 'FAIL C3 updated_by'; end if;
  update public.site_sections set is_active = false where key = 'home_gallery';
  perform pg_temp.expect($q$insert into public.site_sections (key, label) values ('extra', 'x')$q$, 'permission denied for table site_sections');
  perform pg_temp.expect($q$delete from public.site_sections where key = 'footer'$q$, 'permission denied for table site_sections');
  perform pg_temp.expect($q$update public.site_sections set content = '[]' where key = 'footer'$q$, 'new row for relation "site_sections" violates check constraint%');
  raise notice 'PASS C3  admin edits section content and visibility (stamped); sections can''t be added, removed or made invalid';
end $$;
reset role;
select pg_temp.logout();
set local role anon;
do $$ begin
  if (select content->>'heading' from public.site_sections where key = 'hero') <> 'Test Heading' then raise exception 'FAIL C4 public sees new heading'; end if;
  if exists (select 1 from public.site_sections where key = 'home_gallery') then raise exception 'FAIL C4 hidden section visible'; end if;
  raise notice 'PASS C4  the public sees the new copy immediately; hidden sections are not served';
end $$;
reset role;

-- C5  Amenities: catalogue, links, cached names
set local role authenticated;
select pg_temp.login('00000000-0000-4000-a100-000000000001');
do $$
declare gc uuid := (select id from public.room_types where slug = 'garden-cottage'); new_a uuid; r jsonb;
begin
  insert into public.amenities (key, name, description, icon, sort_order, for_rooms) values ('mini-fridge', 'Mini fridge', 'A small fridge', 'Snowflake', 50, true)
  returning id into new_a;
  perform pg_temp.expect($q$insert into public.amenities (key, name) values ('mini-fridge-2', 'MINI FRIDGE')$q$, 'duplicate key value violates unique constraint "amenities_name_lower_key"');
  r := public.admin_set_room_type_amenities(gc, array[new_a, pg_temp.amenity('air-conditioned'), pg_temp.amenity('garden-verandah')]);
  if (select amenities from public.room_types where id = gc) <> array['Mini fridge', 'Air-conditioned', 'Garden verandah'] then
    raise exception 'FAIL C5 cache after set: %', (select amenities from public.room_types where id = gc);
  end if;
  if r->>'slug' <> 'garden-cottage' then raise exception 'FAIL C5 returns the row'; end if;
  update public.amenities set name = 'Mini refrigerator' where id = new_a;
  if (select amenities[1] from public.room_types where id = gc) <> 'Mini refrigerator' then raise exception 'FAIL C5 rename not propagated'; end if;
  update public.amenities set is_active = false where id = new_a;
  if (select 'Mini refrigerator' = any (amenities) from public.room_types where id = gc) then raise exception 'FAIL C5 archived still listed'; end if;
  update public.amenities set is_active = true where id = new_a;
  perform pg_temp.expect(format('delete from public.amenities where id = %L', new_a), 'update or delete on table "amenities" violates foreign key constraint%');
  perform pg_temp.expect(format($q$update public.room_types set amenities = '{X}' where id = %L$q$, gc), 'permission denied for table room_types');
  perform pg_temp.expect(format('select public.admin_set_room_type_amenities(%L, %L)', gc, array[gen_random_uuid()]), 'AMENITY_NOT_FOUND');
  -- an unused amenity can be deleted
  insert into public.amenities (key, name) values ('zz-temp', 'ZZ temp');
  delete from public.amenities where key = 'zz-temp';
  raise notice 'PASS C5  amenity catalogue: no duplicate names; room type links keep cached names in sync (order, rename, archive); used amenities can''t be deleted';
end $$;

-- C6  New room type: shown when active, bookable only with physical rooms
do $$
declare t uuid; r3 uuid := (select id from public.rooms where name = 'Room 3'); n int;
begin
  insert into public.room_types (slug, name, category, base_price, max_guests, is_active, sort_order)
  values ('premium-cottage', 'Premium Cottage', 'Cottage', 5200, 3, true, 40) returning id into t;
  if (select active_rooms from public.room_type_inventory() where room_type_id = t) <> 0 then raise exception 'FAIL C6 inventory 0'; end if;
  if (select available_rooms from public.get_availability(pg_temp.d(20), pg_temp.d(21), 2) where slug = 'premium-cottage') <> 0 then raise exception 'FAIL C6 not bookable yet'; end if;
  perform pg_temp.expect(format($q$select public.create_booking('premium-cottage', %L, %L, 2, 'Test Guest', '9000000777', null, null)$q$, pg_temp.d(20), pg_temp.d(21)), 'NO_AVAILABILITY');
  update public.rooms set room_type_id = t where id = r3;     -- Room 3 has no bookings
  if (select active_rooms from public.room_type_inventory() where room_type_id = t) <> 1 then raise exception 'FAIL C6 inventory 1'; end if;
  if (select available_rooms from public.get_availability(pg_temp.d(20), pg_temp.d(21), 2) where slug = 'premium-cottage') <> 1 then raise exception 'FAIL C6 bookable now'; end if;
  perform pg_temp.expect(format('select public.admin_delete_room_type(%L)', t), 'ROOM_TYPE_IN_USE');
  update public.rooms set room_type_id = (select id from public.room_types where slug = 'garden-cottage') where id = r3;
  if (select count(*) from public.rooms) <> 5 then raise exception 'FAIL C6 room count changed'; end if;
  perform public.admin_delete_room_type(t);
  if exists (select 1 from public.room_types where id = t) then raise exception 'FAIL C6 unused type not deleted'; end if;
  perform pg_temp.expect(format('select public.admin_delete_room_type(%L)', (select id from public.room_types where slug = 'garden-cottage')), 'ROOM_TYPE_IN_USE');
  raise notice 'PASS C6  new room type: listed when active, bookable only once a physical room is assigned; still 5 rooms; unused types removable, used ones kept';
end $$;

-- C7  Gallery
do $$
declare ids uuid[]; first_id uuid;
begin
  insert into public.gallery_images (src, alt, title, storage_path, sort_order)
  values ('https://example.invalid/storage/v1/object/public/gallery/images/1.jpg', 'Test photo', 'Test', 'images/1.jpg', 99);
  perform pg_temp.expect($q$insert into public.gallery_images (src, alt, storage_path) values ('x', 'y', '../evil.jpg')$q$, 'new row for relation "gallery_images" violates check constraint%');
  select array_agg(id order by sort_order desc) into ids from public.gallery_images;
  perform public.admin_reorder_gallery(ids);
  select id into first_id from public.gallery_images order by sort_order limit 1;
  if first_id <> ids[1] then raise exception 'FAIL C7 reorder'; end if;
  perform pg_temp.expect(format('select public.admin_reorder_gallery(%L)', ids[1:2]), 'GALLERY_CHANGED');
  update public.gallery_images set is_active = false where storage_path = 'images/1.jpg';
  raise notice 'PASS C7  gallery: uploaded photos recorded with their file, reorder (complete list only), deactivate';
end $$;
reset role;
select pg_temp.logout();
set local role anon;
do $$ begin
  if exists (select 1 from public.gallery_images where storage_path = 'images/1.jpg') then raise exception 'FAIL C8 inactive gallery photo visible'; end if;
  raise notice 'PASS C8  the public sees active gallery photos only, in the saved order';
end $$;
reset role;

-- C9  Function hall details, amenities, blocks
set local role authenticated;
select pg_temp.login('00000000-0000-4000-a100-000000000001');
do $$
declare h uuid := current_setting('test.hall')::uuid; r jsonb;
begin
  update public.function_halls set name = 'Test Hall', capacity = 200, capacity_note = 'Seated', pricing_unit = 'per_hour', rate = 2000, min_hours = 3,
         description = array['A large hall.'] where id = h;
  r := public.admin_set_hall_amenities(array[pg_temp.amenity('air-conditioned')]);
  if (select amenities from public.function_halls) <> array['Air-conditioned'] then raise exception 'FAIL C9 hall amenity cache'; end if;
  perform pg_temp.expect(format($q$update public.function_halls set amenities = '{X}' where id = %L$q$, h), 'permission denied for table function_halls');
  perform pg_temp.expect($q$insert into public.function_halls (slug, name) values ('second-hall', 'Second')$q$, 'permission denied for table function_halls');
  insert into public.hall_blocks (hall_id, starts_at, ends_at, reason) values (h, pg_temp.d(30) + time '09:00', pg_temp.d(30) + time '18:00', 'Repainting');
  raise notice 'PASS C9  admin edits hall details, amenities (cached), maintenance blocks; still a single hall';
end $$;
reset role;

-- C10  Public hall view, availability, pending request, overlap
select pg_temp.logout();
set local role anon;
do $$
declare a jsonb; b jsonb; ref text;
begin
  if (select name || '|' || rate || '|' || capacity from public.function_halls) <> 'Test Hall|2000.00|200' then raise exception 'FAIL C10 public hall details'; end if;
  a := public.check_hall_availability(pg_temp.d(10), '10:00', '14:00');
  if not (a->>'available')::boolean or (a->>'estimated_charge')::numeric <> 8000 then raise exception 'FAIL C10 availability %', a; end if;
  a := public.check_hall_availability(pg_temp.d(10), '10:00', '11:00');
  if a->>'code' <> 'BELOW_MIN_HOURS' then raise exception 'FAIL C10 min hours %', a; end if;
  a := public.check_hall_availability(pg_temp.d(30), '10:00', '14:00');
  if a->>'code' <> 'HALL_BLOCKED' then raise exception 'FAIL C10 block %', a; end if;
  b := public.create_hall_booking(pg_temp.d(10), '10:00', '14:00', 150, 'Event Guest', '9000000888', null, 'Wedding', null, null);
  ref := b->>'reference';
  if b->>'status' <> 'pending' or (b->>'estimated_charge')::numeric <> 8000 then raise exception 'FAIL C10 request %', b; end if;
  a := public.check_hall_availability(pg_temp.d(10), '14:10', '18:00');     -- inside the 30-minute buffer
  if a->>'code' <> 'HALL_BOOKED' then raise exception 'FAIL C10 buffer overlap %', a; end if;
  perform pg_temp.expect(format($q$select public.create_hall_booking(%L, '12:00', '16:00', 50, 'Other Guest', '9000000889', null, null, null, null)$q$, pg_temp.d(10)), 'HALL_BOOKED');
  perform pg_temp.expect(format($q$select public.create_hall_booking(%L, '10:00', '14:00', 500, 'Big Party', '9000000890', null, null, null, null)$q$, pg_temp.d(12)), 'TOO_MANY_ATTENDEES');
  perform pg_temp.expect('select 1 from public.hall_bookings', 'permission denied for table hall_bookings');
  perform set_config('test.hall_ref', ref, true);
  raise notice 'PASS C10 public hall page data, estimate, min hours, block, pending request, overlap + buffer refused; requests stay private';
end $$;
reset role;
set local role authenticated;
select pg_temp.login('00000000-0000-4000-a100-000000000001');
do $$ begin
  if (select status::text || '|' || guest_name from public.admin_hall_bookings where reference = current_setting('test.hall_ref')) <> 'pending|Event Guest' then
    raise exception 'FAIL C11 admin hall view';
  end if;
  update public.function_halls set status = 'maintenance';
  raise notice 'PASS C11 the admin sees the request in admin_hall_bookings';
end $$;
reset role;
select pg_temp.logout();
set local role anon;
do $$ begin
  if (public.check_hall_availability(pg_temp.d(15), '10:00', '14:00'))->>'code' <> 'HALL_CLOSED' then raise exception 'FAIL C12 closed'; end if;
  raise notice 'PASS C12 a hall under maintenance takes no requests';
  raise notice 'ALL WEBSITE CONTENT TESTS PASSED';
end $$;
reset role;

rollback;
