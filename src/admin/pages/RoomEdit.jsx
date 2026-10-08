import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, CalendarX2, Camera, CircleCheck, LoaderCircle, Plus, RotateCcw, Save, Trash2, TriangleAlert } from 'lucide-react'
import { addRoomBlock, getRoom, listAllRoomTypes, listFacilityPhotos, listRoomBlocks, listRoomBookings, removeRoomBlock, updateRoom } from '../api'
import { useAdminQuery, useAdminTitle } from '../useAdminQuery'
import { bookingPath } from '../components/BookingsTable'
import { AdminButton, Card, Dialog, EmptyState, ErrorState, Notice, PageHeader, RefreshButton, Spinner, StatusBadge } from '../components/ui'
import { Field, SwitchRow, inputCls, textareaCls } from '../components/forms'
import { RoomStateBadge, photosPath, typePath } from './Rooms'
import { day, dateTime } from '../format'

/* -----------------------------------------------------------------------------
   /admin/rooms/:roomId — one physical room: name, room type, status, notes,
   its current/upcoming bookings and dated maintenance blocks.
   Rooms are never deleted — “Inactive” retires one and keeps its history.
   Database guards (0001, 0008): no type change under a booking, no block over a
   booking, no more rooms than settings.max_physical_rooms.
----------------------------------------------------------------------------- */

const STATUSES = [
  { value: 'active', label: 'Active', hint: 'In use — guests can book it.' },
  { value: 'maintenance', label: 'Maintenance', hint: 'Out of use until set back to active. For known dates, add a maintenance block below instead.' },
  { value: 'inactive', label: 'Inactive', hint: 'Retired. Kept for history; never offered to guests.' },
]

const draftFrom = (r) => ({
  name: r.name,
  room_type_id: r.room_type_id,
  status: r.status,
  sort_order: String(r.sort_order ?? 0),
  notes: r.notes ?? '',
  show_on_website: r.show_on_website !== false,
  public_description: r.public_description ?? '',
})
const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

function BookingList({ bookings }) {
  return (
    <ul className="divide-y divide-charcoal/6" data-testid="room-bookings">
      {bookings.map((b) => (
        <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
          <div>
            <Link to={bookingPath(b.reference)} className="font-medium text-charcoal underline-offset-2 hover:text-gold-deep hover:underline">
              {b.reference}
            </Link>
            <span className="text-stone"> · {b.guest_name}</span>
            <p className="text-xs text-stone">
              {day(b.check_in)} → {day(b.check_out)} · {b.guests} guest{b.guests === 1 ? '' : 's'}
            </p>
          </div>
          <StatusBadge status={b.status} />
        </li>
      ))}
    </ul>
  )
}

function DetailsForm({ room, types, bookings, onSaving, onSaved }) {
  const [draft, setDraft] = useState(() => draftFrom(room))
  const [errors, setErrors] = useState({})
  const [status, setStatus] = useState({ state: 'idle' })
  const [confirming, setConfirming] = useState(false)
  const base = useMemo(() => draftFrom(room), [room])
  const dirty = JSON.stringify(draft) !== JSON.stringify(base)
  const busy = status.state === 'saving'
  const live = bookings ?? []
  const typeLocked = live.length > 0
  const set = (key, value) => {
    setDraft((d) => ({ ...d, [key]: value }))
    setErrors((e) => ({ ...e, [key]: undefined }))
    if (!busy) setStatus({ state: 'idle' })
  }
  const goingOut = draft.status !== 'active' && room.status === 'active'

  const doSave = async () => {
    setConfirming(false)
    setStatus({ state: 'saving' })
    onSaving?.()
    const values = {}
    if (draft.name.trim() !== room.name) values.name = draft.name.trim()
    if (draft.room_type_id !== room.room_type_id) values.room_type_id = draft.room_type_id
    if (draft.status !== room.status) values.status = draft.status
    if (Number(draft.sort_order) !== room.sort_order) values.sort_order = Number(draft.sort_order)
    if ((draft.notes.trim() || null) !== (room.notes || null)) values.notes = draft.notes.trim() || null
    if ('show_on_website' in room && draft.show_on_website !== (room.show_on_website !== false)) values.show_on_website = draft.show_on_website
    if ('public_description' in room && (draft.public_description.trim() || null) !== (room.public_description || null))
      values.public_description = draft.public_description.replace(/\s+/g, ' ').trim() || null
    if (!Object.keys(values).length) return setStatus({ state: 'saved' })
    try {
      await updateRoom(room.id, values, room.updated_at)
      setStatus({ state: 'saved' })
      onSaved(values)
    } catch (err) {
      setStatus({ state: 'error', message: err.message })
    }
  }

  const save = (e) => {
    e.preventDefault()
    const errs = {}
    if (!draft.name.trim()) errs.name = 'Enter a room name.'
    else if (draft.name.trim().length > 60) errs.name = 'Up to 60 characters.'
    if (!/^-?\d{1,6}$/.test(draft.sort_order.trim())) errs.sort_order = 'A whole number.'
    if (draft.room_type_id !== room.room_type_id && typeLocked)
      errs.room_type_id = 'Move this room’s current and upcoming bookings to another room before changing its type.'
    setErrors(errs)
    if (Object.keys(errs).length) return setStatus({ state: 'error', message: 'Please fix the highlighted fields.' })
    if (goingOut && live.length) return setConfirming(true)
    doSave()
  }

  return (
    <form onSubmit={save} noValidate>
      <Card
        title="Room details"
        action={dirty && <span className="rounded-full bg-gold/15 px-2.5 py-1 text-[0.7rem] font-semibold text-gold-deep">Unsaved changes</span>}
      >
        <div className="grid gap-5 px-5 py-5 sm:grid-cols-2">
          <Field id="room-name" label="Room name" error={errors.name} hint="As staff and invoices refer to it, e.g. Room 1 or Cottage 3.">
            {(p) => <input {...p} value={draft.name} maxLength={60} disabled={busy} onChange={(e) => set('name', e.target.value)} className={inputCls(errors.name)} />}
          </Field>
          <Field
            id="room-type"
            label="Room type"
            error={errors.room_type_id}
            hint={typeLocked ? 'Locked while this room has current or upcoming bookings (they were booked as this type).' : 'Sets the price, capacity and photos guests see.'}
          >
            {(p) => (
              <select {...p} value={draft.room_type_id} disabled={busy || typeLocked} onChange={(e) => set('room_type_id', e.target.value)} className={inputCls(errors.room_type_id)}>
                {types.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {t.is_active ? '' : ' (hidden)'}
                  </option>
                ))}
              </select>
            )}
          </Field>

          <fieldset className="sm:col-span-2">
            <legend className="text-[0.8rem] font-semibold text-charcoal">Status</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              {STATUSES.map((s) => (
                <label
                  key={s.value}
                  className={`flex cursor-pointer items-start gap-2.5 rounded-[3px] px-3.5 py-3 ring-1 transition-colors ${
                    draft.status === s.value ? 'bg-ivory ring-gold' : 'ring-charcoal/12 hover:ring-charcoal/30'
                  }`}
                >
                  <input type="radio" name="room-status" value={s.value} checked={draft.status === s.value} disabled={busy} onChange={() => set('status', s.value)} className="mt-1 accent-forest" />
                  <span>
                    <span className="block text-sm font-semibold text-charcoal">{s.label}</span>
                    <span className="block text-xs text-stone">{s.hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <Field id="room-order" label="Sort order" error={errors.sort_order} hint="Order in the admin room lists.">
            {(p) => <input {...p} value={draft.sort_order} inputMode="numeric" disabled={busy} onChange={(e) => set('sort_order', e.target.value)} className={inputCls(errors.sort_order)} />}
          </Field>
          <Field id="room-notes" label="Notes for staff" optional hint="Never shown on the website." className="sm:col-span-2">
            {(p) => <textarea {...p} value={draft.notes} rows={2} maxLength={500} disabled={busy} onChange={(e) => set('notes', e.target.value)} className={textareaCls()} />}
          </Field>
          {'show_on_website' in room && (
            <div className="space-y-4 rounded-[3px] bg-ivory p-4 ring-1 ring-charcoal/8 sm:col-span-2" data-testid="room-website">
              <SwitchRow
                id="room-show"
                label="Show on the website"
                hint={
                  draft.status === 'inactive'
                    ? 'Inactive rooms are never shown.'
                    : `Listed in “Our rooms” (/rooms/physical${room.public_slug ? `/${room.public_slug}` : ''}) with its photos${draft.status === 'maintenance' ? ', marked “under maintenance”' : ''}. Guests never see bookings or who is staying.`
                }
                checked={draft.show_on_website}
                onChange={(v) => set('show_on_website', v)}
                disabled={busy}
                className="bg-paper"
              />
              <Field id="room-public-description" label="Description on the website" optional hint="One line about this room, e.g. “Corner cottage facing the lawn”. Empty = the room type’s short description.">
                {(p) => <textarea {...p} value={draft.public_description} rows={2} maxLength={400} disabled={busy} onChange={(e) => set('public_description', e.target.value)} className={textareaCls()} />}
              </Field>
            </div>
          )}
        </div>

        {goingOut && live.length > 0 && (
          <p className="mx-5 mb-5 flex gap-2 rounded-[3px] bg-gold/10 px-3 py-2 text-xs text-gold-deep" data-testid="status-warning">
            <TriangleAlert aria-hidden size={14} className="mt-0.5 shrink-0" />
            This room has {live.length} current or upcoming booking{live.length === 1 ? '' : 's'}. They stay assigned to it but can’t be confirmed or checked in while it is
            out of use — move them to another room from each booking’s page.
          </p>
        )}

        <div className="flex flex-col-reverse gap-3 border-t border-charcoal/8 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-h-[1.25rem] text-sm" aria-live="polite" data-testid="status-room">
            {status.state === 'saved' && (
              <span className="flex items-center gap-1.5 text-forest">
                <CircleCheck aria-hidden size={15} /> Saved.
              </span>
            )}
            {status.state === 'error' && (
              <span role="alert" className="text-danger">
                {status.message}
              </span>
            )}
            {status.state === 'saving' && (
              <span className="flex items-center gap-1.5 text-stone">
                <LoaderCircle aria-hidden size={15} className="animate-spin" /> Saving…
              </span>
            )}
          </div>
          <div className="flex gap-2">
            <AdminButton
              icon={RotateCcw}
              disabled={!dirty || busy}
              onClick={() => {
                setDraft(base)
                setErrors({})
                setStatus({ state: 'idle' })
              }}
            >
              Undo changes
            </AdminButton>
            <AdminButton type="submit" variant="dark" icon={busy ? LoaderCircle : Save} disabled={!dirty || busy} data-testid="save-room">
              {busy ? 'Saving…' : 'Save room'}
            </AdminButton>
          </div>
        </div>
      </Card>

      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={`Mark ${room.name} as ${draft.status}?`}
        description="These bookings are still assigned to this room. They will need to be moved to another room before they can be confirmed or checked in."
        footer={
          <>
            <AdminButton onClick={() => setConfirming(false)}>Keep it active</AdminButton>
            <AdminButton variant="danger" onClick={doSave} data-autofocus data-testid="confirm-status">
              Mark as {draft.status}
            </AdminButton>
          </>
        }
      >
        <div className="-mx-6 -my-5">
          <BookingList bookings={live} />
        </div>
      </Dialog>
    </form>
  )
}

function Blocks({ room, bookings }) {
  const blocks = useAdminQuery(() => listRoomBlocks(room.id, room.today), [room.id, room.today])
  const [form, setForm] = useState({ start: '', end: '', reason: '' })
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)
  const [removing, setRemoving] = useState(null)

  const overlap = useMemo(() => {
    if (!form.start || !form.end || form.end <= form.start) return []
    return (bookings ?? []).filter((b) => b.check_in < form.end && b.check_out > form.start)
  }, [form, bookings])

  const add = async (e) => {
    e.preventDefault()
    setNotice(null)
    if (!form.start || !form.end) return setError('Choose both dates.')
    if (form.end <= form.start) return setError('“Back in use on” must be after the first closed day.')
    if (form.start < room.today) return setError('A block can’t start in the past.')
    if (overlap.length) return setError(`Booking ${overlap[0].reference} is in this room on some of these dates. Move or cancel it first.`)
    setBusy(true)
    setError(null)
    try {
      await addRoomBlock(room.id, { start_date: form.start, end_date: form.end, reason: form.reason.trim() })
      setForm({ start: '', end: '', reason: '' })
      setNotice('Maintenance block added. The room isn’t offered to guests on those nights.')
      blocks.reload()
    } catch (err) {
      setError(err.message)
    }
    setBusy(false)
  }

  const remove = async () => {
    setBusy(true)
    try {
      await removeRoomBlock(removing.id)
      setNotice('Maintenance block removed.')
      setRemoving(null)
      blocks.reload()
    } catch (err) {
      setError(err.message)
      setRemoving(null)
    }
    setBusy(false)
  }

  return (
    <Card title="Maintenance blocks">
      <p className="px-5 pt-4 text-sm text-stone">Close the room for specific nights (repairs, deep cleaning). It stays active and bookable on other dates.</p>
      {blocks.error ? (
        <ErrorState error={blocks.error} onRetry={blocks.reload} />
      ) : !blocks.data ? (
        <Spinner className="py-8" />
      ) : blocks.data.length === 0 ? (
        <p className="px-5 py-4 text-sm text-mist" data-testid="no-blocks">
          No current or upcoming blocks.
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-charcoal/6 border-y border-charcoal/6" data-testid="block-list">
          {blocks.data.map((b) => (
            <li key={b.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm" data-testid="block-row">
              <div>
                <p className="text-charcoal">
                  {day(b.start_date)} → back in use {day(b.end_date)}
                  {b.start_date <= room.today && <span className="ml-2 rounded-full bg-danger/10 px-2 py-0.5 text-[0.68rem] font-semibold text-danger">Now</span>}
                </p>
                <p className="text-xs text-stone">
                  {b.reason || 'No reason given'} · added {dateTime(b.created_at)}
                </p>
              </div>
              <AdminButton variant="ghost" icon={Trash2} onClick={() => setRemoving(b)} aria-label={`Remove block from ${day(b.start_date)}`} className="hover:text-danger">
                Remove
              </AdminButton>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={add} className="grid gap-4 px-5 py-5 sm:grid-cols-2" noValidate data-testid="block-form">
        <Field id="block-start" label="First closed night">
          {(p) => <input {...p} type="date" min={room.today} value={form.start} disabled={busy} onChange={(e) => setForm((f) => ({ ...f, start: e.target.value, end: f.end || (e.target.value ? addDays(e.target.value, 1) : '') }))} className={inputCls()} />}
        </Field>
        <Field id="block-end" label="Back in use on">
          {(p) => <input {...p} type="date" min={form.start ? addDays(form.start, 1) : room.today} value={form.end} disabled={busy} onChange={(e) => setForm((f) => ({ ...f, end: e.target.value }))} className={inputCls()} />}
        </Field>
        <Field id="block-reason" label="Reason" optional className="sm:col-span-2">
          {(p) => <input {...p} value={form.reason} maxLength={200} disabled={busy} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} placeholder="e.g. AC repair" className={inputCls()} />}
        </Field>
        {overlap.length > 0 && (
          <p className="flex gap-2 rounded-[3px] bg-danger/8 px-3 py-2 text-xs text-danger sm:col-span-2" data-testid="block-conflict">
            <CalendarX2 aria-hidden size={14} className="mt-0.5 shrink-0" />
            Conflicts with {overlap.map((b) => b.reference).join(', ')} — move or cancel {overlap.length === 1 ? 'that booking' : 'those bookings'} first.
          </p>
        )}
        {error && (
          <div className="sm:col-span-2">
            <Notice tone="error" onDismiss={() => setError(null)}>
              <span data-testid="block-error">{error}</span>
            </Notice>
          </div>
        )}
        {notice && (
          <div className="sm:col-span-2">
            <Notice onDismiss={() => setNotice(null)}>{notice}</Notice>
          </div>
        )}
        <div className="sm:col-span-2">
          <AdminButton type="submit" variant="dark" icon={busy ? LoaderCircle : Plus} disabled={busy} data-testid="add-block">
            Add maintenance block
          </AdminButton>
        </div>
      </form>

      <Dialog
        open={removing != null}
        onClose={() => setRemoving(null)}
        busy={busy}
        title="Remove this maintenance block?"
        description={removing ? `${day(removing.start_date)} → back in use ${day(removing.end_date)}. The room becomes bookable on these nights again.` : ''}
        footer={
          <>
            <AdminButton onClick={() => setRemoving(null)} disabled={busy}>
              Keep block
            </AdminButton>
            <AdminButton variant="danger" icon={busy ? LoaderCircle : Trash2} onClick={remove} disabled={busy} data-autofocus data-testid="confirm-remove-block">
              Remove block
            </AdminButton>
          </>
        }
      />
    </Card>
  )
}

/** The room's own photos (first four), linking to its photo page. */
function PhotoStrip({ roomId }) {
  const photos = useAdminQuery(() => listFacilityPhotos('room', roomId), [roomId])
  if (!photos.data) return photos.error ? <p className="px-5 py-4 text-sm text-danger">{photos.error.message}</p> : <Spinner className="py-6" />
  return (
    <Link to={photosPath(roomId)} className="grid grid-cols-2 gap-2 px-5 py-4" data-testid="room-photo-strip" aria-label="Open this room’s photos">
      {photos.data.slice(0, 4).map((p, i) =>
        p.src ? (
          <img key={p.id} src={p.src} alt={p.alt || ''} className={`aspect-[4/3] w-full rounded-[2px] object-cover ${i === 0 ? 'ring-2 ring-gold' : ''}`} />
        ) : (
          <span key={p.id} className="aspect-[4/3] rounded-[2px] bg-cream" />
        ),
      )}
    </Link>
  )
}

export default function RoomEdit() {
  const { roomId } = useParams()
  const room = useAdminQuery(() => getRoom(roomId), [roomId])
  const types = useAdminQuery(listAllRoomTypes, [])
  const bookings = useAdminQuery(() => listRoomBookings(roomId), [roomId])
  useAdminTitle(room.data?.name ?? 'Room')

  const [saved, setSaved] = useState(null)
  const reload = () => {
    room.reload()
    bookings.reload()
  }

  if (room.error && !room.data) {
    return (
      <Card>
        <ErrorState error={room.error} onRetry={room.reload} />
      </Card>
    )
  }
  if (room.data === undefined) return <Spinner label="Loading room…" className="py-24" />
  if (!room.data) {
    return (
      <Card>
        <EmptyState title="Room not found" message="The link may be wrong." />
        <div className="flex justify-center pb-10">
          <AdminButton to="/admin/rooms" variant="dark">
            Back to rooms
          </AdminButton>
        </div>
      </Card>
    )
  }
  const r = room.data
  return (
    <div className="space-y-6">
      <Link to="/admin/rooms" className="inline-flex items-center gap-1.5 text-sm text-stone hover:text-charcoal">
        <ArrowLeft aria-hidden size={15} /> Rooms
      </Link>
      <PageHeader
        eyebrow="Physical room"
        title={
          <span className="flex flex-wrap items-center gap-3">
            {r.name} <RoomStateBadge room={r} className="font-sans" />
          </span>
        }
        description={
          <>
            <Link to={typePath(r.room_type_id)} className="underline underline-offset-2 hover:text-gold-deep">
              {r.room_type_name}
            </Link>{' '}
            · up to {r.max_guests} guests
            {!r.room_type_active && ' · this room type is hidden from the website'}
          </>
        }
        actions={<RefreshButton onClick={reload} loading={room.loading} />}
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="space-y-6">
          {types.data && bookings.data ? (
            <>
              {saved && (
                <Notice onDismiss={() => setSaved(null)}>
                  <span data-testid="room-saved">{saved}</span>
                </Notice>
              )}
              <DetailsForm
                key={r.updated_at}
                room={r}
                types={types.data}
                bookings={bookings.data}
                onSaving={() => setSaved(null)}
                onSaved={(values) => {
                  setSaved(values.status ? `Saved — ${r.name} is now ${values.status}.` : `${values.name ?? r.name} saved.`)
                  reload()
                }}
              />
            </>
          ) : types.error || bookings.error ? (
            <Card>
              <ErrorState error={types.error || bookings.error} onRetry={() => (types.reload(), bookings.reload())} />
            </Card>
          ) : (
            <Spinner className="py-12" />
          )}
          <Blocks room={r} bookings={bookings.data} />
        </div>
        <aside className="space-y-6">
          <Card title="Current & upcoming bookings">
            {bookings.error ? (
              <ErrorState error={bookings.error} onRetry={bookings.reload} />
            ) : !bookings.data ? (
              <Spinner className="py-8" />
            ) : bookings.data.length === 0 ? (
              <p className="px-5 py-5 text-sm text-stone" data-testid="no-room-bookings">
                None — this room is free from today onwards.
              </p>
            ) : (
              <>
                {r.status !== 'active' && (
                  <p className="border-b border-charcoal/6 bg-danger/5 px-5 py-3 text-xs text-danger" data-testid="move-bookings-note">
                    This room is out of use. Move these bookings to another room from each booking’s page.
                  </p>
                )}
                <BookingList bookings={bookings.data} />
              </>
            )}
          </Card>
          <Card
            title="Photos"
            action={
              <AdminButton to={photosPath(r.id)} icon={Camera} data-testid="manage-photos">
                {r.image_count ? `Manage (${r.image_count})` : 'Add photos'}
              </AdminButton>
            }
          >
            {r.image_count ? <PhotoStrip roomId={r.id} /> : <p className="px-5 py-4 text-sm text-stone">No photos of this room yet.</p>}
          </Card>
          {r.notes && (
            <Card title="Notes">
              <p className="px-5 py-4 text-sm whitespace-pre-line text-stone">{r.notes}</p>
            </Card>
          )}
        </aside>
      </div>
    </div>
  )
}
