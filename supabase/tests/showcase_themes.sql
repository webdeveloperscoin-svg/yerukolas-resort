-- =============================================================================
-- Yerukola’s Resort — physical-room showcase & theme tests (migration 0011)
--
-- Run AFTER migrations 0001–0011. Paste into the Supabase SQL editor, or:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/showcase_themes.sql
--
-- One transaction, ROLLED BACK at the end — no test data is left behind.
-- Success ends with: ALL SHOWCASE AND THEME TESTS PASSED
-- =============================================================================

begin;

-- Fixture (rolled back): the owner's stay times, which bookings need (0014). Not a real resort value.
update public.settings set check_in_time = coalesce(check_in_time, time '14:00'), check_out_time = coalesce(check_out_time, time '11:00'),
  day_out_start_time = coalesce(day_out_start_time, time '10:00'), day_out_end_time = coalesce(day_out_end_time, time '17:00');

insert into auth.users (id, email) values
  ('00000000-0000-4000-a100-000000000001', 'st-admin@example.invalid'),
  ('00000000-0000-4000-a100-000000000002', 'st-visitor@example.invalid');
insert into public.staff (id, full_name, email, is_active) values
  ('00000000-0000-4000-a100-000000000001', 'Showcase Admin', 'st-admin@example.invalid', true);
update public.settings set max_physical_rooms = (select count(*) from public.rooms) + 3;
insert into public.room_types (slug, name, base_price, max_guests, short_description, is_active, sort_order)
values ('zz-st-type', 'ZZ ST Type', 3000, 2, 'Test type line', true, 990);
insert into public.rooms (room_type_id, name, sort_order)
select t.id, 'ZZ ST Room ' || l, 900 + ascii(l) from public.room_types t, unnest(array['A','B','C']) l where t.slug = 'zz-st-type';
insert into public.guests (full_name, phone) values ('Secret Guest Name', '+919000000771');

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
create function pg_temp.pub(p_name text) returns text language sql as $$
  select status from public.public_rooms() where name = p_name $$;

-- fixtures: a checked-in guest in Room A, photos for A and B
do $$
declare t date := public.resort_today(); ty uuid := (select id from public.room_types where slug = 'zz-st-type');
        a uuid := (select id from public.rooms where name = 'ZZ ST Room A'); b uuid := (select id from public.rooms where name = 'ZZ ST Room B');
begin
  perform pg_temp.login('00000000-0000-4000-a100-000000000001');
  insert into public.bookings (reference, guest_id, room_type_id, room_id, check_in, check_out, guests, price_per_night)
  values ('ZZ-ST-SECRET', (select id from public.guests where phone = '+919000000771'), ty, a, t, t + 2, 2, 3000);
  update public.bookings set status = 'confirmed' where reference = 'ZZ-ST-SECRET';
  update public.bookings set status = 'checked_in', actual_check_in_at = now() where reference = 'ZZ-ST-SECRET';
  insert into public.room_images (room_id, storage_path, alt) values (a, 'rooms/' || a || '/a1.jpg', 'A bed'), (a, 'rooms/' || a || '/a2.jpg', 'A bath'),
                                                                       (b, 'rooms/' || b || '/b1.jpg', 'B view');
  perform set_config('test.a', a::text, true);
  perform set_config('test.b', b::text, true);
  perform set_config('test.c', (select id::text from public.rooms where name = 'ZZ ST Room C'), true);
  perform set_config('test.type', ty::text, true);
end $$;
select pg_temp.logout();

-- =============================================================================
-- S1  Public list: safe fields only
-- =============================================================================
set local role anon;
do $$
declare r record; js text;
begin
  select * into r from public.public_rooms() where name = 'ZZ ST Room A';
  if r.slug <> 'zz-st-room-a' or r.status <> 'available' or r.room_type_name <> 'ZZ ST Type' or r.max_guests <> 2
     or r.room_type_short_description <> 'Test type line' or not r.room_type_bookable then
    raise exception 'FAIL S1 row %', row_to_json(r);
  end if;
  if jsonb_array_length(r.photos) <> 2 or r.photos->0->>'alt' <> 'A bed' then raise exception 'FAIL S1 photos %', r.photos; end if;
  select string_agg(row_to_json(p)::text, ' ') into js from public.public_rooms() p;
  if js ~* '(ZZ-ST-SECRET|Secret Guest|9000000771|checked_in)' then raise exception 'FAIL S1 booking data leaked'; end if;
  if js like '%' || current_setting('test.a') || '"%' then raise exception 'FAIL S1 room id leaked'; end if;
  if (select count(*) from public.public_rooms() where name like 'Room %') <> 5 then raise exception 'FAIL S1 the 5 active rooms should be listed'; end if;
  perform pg_temp.expect('select 1 from public.rooms', 'permission denied for table rooms');
  perform pg_temp.expect('update public.rooms set show_on_website = false', 'permission denied for table rooms');
  raise notice 'PASS S1  public_rooms(): the 5 active rooms + test rooms, type, capacity, photos — no ids, guests or bookings; rooms table closed';
end $$;
reset role;

-- S2  Status mapping and visibility
do $$
begin
  update public.rooms set status = 'maintenance' where name = 'ZZ ST Room B';
  insert into public.room_blocks (room_id, start_date, end_date, reason) values (current_setting('test.c')::uuid, public.resort_today(), public.resort_today() + 1, 'paint');
end $$;
set local role anon;
do $$ begin
  if pg_temp.pub('ZZ ST Room B') <> 'maintenance' then raise exception 'FAIL S2 maintenance status'; end if;
  if pg_temp.pub('ZZ ST Room C') <> 'maintenance' then raise exception 'FAIL S2 block today → maintenance'; end if;
  if pg_temp.pub('ZZ ST Room A') <> 'available' then raise exception 'FAIL S2 occupied room must just say available (no occupancy shown)'; end if;
end $$;
reset role;
update public.rooms set status = 'inactive' where name = 'ZZ ST Room B';
update public.rooms set show_on_website = false where name = 'ZZ ST Room C';
set local role anon;
do $$ begin
  if exists (select 1 from public.public_rooms() where name in ('ZZ ST Room B', 'ZZ ST Room C')) then raise exception 'FAIL S2 inactive / hidden rooms listed'; end if;
  raise notice 'PASS S2  maintenance (status or block today) shown as maintenance; inactive and hidden rooms not listed';
end $$;
reset role;

-- S3  Photo files follow the showcase
set local role anon;
do $$ begin
  if not public.facility_image_is_public('rooms/' || current_setting('test.a') || '/a1.jpg') then raise exception 'FAIL S3 shown room photo should be public'; end if;
  if public.facility_image_is_public('rooms/' || current_setting('test.b') || '/b1.jpg') then raise exception 'FAIL S3 inactive room photo public'; end if;
  if public.facility_image_is_public('rooms/' || current_setting('test.a') || '/nope.jpg') then raise exception 'FAIL S3 unknown file public'; end if;
end $$;
reset role;
update public.room_types set is_active = false where slug = 'zz-st-type';
set local role anon;
do $$ begin
  if exists (select 1 from public.public_rooms() where name like 'ZZ ST Room%') then raise exception 'FAIL S3 rooms of a hidden room type listed'; end if;
  if public.facility_image_is_public('rooms/' || current_setting('test.a') || '/a1.jpg') then raise exception 'FAIL S3 hidden type photo public'; end if;
  raise notice 'PASS S3  room photo files are public only for rooms in the showcase (active type, shown, not inactive)';
end $$;
reset role;
update public.room_types set is_active = true where slug = 'zz-st-type';

-- S4  A room type without an active room is listed as not bookable
do $$ begin
  update public.rooms set status = 'maintenance' where name in ('ZZ ST Room A', 'ZZ ST Room C');   -- B is inactive
end $$;
set local role anon;
do $$ begin
  if (select room_type_bookable from public.public_rooms() where name = 'ZZ ST Room A') then raise exception 'FAIL S4 type with no active room bookable'; end if;
  if exists (select 1 from public.room_type_inventory() i join public.room_types t on t.id = i.room_type_id where t.slug = 'zz-st-type' and i.active_rooms > 0) then
    raise exception 'FAIL S4 inventory';
  end if;
  raise notice 'PASS S4  a room type with no active physical room is shown as not bookable';
end $$;
reset role;

-- S5  Web addresses: derived from the name; "physical" reserved for the showcase
do $$ begin
  update public.rooms set name = 'ZZ Garden Suite 9' where name = 'ZZ ST Room A';
  if (select public_slug from public.rooms where id = current_setting('test.a')::uuid) <> 'zz-garden-suite-9' then raise exception 'FAIL S5 slug'; end if;
  perform pg_temp.expect($q$update public.room_types set slug = 'physical' where slug = 'zz-st-type'$q$,
                         'new row for relation "room_types" violates check constraint "room_types_slug_not_reserved"');
  raise notice 'PASS S5  room web address follows its name; room type address "physical" is reserved';
end $$;

-- =============================================================================
-- S6  Theme
-- =============================================================================
set local role anon;
do $$ begin
  if (select content->>'theme' from public.site_sections where key = 'appearance') <> 'none' then raise exception 'FAIL S6 default theme'; end if;
  if (select content->>'title' from public.site_sections where key = 'home_physical_rooms') is null then raise exception 'FAIL S6 home section'; end if;
  perform pg_temp.expect($q$update public.site_sections set content = '{"theme":"ocean-ivory"}' where key = 'appearance'$q$, 'permission denied for table site_sections');
end $$;
reset role;
set local role authenticated;
select pg_temp.login('00000000-0000-4000-a100-000000000002');
do $$ declare n int; begin
  update public.site_sections set content = '{"theme":"ocean-ivory"}' where key = 'appearance';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL S6 non-staff changed the theme'; end if;
end $$;
select pg_temp.login('00000000-0000-4000-a100-000000000001');
do $$
declare t text;
begin
  foreach t in array array['ivory-gold', 'forest-cream', 'midnight-champagne', 'sand-olive', 'ocean-ivory', 'none'] loop
    update public.site_sections set content = jsonb_build_object('theme', t) where key = 'appearance';
    if (select content->>'theme' from public.site_sections where key = 'appearance') <> t then raise exception 'FAIL S6 theme %', t; end if;
  end loop;
  perform pg_temp.expect($q$update public.site_sections set content = '{"theme":"neon"}' where key = 'appearance'$q$,
                         'new row for relation "site_sections" violates check constraint "site_sections_theme_check"');
  perform pg_temp.expect($q$update public.site_sections set is_active = false where key = 'appearance'$q$,
                         'new row for relation "site_sections" violates check constraint "site_sections_theme_check"');
  update public.site_sections set content = '{"theme":"forest-cream"}' where key = 'appearance';
end $$;
reset role;
select pg_temp.logout();
set local role anon;
do $$ begin
  if (select content->>'theme' from public.site_sections where key = 'appearance') <> 'forest-cream' then raise exception 'FAIL S6 public sees saved theme'; end if;
  raise notice 'PASS S6  theme: public reads it, only an admin saves one of the 6 themes, unknown values refused';
  raise notice 'ALL SHOWCASE AND THEME TESTS PASSED';
end $$;
reset role;

rollback;
