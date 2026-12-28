# Yerukola's Resort — v2 status (database phase: migrations 0013 + 0014)

## What is in this package
- `supabase/migrations/0013_v2_changes.sql`: five-room limit, soft delete/restore, owner-only purge, Deleted bin, event types, add-ons, room auto-allocation, new settings columns.
- `supabase/migrations/0014_day_out_sections_whole_resort.sql`: day-out bookings, partial function-hall sections, whole-resort group booking, section-aware hall overlap rule.
- `supabase/seed.sql`: seeds **five** rooms (Room 1–5).
- `supabase/tests/`: 12 SQL test files (10 existing, updated, plus `v2_soft_delete_and_rooms.sql` and `v3_day_out_sections_whole_resort.sql`).

## Tested
- Clean rebuild: migrations 0001–0014 applied in order on PostgreSQL 16 with a Supabase-style shim (auth, storage, roles). All 12 test files print PASSED.
- Earlier upgrade check (0013 on a seven-room database with a Room 6 booking) passed: Rooms 6–7 inactive, limit 5, booking kept.
- Not tested here: the React/Vite app. The npm registry was unreachable in the build environment, so the front-end has not been built or run.

## Fixed in 0014 during testing
- The old hall pre-check (`admin_hall_slot_problem`, migration 0012) treated the hall as one unit. It blocked any section booking while another section was booked. It is redefined in 0014 so overlap is decided per section by the `hall_bookings_section_guard` trigger (cleaning gap included).

## Done
1. Five-room limit: only active rooms count; closed rooms are kept, never deleted; `admin_add_room()` raises the limit.
2. Soft delete and restore for room bookings, hall bookings and payments (reason, who, when). Restore re-checks dates and money rules.
3. Deleted payments are stored as void with a "Deleted:" reason, so every existing total leaves them out. Direct edits and deletes are refused.
4. Owner-only permanent purge: `admin_purge_deleted_record()` (SQL Editor only, needs typing PURGE).
5. Deleted bin: `admin_deleted_bin()`.
6. Admin lists hide deleted records.
7. Event types and add-ons (Birthday Party, Wedding, Engagement, Corporate Event, Other; Cake table, Decoration, Sound system — prices empty).
8. Room auto-allocation: `admin_auto_allocate_rooms()`.
9. Settings columns: terms PDF path, invoice template, bank/UPI details, authorised signatory, website URL, day-out times.
10. Day-out bookings: `admin_set_day_out()` (turn on + price per room type), `admin_create_day_out()`. Same-day overlap refused; a day-out does not block the next day.
11. Partial hall booking: `admin_create_hall_section()`, `admin_create_hall_booking_in_section()`. Full hall blocks all sections; two different sections can run together; 30-minute gap kept per section.
12. Whole-resort booking: `admin_create_whole_resort_booking()` books every active room under one group; refused if any room is busy. Group delete/restore: `admin_delete_whole_resort_group()`, `admin_restore_whole_resort_group()`. A single room of a group cannot be deleted alone.

## Not done (needs the app / website; cannot be built here)
- Dashboard screens: Deleted bin page, delete buttons, add room, rename, photo changes, GST/tax page, terms PDF upload, check-in/check-out time settings, day-out and partial hall booking forms, whole-resort form, event type screens.
- Website: clear room cards, hall page, birthday package, terms link.
- Invoice templates (Modern, Classic, Minimal).

## Decisions to confirm (owner)
- Real check-in, check-out, day-out start and end times (the database refuses bookings until these are set).
- Hall section names and rates (for example Left, Right, Full Hall).
- GST rates and GSTIN (left empty; never guessed).
- Bank, UPI and authorised signatory details for invoices.
- Delete is a soft delete for bookings and payments only. Invoices and the activity log are never deleted.
- Restored bookings come back as Pending (cancelled → pending is the only allowed path).

## Deploy steps (Supabase SQL Editor)
1. Back up first: Supabase Dashboard → Database → Backups (or export your tables).
2. Run `supabase/migrations/0013_v2_changes.sql`, then `supabase/migrations/0014_day_out_sections_whole_resort.sql`, in that order. Run each one only once; do not re-run them on the live project.
3. In Settings, set check-in time, check-out time, day-out start and end times before creating any bookings.
4. Do NOT run the files in `supabase/tests/` on the live project. They insert test accounts into `auth.users` and test bookings. They are for a separate test copy of the project (a new Supabase project, or a local PostgreSQL). Each file rolls back and ends with "PASSED".
5. Front-end: the app code changes for the new screens are not in this package yet.
