-- =============================================================================
-- Yerukola’s Resort — physical room & function hall photo tests (migration 0009)
--
-- Run AFTER migrations 0001–0009. Paste into the Supabase SQL editor, or:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/facility_images.sql
--
-- One transaction, ROLLED BACK at the end — no test data is left behind.
-- (Only database rows are tested here; no Storage files are created.)
-- Success ends with: ALL FACILITY PHOTO TESTS PASSED
-- =============================================================================

begin;

-- Fixture (rolled back): the owner's stay times, which bookings need (0014). Not a real resort value.
update public.settings set check_in_time = coalesce(check_in_time, time '14:00'), check_out_time = coalesce(check_out_time, time '11:00'),
  day_out_start_time = coalesce(day_out_start_time, time '10:00'), day_out_end_time = coalesce(day_out_end_time, time '17:00');

insert into auth.users (id, email) values
  ('00000000-0000-4000-f000-000000000001', 'fi-admin@example.invalid'),
  ('00000000-0000-4000-f000-000000000002', 'fi-visitor@example.invalid');
insert into public.staff (id, full_name, email, is_active) values
  ('00000000-0000-4000-f000-000000000001', 'Photo Admin', 'fi-admin@example.invalid', true);
update public.settings set max_physical_rooms = (select count(*) from public.rooms) + 2;
insert into public.room_types (slug, name, base_price, max_guests, sort_order) values ('zz-fi-type', 'ZZ FI Type', 1000, 2, 999);
insert into public.rooms (room_type_id, name, sort_order)
select t.id, 'ZZ FI Room ' || l, ascii(l) from public.room_types t, unnest(array['A','B']) l where t.slug = 'zz-fi-type';
update public.function_halls set status = 'active';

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
select set_config('test.room_a', (select id::text from public.rooms where name = 'ZZ FI Room A'), true),
       set_config('test.room_b', (select id::text from public.rooms where name = 'ZZ FI Room B'), true),
       set_config('test.hall', (select id::text from public.function_halls limit 1), true);
create function pg_temp.room(p_l text) returns uuid language sql as $$ select current_setting('test.room_' || lower(p_l))::uuid $$;
create function pg_temp.hall() returns uuid language sql as $$ select current_setting('test.hall')::uuid $$;
create function pg_temp.order_of(p_room uuid) returns text language sql as $$
  select string_agg(alt, ',' order by sort_order) from public.room_images where room_id = p_room $$;

-- =============================================================================
-- P1  Public visitors
-- =============================================================================
select pg_temp.logout();
set local role anon;
do $$ begin
  perform pg_temp.expect('select 1 from public.room_images', 'permission denied for table room_images');
  perform pg_temp.expect(format($q$insert into public.function_hall_images (hall_id, storage_path) values (%L, %L)$q$, pg_temp.hall(), 'hall/' || pg_temp.hall() || '/x.jpg'),
                         'permission denied for table function_hall_images');
  perform pg_temp.expect(format('select public.admin_reorder_room_images(%L, %L)', pg_temp.room('A'), '{}'), 'permission denied for function admin_reorder_room_images');
  raise notice 'PASS P1  public visitors cannot read room photos, add hall photos or reorder';
end $$;
reset role;

-- P2  Logged-in non-staff
set local role authenticated;
select pg_temp.login('00000000-0000-4000-f000-000000000002');
do $$ begin
  perform pg_temp.expect(format($q$insert into public.room_images (room_id, storage_path) values (%L, %L)$q$, pg_temp.room('A'), 'rooms/' || pg_temp.room('A') || '/x.jpg'),
                         'new row violates row-level security policy for table "room_images"');
  perform pg_temp.expect(format('select public.admin_reorder_hall_images(%L, %L)', pg_temp.hall(), '{}'), 'NOT_AUTHORIZED');
  raise notice 'PASS P2  signed-in non-staff cannot add or reorder photos';
end $$;
reset role;

-- =============================================================================
-- Admin
-- =============================================================================
set local role authenticated;
select pg_temp.login('00000000-0000-4000-f000-000000000001');

-- P3  Adding photos: appended in order, path must belong to the room, can't be moved later
do $$
declare a uuid := pg_temp.room('A'); b uuid := pg_temp.room('B'); id1 uuid;
begin
  insert into public.room_images (room_id, storage_path, alt) values (a, 'rooms/' || a || '/1.jpg', 'a1') returning id into id1;
  insert into public.room_images (room_id, storage_path, alt) values (a, 'rooms/' || a || '/2.jpg', 'a2'), (a, 'rooms/' || a || '/3.webp', 'a3');
  insert into public.room_images (room_id, storage_path, alt) values (b, 'rooms/' || b || '/1.png', 'b1');
  if pg_temp.order_of(a) <> 'a1,a2,a3' or (select string_agg(sort_order::text, ',' order by sort_order) from public.room_images where room_id = a) <> '0,1,2' then
    raise exception 'FAIL P3 append order %', pg_temp.order_of(a);
  end if;
  if (select created_by from public.room_images where id = id1) <> '00000000-0000-4000-f000-000000000001' then raise exception 'FAIL P3 created_by'; end if;
  perform pg_temp.expect(format($q$insert into public.room_images (room_id, storage_path) values (%L, %L)$q$, a, 'rooms/' || b || '/evil.jpg'),
                         'new row for relation "room_images" violates check constraint "room_images_path_check"');
  perform pg_temp.expect(format($q$insert into public.room_images (room_id, storage_path) values (%L, %L)$q$, a, 'rooms/' || a || '/../x.jpg'),
                         'new row for relation "room_images" violates check constraint "room_images_path_check"');
  perform pg_temp.expect(format($q$insert into public.room_images (room_id, storage_path) values (%L, %L)$q$, a, 'rooms/' || a || '/1.jpg'),
                         'duplicate key value violates unique constraint "room_images_storage_path_key"');
  perform pg_temp.expect(format($q$update public.room_images set storage_path = 'rooms/x' where id = %L$q$, id1), 'permission denied for table room_images');
  perform pg_temp.expect(format($q$update public.room_images set room_id = %L where id = %L$q$, b, id1), 'permission denied for table room_images');
  perform pg_temp.expect(format($q$update public.room_images set sort_order = 9 where id = %L$q$, id1), 'permission denied for table room_images');
  update public.room_images set alt = 'Bed and window' where id = id1;
  perform pg_temp.expect(format($q$update public.room_images set alt = repeat('x', 161) where id = %L$q$, id1),
                         'new row for relation "room_images" violates check constraint "room_images_alt_check"');
  update public.room_images set alt = 'a1' where id = id1;
  raise notice 'PASS P3  photos append in order; path must be in the room''s own folder; path/room/order not directly editable; alt editable';
end $$;

-- P4  Rooms are independent; reorder / main photo
do $$
declare a uuid := pg_temp.room('A'); b uuid := pg_temp.room('B'); ids uuid[];
begin
  if (select count(*) from public.room_images where room_id = b) <> 1 then raise exception 'FAIL P4 room B count'; end if;
  select array_agg(id order by sort_order desc) into ids from public.room_images where room_id = a;   -- a3, a2, a1
  if public.admin_reorder_room_images(a, ids) <> 3 or pg_temp.order_of(a) <> 'a3,a2,a1' then raise exception 'FAIL P4 reorder %', pg_temp.order_of(a); end if;
  if (select primary_image_path from public.admin_rooms where id = a) <> 'rooms/' || a || '/3.webp' then raise exception 'FAIL P4 primary path'; end if;
  if (select image_count from public.admin_rooms where id = a) <> 3 or (select image_count from public.admin_rooms where id = b) <> 1 then raise exception 'FAIL P4 counts'; end if;
  -- incomplete list, another room's photo, duplicates → refused, nothing changed
  perform pg_temp.expect(format('select public.admin_reorder_room_images(%L, %L)', a, ids[1:2]), 'PHOTOS_CHANGED');
  perform pg_temp.expect(format('select public.admin_reorder_room_images(%L, %L)', a,
                                array[ids[1], ids[2], (select id from public.room_images where room_id = b)]), 'PHOTOS_CHANGED');
  perform pg_temp.expect(format('select public.admin_reorder_room_images(%L, %L)', a, array[ids[1], ids[1], ids[2]]), 'PHOTOS_CHANGED');
  if pg_temp.order_of(a) <> 'a3,a2,a1' or pg_temp.order_of(b) <> 'b1' then raise exception 'FAIL P4 order changed by refused calls'; end if;
  raise notice 'PASS P4  each room has its own photos; reorder sets the main photo; bad lists refused';
end $$;

-- P5  Delete a photo; rooms stay undeletable
do $$
declare a uuid := pg_temp.room('A'); n int;
begin
  delete from public.room_images where room_id = a and alt = 'a2';
  get diagnostics n = row_count;
  if n <> 1 or pg_temp.order_of(a) <> 'a3,a1' then raise exception 'FAIL P5 delete'; end if;
  insert into public.room_images (room_id, storage_path, alt) values (a, 'rooms/' || a || '/4.jpg', 'a4');
  if pg_temp.order_of(a) <> 'a3,a1,a4' then raise exception 'FAIL P5 append after delete %', pg_temp.order_of(a); end if;
  perform pg_temp.expect(format('delete from public.rooms where id = %L', a), 'permission denied for table rooms');
  raise notice 'PASS P5  photo delete keeps the order; physical rooms still cannot be deleted';
end $$;

-- P6  Function hall photos
do $$
declare h uuid := pg_temp.hall(); ids uuid[];
begin
  insert into public.function_hall_images (hall_id, storage_path, alt) values
    (h, 'hall/' || h || '/stage.jpg', 'h1'), (h, 'hall/' || h || '/tables.jpg', 'h2');
  perform pg_temp.expect(format($q$insert into public.function_hall_images (hall_id, storage_path) values (%L, %L)$q$, h, 'rooms/' || h || '/x.jpg'),
                         'new row for relation "function_hall_images" violates check constraint "function_hall_images_path_check"');
  select array_agg(id order by sort_order desc) into ids from public.function_hall_images where hall_id = h;
  perform public.admin_reorder_hall_images(h, ids);
  if (select string_agg(alt, ',' order by sort_order) from public.function_hall_images) <> 'h2,h1' then raise exception 'FAIL P6 hall reorder'; end if;
  raise notice 'PASS P6  hall photos: add, own folder only, reorder';
end $$;
reset role;

-- P7  Public sees hall photos only while the hall is active; never room photos
select pg_temp.logout();
set local role anon;
do $$ begin
  if (select count(*) from public.function_hall_images) <> 2 then raise exception 'FAIL P7 public should see 2 hall photos'; end if;
  if not public.facility_image_is_public('hall/' || pg_temp.hall() || '/stage.jpg') then raise exception 'FAIL P7 file should be public'; end if;
  if public.facility_image_is_public('rooms/' || '00000000-0000-0000-0000-000000000000' || '/1.jpg') then raise exception 'FAIL P7 room file public'; end if;
end $$;
reset role;
update public.function_halls set status = 'maintenance';
set local role anon;
do $$ begin
  if (select count(*) from public.function_hall_images) <> 0 then raise exception 'FAIL P7 maintenance hall photos visible'; end if;
  if public.facility_image_is_public('hall/' || pg_temp.hall() || '/stage.jpg') then raise exception 'FAIL P7 maintenance file public'; end if;
end $$;
reset role;
update public.function_halls set status = 'inactive';
set local role anon;
do $$ begin
  if (select count(*) from public.function_hall_images) <> 0 then raise exception 'FAIL P7 inactive hall photos visible'; end if;
  raise notice 'PASS P7  public reads hall photos (rows and files) only while the hall is active, never room photos';
end $$;
reset role;
set local role authenticated;
select pg_temp.login('00000000-0000-4000-f000-000000000001');
do $$ begin
  if (select count(*) from public.function_hall_images) <> 2 then raise exception 'FAIL P8 admin should still see hall photos'; end if;
  raise notice 'PASS P8  the admin still manages hall photos while the hall is inactive';
end $$;
reset role;

-- P9  Photo limit
set local role authenticated;
select pg_temp.login('00000000-0000-4000-f000-000000000001');
do $$
declare b uuid := pg_temp.room('B');
begin
  insert into public.room_images (room_id, storage_path) select b, 'rooms/' || b || '/n' || g || '.jpg' from generate_series(2, 30) g;
  perform pg_temp.expect(format($q$insert into public.room_images (room_id, storage_path) values (%L, %L)$q$, b, 'rooms/' || b || '/n31.jpg'), 'TOO_MANY_PHOTOS');
  raise notice 'PASS P9  at most 30 photos per room';
  raise notice 'ALL FACILITY PHOTO TESTS PASSED';
end $$;
reset role;

rollback;
