import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarDays, Users, BedDouble, ArrowRight } from 'lucide-react'
import Button from './ui/Button'
import { checkAvailability, useRooms } from '../hooks/useResortData'
import { addDaysISO, nightsBetween, todayISO } from '../lib/dates'
import { adjustCheckOut, bookingUrl } from '../lib/booking'
import { formatDateShort, formatPrice, pluralize } from '../lib/format'

/**
 * Availability bar. Guests pick their own dates, guests and room type.
 * CHECK AVAILABILITY asks the database (get_availability) which room types have a
 * free physical room; if the chosen one is free the guest continues to /booking
 * with everything pre-filled, otherwise the bar explains and offers the free types.
 */
export default function BookingBar({ className = '', initialRoom = '' }) {
  const navigate = useNavigate()
  const { rooms: allRooms } = useRooms()
  const rooms = allRooms.filter((r) => r.bookable !== false) // only room types with a physical room in use
  const maxGuests = Math.max(2, ...rooms.map((r) => r.max_guests || 0))
  const [form, setForm] = useState({ checkIn: '', checkOut: '', guests: '2', room: initialRoom })
  const [error, setError] = useState('')
  const [alternatives, setAlternatives] = useState([])
  const [checking, setChecking] = useState(false)
  const today = todayISO()
  const nights = nightsBetween(form.checkIn, form.checkOut)

  const update = (key) => (e) => {
    const value = e.target.value
    setError('')
    setAlternatives([])
    setForm((f) => (key === 'checkIn' ? { ...f, checkIn: value, checkOut: adjustCheckOut(value, f.checkOut) } : { ...f, [key]: value }))
  }

  const submit = async (e) => {
    e.preventDefault()
    if (checking) return
    setAlternatives([])
    if (!form.checkIn || !form.checkOut) return setError('Please choose your check-in and check-out dates.')
    if (form.checkIn < today) return setError('Check-in can’t be in the past.')
    if (nights < 1) return setError('Check-out must be after check-in.')

    setError('')
    setChecking(true)
    try {
      const results = await checkAvailability(form)
      const free = results.filter((r) => r.available_rooms > 0)
      const chosen = form.room ? results.find((r) => r.slug === form.room) : null
      const chosenName = rooms.find((r) => r.slug === form.room)?.name

      if (form.room && chosen?.available_rooms > 0) return navigate(bookingUrl(form))
      if (!form.room && free.length) return navigate(bookingUrl(form))

      if (!free.length) {
        setError('No rooms are available for these dates and guests. Please try other dates, or call us.')
      } else if (!chosen) {
        setError(`${chosenName || 'That room'} doesn’t fit ${pluralize(Number(form.guests), 'guest')}. Available for your stay:`)
        setAlternatives(free)
      } else {
        setError(`${chosen.name} is fully booked for these dates. Available for your stay:`)
        setAlternatives(free)
      }
    } catch (err) {
      setError(err.message || 'We couldn’t check availability right now. Please try again.')
    } finally {
      setChecking(false)
    }
  }

  const cell = 'relative flex flex-col justify-center px-6 py-5 lg:py-0'
  const label = 'eyebrow flex items-center gap-2 text-[0.6rem] text-gold-deep'
  const control =
    'mt-2 w-full appearance-none bg-transparent font-display text-[1.35rem] leading-tight text-charcoal focus:outline-none'

  return (
    <form
      onSubmit={submit}
      noValidate
      className={`bg-paper shadow-[0_30px_60px_-30px_rgba(29,28,26,0.35)] ring-1 ring-charcoal/5 ${className}`}
      aria-label="Check availability"
    >
      <div className="flex flex-col border-b border-charcoal/8 px-6 py-4 sm:flex-row sm:items-center sm:justify-between lg:px-8">
        <p className="font-display text-lg text-charcoal italic">Plan your stay — choose your own dates</p>
        <p className="mt-1 text-xs text-stone sm:mt-0" aria-live="polite">
          {nights > 0
            ? `${formatDateShort(form.checkIn)} → ${formatDateShort(form.checkOut)} · ${pluralize(nights, 'night')}`
            : 'Select check-in and check-out to see your nights'}
        </p>
      </div>

      <div className="grid divide-y divide-charcoal/8 sm:grid-cols-2 sm:divide-y-0 lg:h-[104px] lg:grid-cols-[1fr_1fr_0.8fr_1.15fr_auto] lg:divide-x">
        <div className={`${cell} sm:border-r sm:border-b sm:border-charcoal/8 lg:border-0`}>
          <label htmlFor="bb-checkin" className={label}>
            <CalendarDays size={14} strokeWidth={1.5} /> Check-in
          </label>
          <input id="bb-checkin" type="date" min={today} value={form.checkIn} onChange={update('checkIn')} className={control} required />
        </div>
        <div className={`${cell} sm:border-b sm:border-charcoal/8 lg:border-0`}>
          <label htmlFor="bb-checkout" className={label}>
            <CalendarDays size={14} strokeWidth={1.5} /> Check-out
          </label>
          <input
            id="bb-checkout"
            type="date"
            min={form.checkIn ? addDaysISO(form.checkIn, 1) : addDaysISO(today, 1)}
            value={form.checkOut}
            onChange={update('checkOut')}
            className={control}
            required
          />
        </div>
        <div className={`${cell} sm:border-r sm:border-charcoal/8 lg:border-0`}>
          <label htmlFor="bb-guests" className={label}>
            <Users size={14} strokeWidth={1.5} /> Guests
          </label>
          <select id="bb-guests" value={form.guests} onChange={update('guests')} className={`${control} cursor-pointer`}>
            {Array.from({ length: maxGuests }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {pluralize(n, 'Guest')}
              </option>
            ))}
          </select>
        </div>
        <div className={cell}>
          <label htmlFor="bb-room" className={label}>
            <BedDouble size={14} strokeWidth={1.5} /> Room type
          </label>
          <select id="bb-room" value={form.room} onChange={update('room')} className={`${control} cursor-pointer`}>
            <option value="">Any room</option>
            {rooms.map((r) => (
              <option key={r.id} value={r.slug}>
                {r.name}
              </option>
            ))}
          </select>
        </div>
        <div className="p-3 sm:col-span-2 lg:col-span-1 lg:p-0">
          <Button
            type="submit"
            variant="dark"
            size="lg"
            icon={ArrowRight}
            disabled={checking}
            aria-busy={checking}
            className="w-full lg:h-full lg:px-10"
          >
            {checking ? 'Checking…' : 'Check Availability'}
          </Button>
        </div>
      </div>

      {error && (
        <div role="alert" className="border-t border-charcoal/8 px-6 py-3 text-sm text-danger lg:px-8">
          <p>{error}</p>
          {alternatives.length > 0 && (
            <p className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-charcoal">
              {alternatives.map((r) => (
                <button
                  key={r.slug}
                  type="button"
                  onClick={() => navigate(bookingUrl({ ...form, room: r.slug }))}
                  className="underline decoration-gold/70 underline-offset-4 hover:text-gold-deep"
                >
                  {r.name} — {formatPrice(r.price_per_night, r.currency) ?? 'rate on request'} / night
                </button>
              ))}
            </p>
          )}
        </div>
      )}
    </form>
  )
}
