import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ArrowDown, ArrowUp, BedDouble, Camera, ImageOff, LoaderCircle, Pencil, Plus, Users } from 'lucide-react'
import { addRoom, getSettings, listAllRoomTypes, listRooms, reorderRoomTypes } from '../api'
import { useAdminQuery, useAdminTitle } from '../useAdminQuery'
import { bookingPath } from '../components/BookingsTable'
import { AdminButton, Card, Dialog, EmptyState, ErrorState, Notice, PageHeader, RefreshButton, Spinner } from '../components/ui'
import { Field, inputCls } from '../components/forms'
import { day, dayLong, money } from '../format'

/* -----------------------------------------------------------------------------
   /admin/rooms — room types (what guests book: price, capacity, photos…) and
   the physical rooms (Room 1–7: which type, in use or not, tonight's guest).
   Editing happens on /admin/rooms/types/:id and /admin/rooms/:roomId; each
   physical room's own photos on /admin/rooms/:roomId/photos (0009).
----------------------------------------------------------------------------- */

/** Tonight's state of a physical room. */
export function roomState(room) {
  if (room.status === 'inactive') return { key: 'inactive', label: 'Inactive' }
  if (room.status === 'maintenance') return { key: 'maintenance', label: 'Maintenance' }
  if (room.current_status === 'checked_in') return { key: 'occupied', label: 'Occupied' }
  if (room.block_id) return { key: 'maintenance', label: 'Maintenance' }
  if (room.current_reference) return { key: 'reserved', label: 'Reserved tonight' }
  return { key: 'available', label: 'Available' }
}

const STATE_STYLE = {
  available: 'bg-sage/20 text-forest',
  occupied: 'bg-forest text-ivory',
  reserved: 'bg-gold/15 text-gold-deep',
  maintenance: 'bg-danger/10 text-danger',
  inactive: 'bg-charcoal/8 text-stone',
}

export function RoomStateBadge({ room, className = '' }) {
  const s = roomState(room)
  return (
    <span
      className={`inline-flex rounded-full px-2.5 py-1 text-[0.72rem] leading-none font-semibold whitespace-nowrap ${STATE_STYLE[s.key]} ${className}`}
      data-testid="room-state"
    >
      {s.label}
    </span>
  )
}

/**
 * Where a room type stands on the website:
 *   draft        hidden (not shown, not bookable)
 *   coming_soon  shown, but no active physical room yet → “Coming soon”, not bookable
 *   bookable     shown and at least one active physical room → in booking & availability
 */
export function typeState(type, rooms) {
  if (!type.is_active) return { key: 'draft', label: 'Draft · hidden', hint: 'Not on the website. Switch on “Show on website” to publish it.' }
  const active = (rooms ?? []).filter((r) => r.room_type_id === type.id && r.status === 'active').length
  if (rooms && active === 0)
    return { key: 'coming_soon', label: 'Coming soon', hint: 'Shown on the website, not bookable yet — assign an active physical room to it.' }
  return { key: 'bookable', label: 'Bookable', hint: `Shown and bookable${rooms ? ` (${active} active room${active === 1 ? '' : 's'})` : ''}.` }
}

const TYPE_STATE_STYLE = {
  draft: 'bg-charcoal/8 text-stone',
  coming_soon: 'bg-gold/15 text-gold-deep',
  bookable: 'bg-sage/20 text-forest',
}

export function TypeStateBadge({ type, rooms, className = '' }) {
  const st = typeState(type, rooms)
  return (
    <span
      className={`rounded-full px-2.5 py-1 text-[0.7rem] leading-none font-semibold whitespace-nowrap ${TYPE_STATE_STYLE[st.key]} ${className}`}
      title={st.hint}
      data-testid="type-active"
      data-state={st.key}
    >
      {st.label}
    </span>
  )
}

export const typePath = (id) => `/admin/rooms/types/${id}`
export const roomPath = (id) => `/admin/rooms/${id}`
export const photosPath = (id) => `/admin/rooms/${id}/photos`

function RoomTypesTable({ types, rooms, onMove, moving }) {
  const count = (id) => rooms?.filter((r) => r.room_type_id === id) ?? []
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[46rem] text-left text-sm" data-testid="room-types-table">
        <thead className="border-b border-charcoal/8 text-[0.7rem] tracking-[0.12em] text-stone uppercase">
          <tr>
            <th className="px-5 py-3 font-semibold">Room type</th>
            <th className="px-3 py-3 text-right font-semibold">Per night</th>
            <th className="px-3 py-3 font-semibold">Capacity</th>
            <th className="px-3 py-3 font-semibold">Rooms</th>
            <th className="px-3 py-3 font-semibold">On website</th>
            <th className="px-3 py-3 font-semibold">Order</th>
            <th className="px-5 py-3">
              <span className="sr-only">Edit</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-charcoal/6">
          {types.map((t, i) => {
            const own = count(t.id)
            const photo = t.images[0]
            return (
              <tr key={t.id} data-testid="room-type-row" data-slug={t.slug}>
                <td className="px-5 py-3">
                  <div className="flex items-center gap-3">
                    {photo ? (
                      <img src={photo.src} alt="" className="h-12 w-16 shrink-0 rounded-[2px] object-cover" />
                    ) : (
                      <span className="flex h-12 w-16 shrink-0 items-center justify-center rounded-[2px] bg-cream text-mist">
                        <ImageOff aria-hidden size={16} />
                      </span>
                    )}
                    <div className="min-w-0">
                      <Link to={typePath(t.id)} className="font-display text-[1.25rem] leading-tight hover:text-gold-deep">
                        {t.name}
                      </Link>
                      <p className="text-xs text-stone">
                        {t.category || 'No category'} · {t.images.length} photo{t.images.length === 1 ? '' : 's'}
                      </p>
                    </div>
                  </div>
                </td>
                <td className="px-3 py-3 text-right tabular-nums" data-testid="type-price">
                  {money(t.base_price, t.currency)}
                </td>
                <td className="px-3 py-3 whitespace-nowrap" data-testid="type-capacity">
                  <span className="inline-flex items-center gap-1.5">
                    <Users aria-hidden size={13} className="text-stone" /> {t.max_guests}
                  </span>
                </td>
                <td className="px-3 py-3 text-stone">
                  {own.filter((r) => r.status === 'active').length}
                  {own.length !== own.filter((r) => r.status === 'active').length && <span className="text-mist"> / {own.length}</span>}
                </td>
                <td className="px-3 py-3">
                  <div className="flex flex-wrap gap-1.5">
                    <TypeStateBadge type={t} rooms={rooms} />
                    {t.is_placeholder && <span className="rounded-full bg-gold/15 px-2.5 py-1 text-[0.7rem] leading-none font-semibold text-gold-deep">Placeholder</span>}
                  </div>
                </td>
                <td className="px-3 py-3">
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => onMove(i, -1)}
                      disabled={i === 0 || moving}
                      aria-label={`Move ${t.name} up`}
                      className="rounded-[3px] p-1.5 text-stone ring-1 ring-charcoal/10 hover:text-charcoal disabled:opacity-30"
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => onMove(i, 1)}
                      disabled={i === types.length - 1 || moving}
                      aria-label={`Move ${t.name} down`}
                      className="rounded-[3px] p-1.5 text-stone ring-1 ring-charcoal/10 hover:text-charcoal disabled:opacity-30"
                    >
                      <ArrowDown size={14} />
                    </button>
                  </div>
                </td>
                <td className="px-5 py-3 text-right">
                  <AdminButton to={typePath(t.id)} icon={Pencil} aria-label={`Edit ${t.name}`}>
                    Edit
                  </AdminButton>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function PhysicalRoomsTable({ rooms }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[46rem] text-left text-sm" data-testid="rooms-table">
        <thead className="border-b border-charcoal/8 text-[0.7rem] tracking-[0.12em] text-stone uppercase">
          <tr>
            <th className="px-5 py-3 font-semibold">Room</th>
            <th className="px-3 py-3 font-semibold">Room type</th>
            <th className="px-3 py-3 font-semibold">Status</th>
            <th className="px-3 py-3 font-semibold">Tonight</th>
            <th className="px-3 py-3 font-semibold">Next arrival</th>
            <th className="px-5 py-3">
              <span className="sr-only">Edit</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-charcoal/6">
          {rooms.map((r) => (
            <tr key={r.id} data-testid="room-row" data-room={r.name}>
              <td className="px-5 py-3">
                <div className="flex items-center gap-3">
                  <Link to={photosPath(r.id)} aria-label={`${r.name} photos`} className="shrink-0" data-testid="room-thumb">
                    {r.primary_image_src ? (
                      <img src={r.primary_image_src} alt="" className="h-10 w-14 rounded-[2px] object-cover" />
                    ) : (
                      <span className="flex h-10 w-14 items-center justify-center rounded-[2px] bg-cream text-mist">
                        <Camera aria-hidden size={14} />
                      </span>
                    )}
                  </Link>
                  <div className="min-w-0">
                    <Link to={roomPath(r.id)} className="font-display text-[1.25rem] leading-tight hover:text-gold-deep">
                      {r.name}
                    </Link>
                    {r.notes && <p className="max-w-[14rem] truncate text-xs text-mist">{r.notes}</p>}
                  </div>
                </div>
              </td>
              <td className="px-3 py-3 text-stone" data-testid="room-type-name">
                {r.room_type_name}
              </td>
              <td className="px-3 py-3">
                <RoomStateBadge room={r} />
                {r.block_id && r.status === 'active' && <p className="mt-1 text-xs text-mist">Blocked until {day(r.block_until)}</p>}
                {r.show_on_website === false && r.status !== 'inactive' && (
                  <p className="mt-1 text-xs text-mist" data-testid="room-hidden-web">
                    Not on website
                  </p>
                )}
              </td>
              <td className="px-3 py-3 text-xs">
                {r.current_reference ? (
                  <>
                    <span className="text-charcoal">{r.current_guest_name}</span>
                    <br />
                    <Link to={bookingPath(r.current_reference)} className="text-stone underline underline-offset-2 hover:text-gold-deep">
                      {r.current_reference}
                    </Link>
                  </>
                ) : (
                  <span className="text-mist">—</span>
                )}
              </td>
              <td className="px-3 py-3 text-xs">
                {r.next_reference ? (
                  <>
                    <span className="text-charcoal">{day(r.next_check_in)}</span>
                    <br />
                    <Link to={bookingPath(r.next_reference)} className="text-stone underline underline-offset-2 hover:text-gold-deep">
                      {r.next_reference}
                    </Link>
                  </>
                ) : (
                  <span className="text-mist">None</span>
                )}
              </td>
              <td className="px-5 py-3 text-right">
                <div className="flex justify-end gap-2">
                  <AdminButton to={photosPath(r.id)} icon={Camera} aria-label={`${r.name} photos`} data-testid="room-photos">
                    Photos{r.image_count ? ` (${r.image_count})` : ''}
                  </AdminButton>
                  <AdminButton to={roomPath(r.id)} icon={Pencil} aria-label={`Edit ${r.name}`}>
                    Edit
                  </AdminButton>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function AddRoomDialog({ open, onClose, types, nextOrder, onAdded }) {
  const [name, setName] = useState('')
  const [typeId, setTypeId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const close = () => {
    if (busy) return
    setName('')
    setTypeId('')
    setError(null)
    onClose()
  }
  const submit = async (e) => {
    e.preventDefault()
    if (!name.trim()) return setError('Enter a room name.')
    if (!typeId) return setError('Choose a room type.')
    setBusy(true)
    setError(null)
    try {
      const row = await addRoom({ name: name.trim(), room_type_id: typeId, sort_order: nextOrder })
      setBusy(false)
      setName('')
      setTypeId('')
      onAdded(row)
    } catch (err) {
      setBusy(false)
      setError(err.message)
    }
  }
  return (
    <Dialog
      open={open}
      onClose={close}
      busy={busy}
      title="Add a physical room"
      description="A new room is bookable straight away under its room type."
      footer={
        <>
          <AdminButton onClick={close} disabled={busy}>
            Cancel
          </AdminButton>
          <AdminButton type="submit" form="add-room-form" variant="dark" disabled={busy} icon={busy ? LoaderCircle : Plus}>
            {busy ? 'Adding…' : 'Add room'}
          </AdminButton>
        </>
      }
    >
      <form id="add-room-form" onSubmit={submit} className="space-y-4" noValidate>
        <Field id="new-room-name" label="Room name">
          {(p) => <input {...p} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} className={inputCls()} placeholder="e.g. Room 8" />}
        </Field>
        <Field id="new-room-type" label="Room type">
          {(p) => (
            <select {...p} value={typeId} onChange={(e) => setTypeId(e.target.value)} className={inputCls()}>
              <option value="">Choose…</option>
              {types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        {error && <Notice tone="error">{error}</Notice>}
      </form>
    </Dialog>
  )
}

export default function Rooms() {
  useAdminTitle('Rooms')
  const navigate = useNavigate()
  const location = useLocation()
  const types = useAdminQuery(listAllRoomTypes, [])
  const rooms = useAdminQuery(listRooms, [])
  const settings = useAdminQuery(getSettings, [])
  const [moving, setMoving] = useState(false)
  const [moveError, setMoveError] = useState(null)
  const [adding, setAdding] = useState(false)

  const reload = () => {
    types.reload()
    rooms.reload()
    settings.reload()
  }
  const loading = types.loading || rooms.loading

  const move = async (index, dir) => {
    const list = [...types.data]
    const [item] = list.splice(index, 1)
    list.splice(index + dir, 0, item)
    // tidy sort order 10, 20, 30… and save only what changed
    const changes = list.map((t, i) => ({ id: t.id, sort_order: (i + 1) * 10 })).filter((c, i) => list[i].sort_order !== c.sort_order)
    setMoving(true)
    setMoveError(null)
    try {
      await reorderRoomTypes(changes)
    } catch (err) {
      setMoveError(err.message)
    }
    setMoving(false)
    types.reload()
  }

  const max = settings.data?.max_physical_rooms ?? null
  const total = rooms.data?.length ?? 0
  const atLimit = max != null && total >= max
  const summary = rooms.data?.reduce((acc, r) => ({ ...acc, [roomState(r).key]: (acc[roomState(r).key] ?? 0) + 1 }), {})

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={rooms.data?.[0]?.today ? dayLong(rooms.data[0].today) : 'Inventory'}
        title="Rooms"
        description="Room types set what guests see and book on the website — price, capacity, description, amenities and photos. Physical rooms are the actual rooms they stay in."
        actions={<RefreshButton onClick={reload} loading={loading} />}
      />

      {location.state?.notice && <Notice>{location.state.notice}</Notice>}
      <Card
        title="Room types"
        action={
          <div className="flex items-center gap-3">
            <span className="hidden text-xs text-stone sm:inline">Order is the order on the website</span>
            <AdminButton to="/admin/rooms/types/new" icon={Plus} variant="dark" data-testid="add-room-type">
              Add room type
            </AdminButton>
          </div>
        }
      >
        {moveError && (
          <div className="px-5 pt-4">
            <Notice tone="error" onDismiss={() => setMoveError(null)}>
              {moveError}
            </Notice>
          </div>
        )}
        {types.error ? (
          <ErrorState error={types.error} onRetry={types.reload} />
        ) : !types.data ? (
          <Spinner label="Loading room types…" className="py-14" />
        ) : types.data.length === 0 ? (
          <EmptyState icon={BedDouble} title="No room types" message="Add room types in Supabase (see supabase/seed.sql)." />
        ) : (
          <RoomTypesTable types={types.data} rooms={rooms.data} onMove={move} moving={moving} />
        )}
      </Card>

      <Card
        title="Physical rooms"
        action={
          <div className="flex items-center gap-3">
            {max != null && (
              <span className="text-xs text-stone" data-testid="room-count">
                {total} of {max}
              </span>
            )}
            <AdminButton
              icon={Plus}
              onClick={() => setAdding(true)}
              disabled={atLimit || max == null || !types.data?.length}
              title={atLimit ? `The resort is set up for ${max} rooms (Settings → Booking limits).` : undefined}
              data-testid="add-room"
            >
              Add room
            </AdminButton>
          </div>
        }
      >
        {atLimit && (
          <p className="border-b border-charcoal/6 px-5 py-3 text-xs text-stone" data-testid="room-limit-note">
            All {max} rooms are set up — the maximum in{' '}
            <Link to="/admin/settings#limits" className="underline underline-offset-2 hover:text-gold-deep">
              Settings
            </Link>
            . To retire a room, mark it inactive instead of deleting it.
          </p>
        )}
        {summary && (
          <p className="flex flex-wrap gap-x-6 gap-y-1 border-b border-charcoal/6 px-5 py-3 text-sm text-stone" data-testid="rooms-summary">
            <span>
              <strong className="font-semibold text-charcoal">{summary.available ?? 0}</strong> available
            </span>
            <span>
              <strong className="font-semibold text-charcoal">{summary.occupied ?? 0}</strong> occupied
            </span>
            <span>
              <strong className="font-semibold text-charcoal">{summary.reserved ?? 0}</strong> reserved tonight
            </span>
            <span>
              <strong className="font-semibold text-charcoal">{summary.maintenance ?? 0}</strong> maintenance
            </span>
            <span>
              <strong className="font-semibold text-charcoal">{summary.inactive ?? 0}</strong> inactive
            </span>
          </p>
        )}
        {rooms.error ? (
          <ErrorState error={rooms.error} onRetry={rooms.reload} />
        ) : !rooms.data ? (
          <Spinner label="Loading rooms…" className="py-14" />
        ) : rooms.data.length === 0 ? (
          <EmptyState icon={BedDouble} title="No rooms set up" message="Add the physical rooms with “Add room”." />
        ) : (
          <PhysicalRoomsTable rooms={rooms.data} />
        )}
      </Card>

      <Card title="Function hall">
        <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-stone">The function hall is separate from the 7 guest rooms. Manage its photos on its own page.</p>
          <AdminButton to="/admin/function-hall" icon={Camera} data-testid="hall-link">
            Function hall photos
          </AdminButton>
        </div>
      </Card>

      <AddRoomDialog
        open={adding}
        onClose={() => setAdding(false)}
        types={types.data ?? []}
        nextOrder={(rooms.data?.reduce((m, r) => Math.max(m, r.sort_order ?? 0), 0) ?? 0) + 1}
        onAdded={(row) => {
          setAdding(false)
          if (row?.id) navigate(roomPath(row.id))
          else reload()
        }}
      />
    </div>
  )
}
