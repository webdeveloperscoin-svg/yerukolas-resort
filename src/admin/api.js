import { DataLoadError, refreshPublicData, run } from '../hooks/useResortData'
import { supabase, supabasePublishableKey, supabaseUrl } from '../lib/supabase'

/**
 * Admin data access — the only place the admin area talks to Supabase.
 * Uses the same shared client as the public site; every request carries the
 * logged-in admin's session, so the database's row-level security decides what
 * comes back (an account that is not an active admin gets nothing).
 *
 * Sources:
 *   admin_bookings / admin_rooms / admin_guests   security_invoker views (0004, 0005)
 *   admin_dashboard()                              today's figures (0004)
 *   staff (own row) and settings                   existing tables
 * Booking actions — each one re-validates on the server and is admin-only:
 *   admin_room_options / admin_assign_room / admin_confirm_booking / admin_cancel_booking (0005)
 *   admin_check_in / admin_check_out (0006; check-out requires a settled bill since 0007)
 * Billing (0007): admin_booking_billing, admin_add_charge, admin_remove_charge,
 *   admin_record_payment, admin_void_payment, issue_invoice, void_invoice; admin_invoices view
 * Bookings, payments and invoices are never written to directly — only through
 * those functions.
 *
 * Plain admin-maintained records are edited directly, under their existing RLS
 * policies (only an active admin's request matches a row) and the database's
 * own checks and guard triggers:
 *   settings (Step 8) · room_types, rooms, room_blocks (Step 9, guards in 0008)
 *   room-type photos in the public Storage bucket `room-images` (admin-only write policies)
 *   room_images / function_hall_images + the private bucket `facility-images` (0009)
 */

export const BOOKING_STATUSES = ['pending', 'confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show']
export const PAGE_SIZE = 50

const BOOKING_COLUMNS =
  'id, reference, status, source, check_in, check_out, nights, guests, price_per_night, currency, estimated_total, ' +
  'special_request, internal_notes, created_at, updated_at, confirmed_at, cancelled_at, cancellation_reason, ' +
  'actual_check_in_at, actual_check_out_at, guest_id, guest_name, guest_phone, guest_email, ' +
  'room_id, room_name, room_type_id, room_type_name, room_type_slug, confirmed_by_name, cancelled_by_name, room_type_max_guests, ' +
  'checked_in_by_name, checked_out_by_name, resort_today'

/** Sort options for the bookings list (status follows the lifecycle order). */
export const BOOKING_SORTS = {
  newest: { label: 'Newest first', order: [['created_at', false]] },
  check_in: { label: 'Check-in date', order: [['check_in', true], ['created_at', false]] },
  status: { label: 'Status', order: [['status', true], ['check_in', true]] },
}

const num = (v) => (v == null ? null : Number(v))

/** 'YYYY-MM-DD' + n days (calendar arithmetic, no time zone drift). */
function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

function toBooking(row) {
  return { ...row, price_per_night: num(row.price_per_night), estimated_total: num(row.estimated_total) }
}

/** Same as run(), with an admin-specific message when the database refuses access. */
async function adminRun(build, options) {
  try {
    return await run(build, options)
  } catch (err) {
    if (err.code === 'NOT_AUTHORIZED' || err.code === '42501') {
      throw new DataLoadError('Your account doesn’t have admin access.', { code: 'NOT_AUTHORIZED', cause: err })
    }
    if (['QUERY_FAILED', 'PGRST202', 'PGRST205', '42P01', '42703', '42883'].includes(err.code)) {
      // Most likely a migration (0004–0009) hasn't been applied yet
      throw new DataLoadError('We couldn’t load this from the database. Check that all migrations in supabase/migrations (0001–0012) are applied.', {
        code: err.code,
        cause: err.cause ?? err,
      })
    }
    throw err
  }
}

/**
 * Turns free text into a safe PostgREST `or` filter value: letters, digits,
 * spaces and a few symbols only (commas, brackets and wildcards are dropped).
 */
function searchFilter(term, columns, phoneColumn) {
  const clean = (term || '').replace(/[^\p{L}\p{N} @._+\/-]/gu, ' ').replace(/\s+/g, ' ').trim()
  if (!clean) return null
  const parts = columns.map((c) => `${c}.ilike.*${clean}*`)
  const digits = clean.replace(/\D/g, '')
  if (phoneColumn && digits.length >= 3) parts.push(`${phoneColumn}.ilike.*${digits}*`)
  return parts.join(',')
}

// -----------------------------------------------------------------------------
// Session / profile
// -----------------------------------------------------------------------------

/** The logged-in user's own staff row (RLS lets everyone read only their own), or null. */
export function getStaffProfile(userId) {
  return adminRun((db, signal) =>
    db.from('staff').select('id, full_name, email, role, is_active').eq('id', userId).abortSignal(signal).maybeSingle(),
  )
}

// -----------------------------------------------------------------------------
// Dashboard
// -----------------------------------------------------------------------------
export async function getDashboard() {
  const d = await adminRun((db, signal) => db.rpc('admin_dashboard').abortSignal(signal))
  return {
    today: d?.today ?? null,
    arrivalsToday: Number(d?.arrivals_today ?? 0),
    arrivalsCheckedIn: Number(d?.arrivals_checked_in ?? 0),
    departuresToday: Number(d?.departures_today ?? 0),
    departuresCheckedOut: Number(d?.departures_checked_out ?? 0),
    inHouseGuests: Number(d?.in_house_guests ?? 0),
    inHouseRooms: Number(d?.in_house_rooms ?? 0),
    pendingRequests: Number(d?.pending_requests ?? 0),
    cashToday: Number(d?.cash_today ?? 0),
    cashTodayCount: Number(d?.cash_today_count ?? 0),
    statusCounts: d?.status_counts ?? {},
    roomsTotal: Number(d?.rooms_total ?? 0),
    roomsActive: Number(d?.rooms_active ?? 0),
  }
}

// -----------------------------------------------------------------------------
// Bookings
// -----------------------------------------------------------------------------

/**
 * Newest first. Returns { rows, hasMore }.
 * status: one of BOOKING_STATUSES or empty for all. search: reference, guest name or phone.
 */
export async function listBookings({
  status = '', search = '', sort = 'newest', source = '', roomId = '', from = '', to = '', arrivals = '', departures = '', offset = 0, limit = PAGE_SIZE,
} = {}) {
  const rows = await adminRun((db, signal) => {
    let q = db.from('admin_bookings').select(BOOKING_COLUMNS)
    if (status) q = q.eq('status', status)
    if (source) q = q.eq('source', source)
    if (roomId) q = q.eq('room_id', roomId)
    // stays overlapping the chosen dates
    if (from) q = q.gt('check_out', from)
    if (to) q = q.lte('check_in', to)
    if (arrivals) q = q.eq('check_in', arrivals).neq('status', 'cancelled')
    if (departures) q = q.eq('check_out', departures).in('status', ['checked_in', 'checked_out'])
    const filter = searchFilter(search, ['reference', 'guest_name'], 'guest_phone')
    if (filter) q = q.or(filter)
    for (const [column, ascending] of (BOOKING_SORTS[sort] ?? BOOKING_SORTS.newest).order) q = q.order(column, { ascending })
    // one extra row tells us whether there is another page
    return q.order('id').range(offset, offset + limit).abortSignal(signal)
  })
  return { rows: rows.slice(0, limit).map(toBooking), hasMore: rows.length > limit }
}

/** One booking by reference, or null. */
export async function getBooking(reference) {
  const row = await adminRun((db, signal) =>
    db.from('admin_bookings').select(BOOKING_COLUMNS).eq('reference', reference).abortSignal(signal).maybeSingle(),
  )
  return row ? toBooking(row) : null
}

// -----------------------------------------------------------------------------
// Booking actions (all validated again in the database)
// -----------------------------------------------------------------------------

/**
 * Rooms of the booking's room type with their availability for its dates:
 * { room_id, room_name, room_status, is_current, availability, detail, conflict_reference }
 * availability: available | booked | blocked | maintenance | inactive
 */
export function getRoomOptions(bookingId) {
  return adminRun((db, signal) => db.rpc('admin_room_options', { p_booking_id: bookingId }).abortSignal(signal))
}

/** Move a pending/confirmed booking to another free room of the same type. */
export function assignRoom(bookingId, roomId) {
  return adminRun(
    (db, signal) => db.rpc('admin_assign_room', { p_booking_id: bookingId, p_room_id: roomId }).abortSignal(signal),
    { timeoutMs: 20_000 },
  )
}

/** pending → confirmed (the database stamps confirmed_at / confirmed_by). */
export function confirmBooking(bookingId) {
  return adminRun(
    (db, signal) => db.rpc('admin_confirm_booking', { p_booking_id: bookingId }).abortSignal(signal),
    { timeoutMs: 20_000 },
  )
}

/** pending/confirmed → cancelled with a reason (stamps cancelled_at / cancelled_by). Never deletes. */
export function cancelBooking(bookingId, reason) {
  return adminRun(
    (db, signal) => db.rpc('admin_cancel_booking', { p_booking_id: bookingId, p_reason: reason }).abortSignal(signal),
    { timeoutMs: 20_000 },
  )
}

/**
 * confirmed → checked_in. `expectedRoomId` is the room shown to staff: if the booking
 * was moved meanwhile the database refuses (ROOM_CHANGED) instead of using another room.
 * The database stamps actual_check_in_at / checked_in_by.
 */
export function checkIn(bookingId, expectedRoomId) {
  return adminRun(
    (db, signal) => db.rpc('admin_check_in', { p_booking_id: bookingId, p_expected_room_id: expectedRoomId }).abortSignal(signal),
    { timeoutMs: 20_000 },
  )
}

/** checked_in → checked_out. The database stamps actual_check_out_at / checked_out_by. */
export function checkOut(bookingId) {
  return adminRun(
    (db, signal) => db.rpc('admin_check_out', { p_booking_id: bookingId }).abortSignal(signal),
    { timeoutMs: 20_000 },
  )
}

// -----------------------------------------------------------------------------
// Billing (0007) — totals always come from the database (folio_totals)
// -----------------------------------------------------------------------------
const numOrNull = (v) => (v == null ? null : Number(v))

function toBilling(d) {
  const t = d.totals || {}
  const totals = Object.fromEntries(Object.entries(t).map(([k, v]) => [k, typeof v === 'boolean' ? v : numOrNull(v)]))
  return {
    ...d,
    price_per_night: numOrNull(d.price_per_night),
    totals,
    charges: (d.charges || []).map((c) => ({ ...c, amount: Number(c.amount), unit_price: Number(c.unit_price) })),
    payments: (d.payments || []).map((p) => ({ ...p, amount: Number(p.amount) })),
    invoice: d.invoice ? { ...d.invoice, total: Number(d.invoice.total), balance_due: Number(d.invoice.balance_due) } : null,
  }
}

/** The whole bill: totals, GST setup, charges, payments, invoice, and what may be done next. */
export async function getBilling(bookingId) {
  return toBilling(await adminRun((db, signal) => db.rpc('admin_booking_billing', { p_booking_id: bookingId }).abortSignal(signal)))
}

const write = (fn, args) => adminRun((db, signal) => db.rpc(fn, args).abortSignal(signal), { timeoutMs: 20_000 })

/** kind: 'extra' | 'discount'. The admin enters the actual amount. */
export const addCharge = (bookingId, { kind, description, amount, gstApplicable = true }) =>
  write('admin_add_charge', { p_booking_id: bookingId, p_kind: kind, p_description: description, p_amount: amount, p_gst_applicable: gstApplicable })

export const removeCharge = (chargeId) => write('admin_remove_charge', { p_charge_id: chargeId })

/** Cash payment (never more than the balance due). */
export const recordPayment = (bookingId, amount, note) => write('admin_record_payment', { p_booking_id: bookingId, p_amount: amount, p_note: note || null })

export const voidPayment = (paymentId, reason) => write('admin_void_payment', { p_payment_id: paymentId, p_reason: reason })

/** Issues the invoice from the frozen totals; returns the invoice row (id, invoice_number, …). */
export const issueInvoice = (bookingId) => write('issue_invoice', { p_booking_id: bookingId })

/** Voids an issued invoice (kept on record; its number stays used). */
export const voidInvoice = (invoiceId, reason) => write('void_invoice', { p_invoice_id: invoiceId, p_reason: reason })

const INVOICE_MONEY = ['base_total', 'extras_total', 'discount_total', 'taxable_amount', 'gst_rate', 'cgst_amount', 'sgst_amount',
  'gst_amount', 'non_taxable_total', 'total', 'amount_paid', 'balance_due', 'quantity']
const toInvoice = (r) => r && { ...r, ...Object.fromEntries(INVOICE_MONEY.map((k) => [k, numOrNull(r[k])])) }

/**
 * Invoices, newest first. Filters: search (number, guest, booking ref, phone), from/to (issue date,
 * resort time), subject 'room' | 'hall', payment 'paid' | 'due' | 'void'.
 */
export async function listInvoices({ search = '', from = '', to = '', subject = '', payment = '', offset = 0, limit = PAGE_SIZE } = {}) {
  const rows = await adminRun((db, signal) => {
    let q = db
      .from('admin_invoices')
      .select('id, invoice_number, issued_at, guest_name, guest_phone, booking_reference, room_name, room_type_name, item_label, total, amount_paid, balance_due, is_void, subject, issued_by_name, booking_id, hall_booking_id')
    const filter = searchFilter(search, ['invoice_number', 'guest_name', 'booking_reference'], 'guest_phone')
    if (filter) q = q.or(filter)
    if (from) q = q.gte('issued_at', `${from}T00:00:00+05:30`)
    if (to) q = q.lt('issued_at', `${addDays(to, 1)}T00:00:00+05:30`)
    if (subject) q = q.eq('subject', subject)
    if (payment === 'void') q = q.eq('is_void', true)
    else if (payment === 'paid') q = q.eq('is_void', false).lte('balance_due', 0)
    else if (payment === 'due') q = q.eq('is_void', false).gt('balance_due', 0)
    return q.order('issued_at', { ascending: false }).range(offset, offset + limit).abortSignal(signal)
  })
  return { rows: rows.slice(0, limit).map(toInvoice), hasMore: rows.length > limit }
}

export async function getInvoice(id) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  return toInvoice(await adminRun((db, signal) => db.from('admin_invoices').select('*').eq('id', id).abortSignal(signal).maybeSingle()))
}

/** Physical rooms (id, name) for filters. */
export function listRoomNames() {
  return adminRun((db, signal) => db.from('admin_rooms').select('id, name, status, room_type_name').order('sort_order').order('name').abortSignal(signal))
}

/** Active room types (for the new-booking form). */
export function listRoomTypes() {
  return adminRun((db, signal) =>
    db.from('room_types').select('id, slug, name, max_guests, base_price, currency').eq('is_active', true).order('sort_order').abortSignal(signal),
  )
}

// -----------------------------------------------------------------------------
// Rooms, guests, settings
// -----------------------------------------------------------------------------
export async function listRooms() {
  const rows = await adminRun((db, signal) =>
    db.from('admin_rooms').select('*').order('sort_order').order('name').abortSignal(signal),
  )
  // each room's own main photo (0009), as a signed link; missing photos simply show none
  const urls = await signFacilityPaths(rows.map((r) => r.primary_image_path)).catch(() => new Map())
  return rows.map((r) => ({
    ...r,
    base_price: num(r.base_price),
    image_count: Number(r.image_count ?? 0),
    primary_image_src: urls.get(r.primary_image_path) ?? null,
  }))
}

/** Guest list sorts. */
export const GUEST_SORTS = {
  newest: { label: 'Newest first', order: [['created_at', false]] },
  name: { label: 'Name (A–Z)', order: [['full_name', true]] },
  last_visit: { label: 'Last visit', order: [['last_visit', false, true]] },
  visits: { label: 'Most bookings', order: [['booking_count', false]] },
  paid: { label: 'Most paid', order: [['total_paid', false]] },
}

/**
 * Guests. Filters: search (name, email, phone); visits 'repeat' (2+ room bookings) | 'none' |
 * 'hall' (has hall events) | 'open' (open bookings); archived 'active' (default) | 'archived' | 'all';
 * from/to = created between.
 */
export async function listGuests({ search = '', visits = '', archived = 'active', sort = 'newest', from = '', to = '', offset = 0, limit = PAGE_SIZE } = {}) {
  const rows = await adminRun((db, signal) => {
    let q = db
      .from('admin_guests')
      .select('id, full_name, phone, email, created_at, booking_count, open_booking_count, last_check_in, hall_booking_count, completed_stays, total_paid, last_visit, is_archived, anonymized_at')
    const filter = searchFilter(search, ['full_name', 'email'], 'phone')
    if (filter) q = q.or(filter)
    if (archived === 'active') q = q.eq('is_archived', false)
    else if (archived === 'archived') q = q.eq('is_archived', true)
    if (visits === 'repeat') q = q.gte('booking_count', 2)
    else if (visits === 'none') q = q.eq('booking_count', 0).eq('hall_booking_count', 0)
    else if (visits === 'hall') q = q.gt('hall_booking_count', 0)
    else if (visits === 'open') q = q.gt('open_booking_count', 0)
    if (from) q = q.gte('created_at', `${from}T00:00:00+05:30`)
    if (to) q = q.lt('created_at', `${addDays(to, 1)}T00:00:00+05:30`)
    for (const [column, ascending, nullsLast] of (GUEST_SORTS[sort] ?? GUEST_SORTS.newest).order) {
      q = q.order(column, nullsLast ? { ascending, nullsFirst: false } : { ascending })
    }
    return q.order('id').range(offset, offset + limit).abortSignal(signal)
  })
  return { rows: rows.slice(0, limit).map((r) => ({ ...r, total_paid: Number(r.total_paid ?? 0) })), hasMore: rows.length > limit }
}

export function getSettings() {
  return adminRun((db, signal) => db.from('settings').select('*').abortSignal(signal).maybeSingle())
}

// Readable messages for the settings table's own CHECK constraints (the database has the final say)
const SETTINGS_CHECKS = {
  settings_room_gst_rate_check: 'Room GST rate must be between 0 and 100.',
  settings_hall_gst_rate_check: 'Function hall GST rate must be between 0 and 100.',
  settings_gstin_check: 'The GSTIN isn’t in the valid 15-character format (e.g. 22AAAAA0000A1Z5).',
  settings_invoice_prefix_check: 'The invoice prefix may only use capital letters, digits and “-” (up to 10).',
  settings_hall_buffer_minutes_check: 'Hall buffer must be between 0 and 240 minutes.',
  settings_max_physical_rooms_check: 'Maximum physical rooms must be between 1 and 100.',
  settings_max_nights_check: 'Longest stay must be between 1 and 365 nights.',
  settings_booking_window_days_check: 'Booking window must be between 1 and 1095 days.',
  settings_max_pending_per_phone_check: 'Pending requests per phone must be between 1 and 50.',
}

/**
 * Saves some settings fields (existing table, existing RLS policy “Admin can update
 * settings” — only an active admin's update matches the row).
 * `expectedUpdatedAt` stops one admin silently overwriting another's newer change.
 * Returns the saved row.
 */
export async function updateSettings(values, expectedUpdatedAt) {
  let row
  try {
    row = await adminRun((db, signal) => {
      let q = db.from('settings').update(values).eq('id', true)
      if (expectedUpdatedAt) q = q.eq('updated_at', expectedUpdatedAt)
      return q.select('*').abortSignal(signal).maybeSingle()
    })
  } catch (err) {
    const raw = `${err.cause?.message ?? ''} ${err.cause?.details ?? ''}`
    const hit = Object.keys(SETTINGS_CHECKS).find((name) => raw.includes(name))
    if (hit) throw new DataLoadError(SETTINGS_CHECKS[hit], { code: 'INVALID_SETTING', cause: err })
    throw err
  }
  refreshPublicData()
  if (!row) {
    throw new DataLoadError(
      'Not saved: the settings were changed somewhere else in the meantime, or your account can’t edit them. Reload the page and try again.',
      { code: 'SETTINGS_NOT_SAVED' },
    )
  }
  return row
}

/** Last invoice number used in a financial year (the shared, gapless sequence), or null. */
export async function getLastInvoiceNumber(financialYear) {
  const rows = await adminRun((db, signal) =>
    db
      .from('admin_invoices')
      .select('invoice_number, sequence_number, financial_year, issued_at')
      .eq('financial_year', financialYear)
      .order('sequence_number', { ascending: false })
      .limit(1)
      .abortSignal(signal),
  )
  return rows[0] ?? null
}

/** Number of physical rooms set up (the maximum can't go below this). */
export async function countRooms() {
  const rows = await adminRun((db, signal) => db.from('admin_rooms').select('id').abortSignal(signal))
  return rows.length
}

// -----------------------------------------------------------------------------
// Room management (Step 9)
// -----------------------------------------------------------------------------

// Readable messages for the room tables' own constraints (the database has the final say)
const ROOM_CHECKS = {
  room_types_slug_key: 'Another room type already uses this web address. Choose a different one.',
  room_types_slug_check: 'The web address may only use lowercase letters, digits and single hyphens (e.g. garden-cottage).',
  room_types_name_check: 'Enter a name (up to 120 characters).',
  room_types_base_price_check: 'The price can’t be negative.',
  room_types_max_guests_check: 'Capacity must be between 1 and 20 guests.',
  rooms_name_key: 'Another room already has this name.',
  rooms_name_check: 'Enter a room name (up to 60 characters).',
  room_blocks_dates_valid: 'The end date must be after the start date.',
  rooms_room_type_id_fkey: 'That room type no longer exists.',
  amenities_name_lower_key: 'An amenity with this name already exists — use that one instead.',
  amenities_key_key: 'An amenity with a very similar name already exists — use that one instead.',
  amenities_key_check: 'Enter an amenity name using letters or digits.',
  room_type_amenities_amenity_id_fkey: 'This amenity is used by a room type or the function hall. Remove it there first, or archive it instead.',
  function_hall_amenities_amenity_id_fkey: 'This amenity is used by a room type or the function hall. Remove it there first, or archive it instead.',
  gallery_images_src_key: 'This photo is already in the gallery.',
  gallery_images_title_check: 'Keep the title under 120 characters.',
  function_halls_capacity_check: 'Capacity must be between 1 and 10,000 guests.',
  function_halls_rate_check: 'The rate can’t be negative.',
  function_halls_min_hours_check: 'Minimum hours must be more than 0 and at most 24.',
  function_halls_name_check: 'Enter the hall’s name (up to 120 characters).',
  function_halls_slug_check: 'The web address may only use lowercase letters, digits and single hyphens.',
  hall_blocks_times_valid: 'The end must be after the start.',
  site_sections_content_check: 'This section is too long to save. Shorten the text.',
  site_sections_theme_check: 'That theme isn’t one of the available themes.',
  room_types_slug_not_reserved: 'The web address “physical” is used by the rooms showcase page. Choose another one.',
  rooms_public_slug_key: 'Another room already has a very similar name (the same web address). Choose a different name.',
}

/** adminRun for writes: maps constraint names to readable messages. */
async function adminWrite(build) {
  try {
    const result = await adminRun(build, { timeoutMs: 20_000 })
    refreshPublicData() // the website shows the saved value on its next page view
    return result
  } catch (err) {
    const raw = `${err.cause?.message ?? ''} ${err.cause?.details ?? ''}`
    const hit = Object.keys(ROOM_CHECKS).find((name) => raw.includes(name))
    if (hit) throw new DataLoadError(ROOM_CHECKS[hit], { code: 'INVALID_VALUE', cause: err })
    throw err
  }
}

const notSaved = (what) =>
  new DataLoadError(
    `Not saved: this ${what} was changed somewhere else in the meantime, or your account can’t edit it. Reload the page and try again.`,
    { code: 'NOT_SAVED' },
  )

const ROOM_TYPE_COLUMNS =
  'id, slug, name, category, short_description, description, base_price, currency, max_guests, amenities, images, ' +
  'is_featured, is_active, is_placeholder, sort_order, created_at, updated_at'

function toRoomType(r) {
  return {
    ...r,
    base_price: num(r.base_price),
    description: Array.isArray(r.description) ? r.description : [],
    amenities: Array.isArray(r.amenities) ? r.amenities : [],
    images: Array.isArray(r.images) ? r.images.filter((i) => i && i.src) : [],
  }
}

/** Every room type, active or not (admins can see inactive ones through RLS). */
export async function listAllRoomTypes() {
  const rows = await adminRun((db, signal) =>
    db.from('room_types').select(ROOM_TYPE_COLUMNS).order('sort_order').order('name').abortSignal(signal),
  )
  return rows.map(toRoomType)
}

export async function getRoomType(id) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const row = await adminRun((db, signal) => db.from('room_types').select(ROOM_TYPE_COLUMNS).eq('id', id).abortSignal(signal).maybeSingle())
  return row ? toRoomType(row) : null
}

/**
 * Saves some room type fields. `expectedUpdatedAt` stops one admin silently
 * overwriting another's newer change. Returns the saved row.
 * Bookings keep the price they were made at (bookings.price_per_night) — a new
 * base_price applies to new bookings only.
 */
export async function updateRoomType(id, values, expectedUpdatedAt) {
  const row = await adminWrite((db, signal) => {
    let q = db.from('room_types').update(values).eq('id', id)
    if (expectedUpdatedAt) q = q.eq('updated_at', expectedUpdatedAt)
    return q.select(ROOM_TYPE_COLUMNS).abortSignal(signal).maybeSingle()
  })
  if (!row) throw notSaved('room type')
  return toRoomType(row)
}

/** Writes new sort_order values ({ id, sort_order }[]) — only the rows that changed. */
export async function reorderRoomTypes(changes) {
  for (const { id, sort_order } of changes) {
    await adminWrite((db, signal) => db.from('room_types').update({ sort_order }).eq('id', id).select('id').abortSignal(signal))
  }
}

/**
 * The largest party among this room type's current/upcoming bookings (capacity
 * can't go below it — the database enforces the same rule).
 */
export async function getLargestUpcomingParty(roomTypeId) {
  const rows = await adminRun((db, signal) =>
    db
      .from('admin_bookings')
      .select('reference, guests, check_out, status, resort_today')
      .eq('room_type_id', roomTypeId)
      .in('status', ['pending', 'confirmed', 'checked_in'])
      .order('guests', { ascending: false })
      .abortSignal(signal),
  )
  const live = rows.filter((b) => b.status === 'checked_in' || b.check_out > b.resort_today)
  return live[0] ? { reference: live[0].reference, guests: live[0].guests, count: live.length } : { reference: null, guests: 0, count: 0 }
}

// --- physical rooms -----------------------------------------------------------
function toRoom(r) {
  return { ...r, base_price: num(r.base_price), upcoming_bookings: Number(r.upcoming_bookings ?? 0) }
}

/** One physical room (admin_rooms: type, today's guest, next arrival, today's block). */
export async function getRoom(id) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const row = await adminRun((db, signal) => db.from('admin_rooms').select('*').eq('id', id).abortSignal(signal).maybeSingle())
  return row ? toRoom(row) : null
}

/** Name, room type, status, sort order and notes. The database refuses a type change under a booking. */
export async function updateRoom(id, values, expectedUpdatedAt) {
  const row = await adminWrite((db, signal) => {
    let q = db.from('rooms').update(values).eq('id', id)
    if (expectedUpdatedAt) q = q.eq('updated_at', expectedUpdatedAt)
    return q.select('id, updated_at').abortSignal(signal).maybeSingle()
  })
  if (!row) throw notSaved('room')
  return row
}

/** Adds a physical room. The database refuses one beyond settings.max_physical_rooms (ROOM_LIMIT_REACHED). */
export function addRoom({ name, room_type_id, sort_order }) {
  return adminWrite((db, signal) =>
    db.from('rooms').insert({ name, room_type_id, sort_order }).select('id').abortSignal(signal).maybeSingle(),
  )
}

/** Current and upcoming bookings held by a room (pending / confirmed / checked in). */
export async function listRoomBookings(roomId) {
  const rows = await adminRun((db, signal) =>
    db
      .from('admin_bookings')
      .select('id, reference, status, check_in, check_out, nights, guests, guest_name, resort_today')
      .eq('room_id', roomId)
      .in('status', ['pending', 'confirmed', 'checked_in'])
      .order('check_in')
      .abortSignal(signal),
  )
  return rows.filter((b) => b.status === 'checked_in' || b.check_out > b.resort_today)
}

/** Maintenance blocks of a room that haven't ended yet (end_date is the first usable day again). */
export function listRoomBlocks(roomId, today) {
  return adminRun((db, signal) => {
    let q = db.from('room_blocks').select('id, start_date, end_date, reason, created_at').eq('room_id', roomId)
    if (today) q = q.gte('end_date', today)
    return q.order('start_date').abortSignal(signal)
  })
}

/** The database refuses a block over a booking (BOOKING_CONFLICT, naming it). */
export function addRoomBlock(roomId, { start_date, end_date, reason }) {
  return adminWrite((db, signal) =>
    db.from('room_blocks').insert({ room_id: roomId, start_date, end_date, reason: reason || null }).select('id').abortSignal(signal).maybeSingle(),
  )
}

export async function removeRoomBlock(blockId) {
  const rows = await adminWrite((db, signal) => db.from('room_blocks').delete().eq('id', blockId).select('id').abortSignal(signal))
  if (!rows?.length) throw new DataLoadError('That maintenance block was already removed, or your account can’t remove it.', { code: 'NOT_SAVED' })
}

// --- room photos (Supabase Storage, public bucket "room-images") ----------------
export const ROOM_IMAGE_BUCKET = 'room-images'
export const ROOM_IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
export const ROOM_IMAGE_MAX_BYTES = 5 * 1024 * 1024

/** Returns an error message, or null when the file can be uploaded. */
export function checkRoomImage(file) {
  if (!ROOM_IMAGE_TYPES[file.type]) return `${file.name}: only JPEG, PNG or WebP images can be uploaded.`
  if (file.size > ROOM_IMAGE_MAX_BYTES) return `${file.name} is ${(file.size / 1024 / 1024).toFixed(1)} MB — the limit is 5 MB.`
  if (file.size === 0) return `${file.name} is empty.`
  return null
}

const storageMessage = (status, body, bucket = ROOM_IMAGE_BUCKET) => {
  if (status === 413) return 'The image is larger than the 5 MB limit.'
  if (status === 415 || /mime/i.test(body?.message ?? '')) return 'Only JPEG, PNG or WebP images can be uploaded.'
  if (status === 401 || status === 403 || /security|unauthori[sz]ed/i.test(`${body?.error} ${body?.message}`))
    return 'Your account can’t upload images (admin access and the storage policies from the migrations are needed).'
  if (status === 404 || /bucket/i.test(body?.message ?? ''))
    return `The “${bucket}” storage bucket is missing. Apply the migrations (0002 / 0009) or create it in Supabase Storage.`
  return 'The image couldn’t be uploaded. Please try again.'
}

/**
 * Uploads one image file to a Storage bucket path with progress, using the
 * logged-in admin's session (never a secret key) — the bucket's policies decide.
 * Returns { promise, abort }.
 */
function uploadToStorage(bucket, makePath, file, onProgress) {
  const xhr = new XMLHttpRequest()
  const promise = (async () => {
    const problem = checkRoomImage(file)
    if (problem) throw new DataLoadError(problem, { code: 'INVALID_IMAGE' })
    if (!supabase) throw new DataLoadError('The booking system is not configured.', { code: 'SUPABASE_NOT_CONFIGURED' })
    const { data } = await supabase.auth.getSession()
    const token = data?.session?.access_token
    if (!token) throw new DataLoadError('Your session has ended. Please log in again.', { code: 'NOT_AUTHORIZED' })
    const rand = Math.random().toString(36).slice(2, 8)
    const path = makePath(`${Date.now()}-${rand}.${ROOM_IMAGE_TYPES[file.type]}`)
    await new Promise((resolve, reject) => {
      xhr.open('POST', `${supabaseUrl}/storage/v1/object/${bucket}/${path}`)
      xhr.setRequestHeader('Authorization', `Bearer ${token}`)
      xhr.setRequestHeader('apikey', supabasePublishableKey)
      xhr.setRequestHeader('Content-Type', file.type)
      xhr.setRequestHeader('x-upsert', 'false')
      xhr.setRequestHeader('cache-control', 'max-age=31536000')
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total)
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) return resolve()
        let body = null
        try {
          body = JSON.parse(xhr.responseText)
        } catch {
          /* not JSON */
        }
        const status = Number(body?.statusCode) || xhr.status
        reject(new DataLoadError(storageMessage(status, body, bucket), { code: 'UPLOAD_FAILED', cause: body }))
      }
      xhr.onerror = () => reject(new DataLoadError('The upload failed — check your connection and try again.', { code: 'NETWORK' }))
      xhr.onabort = () => reject(new DataLoadError('Upload cancelled.', { code: 'ABORTED' }))
      xhr.send(file)
    })
    onProgress?.(1)
    return { path }
  })()
  return { promise, abort: () => xhr.abort() }
}

/**
 * Uploads one photo for a room type to the public bucket "room-images" and
 * returns { src, path }. `onProgress(0..1)`. Returns { promise, abort }.
 */
export function uploadRoomImage(roomTypeId, file, onProgress) {
  const job = uploadToStorage(ROOM_IMAGE_BUCKET, (name) => `room-types/${roomTypeId}/${name}`, file, onProgress)
  return {
    abort: job.abort,
    promise: job.promise.then(({ path }) => ({ src: supabase.storage.from(ROOM_IMAGE_BUCKET).getPublicUrl(path).data.publicUrl, path })),
  }
}

/**
 * Deletes uploaded photo files from Storage (paths in room-images). Only call
 * after the room type no longer lists them. Bundled site images (no path) are
 * never deleted. Returns the paths that couldn't be removed.
 */
export async function removeRoomImageFiles(paths) {
  const list = paths.filter(Boolean)
  if (!list.length || !supabase) return []
  const { data, error } = await supabase.storage.from(ROOM_IMAGE_BUCKET).remove(list)
  if (error) return list
  const gone = new Set((data ?? []).map((o) => o.name))
  return list.filter((p) => !gone.has(p))
}

// -----------------------------------------------------------------------------
// Photos of the physical rooms and the function hall (0009)
// One row per photo in room_images / function_hall_images (order 0 = main photo);
// files in the PRIVATE bucket "facility-images" (rooms/<room id>/…, hall/<hall id>/…),
// shown through short-lived signed links.
// -----------------------------------------------------------------------------
export const FACILITY_BUCKET = 'facility-images'
const FACILITY = {
  room: { table: 'room_images', owner: 'room_id', folder: 'rooms', reorder: 'admin_reorder_room_images', arg: 'p_room_id' },
  hall: { table: 'function_hall_images', owner: 'hall_id', folder: 'hall', reorder: 'admin_reorder_hall_images', arg: 'p_hall_id' },
}
const SIGNED_URL_SECONDS = 60 * 60

/** Signed links for facility-images paths → Map(path → url). Paths that can't be signed are left out. */
export async function signFacilityPaths(paths) {
  const list = [...new Set(paths.filter(Boolean))]
  const out = new Map()
  if (!list.length || !supabase) return out
  const { data, error } = await supabase.storage.from(FACILITY_BUCKET).createSignedUrls(list, SIGNED_URL_SECONDS)
  if (error) return out
  for (const d of data ?? []) if (d?.signedUrl && !d.error) out.set(d.path, d.signedUrl)
  return out
}

/** Photos of one room (kind 'room') or the hall (kind 'hall'), in order, each with a signed `src` (or null). */
export async function listFacilityPhotos(kind, ownerId) {
  const f = FACILITY[kind]
  const rows = await adminRun((db, signal) =>
    db.from(f.table).select('id, storage_path, alt, sort_order, created_at').eq(f.owner, ownerId).order('sort_order').order('created_at').abortSignal(signal),
  )
  const urls = await signFacilityPaths(rows.map((r) => r.storage_path))
  return rows.map((r) => ({ ...r, path: r.storage_path, src: urls.get(r.storage_path) ?? null }))
}

/** Uploads a photo file for a room / the hall. Resolves { path }. Returns { promise, abort }. */
export function uploadFacilityPhoto(kind, ownerId, file, onProgress) {
  return uploadToStorage(FACILITY_BUCKET, (name) => `${FACILITY[kind].folder}/${ownerId}/${name}`, file, onProgress)
}

/** Records an uploaded file as the last photo of the room / hall. */
export function addFacilityPhoto(kind, ownerId, path, alt) {
  const f = FACILITY[kind]
  return adminWrite((db, signal) =>
    db.from(f.table).insert({ [f.owner]: ownerId, storage_path: path, alt: alt || null }).select('id, storage_path, alt, sort_order').abortSignal(signal).maybeSingle(),
  )
}

export async function setFacilityPhotoAlt(kind, id, alt) {
  const row = await adminWrite((db, signal) =>
    db.from(FACILITY[kind].table).update({ alt: alt || null }).eq('id', id).select('id, alt').abortSignal(signal).maybeSingle(),
  )
  if (!row) throw new DataLoadError('This photo was removed meanwhile, or your account can’t edit it. Reload the page.', { code: 'NOT_SAVED' })
  return row
}

/** Saves the complete order (first = main photo). The database refuses a list that no longer matches (PHOTOS_CHANGED). */
export function reorderFacilityPhotos(kind, ownerId, ids) {
  const f = FACILITY[kind]
  return adminWrite((db, signal) => db.rpc(f.reorder, { [f.arg]: ownerId, p_image_ids: ids }).abortSignal(signal))
}

/** Deletes the photo record, then its file. Returns { fileLeft } (true if the file couldn't be deleted). */
export async function deleteFacilityPhoto(kind, id) {
  const rows = await adminWrite((db, signal) => db.from(FACILITY[kind].table).delete().eq('id', id).select('id, storage_path').abortSignal(signal))
  if (!rows?.length) throw new DataLoadError('This photo was already removed, or your account can’t remove it. Reload the page.', { code: 'NOT_SAVED' })
  const left = await removeFacilityFiles([rows[0].storage_path])
  return { fileLeft: left.length > 0 }
}

/** Deletes files from facility-images (e.g. an upload whose record couldn't be saved). Returns paths not removed. */
export async function removeFacilityFiles(paths) {
  const list = paths.filter(Boolean)
  if (!list.length || !supabase) return []
  const { data, error } = await supabase.storage.from(FACILITY_BUCKET).remove(list)
  if (error) return list
  const gone = new Set((data ?? []).map((o) => o.name))
  return list.filter((p) => !gone.has(p))
}

/** The single function hall (admin sees it whatever its status). */
export function getHall() {
  return adminRun((db, signal) =>
    db
      .from('function_halls')
      .select('id, slug, name, short_description, capacity, capacity_note, pricing_unit, rate, status, is_placeholder, updated_at')
      .limit(1)
      .abortSignal(signal)
      .maybeSingle(),
  )
}

// -----------------------------------------------------------------------------
// Step 10 — website content (0010)
// -----------------------------------------------------------------------------
export const slugify = (text) =>
  String(text ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '')

// --- room types: create, remove, amenities ---------------------------------------
/** Creates a room type (hidden unless is_active). Physical rooms must be assigned before it is bookable. */
export async function createRoomType(values) {
  const row = await adminWrite((db, signal) => db.from('room_types').insert(values).select(ROOM_TYPE_COLUMNS).abortSignal(signal).maybeSingle())
  return toRoomType(row)
}

/** Deletes a never-used room type (no physical rooms, no bookings) and its uploaded photos; otherwise ROOM_TYPE_IN_USE. */
export async function deleteRoomType(id) {
  const paths = await adminWrite((db, signal) => db.rpc('admin_delete_room_type', { p_room_type_id: id }).abortSignal(signal))
  const left = await removeRoomImageFiles(paths ?? [])
  return { filesLeft: left.length }
}

/** Ids of the catalogue amenities linked to a room type, in order. */
export async function getRoomTypeAmenityIds(roomTypeId) {
  const rows = await adminRun((db, signal) =>
    db.from('room_type_amenities').select('amenity_id, sort_order').eq('room_type_id', roomTypeId).order('sort_order').abortSignal(signal),
  )
  return rows.map((r) => r.amenity_id)
}

/** Replaces a room type's amenities (complete list, in order). Returns the saved room type. */
export async function setRoomTypeAmenities(roomTypeId, amenityIds) {
  return toRoomType(await adminWrite((db, signal) => db.rpc('admin_set_room_type_amenities', { p_room_type_id: roomTypeId, p_amenity_ids: amenityIds }).abortSignal(signal)))
}

// --- amenity catalogue -----------------------------------------------------------
const AMENITY_COLUMNS = 'id, key, name, description, icon, image_src, image_alt, sort_order, is_active, is_placeholder, show_on_amenities_page, for_rooms, for_hall, updated_at'

export function listAmenityCatalogue() {
  return adminRun((db, signal) => db.from('amenities').select(AMENITY_COLUMNS).order('sort_order').order('name').abortSignal(signal))
}

export async function createAmenity(values) {
  return adminWrite((db, signal) => db.from('amenities').insert({ ...values, key: values.key || slugify(values.name) }).select(AMENITY_COLUMNS).abortSignal(signal).maybeSingle())
}

export async function updateAmenity(id, values, expectedUpdatedAt) {
  const row = await adminWrite((db, signal) => {
    let q = db.from('amenities').update(values).eq('id', id)
    if (expectedUpdatedAt) q = q.eq('updated_at', expectedUpdatedAt)
    return q.select(AMENITY_COLUMNS).abortSignal(signal).maybeSingle()
  })
  if (!row) throw notSaved('amenity')
  return row
}

export async function deleteAmenity(id) {
  const rows = await adminWrite((db, signal) => db.from('amenities').delete().eq('id', id).select('id').abortSignal(signal))
  if (!rows?.length) throw new DataLoadError('That amenity was already removed. Reload the page.', { code: 'NOT_SAVED' })
}

/** Writes new sort_order values ({ id, sort_order }[]) — only the rows that changed. */
export async function reorderAmenities(changes) {
  for (const { id, sort_order } of changes) {
    await adminWrite((db, signal) => db.from('amenities').update({ sort_order }).eq('id', id).select('id').abortSignal(signal))
  }
}

// --- gallery -----------------------------------------------------------------------
export const GALLERY_BUCKET = 'gallery'
const GALLERY_COLUMNS = 'id, src, alt, title, caption, category, layout, width, sort_order, is_active, storage_path, updated_at'

export function listGalleryAdmin() {
  return adminRun((db, signal) => db.from('gallery_images').select(GALLERY_COLUMNS).order('sort_order').order('created_at').abortSignal(signal))
}

/** Uploads a gallery photo to the public bucket "gallery" (images/…). Resolves { path, src }. */
export function uploadGalleryPhoto(file, onProgress) {
  const job = uploadToStorage(GALLERY_BUCKET, (name) => `images/${name}`, file, onProgress)
  return {
    abort: job.abort,
    promise: job.promise.then(({ path }) => ({ path, src: supabase.storage.from(GALLERY_BUCKET).getPublicUrl(path).data.publicUrl })),
  }
}

export function addGalleryPhoto(values) {
  return adminWrite((db, signal) => db.from('gallery_images').insert(values).select(GALLERY_COLUMNS).abortSignal(signal).maybeSingle())
}

export async function updateGalleryPhoto(id, values) {
  const row = await adminWrite((db, signal) => db.from('gallery_images').update(values).eq('id', id).select(GALLERY_COLUMNS).abortSignal(signal).maybeSingle())
  if (!row) throw new DataLoadError('This photo was removed meanwhile. Reload the page.', { code: 'NOT_SAVED' })
  return row
}

/** Saves the complete gallery order (refused with GALLERY_CHANGED if the list is out of date). */
export function reorderGallery(ids) {
  return adminWrite((db, signal) => db.rpc('admin_reorder_gallery', { p_image_ids: ids }).abortSignal(signal))
}

/** Deletes the gallery record, then its uploaded file (built-in /images files are never deleted). */
export async function deleteGalleryPhoto(row) {
  const rows = await adminWrite((db, signal) => db.from('gallery_images').delete().eq('id', row.id).select('id, storage_path').abortSignal(signal))
  if (!rows?.length) throw new DataLoadError('This photo was already removed. Reload the page.', { code: 'NOT_SAVED' })
  const left = rows[0].storage_path ? await removeStorageFiles(GALLERY_BUCKET, [rows[0].storage_path]) : []
  return { fileLeft: left.length > 0 }
}

/** Deletes files from a bucket; returns the paths that couldn't be removed. */
export async function removeStorageFiles(bucket, paths) {
  const list = paths.filter(Boolean)
  if (!list.length || !supabase) return []
  const { data, error } = await supabase.storage.from(bucket).remove(list)
  if (error) return list
  const gone = new Set((data ?? []).map((o) => o.name))
  return list.filter((p) => !gone.has(p))
}

// --- website sections ----------------------------------------------------------------
export const SITE_BUCKET = 'site-images'

export async function listSiteSections() {
  const rows = await adminRun((db, signal) => db.from('site_sections').select('key, label, is_active, content, updated_at').abortSignal(signal))
  return Object.fromEntries(rows.map((r) => [r.key, r]))
}

/** Saves one section (content and/or visibility), refused if someone else saved it meanwhile. */
export async function updateSiteSection(key, values, expectedUpdatedAt) {
  const row = await adminWrite((db, signal) => {
    let q = db.from('site_sections').update(values).eq('key', key)
    if (expectedUpdatedAt) q = q.eq('updated_at', expectedUpdatedAt)
    return q.select('key, label, is_active, content, updated_at').abortSignal(signal).maybeSingle()
  })
  if (!row) throw notSaved('section')
  return row
}

/** Uploads a hero / about image to the public bucket "site-images". Resolves { path, src }. */
export function uploadSiteImage(folder, file, onProgress) {
  const job = uploadToStorage(SITE_BUCKET, (name) => `${folder}/${name}`, file, onProgress)
  return {
    abort: job.abort,
    promise: job.promise.then(({ path }) => ({ path, src: supabase.storage.from(SITE_BUCKET).getPublicUrl(path).data.publicUrl })),
  }
}

// --- function hall -----------------------------------------------------------------
const HALL_COLUMNS = 'id, slug, name, short_description, description, capacity, capacity_note, pricing_unit, rate, min_hours, status, is_placeholder, amenities, updated_at'
const toHall = (h) => h && { ...h, rate: num(h.rate), min_hours: num(h.min_hours), description: Array.isArray(h.description) ? h.description : [] }

export async function getHallAdmin() {
  return toHall(await adminRun((db, signal) => db.from('function_halls').select(HALL_COLUMNS).limit(1).abortSignal(signal).maybeSingle()))
}

export async function updateHall(id, values, expectedUpdatedAt) {
  const row = await adminWrite((db, signal) => {
    let q = db.from('function_halls').update(values).eq('id', id)
    if (expectedUpdatedAt) q = q.eq('updated_at', expectedUpdatedAt)
    return q.select(HALL_COLUMNS).abortSignal(signal).maybeSingle()
  })
  if (!row) throw notSaved('hall')
  return toHall(row)
}

export async function getHallAmenityIds(hallId) {
  const rows = await adminRun((db, signal) => db.from('function_hall_amenities').select('amenity_id, sort_order').eq('hall_id', hallId).order('sort_order').abortSignal(signal))
  return rows.map((r) => r.amenity_id)
}

export async function setHallAmenities(amenityIds) {
  return toHall(await adminWrite((db, signal) => db.rpc('admin_set_hall_amenities', { p_amenity_ids: amenityIds }).abortSignal(signal)))
}

/** Current and upcoming maintenance blocks of the hall. */
export function listHallBlocks(hallId, fromTs) {
  return adminRun((db, signal) => {
    let q = db.from('hall_blocks').select('id, starts_at, ends_at, reason, created_at').eq('hall_id', hallId)
    if (fromTs) q = q.gte('ends_at', fromTs)
    return q.order('starts_at').abortSignal(signal)
  })
}

/** The database refuses a block over a hall booking (BOOKING_CONFLICT). */
export function addHallBlock(hallId, { starts_at, ends_at, reason }) {
  return adminWrite((db, signal) => db.from('hall_blocks').insert({ hall_id: hallId, starts_at, ends_at, reason: reason || null }).select('id').abortSignal(signal).maybeSingle())
}

export async function removeHallBlock(id) {
  const rows = await adminWrite((db, signal) => db.from('hall_blocks').delete().eq('id', id).select('id').abortSignal(signal))
  if (!rows?.length) throw new DataLoadError('That block was already removed.', { code: 'NOT_SAVED' })
}

/** Upcoming hall requests and events (read-only here). */
export async function listHallBookings(fromDate) {
  const rows = await adminRun((db, signal) =>
    db
      .from('admin_hall_bookings')
      .select('id, reference, status, source, event_date, start_time, end_time, ends_next_day, booked_hours, expected_attendees, event_type, organisation, estimated_charge, guest_name, guest_phone, created_at')
      .gte('event_date', fromDate)
      .order('event_date')
      .order('start_time')
      .abortSignal(signal),
  )
  return rows.map((r) => ({ ...r, estimated_charge: num(r.estimated_charge) }))
}

// =============================================================================
// Step 12 — operations, Function Hall admin, guests, analytics (migration 0012)
// Every function below is admin-only in the database (is_admin()) and validates
// again there; nothing here writes bookings, payments or invoices directly.
// =============================================================================

const money0 = (v) => (v == null ? 0 : Number(v))

// --- analytics -----------------------------------------------------------------
/** Live figures for the dashboard (today / this month, rooms, hall, outstanding). */
export async function getKpis() {
  const k = await adminRun((db, signal) => db.rpc('admin_kpis').abortSignal(signal))
  const out = { ...k }
  for (const key of Object.keys(out)) if (typeof out[key] === 'string' && /^-?\d+(\.\d+)?$/.test(out[key]) && key !== 'today') out[key] = Number(out[key])
  return out
}

/** Aggregated analytics for [from, to] (inclusive, resort dates). Computed in the database. */
export function getAnalytics(from, to) {
  return adminRun((db, signal) => db.rpc('admin_analytics', { p_from: from, p_to: to }).abortSignal(signal), { timeoutMs: 30_000 })
}

/** Cash collections (payments and refunds) received between two resort dates. */
export async function listPayments({ from, to, includeVoid = true, limit = 2000 } = {}) {
  const rows = await adminRun((db, signal) => {
    let q = db
      .from('admin_payments')
      .select('id, kind, amount, net_amount, received_at, received_on, note, is_void, void_reason, subject, reference, guest_name, received_by_name, voided_by_name, booking_id, hall_booking_id')
    if (from) q = q.gte('received_on', from)
    if (to) q = q.lte('received_on', to)
    if (!includeVoid) q = q.eq('is_void', false)
    return q.order('received_at', { ascending: false }).limit(limit).abortSignal(signal)
  })
  return rows.map((r) => ({ ...r, amount: Number(r.amount), net_amount: Number(r.net_amount) }))
}

/** All invoices issued in a range (for the GST and revenue reports). */
export async function listInvoicesInRange(from, to, limit = 2000) {
  const rows = await adminRun((db, signal) =>
    db
      .from('admin_invoices')
      .select('id, invoice_number, issued_at, subject, guest_name, booking_reference, room_type_name, room_name, item_label, base_total, extras_total, discount_total, taxable_amount, gst_rate, cgst_amount, sgst_amount, gst_amount, total, amount_paid, balance_due, is_void, void_reason')
      .gte('issued_at', `${from}T00:00:00+05:30`)
      .lt('issued_at', `${addDays(to, 1)}T00:00:00+05:30`)
      .order('issued_at', { ascending: true })
      .limit(limit)
      .abortSignal(signal),
  )
  return rows.map(toInvoice)
}

// --- activity log ------------------------------------------------------------------
/** Who did what and when, for one booking / hall booking / guest (newest first). */
export function listActivity(entityId, limit = 50) {
  return adminRun((db, signal) =>
    db
      .from('admin_activity')
      .select('id, at, action, entity, reference, details, actor_name')
      .eq('entity_id', entityId)
      .order('at', { ascending: false })
      .limit(limit)
      .abortSignal(signal),
  )
}

// --- staff (walk-in / phone) bookings -------------------------------------------------
/** Every physical room with its availability for the stay. */
export function getRoomAvailability(checkIn, checkOut, guests) {
  return adminRun((db, signal) =>
    db.rpc('admin_room_availability', { p_check_in: checkIn, p_check_out: checkOut, p_guests: guests }).abortSignal(signal),
  ).then((rows) => rows.map((r) => ({ ...r, base_price: num(r.base_price) })))
}

/** Creates a walk-in / phone room booking (same availability rules as the website). */
export const createRoomBooking = (v) =>
  write('admin_create_booking', {
    p_room_type_id: v.roomTypeId,
    p_room_id: v.roomId || null,
    p_check_in: v.checkIn,
    p_check_out: v.checkOut,
    p_guests: v.guests,
    p_full_name: v.fullName,
    p_phone: v.phone,
    p_email: v.email || null,
    p_special_request: v.request || null,
    p_internal_notes: v.notes || null,
    p_source: v.source,
    p_confirm: v.confirm,
    p_guest_id: v.guestId || null,
  }).then((r) => (refreshPublicData(), r))

/** Creates a walk-in / phone Function Hall booking (same overlap, buffer and closure rules). */
export const createHallBooking = (v) =>
  write('admin_create_hall_booking', {
    p_event_date: v.date,
    p_start_time: v.start,
    p_end_time: v.end,
    p_expected_attendees: v.attendees,
    p_full_name: v.fullName,
    p_phone: v.phone,
    p_email: v.email || null,
    p_event_type: v.eventType || null,
    p_organisation: v.organisation || null,
    p_special_requirements: v.requirements || null,
    p_internal_notes: v.notes || null,
    p_source: v.source,
    p_pricing_unit: v.pricingUnit || null,
    p_rate: v.rate === '' || v.rate == null ? null : Number(v.rate),
    p_agreed_amount: v.agreed === '' || v.agreed == null ? null : Number(v.agreed),
    p_confirm: v.confirm,
    p_guest_id: v.guestId || null,
  }).then((r) => (refreshPublicData(), r))

/** confirmed → no-show (after the arrival day). */
export const markNoShow = (bookingId) => write('admin_mark_no_show', { p_booking_id: bookingId })

// --- Function Hall bookings ---------------------------------------------------------
export const HALL_STATUSES = ['pending', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show']

const HALL_MONEY = ['rate', 'agreed_amount', 'estimated_charge', 'total', 'amount_paid', 'balance_due', 'booked_hours']
const toHallBooking = (r) => r && { ...r, ...Object.fromEntries(HALL_MONEY.map((k) => [k, numOrNull(r[k])])) }

/**
 * Hall bookings. Filters: search (reference, customer, phone, organisation), status, event type,
 * from/to (event date). Sort 'upcoming' (date ascending) or 'newest' (created).
 */
export async function listHallBookingsAdmin({ search = '', status = '', eventType = '', from = '', to = '', sort = 'upcoming', offset = 0, limit = PAGE_SIZE } = {}) {
  const rows = await adminRun((db, signal) => {
    let q = db.from('admin_hall_bookings').select('*')
    const filter = searchFilter(search, ['reference', 'guest_name', 'organisation'], 'guest_phone')
    if (filter) q = q.or(filter)
    if (status) q = q.eq('status', status)
    if (eventType) q = q.ilike('event_type', `%${eventType.replace(/[%_,()*]/g, ' ').trim()}%`)
    if (from) q = q.gte('event_date', from)
    if (to) q = q.lte('event_date', to)
    q = sort === 'newest' ? q.order('created_at', { ascending: false }) : q.order('event_date').order('start_time')
    return q.order('id').range(offset, offset + limit).abortSignal(signal)
  })
  return { rows: rows.slice(0, limit).map(toHallBooking), hasMore: rows.length > limit }
}

/** One hall booking by id or reference (YH-…), or null. */
export async function getHallBooking(idOrRef) {
  const isId = /^[0-9a-f-]{36}$/i.test(idOrRef)
  const row = await adminRun((db, signal) =>
    db.from('admin_hall_bookings').select('*').eq(isId ? 'id' : 'reference', isId ? idOrRef : idOrRef.toUpperCase()).abortSignal(signal).maybeSingle(),
  )
  return row ? toHallBooking(row) : null
}

/** The hall bill (same shape as the room bill, plus hall pricing). */
export async function getHallBilling(id) {
  const d = await adminRun((db, signal) => db.rpc('admin_hall_billing', { p_id: id }).abortSignal(signal))
  const b = toBilling(d)
  return { ...b, rate: numOrNull(d.rate), agreed_amount: numOrNull(d.agreed_amount), hours: numOrNull(d.hours) }
}

const hallWrite = (fn, args) => write(fn, args).then((r) => (refreshPublicData(), r))
export const confirmHallBooking = (id) => hallWrite('admin_confirm_hall_booking', { p_id: id })
export const cancelHallBooking = (id, reason) => hallWrite('admin_cancel_hall_booking', { p_id: id, p_reason: reason })
export const startHallEvent = (id) => write('admin_start_hall_event', { p_id: id })
export const completeHallEvent = (id) => write('admin_complete_hall_event', { p_id: id })
export const markHallNoShow = (id) => hallWrite('admin_mark_hall_no_show', { p_id: id })
export const setHallAgreedAmount = (id, amount) => write('admin_set_hall_agreed_amount', { p_id: id, p_amount: amount })
export const addHallCharge = (id, { kind, description, amount, gstApplicable = true }) =>
  write('admin_add_hall_charge', { p_id: id, p_kind: kind, p_description: description, p_amount: amount, p_gst_applicable: gstApplicable })
export const removeHallCharge = (chargeId) => write('admin_remove_hall_charge', { p_charge_id: chargeId })
export const recordHallPayment = (id, amount, note) => write('admin_record_hall_payment', { p_id: id, p_amount: amount, p_note: note || null })
export const voidHallPayment = (paymentId, reason) => write('admin_void_hall_payment', { p_payment_id: paymentId, p_reason: reason })
/** Issues the hall invoice (shared YR/<financial year>/NNNN sequence). */
export const issueHallInvoice = (id) => write('issue_hall_invoice', { p_hall_booking_id: id })

// --- guests ---------------------------------------------------------------------------
/** Profile: contact, stats, room + hall bookings with totals, recent activity. */
export async function getGuestDetail(id) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  try {
    const d = await adminRun((db, signal) => db.rpc('admin_guest_detail', { p_id: id }).abortSignal(signal))
    const stats = Object.fromEntries(Object.entries(d.stats).map(([k, v]) => [k, typeof v === 'boolean' ? v : money0(v)]))
    const fix = (b) => ({ ...b, total: numOrNull(b.total), amount_paid: money0(b.amount_paid), balance_due: numOrNull(b.balance_due), estimated_total: numOrNull(b.estimated_total) })
    return { ...d, stats, room_bookings: d.room_bookings.map(fix), hall_bookings: d.hall_bookings.map(fix) }
  } catch (err) {
    if (err.code === 'GUEST_NOT_FOUND') return null
    throw err
  }
}
export const createGuest = (v) => write('admin_create_guest', { p_full_name: v.fullName, p_phone: v.phone, p_email: v.email || null, p_address: v.address || null, p_notes: v.notes || null })
export const updateGuest = (id, v, expectedUpdatedAt) =>
  write('admin_update_guest', {
    p_id: id, p_full_name: v.fullName, p_phone: v.phone, p_email: v.email || null, p_address: v.address || null, p_notes: v.notes || null,
    p_expected_updated_at: expectedUpdatedAt || null,
  })
export const archiveGuest = (id, archived) => write('admin_archive_guest', { p_id: id, p_archived: archived })
export const deleteGuest = (id) => write('admin_delete_guest', { p_id: id })
export const anonymizeGuest = (id) => write('admin_anonymize_guest', { p_id: id })

/** Guests matching a name / phone, for picking an existing guest in the booking form. */
export async function findGuests(term) {
  const filter = searchFilter(term, ['full_name', 'email'], 'phone')
  if (!filter) return []
  return adminRun((db, signal) =>
    db.from('admin_guests').select('id, full_name, phone, email, booking_count, hall_booking_count, is_archived').eq('is_archived', false).is('anonymized_at', null).or(filter).order('full_name').limit(6).abortSignal(signal),
  )
}

// --- availability calendar ---------------------------------------------------------------
/** Room bookings overlapping [from, to) that hold a room (cancelled / no-show excluded). */
export function listCalendarBookings(from, to) {
  return adminRun((db, signal) =>
    db
      .from('admin_bookings')
      .select('id, reference, status, room_id, room_name, check_in, check_out, guest_name, guests')
      .in('status', ['pending', 'confirmed', 'checked_in', 'checked_out'])
      .lt('check_in', to)
      .gt('check_out', from)
      .order('check_in')
      .abortSignal(signal),
  )
}

/** Maintenance blocks of all rooms overlapping [from, to). */
export function listCalendarRoomBlocks(from, to) {
  return adminRun((db, signal) =>
    db.from('room_blocks').select('id, room_id, start_date, end_date, reason').lt('start_date', to).gt('end_date', from).order('start_date').abortSignal(signal),
  )
}

/** Hall events (incl. their buffer) and closed periods between two dates. */
export async function listCalendarHall(from, to) {
  const [events, blocks] = await Promise.all([
    adminRun((db, signal) =>
      db
        .from('admin_hall_bookings')
        .select('id, reference, status, event_date, start_time, end_time, ends_next_day, starts_at, ends_at, buffer_ends_at, buffer_minutes, event_type, guest_name, expected_attendees')
        .in('status', ['pending', 'confirmed', 'in_progress', 'completed'])
        .gte('event_date', addDays(from, -1))
        .lt('event_date', to)
        .order('event_date')
        .order('start_time')
        .abortSignal(signal),
    ),
    adminRun((db, signal) =>
      db.from('hall_blocks').select('id, starts_at, ends_at, reason').lt('starts_at', `${to}T00:00:00`).gt('ends_at', `${from}T00:00:00`).order('starts_at').abortSignal(signal),
    ),
  ])
  return { events, blocks }
}
