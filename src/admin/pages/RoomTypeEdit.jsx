import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, CircleCheck, ExternalLink, Info, LoaderCircle, RotateCcw, Save, Trash2, TriangleAlert, X } from 'lucide-react'
import { createRoomType, deleteRoomType, slugify, getLargestUpcomingParty, getRoomType, getRoomTypeAmenityIds, listAllRoomTypes, listAmenityCatalogue, listRooms, removeRoomImageFiles, setRoomTypeAmenities, updateRoomType, uploadRoomImage } from '../api'
import { useAdminQuery, useAdminTitle } from '../useAdminQuery'
import { AdminButton, Card, Dialog, EmptyState, ErrorState, Notice, PageHeader, RefreshButton, Spinner } from '../components/ui'
import { Field, SwitchRow, inputCls, textareaCls } from '../components/forms'
import RoomImages from '../components/RoomImages'
import StagedPhotos from '../components/StagedPhotos'
import { RoomStateBadge, TypeStateBadge, roomPath } from './Rooms'
import { money } from '../format'

/* -----------------------------------------------------------------------------
   /admin/rooms/types/:id — everything the website shows for a room type.
   Saved straight to room_types (existing “Admin manages room types” policy);
   the public pages read the same row, so changes appear on the next page load.
   Bookings keep the price they were made at.
----------------------------------------------------------------------------- */

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/
const PRICE_RE = /^\d{1,8}(\.\d{1,2})?$/

const draftFrom = (t, amenityIds = []) => ({
  name: t.name ?? '',
  slug: t.slug ?? '',
  category: t.category ?? '',
  short_description: t.short_description ?? '',
  description: (t.description ?? []).join('\n\n'),
  base_price: t.base_price == null ? '' : String(t.base_price),
  max_guests: String(t.max_guests ?? ''),
  sort_order: String(t.sort_order ?? 0),
  amenities: [...amenityIds],
  is_active: Boolean(t.is_active),
  is_featured: Boolean(t.is_featured),
  is_placeholder: Boolean(t.is_placeholder),
})

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

function validate(d, party) {
  const e = {}
  if (!d.name.trim()) e.name = 'Enter a name.'
  else if (d.name.trim().length > 120) e.name = 'Up to 120 characters.'
  if (!SLUG_RE.test(d.slug)) e.slug = 'Lowercase letters, digits and single hyphens only (e.g. garden-cottage).'
  if (!PRICE_RE.test(d.base_price.trim())) e.base_price = 'Enter the price in rupees, e.g. 2500 or 2499.50.'
  const g = Number(d.max_guests)
  if (!/^\d+$/.test(d.max_guests.trim()) || g < 1 || g > 20) e.max_guests = 'Between 1 and 20 guests.'
  else if (party?.guests && g < party.guests) e.max_guests = `Booking ${party.reference} is for ${party.guests} guests — capacity can’t go below that while it is upcoming.`
  if (!/^-?\d{1,6}$/.test(d.sort_order.trim())) e.sort_order = 'A whole number.'
  return e
}

function toValues(d) {
  return {
    name: d.name.trim(),
    slug: d.slug,
    category: d.category.trim() || null,
    short_description: d.short_description.trim() || null,
    description: d.description
      .split(/\n\s*\n/)
      .map((p) => p.replace(/\s+/g, ' ').trim())
      .filter(Boolean),
    base_price: Number(d.base_price),
    max_guests: Number(d.max_guests),
    sort_order: Number(d.sort_order),
    is_active: d.is_active,
    is_featured: d.is_featured,
    is_placeholder: d.is_placeholder,
  }
}

/**
 * Room amenities picked from the amenity catalogue (Admin → Amenities), in order.
 * Nothing is typed here, so a room type can never create a duplicate amenity.
 */
export function AmenitiesEditor({ value, onChange, catalogue, disabled, label = 'Room amenities', scope = 'for_rooms', scopeLabel = 'Room amenities' }) {
  const byId = new Map(catalogue.map((a) => [a.id, a]))
  const selected = value.map((id) => byId.get(id)).filter(Boolean)
  const available = catalogue.filter((a) => a.is_active && !value.includes(a.id))
  const forRooms = available.filter((a) => a[scope])
  const others = available.filter((a) => !a[scope])
  const chip = (a) => (
    <button
      key={a.id}
      type="button"
      disabled={disabled}
      onClick={() => onChange([...value, a.id])}
      className="rounded-full px-2.5 py-1 text-xs ring-1 ring-charcoal/12 hover:bg-cream hover:text-charcoal"
      data-testid="amenity-suggestion"
    >
      + {a.name}
    </button>
  )
  return (
    <div className="sm:col-span-2">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[0.8rem] font-semibold text-charcoal" id="amenities-label">
          {label}
        </p>
        <Link to="/admin/amenities" className="text-xs text-stone underline underline-offset-2 hover:text-gold-deep">
          Manage amenities
        </Link>
      </div>
      <ul className="mt-2 flex flex-wrap gap-2" aria-labelledby="amenities-label" data-testid="amenity-list">
        {selected.length === 0 && <li className="text-sm text-mist">None selected.</li>}
        {selected.map((a) => (
          <li key={a.id} className="flex items-center gap-1.5 rounded-full bg-cream py-1 pr-1.5 pl-3 text-sm text-charcoal ring-1 ring-charcoal/8" data-testid="amenity-chip">
            {a.name}
            {!a.is_active && <span className="text-[0.65rem] text-mist">(archived — hidden)</span>}
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChange(value.filter((v) => v !== a.id))}
              aria-label={`Remove ${a.name}`}
              className="rounded-full p-0.5 text-stone hover:bg-charcoal/10 hover:text-charcoal"
            >
              <X size={13} />
            </button>
          </li>
        ))}
      </ul>
      {forRooms.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-stone">
          <span>{scopeLabel}:</span>
          {forRooms.map(chip)}
        </div>
      )}
      {others.length > 0 && (
        <details className="mt-2 text-xs text-stone">
          <summary className="cursor-pointer hover:text-charcoal">More from the amenity list ({others.length})</summary>
          <div className="mt-2 flex flex-wrap gap-1.5">{others.map(chip)}</div>
        </details>
      )}
    </div>
  )
}

function DetailsForm({ row, amenityIds, party, catalogue, onSaved, mode = 'edit', onCreated }) {
  const creating = mode === 'create'
  const [slugTouched, setSlugTouched] = useState(!creating)
  const [savedIds, setSavedIds] = useState(amenityIds)
  const [draft, setDraft] = useState(() => draftFrom(row, amenityIds))
  const [errors, setErrors] = useState({})
  const [status, setStatus] = useState({ state: 'idle' })
  const [photos, setPhotos] = useState([]) // new room type only: chosen photos, uploaded on save
  const [progress, setProgress] = useState({})
  const [photoErrors, setPhotoErrors] = useState({})
  const base = useMemo(() => draftFrom(row, savedIds), [row, savedIds])
  const dirty = !same(draft, base) || photos.length > 0
  const busy = status.state === 'saving'
  const set = (key) => (value) => {
    if (key === 'slug') setSlugTouched(true)
    setDraft((d) => ({ ...d, [key]: value, ...(creating && key === 'name' && !slugTouched ? { slug: slugify(value) } : {}) }))
    setErrors((e) => ({ ...e, [key]: undefined }))
    if (status.state !== 'saving') setStatus({ state: 'idle' })
  }
  const input = (key) => ({ value: draft[key], disabled: busy, onChange: (e) => set(key)(e.target.value) })

  const save = async (e) => {
    e.preventDefault()
    const errs = validate(draft, party)
    setErrors(errs)
    if (Object.keys(errs).length) return setStatus({ state: 'error', message: 'Please fix the highlighted fields.' })
    setStatus({ state: 'saving' })
    try {
      if (creating) {
        const values = toValues(draft)
        let created = await createRoomType(values)
        if (draft.amenities.length) created = await setRoomTypeAmenities(created.id, draft.amenities)
        // then its photos, in the chosen order (first = main photo)
        const uploaded = []
        let failed = 0
        for (const [n, p] of photos.entries()) {
          setStatus({ state: 'saving', message: `Uploading photo ${n + 1} of ${photos.length}…` })
          setProgress((m) => ({ ...m, [p.key]: 0 }))
          try {
            const r = await uploadRoomImage(created.id, p.file, (v) => setProgress((m) => ({ ...m, [p.key]: v }))).promise
            uploaded.push({ src: r.src, alt: p.alt.replace(/\s+/g, ' ').trim() || values.name, path: r.path })
          } catch (err) {
            failed += 1
            setPhotoErrors((m) => ({ ...m, [p.key]: err.message }))
          }
        }
        if (uploaded.length) {
          try {
            created = await updateRoomType(created.id, { images: uploaded }, created.updated_at)
          } catch {
            await removeRoomImageFiles(uploaded.map((u) => u.path)) // don't leave unused files behind
            failed += uploaded.length
            uploaded.length = 0
          }
        }
        onCreated(created, { photos: uploaded.length, failed })
        return
      }
      let saved = await updateRoomType(row.id, toValues(draft), row.updated_at)
      if (!same(draft.amenities, savedIds)) {
        saved = await setRoomTypeAmenities(row.id, draft.amenities)
        setSavedIds(draft.amenities)
      }
      setDraft(draftFrom(saved, draft.amenities))
      setStatus({ state: 'saved' })
      onSaved(saved)
    } catch (err) {
      setStatus({ state: 'error', message: err.message })
    }
  }

  const warnings = []
  if (creating) {
    if (draft.is_active && photos.length === 0) warnings.push('No photos chosen — the website will show the resort’s general photo until you add some.')
  } else if (draft.slug !== row.slug) warnings.push(`The room’s web address changes from /rooms/${row.slug} to /rooms/${draft.slug || '…'}. Old links and bookmarks to the previous address will stop working.`)
  if (row.is_active && !draft.is_active) warnings.push('Hidden room types disappear from the website and can’t be booked online. Existing bookings stay as they are.')
  if (!creating && PRICE_RE.test(draft.base_price.trim()) && Number(draft.base_price) !== row.base_price)
    warnings.push(`New bookings will be charged ${money(Number(draft.base_price))} per night. Existing bookings keep the price they were made at.`)

  return (
    <form onSubmit={save} noValidate>
      <Card
        title="Details & pricing"
        action={dirty && <span className="rounded-full bg-gold/15 px-2.5 py-1 text-[0.7rem] font-semibold text-gold-deep">Unsaved changes</span>}
      >
        <div className="grid gap-5 px-5 py-5 sm:grid-cols-2">
          <Field id="rt-name" label="Name" error={errors.name}>
            {(p) => <input {...p} {...input('name')} maxLength={120} className={inputCls(errors.name)} />}
          </Field>
          <Field id="rt-category" label="Category" optional hint="Shown above the name, e.g. Cottage, Room, Suite.">
            {(p) => <input {...p} {...input('category')} maxLength={60} className={inputCls()} />}
          </Field>
          <Field id="rt-price" label="Price per night (₹)" error={errors.base_price} hint="Shown on the website and used for new bookings.">
            {(p) => <input {...p} {...input('base_price')} inputMode="decimal" className={inputCls(errors.base_price)} />}
          </Field>
          <Field
            id="rt-guests"
            label="Maximum guests"
            error={errors.max_guests}
            hint={party?.guests ? `Largest upcoming booking: ${party.guests} guests (${party.reference}).` : 'Between 1 and 20.'}
          >
            {(p) => <input {...p} {...input('max_guests')} inputMode="numeric" className={inputCls(errors.max_guests)} />}
          </Field>
          <Field id="rt-short" label="Short description" optional hint="One or two sentences for the room cards." className="sm:col-span-2">
            {(p) => <textarea {...p} {...input('short_description')} rows={2} maxLength={300} className={textareaCls()} />}
          </Field>
          <Field id="rt-description" label="Full description" optional hint="Shown on the room’s page. Leave a blank line between paragraphs." className="sm:col-span-2">
            {(p) => <textarea {...p} {...input('description')} rows={6} className={textareaCls()} />}
          </Field>

          <AmenitiesEditor value={draft.amenities} onChange={set('amenities')} catalogue={catalogue} disabled={busy} />

          <Field id="rt-slug" label="Web address" error={errors.slug} hint={`yoursite/rooms/${draft.slug || '…'}`}>
            {(p) => <input {...p} {...input('slug')} onChange={(e) => set('slug')(e.target.value.toLowerCase())} maxLength={60} className={inputCls(errors.slug)} />}
          </Field>
          <Field id="rt-order" label="Sort order" error={errors.sort_order} hint="Lower numbers come first on the website.">
            {(p) => <input {...p} {...input('sort_order')} inputMode="numeric" className={inputCls(errors.sort_order)} />}
          </Field>

          <SwitchRow id="rt-active" label="Show on website" hint="Off hides it from the website and online booking." checked={draft.is_active} onChange={set('is_active')} disabled={busy} className="sm:col-span-2" />
          <SwitchRow id="rt-featured" label="Feature on the home page" checked={draft.is_featured} onChange={set('is_featured')} disabled={busy} className="sm:col-span-2" />
          <SwitchRow
            id="rt-placeholder"
            label="Placeholder details"
            hint="On shows “Placeholder” labels on the website. Turn off once the owner has confirmed the name, price and description."
            checked={draft.is_placeholder}
            onChange={set('is_placeholder')}
            disabled={busy}
            className="sm:col-span-2"
          />
        </div>

        {creating && (
          <div className="space-y-5 border-t border-charcoal/8 px-5 py-5">
            <StagedPhotos value={photos} onChange={setPhotos} disabled={busy} progress={progress} errors={photoErrors} title="Room type photos" />
            <div className="rounded-[3px] bg-cream px-4 py-3 text-xs leading-relaxed text-stone ring-1 ring-charcoal/6" data-testid="new-type-state">
              <p className="font-semibold text-charcoal">On the website after saving</p>
              <p className="mt-1">
                {draft.is_active
                  ? 'Coming soon — shown on the website (Rooms page, its own page, the home page if featured) with a “Coming soon” label. It becomes bookable — in the booking form and live availability — once an active physical room is assigned to it.'
                  : 'Draft — saved but hidden from the website. Switch on “Show on website” when it is ready.'}
              </p>
            </div>
          </div>
        )}

        {dirty && warnings.length > 0 && (
          <div className="space-y-2 px-5 pb-5">
            {warnings.map((w) => (
              <p key={w} className="flex gap-2 rounded-[3px] bg-gold/10 px-3 py-2 text-xs text-gold-deep" data-testid="room-type-warning">
                <TriangleAlert aria-hidden size={14} className="mt-0.5 shrink-0" />
                {w}
              </p>
            ))}
          </div>
        )}

        <div className="flex flex-col-reverse gap-3 border-t border-charcoal/8 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-h-[1.25rem] text-sm" aria-live="polite" data-testid="status-details">
            {status.state === 'saved' && (
              <span className="flex items-center gap-1.5 text-forest">
                <CircleCheck aria-hidden size={15} /> Saved. The website shows the new details on the next page load.
              </span>
            )}
            {status.state === 'error' && (
              <span role="alert" className="text-danger">
                {status.message}
              </span>
            )}
            {status.state === 'saving' && (
              <span className="flex items-center gap-1.5 text-stone">
                <LoaderCircle aria-hidden size={15} className="animate-spin" /> {status.message ?? 'Saving…'}
              </span>
            )}
          </div>
          <div className="flex gap-2">
            <AdminButton
              icon={RotateCcw}
              disabled={!dirty || busy}
              onClick={() => {
                setDraft(base)
                setPhotos([])
                setErrors({})
                setStatus({ state: 'idle' })
              }}
            >
              {creating ? 'Clear form' : 'Undo changes'}
            </AdminButton>
            <AdminButton type="submit" variant="dark" icon={busy ? LoaderCircle : Save} disabled={!dirty || busy} data-testid="save-details">
              {busy ? 'Saving…' : creating ? 'Create room type' : 'Save details'}
            </AdminButton>
          </div>
        </div>
      </Card>
    </form>
  )
}

/** Removes a room type that was never used; anything with history is hidden instead (kept for the records). */
function RemoveRoomType({ row, hasRooms }) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const remove = async () => {
    setBusy(true)
    setError(null)
    try {
      await deleteRoomType(row.id)
      navigate('/admin/rooms', { state: { notice: `${row.name} was removed.` } })
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }
  return (
    <Card title="Remove">
      <div className="space-y-3 px-5 py-4 text-sm text-stone">
        <p>
          {hasRooms
            ? 'Physical rooms belong to this room type. To stop offering it, switch off “Show on website” instead.'
            : 'A room type that was never booked can be removed. One with bookings is kept for the records — hide it instead.'}
        </p>
        <AdminButton icon={Trash2} variant="outline" disabled={hasRooms} onClick={() => setOpen(true)} className="hover:text-danger" data-testid="remove-room-type">
          Remove room type
        </AdminButton>
      </div>
      <Dialog
        open={open}
        onClose={() => !busy && setOpen(false)}
        busy={busy}
        title={`Remove ${row.name}?`}
        description="It disappears from the admin and the website, together with its uploaded photos. This can’t be undone."
        footer={
          <>
            <AdminButton onClick={() => setOpen(false)} disabled={busy}>
              Keep it
            </AdminButton>
            <AdminButton variant="danger" icon={busy ? LoaderCircle : Trash2} onClick={remove} disabled={busy} data-autofocus data-testid="confirm-remove-room-type">
              Remove
            </AdminButton>
          </>
        }
      >
        {error ? <Notice tone="error">{error}</Notice> : <p className="text-sm text-stone">Bookings, if any, prevent removal — you’ll be told if so.</p>}
      </Dialog>
    </Card>
  )
}

export default function RoomTypeEdit() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const justCreated = params.get('created') === '1'
  const createdPhotos = Number(params.get('photos') ?? 0)
  const failedPhotos = Number(params.get('failed') ?? 0)
  const query = useAdminQuery(() => getRoomType(id), [id])
  const catalogue = useAdminQuery(listAmenityCatalogue, [])
  const amenityIds = useAdminQuery(() => getRoomTypeAmenityIds(id), [id])
  const rooms = useAdminQuery(listRooms, [])
  const partyQuery = useAdminQuery(() => getLargestUpcomingParty(id), [id])
  const [row, setRow] = useState(null)
  const rowRef = useRef(null)
  useAdminTitle(row?.name ?? 'Room type')

  useEffect(() => {
    if (query.data !== undefined) {
      setRow(query.data)
      rowRef.current = query.data
    }
  }, [query.data])

  const update = (saved) => {
    rowRef.current = saved
    setRow(saved)
  }


  if (query.error && !row) {
    return (
      <Card>
        <ErrorState error={query.error} onRetry={query.reload} />
      </Card>
    )
  }
  if (query.loading && !row) return <Spinner label="Loading room type…" className="py-24" />
  if (!row) {
    return (
      <Card>
        <EmptyState title="Room type not found" message="It may have been removed, or the link is wrong." />
        <div className="flex justify-center pb-10">
          <AdminButton to="/admin/rooms" variant="dark">
            Back to rooms
          </AdminButton>
        </div>
      </Card>
    )
  }

  const own = (rooms.data ?? []).filter((r) => r.room_type_id === row.id)
  return (
    <div className="space-y-6">
      <Link to="/admin/rooms" className="inline-flex items-center gap-1.5 text-sm text-stone hover:text-charcoal">
        <ArrowLeft aria-hidden size={15} /> Rooms
      </Link>
      <PageHeader
        eyebrow="Room type"
        title={
          <span className="flex flex-wrap items-center gap-3">
            {row.name} <TypeStateBadge type={row} rooms={rooms.data} className="font-sans" />
          </span>
        }
        description={`${money(row.base_price, row.currency)} per night · up to ${row.max_guests} guest${row.max_guests === 1 ? '' : 's'} · ${row.is_active ? 'shown on the website' : 'hidden from the website'}`}
        actions={
          <>
            {row.is_active && (
              <AdminButton href={`/rooms/${row.slug}`} target="_blank" rel="noreferrer" icon={ExternalLink}>
                View on website
              </AdminButton>
            )}
            <RefreshButton
              loading={query.loading}
              onClick={() => {
                query.reload()
                partyQuery.reload()
                rooms.reload()
              }}
            />
          </>
        }
      />

      {justCreated && (
        <Notice>
          <span data-testid="room-type-created">
            {row.name} was created{createdPhotos ? ` with ${createdPhotos} photo${createdPhotos === 1 ? '' : 's'}` : ''}.{' '}
            {failedPhotos ? `${failedPhotos} photo${failedPhotos === 1 ? '' : 's'} couldn’t be uploaded — add ${failedPhotos === 1 ? 'it' : 'them'} again below. ` : ''}
            To make it bookable, assign an active physical room to it (Rooms → a physical room → Room type).
          </span>
        </Notice>
      )}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-6">
          {amenityIds.data && catalogue.data ? (
            <DetailsForm
              key={`${row.id}:${query.data?.updated_at}`}
              row={row}
              amenityIds={amenityIds.data}
              catalogue={catalogue.data}
              party={partyQuery.data}
              onSaved={update}
            />
          ) : amenityIds.error || catalogue.error ? (
            <Card>
              <ErrorState error={amenityIds.error || catalogue.error} onRetry={() => (amenityIds.reload(), catalogue.reload())} />
            </Card>
          ) : (
            <Spinner className="py-12" />
          )}
          <RoomImages row={row} getRow={() => rowRef.current} onSaved={update} />
        </div>
        <aside className="space-y-6">
          <Card title="Physical rooms of this type">
            {!rooms.data ? (
              <Spinner className="py-8" />
            ) : own.length === 0 ? (
              <p className="px-5 py-5 text-sm text-stone">No physical rooms use this type.</p>
            ) : (
              <ul className="divide-y divide-charcoal/6">
                {own.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 px-5 py-3">
                    <Link to={roomPath(r.id)} className="text-sm text-charcoal hover:text-gold-deep">
                      {r.name}
                    </Link>
                    <RoomStateBadge room={r} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <RemoveRoomType row={row} hasRooms={own.length > 0} />
          <p className="flex gap-2 rounded-[3px] bg-cream px-4 py-3 text-xs leading-relaxed text-stone ring-1 ring-charcoal/6">
            <Info aria-hidden size={14} className="mt-0.5 shrink-0 text-gold-deep" />
            Every booking stores the nightly price at the moment it was made, so changing the price here never changes existing bookings, bills or invoices.
          </p>
        </aside>
      </div>
    </div>
  )
}

/**
 * /admin/rooms/types/new — a new room type, its amenities and photos in one form.
 * On Save the room type is created, then the chosen photos are uploaded in order
 * (first = main photo) and saved to it. It becomes bookable only once an active
 * physical room is assigned to it; no physical room is created here.
 */
export function NewRoomType() {
  useAdminTitle('New room type')
  const navigate = useNavigate()
  const catalogue = useAdminQuery(listAmenityCatalogue, [])
  const types = useAdminQuery(listAllRoomTypes, [])
  if (catalogue.error || types.error) {
    return (
      <Card>
        <ErrorState error={catalogue.error || types.error} onRetry={() => (catalogue.reload(), types.reload())} />
      </Card>
    )
  }
  if (!catalogue.data || !types.data) return <Spinner label="Loading…" className="py-24" />
  const nextOrder = types.data.reduce((m, t) => Math.max(m, t.sort_order ?? 0), 0) + 10
  const blank = {
    name: '', slug: '', category: '', short_description: '', description: [], base_price: null, max_guests: 2,
    sort_order: nextOrder, is_active: false, is_featured: false, is_placeholder: false, updated_at: null,
  }
  return (
    <div className="space-y-6">
      <Link to="/admin/rooms" className="inline-flex items-center gap-1.5 text-sm text-stone hover:text-charcoal">
        <ArrowLeft aria-hidden size={15} /> Rooms
      </Link>
      <PageHeader
        eyebrow="Room type"
        title="New room type"
        description="Everything guests will see — details, amenities and photos — saved together. It can be booked once an active physical room is assigned to it; no physical room is created here."
      />
      <div className="max-w-4xl">
        <DetailsForm
          mode="create"
          row={blank}
          amenityIds={[]}
          catalogue={catalogue.data}
          onCreated={(created, r) => navigate(`/admin/rooms/types/${created.id}?created=1&photos=${r?.photos ?? 0}&failed=${r?.failed ?? 0}`)}
        />
      </div>
    </div>
  )
}
