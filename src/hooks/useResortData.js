import { useEffect, useMemo, useState } from 'react'
import { supabase, supabaseStatus } from '../lib/supabase'
import { rooms as localRooms } from '../data/rooms'
import { amenities as localAmenities } from '../data/amenities'
import { galleryImages as localGallery } from '../data/gallery'
import { defaultContent } from '../data/content'
import { site } from '../config/site'
import { DEFAULT_THEME, isTheme } from '../config/themes'

/**
 * Public data access — the only place the website talks to Supabase.
 * Pages and components use these hooks/functions and never call Supabase directly.
 *
 * Reads:    useRooms, useRoom, useAmenities, useGallery,
 *           useSiteContent (site_sections), useContact (settings), useHall + useHallPhotos,
 *           usePhysicalRooms / usePhysicalRoom (public_rooms(), 0011), useTheme (site_sections "appearance")
 * Bookings: useAvailability / checkAvailability  → get_availability()
 *           createRoomBooking                    → create_booking()      (creates a PENDING request)
 *           getBookingSummary                    → get_booking_summary() (needs reference + phone)
 * Hall:     getHallDay → get_hall_availability(), checkHallSlot → check_hall_availability(),
 *           createHallRequest → create_hall_booking() (creates a PENDING request)
 * The browser never reads or writes the bookings/guests tables directly — only these
 * secure database functions, which the publishable key is allowed to call.
 *
 * Return shapes are unchanged from the static version:
 *   useRooms()   → { rooms,     loading, error }
 *   useRoom()    → { room,      loading, error }
 *   useAmenities → { amenities, loading, error }
 *   useGallery   → { images,    loading, error }
 *   useSiteContent → { content, loading, error }   content.<section> is null/absent when the admin hid it
 *   useContact   → { contact,   loading, error }
 *   useHall      → { hall,      loading, error }   useHallPhotos → { photos, loading, error }
 *   usePhysicalRooms → { rooms, loading, error }   usePhysicalRoom(slug) → { room, loading, error }
 *   useTheme     → { theme, loading }
 *
 * Source of data:
 *   • Supabase configured (.env.local)  → live rows from the database (RLS: public, active rows only)
 *   • Not configured, `npm run dev`      → the bundled placeholder data in src/data (with a console warning)
 *   • Not configured, production build   → an error, so a misconfigured deploy is noticed
 *
 * Reads are shared by all components and kept for 60 seconds, so admin changes
 * show on the next page visit after that (and immediately on a reload). The
 * admin area clears this cache after every save (refreshPublicData), so the
 * same browser sees its own edits at once. Reads time out after 12 seconds.
 * A failed read is not cached, so the next page visit retries.
 */

const REQUEST_TIMEOUT_MS = 12_000
const CONTENT_TTL_MS = 60_000
const FALLBACK_IMAGE = { src: '/images/hero.webp', alt: 'Yerukola’s Resort' }

const ROOM_COLUMNS =
  'id, slug, name, category, short_description, description, base_price, currency, max_guests, amenities, images, is_featured, sort_order, is_placeholder'


// -----------------------------------------------------------------------------
// Mapping database rows → the shapes the existing components already use
// -----------------------------------------------------------------------------
function toRoom(row, inventory) {
  // Photos managed in /admin/rooms (Storage URLs or bundled /images/… files); the first is the main photo
  const images = Array.isArray(row.images)
    ? row.images.filter((img) => img && img.src).map((img) => ({ src: img.src, alt: img.alt || row.name }))
    : []
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    category: row.category ?? '',
    short_description: row.short_description ?? '',
    description: Array.isArray(row.description) ? row.description : [],
    price_per_night: row.base_price == null ? null : Number(row.base_price), // current rate for display
    currency: row.currency ?? 'INR',
    max_guests: row.max_guests,
    amenities: Array.isArray(row.amenities) ? row.amenities : [],
    images: images.length ? images : [{ ...FALLBACK_IMAGE, alt: row.name }],
    is_featured: Boolean(row.is_featured),
    sort_order: row.sort_order ?? 0,
    is_placeholder: Boolean(row.is_placeholder),
    // physical rooms behind this room type (null = unknown → treated as bookable)
    active_rooms: inventory ? (inventory.get(row.id) ?? 0) : null,
    bookable: inventory ? (inventory.get(row.id) ?? 0) > 0 : true,
  }
}

function toAmenity(row) {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    description: row.description ?? '',
    icon: row.icon,
    image: row.image_src ? { src: row.image_src, alt: row.image_alt ?? row.name } : null,
    is_placeholder: Boolean(row.is_placeholder),
  }
}

function toGalleryImage(row) {
  return {
    id: row.id,
    src: row.src,
    alt: row.alt,
    title: row.title ?? '',
    caption: row.caption ?? row.title ?? '',
    category: row.category ?? '',
    layout: row.layout ?? 'third',
    width: row.width ?? undefined,
  }
}

// -----------------------------------------------------------------------------
// Fetching
// -----------------------------------------------------------------------------
export class DataLoadError extends Error {
  constructor(message, { code, cause } = {}) {
    super(message)
    this.name = 'DataLoadError'
    this.code = code
    this.cause = cause
  }
}

const useLocalData = supabaseStatus !== 'ready' && import.meta.env.DEV
let warnedLocal = false

function timeoutSignal(ms) {
  if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) return AbortSignal.timeout(ms)
  const controller = new AbortController()
  setTimeout(() => controller.abort(), ms)
  return controller.signal
}

// Fallback wording for server error codes that arrive without a hint
const FRIENDLY = {
  HALL_BOOKED: 'The hall is already booked around this time. Please choose another time.',
  HALL_CLOSED: 'The function hall is not taking bookings at the moment. Please call us.',
  INVALID_TIMES: 'Please check the event date and times.',
  NO_AVAILABILITY: 'That room is no longer available for these dates. Please choose another room or different dates.',
  TOO_MANY_PENDING: 'You already have booking requests waiting for confirmation. Please call us to make changes.',
  INVALID_DATES: 'Please check your check-in and check-out dates.',
  INVALID_PHONE: 'Enter a valid 10-digit Indian mobile number.',
  INVALID_NAME: 'Please enter your full name.',
  INVALID_EMAIL: 'Enter a valid email address, or leave it empty.',
  TOO_MANY_GUESTS: 'Too many guests for this room.',
}

/**
 * Runs a Supabase query or RPC and returns its data, or throws a DataLoadError.
 * `build(db, signal)` must apply `.abortSignal(signal)` before any terminal
 * call such as `.maybeSingle()`.
 * Database functions raise short codes (e.g. NO_AVAILABILITY) with a readable
 * hint; those are passed through as `error.code` and `error.message`.
 * Also used by the admin area (src/admin/api.js) so both share one client and one error style.
 */
export async function run(build, { timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  if (!supabase) {
    throw new DataLoadError('The booking system is not configured.', { code: 'SUPABASE_NOT_CONFIGURED' })
  }
  let result
  try {
    result = await build(supabase, timeoutSignal(timeoutMs))
  } catch (cause) {
    throw new DataLoadError('We couldn’t reach the resort’s booking system.', { code: 'NETWORK', cause })
  }
  if (result.error) {
    const e = result.error
    const message = e.message ?? ''
    if (/^[A-Z][A-Z_]+$/.test(message)) {
      throw new DataLoadError(e.hint || FRIENDLY[message] || 'Please check your details and try again.', {
        code: message,
        cause: e,
      })
    }
    const aborted = /abort/i.test(message) || e.name === 'AbortError'
    const network = /fetch|network|load failed/i.test(message)
    throw new DataLoadError(
      aborted
        ? 'The booking system took too long to respond.'
        : network
          ? 'We couldn’t reach the resort’s booking system. Please check your connection.'
          : 'We couldn’t load this information right now.',
      { code: aborted ? 'TIMEOUT' : network ? 'NETWORK' : e.code || 'QUERY_FAILED', cause: e },
    )
  }
  return result.data
}

function local(data) {
  if (!warnedLocal) {
    warnedLocal = true
    console.warn(
      '[data] Supabase is not configured (status: %s) — showing bundled placeholder data. ' +
        'Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to .env.local.',
      supabaseStatus,
    )
  }
  return Promise.resolve(data)
}

/** Active physical rooms per room type (0010). Null when unavailable → every type counts as bookable. */
function loadInventory() {
  return run((db, signal) => db.rpc('room_type_inventory').abortSignal(signal)).then(
    (rows) => new Map(rows.map((r) => [r.room_type_id, Number(r.active_rooms) || 0])),
    (err) => {
      console.warn('[data] room inventory unavailable (apply migration 0010):', err.code)
      return null
    },
  )
}

/** Cleans the settings row into the contact details the pages use. */
function toContact(row) {
  const digits = (v) => String(v ?? '').replace(/\D/g, '').replace(/^0+/, '')
  const intl = (v) => (digits(v).length === 10 ? `91${digits(v)}` : digits(v)) // Indian numbers without a country code
  const phone = row.phone?.trim() || null
  const wa = intl(row.whatsapp_number) || null
  const address = row.address?.trim() || null
  return {
    name: row.resort_name || site.name,
    phone,
    phoneHref: phone ? `tel:+${intl(phone)}` : null,
    whatsappNumber: wa,
    whatsappDisplay: wa ? `+${wa.slice(0, wa.length - 10)} ${wa.slice(-10)}` : null,
    email: row.email?.trim() || null,
    address,
    mapsUrl: row.map_url?.trim() || (address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}` : null),
    mapEmbedUrl: row.map_embed_url?.trim() || null,
  }
}

const localContact = {
  name: site.name,
  phone: site.phone,
  phoneHref: site.phoneHref,
  whatsappNumber: site.whatsappNumber,
  whatsappDisplay: site.whatsappDisplay,
  email: null,
  address: site.address.full,
  mapsUrl: site.mapsUrl,
  mapEmbedUrl: site.mapEmbedUrl,
}

const HALL_FALLBACK_IMAGE = { src: '/images/courtyard.webp', alt: 'Yerukola’s Resort' }

/**
 * One physical room for the public showcase (from public_rooms(): no ids, guests
 * or bookings). Photos: the room's own (private bucket, signed links) → the room
 * type's photos → the general resort photo.
 */
function toPhysicalRoom(row, urls) {
  const own = (Array.isArray(row.photos) ? row.photos : [])
    .filter((p) => urls.has(p.path))
    .map((p) => ({ src: urls.get(p.path), alt: p.alt || row.name }))
  const typeImages = (Array.isArray(row.room_type_images) ? row.room_type_images : [])
    .filter((img) => img && img.src)
    .map((img) => ({ src: img.src, alt: img.alt || row.room_type_name }))
  return {
    slug: row.slug,
    name: row.name,
    status: row.status === 'maintenance' ? 'maintenance' : 'available',
    description: row.description || row.room_type_short_description || '',
    own_description: row.description || '',
    room_type: {
      slug: row.room_type_slug,
      name: row.room_type_name,
      category: row.room_type_category ?? '',
      short_description: row.room_type_short_description ?? '',
      description: Array.isArray(row.room_type_description) ? row.room_type_description : [],
      bookable: Boolean(row.room_type_bookable),
    },
    max_guests: row.max_guests,
    amenities: Array.isArray(row.amenities) ? row.amenities : [],
    price_per_night: row.base_price == null ? null : Number(row.base_price),
    currency: row.currency ?? 'INR',
    images: own.length ? own : typeImages.length ? typeImages : [{ ...FALLBACK_IMAGE, alt: row.name }],
    has_own_photos: own.length > 0,
  }
}

const loaders = {
  rooms: () =>
    useLocalData
      ? local([...localRooms].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)).map((r) => ({ ...r, bookable: true, active_rooms: null })))
      : Promise.all([
          run((db, signal) => db.from('room_types').select(ROOM_COLUMNS).eq('is_active', true).order('sort_order').order('name').abortSignal(signal)),
          loadInventory(),
        ]).then(([rows, inv]) => rows.map((r) => toRoom(r, inv))),

  room: (slug) =>
    useLocalData
      ? local((() => { const r = localRooms.find((x) => x.slug === slug); return r ? { ...r, bookable: true, active_rooms: null } : null })())
      : Promise.all([
          run((db, signal) => db.from('room_types').select(ROOM_COLUMNS).eq('slug', slug).eq('is_active', true).abortSignal(signal).maybeSingle()),
          loadInventory(),
        ]).then(([row, inv]) => (row ? toRoom(row, inv) : null)),

  // resort-wide amenities (shown on /amenities). Room/hall-only amenities appear on their own pages.
  amenities: () =>
    useLocalData
      ? local(localAmenities)
      : run((db, signal) => db.from('amenities').select('*').eq('is_active', true).order('sort_order').order('name').abortSignal(signal)).then((rows) =>
          rows.filter((r) => r.show_on_amenities_page !== false).map(toAmenity),
        ),

  gallery: () =>
    useLocalData
      ? local(localGallery)
      : run((db, signal) => db.from('gallery_images').select('*').eq('is_active', true).order('sort_order').abortSignal(signal)).then((rows) =>
          rows.map(toGalleryImage),
        ),

  // website copy: { hero: {...}, about: {...}, … } — sections the admin hid are absent
  content: () =>
    useLocalData
      ? local(defaultContent)
      : run((db, signal) => db.from('site_sections').select('key, is_active, content').abortSignal(signal)).then((rows) =>
          Object.fromEntries(rows.filter((r) => r.is_active).map((r) => [r.key, r.content ?? {}])),
        ),

  contact: () =>
    useLocalData
      ? local(localContact)
      : run((db, signal) =>
          db.from('settings').select('resort_name, phone, whatsapp_number, email, address, map_url, map_embed_url').abortSignal(signal).maybeSingle(),
        ).then((row) => (row ? toContact(row) : localContact)),

  // the function hall (null when inactive — the public can't read it then)
  hall: () =>
    useLocalData
      ? local(null)
      : run((db, signal) => db.from('function_halls').select('*').limit(1).abortSignal(signal).maybeSingle()).then((h) =>
          h
            ? {
                ...h,
                description: Array.isArray(h.description) ? h.description : [],
                amenities: Array.isArray(h.amenities) ? h.amenities : [],
                rate: h.rate == null ? null : Number(h.rate),
                min_hours: h.min_hours == null ? null : Number(h.min_hours),
              }
            : null,
        ),

  // physical rooms in the public showcase (0011); their photo files are signable only for these rooms
  physicalRooms: () =>
    useLocalData
      ? local([])
      : run((db, signal) => db.rpc('public_rooms').abortSignal(signal)).then(async (rows) => {
          const paths = rows.flatMap((r) => (Array.isArray(r.photos) ? r.photos.map((p) => p.path) : []))
          let urls = new Map()
          if (paths.length) {
            const { data } = await supabase.storage.from('facility-images').createSignedUrls(paths, 60 * 60)
            urls = new Map((data ?? []).filter((d) => d?.signedUrl && !d.error).map((d) => [d.path, d.signedUrl]))
          }
          return rows.map((r) => toPhysicalRoom(r, urls))
        }),

  // hall photos (private bucket; readable — and signable — only while the hall is active)
  hallPhotos: () =>
    useLocalData
      ? local([])
      : run((db, signal) => db.from('function_hall_images').select('id, storage_path, alt, sort_order').order('sort_order').abortSignal(signal)).then(
          async (rows) => {
            if (!rows.length) return []
            const { data } = await supabase.storage.from('facility-images').createSignedUrls(rows.map((r) => r.storage_path), 60 * 60)
            const urls = new Map((data ?? []).filter((d) => d?.signedUrl && !d.error).map((d) => [d.path, d.signedUrl]))
            return rows.filter((r) => urls.has(r.storage_path)).map((r) => ({ id: r.id, src: urls.get(r.storage_path), alt: r.alt || 'Function hall' }))
          },
        ),
}

// Session cache: one in-flight/settled request per key, shared by every component.
// Entries can expire (availability), and failures are never cached.
const cache = new Map()
function load(key, loader, ttlMs = Infinity) {
  const hit = cache.get(key)
  if (!hit || Date.now() - hit.at > ttlMs) {
    const promise = loader().catch((err) => {
      cache.delete(key) // the next call retries
      throw err
    })
    cache.set(key, { promise, at: Date.now() })
  }
  return cache.get(key).promise
}
function invalidate(prefix) {
  for (const key of cache.keys()) if (key.startsWith(prefix)) cache.delete(key)
}

/**
 * Forgets everything read so far, so the next page shows the latest saved data.
 * The admin area calls this after each successful save.
 */
export function refreshPublicData() {
  cache.clear()
}

/** Generic async state for one cached query. Pass key = null to stay idle. */
function useQuery(key, loader, emptyValue, ttlMs) {
  const [state, setState] = useState({ key, data: emptyValue, loading: key != null, error: null })

  useEffect(() => {
    if (key == null) {
      setState({ key, data: emptyValue, loading: false, error: null })
      return undefined
    }
    let active = true
    setState((s) => (s.key === key && s.loading ? s : { key, data: emptyValue, loading: true, error: null }))
    load(key, loader, ttlMs).then(
      (data) => active && setState({ key, data, loading: false, error: null }),
      (error) => {
        if (!active) return
        console.error(`[data] ${key}:`, error.cause ?? error)
        setState({ key, data: emptyValue, loading: false, error })
      },
    )
    return () => {
      active = false
    }
    // loader/emptyValue are stable per key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  // While a new key is loading, never show the previous key's data
  return state.key === key ? state : { key, data: emptyValue, loading: key != null, error: null }
}

const EMPTY = []

// -----------------------------------------------------------------------------
// Public hooks (same names and return shapes as before)
// -----------------------------------------------------------------------------
export function useRooms({ featuredOnly = false } = {}) {
  const { data, loading, error } = useQuery('rooms', loaders.rooms, EMPTY, CONTENT_TTL_MS)
  const rooms = useMemo(() => (featuredOnly ? data.filter((r) => r.is_featured) : data), [data, featuredOnly])
  return { rooms, loading, error }
}

export function useRoom(slug) {
  const { data, loading, error } = useQuery(`room:${slug}`, () => loaders.room(slug), null, CONTENT_TTL_MS)
  return { room: data, loading, error }
}

export function useAmenities() {
  const { data, loading, error } = useQuery('amenities', loaders.amenities, EMPTY, CONTENT_TTL_MS)
  return { amenities: data, loading, error }
}

export function useGallery() {
  const { data, loading, error } = useQuery('gallery', loaders.gallery, EMPTY, CONTENT_TTL_MS)
  return { images: data, loading, error }
}

/**
 * Website copy. `content` is null while loading; afterwards each section is an
 * object, or absent when the admin turned it off. Falls back to the starting
 * copy only if the database can't be reached, so the site never renders empty.
 */
export function useSiteContent() {
  const { data, loading, error } = useQuery('content', loaders.content, null, CONTENT_TTL_MS)
  return { content: data ?? (error ? defaultContent : null), loading, error }
}

/** Contact details from settings (phone, WhatsApp, email, address, map). */
export function useContact() {
  const { data, loading, error } = useQuery('contact', loaders.contact, null, CONTENT_TTL_MS)
  return { contact: data ?? localContact, loading, error }
}

/** The physical rooms (Room 1–7) shown on the website — active or in maintenance, never inactive. */
export function usePhysicalRooms() {
  const { data, loading, error } = useQuery('physical-rooms', loaders.physicalRooms, EMPTY, CONTENT_TTL_MS)
  return { rooms: data, loading, error }
}

export function usePhysicalRoom(slug) {
  const { rooms, loading, error } = usePhysicalRooms()
  return { room: rooms.find((r) => r.slug === slug) ?? null, loading, error }
}

/** The website theme saved in Admin → Appearance ("none" = original design). */
export function useTheme() {
  const { content, loading } = useSiteContent()
  const theme = content?.appearance?.theme
  return { theme: isTheme(theme) ? theme : DEFAULT_THEME, loading: loading && !content }
}

export function useHall() {
  const { data, loading, error } = useQuery('hall', loaders.hall, null, CONTENT_TTL_MS)
  return { hall: data, loading, error }
}

export function useHallPhotos({ enabled = true } = {}) {
  const { data, loading, error } = useQuery(enabled ? 'hall-photos' : null, loaders.hallPhotos, EMPTY, CONTENT_TTL_MS)
  return { photos: data.length ? data : enabled && !loading ? [HALL_FALLBACK_IMAGE] : data, hasOwnPhotos: data.length > 0, loading, error }
}

// -----------------------------------------------------------------------------
// Room availability & bookings (secure database functions only)
// -----------------------------------------------------------------------------
const AVAILABILITY_TTL_MS = 60_000

function toAvailability(row) {
  return {
    room_type_id: row.room_type_id,
    slug: row.slug,
    name: row.name,
    max_guests: row.max_guests,
    price_per_night: row.price_per_night == null ? null : Number(row.price_per_night),
    currency: row.currency ?? 'INR',
    nights: row.nights,
    estimated_total: row.estimated_total == null ? null : Number(row.estimated_total),
    available_rooms: Number(row.available_rooms) || 0,
  }
}

/** Shape shared by create_booking() and get_booking_summary() results. */
function toBookingSummary(d) {
  if (!d) return null
  return {
    reference: d.reference,
    status: d.status,
    room_type_name: d.room_type_name,
    check_in: d.check_in,
    check_out: d.check_out,
    nights: d.nights,
    guests: d.guests,
    price_per_night: d.price_per_night == null ? null : Number(d.price_per_night),
    estimated_total: d.estimated_total == null ? null : Number(d.estimated_total),
    currency: d.currency ?? 'INR',
    guest_name: d.guest_name,
    payment_method: d.payment_method,
  }
}

function availabilityKey({ checkIn, checkOut, guests }) {
  return `availability:${checkIn}:${checkOut}:${guests}`
}

function availabilityLoader({ checkIn, checkOut, guests }) {
  return () =>
    useLocalData
      ? local(
          localRooms
            .filter((r) => r.max_guests >= guests)
            .map((r) => ({ ...r, available_rooms: 1, nights: 0, estimated_total: null })),
        )
      : run((db, signal) =>
          db
            .rpc('get_availability', { p_check_in: checkIn, p_check_out: checkOut, p_guests: guests })
            .abortSignal(signal),
        ).then((rows) => rows.map(toAvailability))
}

/**
 * Live availability for the selected stay — every active room type that fits
 * the party, with how many physical rooms are free. Results are cached for 60 s.
 * Idle (no request) until the dates form a valid stay.
 */
export function useAvailability({ checkIn, checkOut, guests, enabled = true }) {
  const [attempt, setAttempt] = useState(0)
  const g = Number(guests) || 0
  const valid = enabled && Boolean(checkIn && checkOut) && checkOut > checkIn && g >= 1
  const params = { checkIn, checkOut, guests: g }
  const key = valid ? availabilityKey(params) : null
  const { data, loading, error } = useQuery(
    key && attempt ? `${key}#${attempt}` : key,
    availabilityLoader(params),
    EMPTY,
    AVAILABILITY_TTL_MS,
  )
  return {
    availability: data,
    loading,
    error,
    checked: valid && !loading && !error,
    /** Ask the database again (after an error, or when a room was just taken). */
    retry: () => {
      invalidate(availabilityKey(params))
      setAttempt((a) => a + 1)
    },
  }
}

/** One-off availability check (used by the CHECK AVAILABILITY bar). Shares the cache. */
export function checkAvailability({ checkIn, checkOut, guests }) {
  const params = { checkIn, checkOut, guests: Number(guests) }
  return load(availabilityKey(params), availabilityLoader(params), AVAILABILITY_TTL_MS)
}

/**
 * Creates a PENDING website room booking through create_booking().
 * The database validates everything again, assigns a free physical room,
 * freezes the price and returns the real booking reference.
 */
export async function createRoomBooking({ roomSlug, checkIn, checkOut, guests, fullName, phone, email, request }) {
  const data = await run(
    (db, signal) =>
      db
        .rpc('create_booking', {
          p_room_type: roomSlug,
          p_check_in: checkIn,
          p_check_out: checkOut,
          p_guests: Number(guests),
          p_full_name: fullName,
          p_phone: phone,
          p_email: email || null,
          p_special_request: request || null,
        })
        .abortSignal(signal),
    { timeoutMs: 25_000 },
  )
  invalidate('availability:') // rooms just changed
  return toBookingSummary(data)
}

/** Booking summary for the confirmation page. Needs the reference AND the phone used. */
export async function getBookingSummary(reference, phone) {
  const data = await run((db, signal) =>
    db.rpc('get_booking_summary', { p_reference: reference, p_phone: phone }).abortSignal(signal),
  )
  return toBookingSummary(data)
}

// -----------------------------------------------------------------------------
// Function hall (secure database functions only; hall bookings are never read directly)
// -----------------------------------------------------------------------------

/** The hall's busy windows on one date (setup/cleaning gap included) and whether it is open. */
export function getHallDay(date) {
  return run((db, signal) => db.rpc('get_hall_availability', { p_date: date }).abortSignal(signal))
}

/** Can this slot be requested? → { available, code, hint, hours, ends_next_day, estimated_charge, … } */
export function checkHallSlot({ date, start, end }) {
  return run((db, signal) => db.rpc('check_hall_availability', { p_date: date, p_start: start, p_end: end }).abortSignal(signal))
}

/** Creates a PENDING website hall request; the database re-checks everything. */
export function createHallRequest({ date, start, end, attendees, fullName, phone, email, eventType, organisation, requirements }) {
  return run(
    (db, signal) =>
      db
        .rpc('create_hall_booking', {
          p_event_date: date,
          p_start_time: start,
          p_end_time: end,
          p_expected_attendees: Number(attendees),
          p_full_name: fullName,
          p_phone: phone,
          p_email: email || null,
          p_event_type: eventType || null,
          p_organisation: organisation || null,
          p_special_requirements: requirements || null,
        })
        .abortSignal(signal),
    { timeoutMs: 25_000 },
  )
}
