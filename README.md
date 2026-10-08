# Yerukola’s Resort — website

React + Vite + Tailwind CSS v4 + React Router + Lucide icons, with Supabase (PostgreSQL) as the backend.
**Current state:** the whole public website is admin-controlled — every page reads its content from Supabase
(rooms, prices, photos, amenities, gallery, the function hall, the home/about/contact/footer copy and the contact
details). Guest-room booking requests and function-hall requests are saved in Supabase as **pending**
(availability is checked live). Staff sign in at **`/admin`** to manage bookings (confirm, cancel, assign rooms,
check-in/out), billing (extras, discounts, GST, cash payments), invoices, settings, room types and the 7 physical
rooms, the function hall, the website content, amenities, the gallery and the website theme (Appearance). The 7 physical
rooms also have a public showcase (`/rooms/physical`). Guests are read-only. Walk-in/phone
booking creation, hall booking management (confirm/cancel/billing) and reports are not built yet.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173 — placeholder markers visible
npm run build      # production build in dist/ — placeholder markers hidden
npm run preview
```

Requires Node 18+.

### Connect to Supabase (required)

Create a file named **`.env.local`** in the project root (next to `package.json`), with:

```bash
VITE_SUPABASE_URL=https://<your-project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

Find both in the Supabase dashboard → **Project Settings → API** (URL) and **API Keys → Publishable key**.
`.env.local` is git-ignored. Restart `npm run dev` after creating or changing it.

- Use only the **publishable** key. Never put a secret / `service_role` key in this project — every `VITE_`
  variable is visible in the browser. The app refuses to connect if it detects a secret key.
- Without `.env.local`, `npm run dev` falls back to the placeholder data in `src/data/` (with a console
  warning); a production build shows “couldn’t load” messages instead, so a misconfigured deploy is obvious.
- On hosting (Vercel, Netlify, …) add the same two variables in the site’s environment settings.

## Pages

| Route | Page |
|---|---|
| `/` | Home — hero, availability bar, intro, rooms, amenities, gallery, reservation CTA |
| `/rooms` | All rooms (editorial list) |
| `/rooms/:slug` | Room details — gallery + lightbox, amenities, date picker, live estimate |
| `/rooms/physical` | “Our rooms” — the resort’s physical rooms (Room 1–7) with their own photos, room type, capacity and whether each is in service |
| `/rooms/physical/:room` | One physical room — photos, room type, amenities, capacity; links to book its room type |
| `/amenities` | Amenities |
| `/function-hall` | The function hall — photos, capacity, pricing, amenities, day availability, live estimate, request form (saved as pending) |
| `/gallery` | Filterable editorial gallery + lightbox |
| `/about` | About the resort |
| `/contact` | Call / WhatsApp / address, WhatsApp enquiry form, map placeholder |
| `/booking` | Booking form with nights, price per night, estimated total |
| `/booking/confirmation` | Confirmation with reference, details, cash-at-resort note |
| `/admin/login` | Staff sign-in (see **Admin area** below) |
| `/admin`, `/admin/bookings…`, `/admin/rooms…`, `/admin/function-hall`, `/admin/guests`, `/admin/invoices…`, `/admin/content`, `/admin/amenities`, `/admin/gallery`, `/admin/settings` | Admin area — active staff only |

## Where things live

```
src/
  config/site.js          payment method, nav, and FALLBACK contact details (live ones come from settings)
  data/                   rooms.js, amenities.js, gallery.js, content.js  ← fallbacks only (no Supabase in dev / load failure)
  hooks/useResortData.js  useRooms / useRoom / useAmenities / useGallery / useSiteContent / useContact /
                          useHall / useHallPhotos + booking & hall functions  ← the ONLY public data entry point
  lib/booking.js          validation, nights, estimate, confirmation URL, server error → field map
  lib/dates.js, format.js date + ₹ formatting (en-IN)
  components/
    layout/               Navbar, Footer, Wordmark, Layout, ScrollToTop
    ui/                   Button, SectionHeading, PageHero, Field, Price, Reveal, Placeholder
    BookingBar, RoomCard, AmenityItem, Gallery (+ Lightbox), MapPanel, ReserveBand
  pages/                  one file per route
  admin/                  the admin area (separate bundle, loaded only on /admin)
    AdminEntry.jsx        lazy loader used by App.jsx
    AdminApp.jsx          /admin routes
    auth/                 AuthProvider (Supabase Auth + staff check), RequireAdmin
    api.js                admin data access — the ONLY place admin pages talk to Supabase
    components/           AdminLayout (sidebar), BookingsTable, BillSummary, CheckOutDialog, ui (buttons, cards, badges…)
    pages/                Login, Dashboard, Bookings, BookingDetail, Billing, Invoices, InvoiceView, NewBooking, Rooms,
                          RoomTypeEdit (+ NewRoomType), RoomEdit, RoomPhotos, Hall, Content, Amenities, GalleryAdmin, Guests, Settings
public/images/            hero + detail crops of the supplied resort photo
```

Design tokens (colours, fonts, motion) are in `src/index.css` under `@theme`.
Fonts: Cormorant Garamond (headings) + Manrope (body), loaded from Google Fonts in `index.html`.

## Placeholder content — please replace

Marked with `is_placeholder: true` in data, and shown with dashed “Placeholder” tags in `npm run dev`
(controlled by `VITE_SHOW_PLACEHOLDERS`):

- **Rooms**: names, descriptions, prices (₹2,500 / ₹3,500 / ₹4,500), capacities, room amenities — all invented placeholders.
  The owner can now replace all of these in **Admin → Rooms** (then switch off *Placeholder details* for that room type).
  Physical rooms are named Room 1–7 until renamed there.
- **Room photos**: crops of the exterior photo. Upload real interior photos per room type in **Admin → Rooms → Edit → Photos**.
- **Amenities**: derived only from what’s visible in the photo (pools, lawns, courtyard, hill views, AC units, loungers, lighting, gate). Confirm with the owner — edit them in **Admin → Amenities**.
- **About copy**: the owner’s story still needs writing — **Admin → Content → About**.
- **Function hall**: name, description, capacity and rate are not set yet — **Admin → Function Hall**.
- **Map**: paste the Google Maps embed link in **Admin → Content → Contact** (or Settings).
- **Photography**: the supplied photo is 1672 px wide. A higher-resolution original (ideally 2560 px+) will make the hero sharper on large screens — drop it in as `public/images/hero.webp`.

## Database (Supabase)

The database lives in `supabase/`.

```
supabase/
  migrations/0001_core_schema.sql        tables, double-booking rules, workflow triggers
  migrations/0002_security.sql           row-level security, privileges, storage buckets
  migrations/0003_booking_functions.sql  availability, public requests, totals, invoices
  migrations/0004_admin_views.sql        read-only admin views + dashboard figures (admin only)
  migrations/0005_booking_management.sql confirm / cancel / assign-room functions (admin only)
  migrations/0006_checkin_checkout.sql   actual check-in / check-out functions (admin only)
  migrations/0007_billing.sql            charges, cash payments, settlement at check-out, invoice snapshot (admin only)
  migrations/0008_room_management.sql    room-edit guards (bookings stay consistent), no deletes, image bucket limits
  migrations/0009_facility_images.sql    photos of each physical room and of the function hall (private bucket)
  migrations/0010_site_content.sql       website copy, amenity links, gallery uploads, new room types, hall admin
  migrations/0011_physical_room_showcase_and_themes.sql   public room showcase (public_rooms()), website theme
  migrations/0012_operations_and_analytics.sql  walk-in/phone bookings, Function Hall workflow & billing, guest
                                         archive/anonymise, activity log, analytics (admin only)
  seed.sql                               placeholder room types, Room 1–7, amenities, gallery
  tests/booking_rules.sql                31 checks (rooms, hall, shared billing); rolls itself back
  tests/admin_access.sql                 10 checks (admin views/dashboard are staff-only); rolls itself back
  tests/booking_management.sql           12 checks (confirm, cancel, room assignment, permissions); rolls itself back
  tests/checkin_checkout.sql             13 checks (check-in/out rules, stamps, room freed, hall untouched); rolls itself back
  tests/billing.sql                      13 checks (totals, GST, payments, invoices, frozen snapshot, security); rolls itself back
  tests/room_management.sql              12 checks (price/capacity/type/status edits, blocks, room limit, no deletes, security); rolls itself back
  tests/facility_images.sql              9 checks (room & hall photos: own folders, order, main photo, public only for an active hall); rolls itself back
  tests/site_content.sql                 12 checks (content, amenities, new room types, gallery, hall details & requests, security); rolls itself back
  tests/showcase_themes.sql              6 checks (public room list: safe fields, maintenance/inactive/hidden, photo access, themes); rolls itself back
  tests/operations.sql                   12 checks (staff bookings, hall workflow + billing + invoice, guests, analytics, audit, security); rolls itself back
```

The resort has **7 physical guest rooms** and **1 separate function hall**. The hall is its own
entity — never one of the rooms — with its own availability, blocks and bookings. Customers,
charges, cash payments and the invoice sequence are shared.

### Tables

| Table | Holds |
|---|---|
| `settings` | One row: resort details, check-in/out times, GST on/off, **room GST rate**, **hall GST rate**, GSTIN, invoice prefix, **hall buffer (30 min)**, **max physical rooms (7)**, booking limits |
| `staff` | Admin logins (linked to Supabase Auth users) |
| `guests` | Customers for rooms **and** the hall: name, phone, email; ID details recorded at check-in |
| `room_types` | What guests choose: name, description, **current** nightly price, max guests, images |
| `rooms` | The 7 physical rooms (`Room 1`–`Room 7`), each of one type, status active / maintenance / inactive. Can never exceed `max_physical_rooms` |
| `room_blocks` | Dates a room is closed (maintenance) |
| `bookings` | Room stays: planned check-in/out dates, guests, assigned room, **price per night frozen at booking**, status, source, and the separate *actual* check-in/out times with the admin who did them |
| `function_halls` | **Exactly one row** — the function hall: name, description, capacity, amenities, images, pricing unit (**per hour** or **per event**), rate, minimum hours, status |
| `hall_blocks` | Periods the hall is closed (maintenance) |
| `hall_bookings` | Events: date, start time, end time (may end after midnight), attendees, event type, **pricing unit + rate frozen at booking**, optional agreed amount, the **buffer** in force when booked, status, source, actual start/end with the admin who did them |
| `booking_charges` | Extra charges and discounts — each belongs to one room booking **or** one hall booking |
| `payments` | Cash received (`payment` / `refund`); voidable with a reason, never edited or deleted — one room booking **or** one hall booking |
| `invoices` (+ `invoice_counters`) | Issued invoices for rooms **and** the hall in **one** sequence, `YR/2026-27/0001`; immutable once issued |
| `amenities`, `gallery_images` | Website content |

**Rules the database enforces on its own**

*Rooms*
- **No double booking.** Two active room bookings (`pending`, `confirmed`, `checked_in`) can never share a room on the same night — a PostgreSQL exclusion constraint, so it holds even when two people book at the same instant.
- **Back-to-back stays are allowed** (check in on the day the previous guest checks out).
- **Statuses:** `pending` → `confirmed` → `checked_in` → `checked_out`, or `cancelled` / `no_show`.

*Function hall*
- **No overlapping events**, including a **setup/cleaning buffer** after each event (30 minutes by default, `settings.hall_buffer_minutes`). Example: 10:00–14:00 protects the hall until 14:30, so the next event can start at 14:30, not 14:15.
- **Events may run past midnight** (end time earlier than start time, e.g. 19:00–01:00). A single booking never spans multiple days.
- Changing the buffer setting applies to **new** bookings only; existing bookings keep the buffer they were made with.
- **Pricing:** per hour (`rate × hours`, buffer not billed) or per event (flat). The booking keeps the unit and rate it was made with; an admin *agreed amount* overrides both. If no rate is set yet, website visitors see “rate on request”.
- **Statuses:** `pending` → `confirmed` → `in_progress` → `completed`, or `cancelled` / `no_show`. A request must be **confirmed by the admin** before the event can start.
- There is always **exactly one** hall: a second cannot be created, and it cannot be deleted through the app.

*Shared*
- Website requests for rooms and the hall always start as `pending`. At most **3 pending requests per phone number**, counted separately for rooms and the hall.
- Sources: `website`, `walk_in`, `phone`. Payment method: `cash`.
- Status changes stamp the time and the logged-in admin automatically (confirm, check-in/out, event start/end, cancel).
- **Invoices** number sequentially with no gaps per Indian financial year (April–March), shared by rooms and hall: `YR/2026-27/0001`, `0002`… then `YR/2027-28/0001`. A voided invoice keeps its number.
- **GST** follows Settings: on/off, a **room rate** and a **hall rate**, and whether prices already include GST. An invoice can’t be issued until the relevant rate is set. GST is split equally into CGST and SGST. *(Confirm the rates and treatment with your accountant.)*

**What the public website can do:** read active room types, the function hall, amenities, gallery and settings, and call:

| Function | Purpose |
|---|---|
| `get_availability(check_in, check_out, guests)` | Room types with free rooms and prices |
| `create_booking(room_type, check_in, check_out, guests, name, phone, email?, request?)` | Pending room request |
| `get_hall_availability(date)` | Hall details and busy windows for one date |
| `check_hall_availability(date, start, end)` | Yes/no for one time slot, with the estimated charge |
| `create_hall_booking(date, start, end, attendees, name, phone, email?, event_type?, organisation?, requirements?)` | Pending hall request |
| `get_booking_summary(reference, phone)` | Reload a room (`YR-…`) or hall (`YH-…`) request — needs **both** reference and phone |

It cannot read or write guests, bookings, hall bookings, rooms, blocks, payments or invoices.

Admin functions: `booking_totals`, `hall_booking_totals`, `issue_invoice`, `issue_hall_invoice`, `void_invoice`.

### Applying it to your Supabase project

**Option A — Supabase dashboard (no tools needed)**

1. Create a project at [supabase.com](https://supabase.com) (a region close to Odisha, e.g. Mumbai).
2. Open **SQL Editor → New query**. Paste and **Run** each file, **in this order**, one at a time:
   1. `supabase/migrations/0001_core_schema.sql`
   2. `supabase/migrations/0002_security.sql`
   3. `supabase/migrations/0003_booking_functions.sql`
   4. `supabase/migrations/0004_admin_views.sql`
   5. `supabase/migrations/0005_booking_management.sql`
   6. `supabase/migrations/0006_checkin_checkout.sql`
   7. `supabase/migrations/0007_billing.sql`
   8. `supabase/migrations/0008_room_management.sql`
   9. `supabase/migrations/0009_facility_images.sql`
   10. `supabase/migrations/0010_site_content.sql`
   11. `supabase/migrations/0011_physical_room_showcase_and_themes.sql`
   12. `supabase/migrations/0012_operations_and_analytics.sql`
   13. `supabase/seed.sql` (first time only)
3. Run the ten files in `supabase/tests/`. They should end with **`ALL BOOKING RULE TESTS PASSED`**,
   **`ALL ADMIN ACCESS TESTS PASSED`**, **`ALL BOOKING MANAGEMENT TESTS PASSED`**,
   **`ALL CHECK-IN/CHECK-OUT TESTS PASSED`**, **`ALL BILLING TESTS PASSED`**, **`ALL ROOM MANAGEMENT TESTS PASSED`**, **`ALL FACILITY PHOTO TESTS PASSED`**, **`ALL WEBSITE CONTENT TESTS PASSED`**, **`ALL SHOWCASE AND THEME TESTS PASSED`** and **`ALL OPERATIONS TESTS PASSED`**. All roll themselves back
   (including the invoice counter, so no invoice number is used up).

Already applied the earlier ones? Run only the migrations you haven't applied yet (e.g. just `0005_booking_management.sql`),
then the matching test file.

**Option B — Supabase CLI**

```bash
npx supabase login
npx supabase link --project-ref <your-project-ref>
npx supabase db push                     # applies supabase/migrations in order
```

`db push` does not load the seed: run `supabase/seed.sql` (then the test file) in the SQL Editor, or with
`psql "<connection string>" -v ON_ERROR_STOP=1 -f supabase/seed.sql`.

**If 0002 prints “Storage policies skipped”**, your project doesn’t allow storage policies from SQL. The buckets
`room-images`, `hall-images` and `gallery` are still created. Add four policies in **Storage → Policies** covering
those three buckets: public **SELECT**; and **INSERT**, **UPDATE**, **DELETE** for `authenticated` with the
expression `public.is_admin()`.

### Create the admin login

1. **Authentication → Users → Add user**: enter the owner’s email and a strong password (tick *Auto confirm*).
2. In the SQL Editor (replace the email and name):
   ```sql
   insert into public.staff (id, full_name, email, role)
   select id, 'Owner Name', email, 'admin' from auth.users where email = 'owner@example.com';
   ```
3. **Turn off public sign-ups** in Authentication settings (*Allow new users to sign up* → off). Only staff should have accounts.

Staff rows can only be added from the SQL Editor — a logged-in admin cannot create other admins through the app.

### Settings to fill in before going live

Easiest: sign in to **`/admin/settings`** and fill in *Stay & booking* and *GST & tax* (see **Admin area → Settings**).
The same can be done in the SQL Editor:

```sql
update public.settings set
  room_gst_rate       = <rate>,            -- rate your accountant confirms for rooms
  hall_gst_rate       = <rate>,            -- rate your accountant confirms for the hall
  gstin               = '<15-char GSTIN>', -- leave null until the owner provides it
  check_in_time       = '<HH:MM>',
  check_out_time      = '<HH:MM>',
  hall_buffer_minutes = 30;                -- setup/cleaning gap between hall events

update public.function_halls set
  name          = '<hall name>',
  capacity      = <guests>,
  pricing_unit  = 'per_hour',              -- or 'per_event'
  rate          = <rate>,                  -- per hour, or flat per event
  min_hours     = null,                    -- optional minimum for hourly bookings
  is_placeholder = false;
```

Room type names, prices and capacities, which of Room 1–7 belong to which type, the hall’s details, amenities and
gallery are all **placeholders** from the current website (`is_placeholder = true`). Update them once the owner confirms.

### Error codes the website will receive

Functions raise a short code with a readable hint:
- Rooms: `NO_AVAILABILITY`, `INVALID_DATES`, `TOO_MANY_GUESTS`, `STAY_TOO_LONG`, `ROOM_TYPE_NOT_FOUND`
- Hall: `HALL_BOOKED`, `HALL_BLOCKED`, `HALL_CLOSED`, `IN_THE_PAST`, `INVALID_TIMES`, `BELOW_MIN_HOURS`, `TOO_MANY_ATTENDEES`, `INVALID_ATTENDEES`
- Both: `INVALID_PHONE`, `INVALID_NAME`, `INVALID_EMAIL`, `TOO_FAR_AHEAD`, `TOO_MANY_PENDING`, `REQUEST_TOO_LONG`

## Room booking flow (live)

1. **Check Availability** (the bar on Home/Rooms) calls `get_availability`. If the chosen room type has a free
   physical room, the guest continues to the booking page; otherwise the bar says so and offers the free types.
2. The booking page lists **only** room types that are free for the chosen dates and number of guests.
3. **Confirm Booking** runs the browser checks (dates, guests, 10-digit mobile, email), then calls
   `create_booking` once — the button locks while the request runs. The database validates again, assigns a
   physical room, freezes the price and returns the real reference (`YR-…`). Status: **pending**.
4. The confirmation page URL contains only the reference (`/booking/confirmation?ref=YR-…`). It loads the live
   summary with `get_booking_summary(reference, phone)`; the phone is remembered for that browser tab only.
   On another tab or device it asks for the mobile number first. Payment: **Direct cash at resort**.

The browser never reads or writes the `bookings` or `guests` tables — only those three database functions.
To see requests: Supabase → Table Editor → `bookings` (status `pending`, source `website`).

## Admin area (`/admin`)

Staff sign in with **email + password (Supabase Auth)**. There is no sign-up page.

**One-time setup**

1. Apply `supabase/migrations/0004_admin_views.sql`, `0005_booking_management.sql`, `0006_checkin_checkout.sql`,
   `0007_billing.sql`, `0008_room_management.sql`, `0009_facility_images.sql`, `0010_site_content.sql`, `0011_physical_room_showcase_and_themes.sql` and `0012_operations_and_analytics.sql` (SQL Editor → paste → Run, in that order), then run the matching files in `supabase/tests/`
   — each should end with `… PASSED`.
2. Create the admin login — see **Create the admin login** above (add the user in Authentication → Users,
   then the `insert into public.staff …` line). Passwords live only in Supabase Auth, never in our tables.
3. Turn off *Allow new users to sign up* (Authentication → Sign In / Providers).
4. Open `/admin` and sign in.

**Who gets in:** a signed-in user whose own `staff` row exists, is active and has role `admin` — the same
rule as `is_admin()` used by row-level security. Anyone else is signed straight back out with
“This account doesn’t have admin access”. To remove someone: `update public.staff set is_active = false where email = '…';`

**What it does**

| Page | Content |
|---|---|
| Dashboard | Quick actions (new room / hall booking, pending, arrivals, departures, check-in, check-out, billing, new guest, availability, rooms, hall, reports); today’s arrivals, departures, guests staying, pending requests, cash today; KPIs (revenue today / month, cash this month, bookings, rooms available / occupied / reserved, maintenance, hall requests, outstanding); recent bookings; hall events today + next 14 days; **Performance** for a date range (Today … This year, Custom): revenue & cash chart, occupancy chart, revenue by room type and hall, bookings by status and source |
| Availability | Rooms 1–7 down the side, dates across (7 / 14 / 30 days; Previous, Today, Next, pick a date): pending, booked, checked-in, checked-out, maintenance, inactive, free rooms per night. Separate Function Hall calendar: events, their setup/cleaning gap, closed periods |
| Reports | Revenue, Bookings, Occupancy, Cash collections, GST, Room performance, Function Hall — summary cards, chart, sortable tables, CSV export and a print view, for any date range |
| Bookings | All room bookings; filter by status, source, room and stay dates, arrivals / departures of a day; sort; search by reference, guest name or phone |
| Booking detail | Guest (with a link to the guest profile), stay, frozen price, source, history and the **Activity** log (who did what, when). **Pending:** Confirm or Cancel. **Confirmed:** Check in, Cancel, or **Mark no-show** after the arrival day. **Checked in:** Check out. **Pending/confirmed:** change the physical room |
| New booking | **Guest room** or **Function Hall**, walk-in or phone, confirmed or pending. Room: dates, guests, room type, a free physical room (or the first free one), guest (or pick an existing guest), special request, internal notes; shows nights, the frozen price and the total. Hall: date, start/end (past midnight allowed), attendees, event type, organiser, requirements, internal notes, pricing unit, rate or agreed amount; shows hours, the estimate and the hall’s other events that day. The database re-checks everything (`admin_create_booking`, `admin_create_hall_booking`) |
| Rooms | Room types (price per night, capacity, photos, shown/hidden, website order) and the 7 physical rooms (main photo, type, status badge, tonight’s guest, next arrival). **Photos** opens a room’s own photos, **Edit** the room-type editor or the physical-room page |
| Function Hall | **Hall bookings** list (reference, customer, event type, date, start, end, attendees, amount, paid, balance, status) with search, status, date and event-type filters, CSV, and Confirm / Start / Complete / Cancel; then the hall setup: name, descriptions, capacity, pricing, minimum hours, setup/cleaning gap, status, amenities, photos, closed periods |
| Hall booking | `/admin/function-hall/bookings/:id`: customer, event, schedule & gap, capacity, pricing (agreed amount), extra charges & discounts, cash payments, bill with GST, balance, who confirmed / started / completed / cancelled, Activity; **Generate invoice** and print (shared `YR/<year>/NNNN` numbering) |
| Content | Website copy: Hero (text, buttons, image, overlay), About, Home sections (rooms, amenities, gallery, call to action — each can be hidden), Contact (phone, WhatsApp, email, address, map links, page texts), Footer |
| Amenities | The single amenity list: add, edit (name, description, icon), reorder, archive/restore, delete (only if unused); where each is used — Amenities page, rooms, hall |
| Gallery | Upload, title / caption / alt text, category, size, reorder, hide/show, delete |
| Guests | Search by name, phone or email; filters (repeat guests, open bookings, hall customers, no bookings, archived, date added); sort; CSV; **New guest** |
| Guest profile | Contact, notes, stats (bookings, completed stays, hall events, cancellations / no-shows, billed, paid, balance), every room and hall booking, activity. **Edit**, **Archive / Restore**, **Delete** (only with no history) or **Anonymise** (history kept), New booking for this guest |
| Settings | Edit the `settings` row in six sections, each saved on its own: Resort information, Stay & booking, GST & tax, Invoice, Function hall & room capacity, Booking limits |

**Booking actions (migration 0005).** Confirm, cancel and room changes are database functions that check
`is_admin()`, lock the booking and re-validate everything on the server — the browser’s view is never trusted:
- *Confirm* (pending → confirmed): the stay must not have started in the past, the party must fit, and the assigned
  room must be active, not blocked and not booked by anyone else. Stamps `confirmed_at` / `confirmed_by`.
- *Cancel* (pending or confirmed → cancelled): a reason is required. Stamps `cancelled_at` / `cancelled_by` and
  `cancellation_reason`. The booking is kept, never deleted, and its room is freed.
- *Assign room*: only rooms of the booked room type that are free for the whole stay. The room list shows
  **Available**, **Already booked** (with the other booking’s reference), **Maintenance** or **Blocked**.
- Status changes still go through the existing workflow trigger, and the existing `bookings_no_overlap`
  constraint remains the final guard against double booking.
- No-show is not available yet.

**Check-in and check-out (migration 0006).** `admin_check_in` and `admin_check_out` record the *actual* times;
the guest’s planned dates are never changed.

| Action | Allowed when (all checked by the database) |
|---|---|
| **Check in** | signed in as an active admin · booking is **confirmed** · the room shown on screen is still the assigned room · today (resort time) is **on or after the planned check-in date** and **before the planned check-out date** · the room is active (not maintenance), not blocked, and not still occupied by another checked-in guest · the party fits the room type |
| **Check out** | signed in as an active admin · booking is **checked in** · the bill can be calculated and the **balance due is ₹0** (since 0007) · any time (early departure or late check-out is allowed and flagged; the planned dates stay as booked) |

- There is no early check-in on an earlier date. On the arrival day, checking in before **Settings → check-in time**
  is allowed and shown as an *early check-in*; after the configured check-out time it is a *late check-out*.
- A late arrival (e.g. the day after the planned check-in) can still be checked in while the planned stay is running.
  Once the planned check-out date is reached, a never-arrived booking can no longer be checked in (cancel it; no-show comes later).
- Occupancy is derived from bookings: a checked-in booking shows its room as **Occupied**; checking out frees the room
  for new bookings (unless it is under maintenance or blocked). Room records and the function hall are never changed.
- `actual_check_in_at` / `checked_in_by` and `actual_check_out_at` / `checked_out_by` are stamped by the database with
  the time and the signed-in admin. They (and the confirm/cancel stamps) can no longer be written directly through the
  API, and bookings can’t be deleted through the API.

**Settings (`/admin/settings`).** Edits the existing single `settings` row — no new table, no new migration. Saving uses
the existing row-level security policy *Admin can update settings*: only an active admin's change is applied (visitors
get *permission denied*; other signed-in users change nothing). The table's CHECK constraints stay the final word
(e.g. GST rates 0–100, GSTIN format, invoice prefix). Each section saves only its changed fields and refuses to
overwrite a newer change made elsewhere (reload and retry). Empty optional fields are stored as empty, never filled in.

- **How to change GST:** Settings → *GST & tax* → switch **GST enabled** on/off, enter the **Room GST rate** and
  **Function hall GST rate** (%, up to 2 decimals), optionally **GSTIN** and **SAC code**, set **Prices include GST**
  → **Save**. Bills that aren't invoiced yet use the new values immediately; issued invoices never change.
- Check-in/check-out times drive the early check-in / late check-out notices and the stay period on new invoices.
- The invoice counter can't be edited; the panel shows the last number issued this financial year and the next one.
  A new prefix applies to new invoices only.
- Maximum physical rooms can't be set below the number of rooms already set up.
- The public website's contact details (header, footer, contact page) still come from `src/config/site.js`;
  the resort details saved here are used on invoices.

**Billing, cash payments and invoices (migration 0007).** Open a booking → **Billing**
(`/admin/bookings/:reference/billing`).

- **Before you start:** GST is on by default. Set `room_gst_rate` (or set `gst_enabled = false`) — see *Settings to fill
  in before going live*. Until then the page shows the amount before GST and payments, invoices and check-out wait;
  no rate is ever assumed. The GSTIN is printed only once it is set.
- **Totals** come from the database (`folio_totals`): room price fixed at booking × planned nights + extra charges −
  discounts + GST (room GST rate, split CGST/SGST) = grand total; − cash paid = balance due. Extras can be marked
  “GST applies” or not.
- **Charges & discounts:** description + the actual amount (no fixed prices), recorded with the date/time and admin.
  Charges can be removed until an invoice is issued.
- **Cash payments:** any number of payments, each recorded with time and admin; never more than the balance due.
  A mistaken entry can be voided with a reason (kept on record). Refunds exist in the schema but have no workflow yet.
- **Check-out** shows the bill and is only possible when the balance due is ₹0 (enforced by `admin_check_out`).
- **Invoices** are issued from the frozen totals with the next number in the shared sequence (`YR/2026-27/0001`, shared
  later with the function hall), one active invoice per booking. Once issued, charges are locked and payments on the
  invoice can’t be voided. To correct an invoice, **Void** it (reason required — it stays on record, its number stays
  used), fix the charges and issue a new one. Later price, GST-rate or contact changes never change an issued invoice.

**How to generate and print an invoice**
1. Bookings → open the booking → **Billing**.
2. Add any extra charges or discounts; record the cash received (**Fill full balance** helps) until *Balance due* is ₹0
   (an invoice can also be issued with a balance — it will show as due).
3. Click **Issue invoice** → check the summary → **Issue invoice**.
4. Click **View invoice** (or **Invoices** in the sidebar → the invoice).
5. Click **Print / Save as PDF**. In the print dialog choose your printer, or *Save as PDF* as the destination
   (A4; admin menus and buttons are not printed).

**Room management (Step 9, migration 0008).** Admin → **Rooms**.

- **Room types** (`/admin/rooms/types/:id`) — what guests see and book: name, category, short and full description,
  **price per night**, **maximum guests**, room amenities, web address (slug), sort order, *Show on website*,
  *Feature on the home page*, *Placeholder details*. One **Save details** button; a stale form (someone else saved
  meanwhile) is refused instead of overwriting.
  - The website reads the same `room_types` row through `useRooms` / `useRoom` / `get_availability`, so changes show on
    the next page load — there is no second copy of the data.
  - **Price:** new bookings use the new price; every existing booking keeps `price_per_night` frozen at booking time,
    so bills and invoices never change.
  - **Capacity** can’t drop below the party size of a current or upcoming booking of that type (checked on the page
    and by the database: `CAPACITY_CONFLICT`).
  - **Amenities** are picked from the single amenity list (Admin → Amenities, since 0010) — nothing is typed, so
    no duplicates can be created.
  - Changing the **web address** warns that old `/rooms/<slug>` links stop working. **Hiding** a room type removes it
    from the website and online booking; existing bookings stay.
- **Photos** (on the room-type page) — drag & drop or **Choose photos**; JPEG / PNG / WebP up to 5 MB each (checked
  before upload and by the bucket). Each upload shows a preview and progress, with *Cancel*, and *Retry* after a
  failure. Files go to the public Storage bucket `room-images` under `room-types/<room type id>/`, using the admin’s
  own session (the bucket’s policies allow writes only for `is_admin()`). The room type’s `images` list keeps the
  order — **the first photo is the main photo** (use **Main** or the arrows) — and each photo’s description (alt text).
  **Delete** asks first, removes the photo from the list, then deletes the uploaded file. The original built-in
  photos (`/images/…`) can be removed from a room but are never deleted from the site. With no photos, the website
  shows the general resort photo.
- **Physical rooms** (`/admin/rooms/:roomId`) — name, room type, status (**Active / Maintenance / Inactive**), sort
  order and staff notes, plus the room’s current and upcoming bookings.
  - Rooms are **never deleted** (the API refuses it); mark a room **Inactive** to retire it.
  - A room with current/upcoming bookings can’t change room type (`ROOM_HAS_BOOKINGS`) — move the bookings first.
  - Setting such a room to Maintenance/Inactive asks for confirmation and lists the bookings; they stay assigned but
    can’t be confirmed or checked in until moved (Booking → *Room assignment*).
  - **Maintenance blocks**: first closed night → back-in-use date, optional reason. The room isn’t offered for those
    nights; a block can’t overlap a booking (shown on the page and enforced: `BOOKING_CONFLICT`, naming the booking).
  - **Add room** is available only while there are fewer rooms than *Maximum physical rooms* (Settings → Booking
    limits, currently 7); the database refuses more (`ROOM_LIMIT_REACHED`).
- Status badges on the list: **Available**, **Occupied** (checked in), **Reserved tonight** (a pending/confirmed
  booking for tonight), **Maintenance** (status, or a block covering today), **Inactive**.
- If 0008 printed *“room-images bucket limits skipped”*, set them in Storage → room-images → Edit bucket
  (5 MB, `image/jpeg, image/png, image/webp`). The page checks the same rules anyway.

**Photos of the physical rooms and the function hall (migration 0009).**

| Photos of | Stored in | Who can see them |
|---|---|---|
| a room **type** (Garden Cottage …) | `room_types.images` + public bucket `room-images` → `room-types/<type id>/` | everyone — these are the website’s room photos (unchanged) |
| one **physical room** (Room 1 … Room 7) | table `room_images` + private bucket `facility-images` → `rooms/<room id>/` | admins; since 0011 also the public for rooms shown in the website showcase (signed links) |
| the **function hall** | table `function_hall_images` + private bucket `facility-images` → `hall/<hall id>/` | admins; the public only while the hall’s status is **active** |

- One row per photo: Storage path, alt text, position (`sort_order` 0 = main photo). New photos go to the end; up to 30
  each. A photo’s file and room can’t be changed afterwards; the order is saved by `admin_reorder_room_images` /
  `admin_reorder_hall_images`, which refuse an out-of-date list (`PHOTOS_CHANGED`). A file must sit in its own room’s /
  the hall’s folder (checked by the database).
- The private bucket has no public URLs: the admin pages show photos through signed links valid for an hour. The future
  public hall page can do the same — the storage policy lets anyone open a hall photo only while the hall is active
  (`facility_image_is_public`), and `function_hall_images` rows are readable by the public on the same condition.
- The website’s room-type cards and room-type pages use the room-type photos only. Physical-room photos appear on the
  separate “Our rooms” showcase (`/rooms/physical`, 0011) — never mixed into the room-type pages.
- Rooms and the hall can’t be deleted while photos exist (`on delete restrict`), and rooms can’t be deleted through the
  API at all — mark a room inactive instead. `function_halls.images` (an empty list from 0001) is not used.
- If 0009 prints *“Bucket creation skipped”* or *“Storage policies skipped”*: create a **private** bucket
  `facility-images` (5 MB, `image/jpeg, image/png, image/webp`) and two policies on it in Storage → Policies:
  *all operations* for `authenticated` with `bucket_id = 'facility-images' and public.is_admin()`, and *SELECT* for
  `anon, authenticated` with `bucket_id = 'facility-images' and public.facility_image_is_public(name)`.

**Upload a photo of Room 1:** Admin → **Rooms** → in *Physical rooms*, on the Room 1 line click **Photos** →
**Choose photos** (or drag files onto the box) → wait for the progress bar → type a short description under the photo.
Use **Main** to make a photo the main one, the arrows to reorder, the bin to delete. (The Room 1 edit page also has a
*Photos* card with **Add photos / Manage**.)

**Upload a photo of the function hall:** Admin → **Function hall** in the sidebar (or *Rooms* → **Function hall
photos**) → **Choose photos** / drag files → same controls as above. The page says whether the photos are currently
public (hall active) or hidden.

**Admin-controlled website (Step 10, migration 0010).** Everything a visitor sees comes from Supabase:

| On the website | Edited in | Stored in |
|---|---|---|
| Hero, About, home section titles, call-to-action band, contact page texts, footer | Content | `site_sections` (one row per section; hidden sections keep their text) |
| Phone, WhatsApp, email, address, map links (header, footer, contact, booking pages) | Content → Contact (or Settings) | `settings` |
| Room types (cards, room pages, booking form, availability) | Rooms → Add room type / Edit | `room_types` (+ photos in `room-images`) |
| Room amenities, hall amenities, Amenities page | Amenities, and the pickers on a room type / the hall | `amenities` + `room_type_amenities` / `function_hall_amenities` |
| Gallery page and home gallery | Gallery | `gallery_images` (+ uploads in `gallery`) |
| Function Hall page | Function Hall | `function_halls`, `settings.hall_buffer_minutes`, `function_hall_images`, `hall_blocks` |

- **Freshness:** the website re-reads content at most a minute after it last loaded it, immediately on a reload,
  and at once in the same browser after an admin save. Nothing needs rebuilding or redeploying.
- **New room types** appear on `/rooms`, `/rooms/<slug>` and (if featured) the home page as soon as they are active.
  They are offered for booking — booking form and live availability — only once at least one physical room is
  assigned to them (Rooms → a physical room → Room type); until then the website shows “Coming soon” with
  call/WhatsApp buttons. No physical room is ever created by adding a room type, and the 7-room limit still applies.
  A room type that was never booked and has no rooms can be removed; others are hidden instead.
- **Amenities** are one list. Room types and the hall link to it (picked, never typed), so names can’t be duplicated;
  renaming or archiving an amenity updates every room page at once. `room_types.amenities` /
  `function_halls.amenities` are now a read-only copy of the linked names kept by the database.
- **Function hall requests** use the existing secure functions (`get_hall_availability`, `check_hall_availability`,
  `create_hall_booking`): the page shows the day’s busy windows (with the setup/cleaning gap), whether the chosen
  time is free, why not, and the estimated charge; requests are saved as **pending** with the rate frozen. Hall
  bookings themselves are never readable by the public.
- **Storage:** `room-images` (room types), `gallery`, `site-images` (hero/about, new) are public by URL; listing
  them is admin-only, so unpublished uploads can’t be discovered. `facility-images` (physical rooms, hall) is private.
  If 0010 prints *“Bucket creation skipped”* create a **public** bucket `site-images`; if it prints *“Storage
  policies skipped”*, add admin SELECT/INSERT/UPDATE/DELETE policies (`public.is_admin()`) for the buckets
  `room-images, hall-images, gallery, site-images` and remove the old public SELECT policy.

**Step 11 (migration 0011): new room types with photos, the physical-room showcase, website themes.**

- **Add a room type with photos** — Admin → **Rooms** → **+ Add room type**. One form: name (the web address fills in
  from it), category, short and full description, price per night, maximum guests, amenities (picked from the list),
  sort order, *Show on website*, *Feature on the home page*, *Placeholder details* and **Room type photos**: drag
  photos in or **Choose photos** (JPEG/PNG/WebP ≤ 5 MB; others are refused at once), preview them, make one the
  **Main** photo, reorder with the arrows, remove, add descriptions. Click **Create room type**: the room type is
  created, the photos upload one by one with a progress bar and are saved in that order (first = main), and the
  editor opens (“created with N photos”). A photo that failed can be added again there.
- **Room type states** (badge on the list and the editor):
  *Draft · hidden* — not on the website · *Coming soon* — shown (Rooms page, its page, home if featured) but not
  bookable · *Bookable* — shown, in the booking form and live availability, because at least one **active** physical
  room is assigned to it (Rooms → a physical room → Room type). Adding a room type never creates a physical room;
  the 7-room limit still applies.
- **“Our rooms” showcase** — `/rooms/physical`, a home section “Our 7 rooms” (text in Content → *Home — Our rooms*)
  and a link on the Rooms page. Each card: room name, room type, its main photo (else the room type’s), short
  description, capacity and status. Data comes only from `public_rooms()`: no room ids, guests, phone numbers,
  booking references or occupancy — an occupied room simply shows “In service”. **Maintenance** (status, or a
  maintenance block covering today) → shown as “Under maintenance”; **inactive** rooms, rooms of hidden room types
  and rooms with *Show on the website* switched off are not listed. Each room’s page (`/rooms/physical/room-1`) shows
  its photos, inherited amenities, capacity and a button to book its **room type** — booking and assignment are
  unchanged (guests book a type; staff assign the room).
  Per room (Rooms → a physical room → Edit): *Show on the website* and an optional *Description on the website*.
- **Website theme** — Admin → **Appearance**. Six cards with previews: **None** (the original design), **Ivory +
  Gold**, **Forest + Cream**, **Midnight + Champagne**, **Sand + Olive**, **Ocean + Ivory**. Click one to see it in
  the live preview, **Preview on website** to open the site in that theme without saving, **Save theme** to publish
  it, **Reset to None** to go back. Stored in Supabase (`site_sections` “appearance”), applied to the whole public
  site on the next page view — no rebuild. Themes only re-point the colour tokens in `src/index.css`
  (`[data-theme=…]`) and the button corners; layouts and fonts never change, and the admin area keeps its own look.

### Final phase (migration 0012): operations, Function Hall, guests, analytics

- **Walk-in / phone bookings** (`admin_create_booking`, `admin_create_hall_booking`): the same availability rules
  as the website — the exclusion constraints, maintenance blocks, room status, capacity, the hall’s 30-minute
  (configurable) setup/cleaning gap, closed periods, past-midnight events. Staff are **not** bound by the online-only
  limits (longest online stay, online booking window, pending requests per phone); a staff booking can be up to
  365 nights. Prices are frozen when saved. The source is recorded as walk-in or phone.
- **Function Hall workflow**: pending → confirmed → in progress → completed, or cancelled / no-show. Confirm checks
  capacity, closures and that the time hasn’t passed; Start is possible from the event date; Complete needs the bill
  fully paid; Cancel needs a reason and is refused while cash is held (void the payment first — refunds aren’t
  supported); no-show after the start time. Billing (extras, discounts, cash payments ≤ balance, agreed amount) is
  open for confirmed, running and completed events and locks when the invoice is issued.
- **Guests**: edit details and notes; **Archive** hides a guest (a new booking restores them); **Delete** only works
  for a guest with no bookings or hall bookings (so no payments or invoices); otherwise **Anonymise** replaces the name
  with “Former guest” and clears phone, email, address, ID and notes — bookings, payments and invoices stay, and
  issued invoices keep the details printed on them.
- **Activity log** (`activity_log`, read through `admin_activity`): written by database triggers only — booking
  created / status changes / room changes, hall status and agreed amount, charges added/removed, payments recorded /
  voided, invoices issued / voided, settings changes (field names) and room-type price changes, guest actions — with
  the staff member and time. Shown on booking, hall booking and guest pages. Admins can read it; nobody can edit it.
- **Analytics** (`admin_kpis()`, `admin_analytics(from, to)`), all calculated in the database:
  *Revenue* = totals of issued, non-void invoices by issue date; *Cash* = payments − refunds (non-void) by date
  received; *GST* and *discounts* from those invoices; *Outstanding* = current balance due on open bills;
  *Occupancy* = room-nights of confirmed / checked-in / checked-out stays ÷ room-nights available in the 7 guest
  rooms (inactive rooms and maintenance blocks excluded). The Function Hall is never counted in room occupancy.
  Ranges up to about three years. Everything is admin-only.

**SEO.** Each public page sets its own title, description, canonical link and Open Graph tags (`src/lib/seo.js`);
the booking pages and the 404 are `noindex`; `robots.txt` is generated at build time (admin and confirmation pages
disallowed) and `sitemap.xml` too once **`VITE_SITE_URL`** (your live domain, no trailing slash) is set in the
hosting environment. All images carry alt text.

**Accessibility.** Text colours in all six themes meet WCAG AA (4.5:1) on the light backgrounds — `--color-mist`
(hints, placeholders) was darkened for this.

**Security:** the admin pages use the same browser client and publishable key as the website. Data comes from the
`admin_*` views, which are `security_invoker` — so the existing row-level security decides what each user sees —
and from `admin_dashboard()`, which checks `is_admin()` itself. Visitors (anon) have no access to any of them.
No secret key is used anywhere. Admin pages are marked `noindex`.

**Troubleshooting**
- *“This account doesn’t have admin access”* → the user has no `staff` row (step 2), or it is inactive.
- *“Email or password is incorrect”* → check the user in Authentication → Users (reset the password there).
- *“Check that all migrations … are applied”* → run the missing migration (`0004` … `0012` in `supabase/migrations`).
- *“… is already booked for these dates”* when confirming → another booking holds that room; pick a free room under **Room assignment** first.

## Deploying

SPA fallback files are included for Netlify (`public/_redirects`) and Vercel (`vercel.json`).
For hosts without a fallback, set `VITE_ROUTER_MODE=hash`.

### Go-live checklist (exact steps)

1. **Supabase project** — in the SQL Editor run any migrations not yet applied, in order (the live project needs
   `0004` → `0012` if it was last updated before Step 4), then the ten `supabase/tests/*.sql` files (each ends with
   `… PASSED` and rolls itself back). Run `seed.sql` only on a brand-new project.
2. **Admin login** — Authentication → Users → Add user (auto-confirm), then the `insert into public.staff …`
   statement under *Create the admin login*. Turn off *Allow new users to sign up*.
3. **Settings** (Admin → Settings): resort details, check-in/out times, **GST** — either set the room and hall GST
   rates your accountant confirms, or turn GST off; until one is done bills show “rate not set” and payments /
   invoices wait. Enter the GSTIN only if registered.
4. **Hosting environment variables** (Netlify / Vercel → Environment):
   `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` (the *publishable* key — never a secret / service_role key),
   `VITE_SITE_URL` (your domain), and `VITE_ROUTER_MODE=hash` only if the host has no SPA fallback.
5. **Build**: `npm install` then `npm run build` → upload `dist/` (or let Netlify/Vercel build from the repo with
   build command `npm run build`, publish directory `dist`).
6. **Supabase → Authentication → URL configuration**: set the Site URL to your domain.
7. Open `/admin`, sign in, then: Rooms (prices, photos), Function Hall (pricing, photos), Content, Appearance.
