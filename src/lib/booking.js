import { addDaysISO, nightsBetween, todayISO } from './dates'

/**
 * Booking helpers — pure functions, no network.
 * These validators run in the browser before any request; the database
 * functions (get_availability / create_booking) validate everything again.
 * Network calls live in src/hooks/useResortData.js.
 */

export const BOOKING_PARAMS = { checkIn: 'checkin', checkOut: 'checkout', guests: 'guests', room: 'room' }

/** Build /booking?… from stay details (used by BookingBar, room pages, CTAs). */
export function bookingUrl({ checkIn, checkOut, guests, room } = {}) {
  const p = new URLSearchParams()
  if (checkIn) p.set(BOOKING_PARAMS.checkIn, checkIn)
  if (checkOut) p.set(BOOKING_PARAMS.checkOut, checkOut)
  if (guests) p.set(BOOKING_PARAMS.guests, String(guests))
  if (room) p.set(BOOKING_PARAMS.room, room)
  const q = p.toString()
  return `/booking${q ? `?${q}` : ''}`
}

/** Keep check-out after check-in when the guest changes check-in. */
export function adjustCheckOut(checkIn, checkOut) {
  if (!checkIn) return checkOut
  if (!checkOut || nightsBetween(checkIn, checkOut) < 1) return addDaysISO(checkIn, 1)
  return checkOut
}

export function estimateTotal(pricePerNight, nights) {
  if (pricePerNight == null || !nights) return null
  return Number(pricePerNight) * nights
}

export function validateStay({ checkIn, checkOut, guests, room }, { requireRoom = true } = {}) {
  const errors = {}
  const today = todayISO()
  if (!checkIn) errors.checkIn = 'Choose your check-in date'
  else if (checkIn < today) errors.checkIn = 'Check-in can’t be in the past'
  if (!checkOut) errors.checkOut = 'Choose your check-out date'
  else if (checkIn && nightsBetween(checkIn, checkOut) < 1) errors.checkOut = 'Check-out must be after check-in'
  const g = Number(guests)
  if (!g || g < 1) errors.guests = 'Add at least one guest'
  if (requireRoom && !room) errors.room = 'Select a room'
  if (room && g && room.max_guests && g > room.max_guests) {
    errors.guests = `${room.name} sleeps up to ${room.max_guests}`
  }
  return errors
}

const digitsOnly = (s) => (s || '').replace(/\D/g, '')

export function normalizeIndianPhone(input) {
  let d = digitsOnly(input)
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2)
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1)
  return d
}

export function validateGuest({ fullName, phone, email }) {
  const errors = {}
  if (!fullName || fullName.trim().length < 2) errors.fullName = 'Please enter your full name'
  if (!/^[6-9]\d{9}$/.test(normalizeIndianPhone(phone))) errors.phone = 'Enter a valid 10-digit mobile number'
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) errors.email = 'Enter a valid email address'
  return errors
}

/** Where the server reports a problem with one of the form fields. */
export const SERVER_ERROR_FIELDS = {
  INVALID_DATES: 'checkIn',
  TOO_FAR_AHEAD: 'checkIn',
  STAY_TOO_LONG: 'checkOut',
  INVALID_GUESTS: 'guests',
  TOO_MANY_GUESTS: 'guests',
  ROOM_TYPE_NOT_FOUND: 'room',
  NO_AVAILABILITY: 'room',
  INVALID_NAME: 'fullName',
  INVALID_PHONE: 'phone',
  INVALID_EMAIL: 'email',
  REQUEST_TOO_LONG: 'request',
}

/** URL of the confirmation page. Only the reference goes in the URL — never guest details. */
export const confirmationUrl = (reference) => `/booking/confirmation?ref=${encodeURIComponent(reference)}`

// The phone number is kept for this browser tab only (sessionStorage), so the
// confirmation page can reload the booking after a refresh. It is never put in the URL.
const phoneKey = (reference) => `yr:booking-phone:${reference}`

export function rememberBookingPhone(reference, phone) {
  try {
    sessionStorage.setItem(phoneKey(reference), normalizeIndianPhone(phone))
  } catch {
    /* storage unavailable — the confirmation page will ask for the phone number */
  }
}

export function recallBookingPhone(reference) {
  try {
    return sessionStorage.getItem(phoneKey(reference))
  } catch {
    return null
  }
}
