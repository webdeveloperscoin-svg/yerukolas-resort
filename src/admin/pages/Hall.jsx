import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { CircleCheck, ExternalLink, Eye, EyeOff, LoaderCircle, Plus, RotateCcw, Save, Trash2 } from 'lucide-react'
import {
  addHallBlock,
  getHallAdmin,
  getHallAmenityIds,
  getSettings,
  listAmenityCatalogue,
  listHallBlocks,
  removeHallBlock,
  setHallAmenities,
  updateHall,
  updateSettings,
} from '../api'
import { useAdminQuery, useAdminTitle } from '../useAdminQuery'
import { AdminButton, Card, Dialog, EmptyState, ErrorState, Notice, PageHeader, RefreshButton, Spinner } from '../components/ui'
import { Field, SwitchRow, inputCls, textareaCls } from '../components/forms'
import FacilityPhotos from '../components/FacilityPhotos'
import HallBookingsList from '../components/HallBookingsList'
import { AmenitiesEditor } from './RoomTypeEdit'
import { FACILITY_LABEL, day } from '../format'

/* -----------------------------------------------------------------------------
   /admin/function-hall — the single function hall (never one of the 7 rooms).
   Everything here is what /function-hall shows to the public:
     details, pricing, status       function_halls (existing “Admin updates the function hall” policy)
     setup/cleaning gap             settings.hall_buffer_minutes
     amenities                      catalogue links (admin_set_hall_amenities, 0010)
     photos                         function_hall_images + private bucket facility-images (0009)
     maintenance periods            hall_blocks (the database refuses one over a booking)
   Hall bookings: list with filters and the workflow (HallBookingsList); each booking has its
   own page /admin/function-hall/bookings/:id with billing and the invoice.
----------------------------------------------------------------------------- */

const STATUS_STYLE = { active: 'bg-sage/20 text-forest', maintenance: 'bg-danger/10 text-danger', inactive: 'bg-charcoal/8 text-stone' }
const STATUSES = [
  { value: 'active', label: 'Active', hint: 'Shown on the website and taking requests.' },
  { value: 'maintenance', label: 'Maintenance', hint: 'Shown, but not taking requests.' },
  { value: 'inactive', label: 'Inactive', hint: 'Hidden from the website.' },
]
const NUM_RE = /^\d{1,8}(\.\d{1,2})?$/
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

const draftFrom = (h, s) => ({
  name: h.name ?? '',
  short_description: h.short_description ?? '',
  description: (h.description ?? []).join('\n\n'),
  capacity: h.capacity == null ? '' : String(h.capacity),
  capacity_note: h.capacity_note ?? '',
  pricing_unit: h.pricing_unit,
  rate: h.rate == null ? '' : String(h.rate),
  min_hours: h.min_hours == null ? '' : String(h.min_hours),
  status: h.status,
  is_placeholder: Boolean(h.is_placeholder),
  buffer: String(s?.hall_buffer_minutes ?? 30),
})

function validate(d) {
  const e = {}
  if (!d.name.trim()) e.name = 'Enter the hall’s name.'
  if (d.capacity.trim() && (!/^\d+$/.test(d.capacity.trim()) || Number(d.capacity) < 1 || Number(d.capacity) > 10000)) e.capacity = 'A whole number from 1 to 10,000, or empty.'
  if (d.rate.trim() && !NUM_RE.test(d.rate.trim())) e.rate = 'Enter the amount in rupees, or leave empty for “on request”.'
  if (d.min_hours.trim() && (!NUM_RE.test(d.min_hours.trim()) || Number(d.min_hours) <= 0 || Number(d.min_hours) > 24)) e.min_hours = 'Between 0.5 and 24 hours, or empty.'
  if (!/^\d+$/.test(d.buffer.trim()) || Number(d.buffer) > 240) e.buffer = 'Between 0 and 240 minutes.'
  return e
}

function DetailsForm({ hall, settings, onSaved, justSaved }) {
  const base = useMemo(() => draftFrom(hall, settings), [hall, settings])
  const [draft, setDraft] = useState(base)
  const [errors, setErrors] = useState({})
  const [status, setStatus] = useState({ state: justSaved ? 'saved' : 'idle' })   // remounted after a save
  const dirty = !same(draft, base)
  const busy = status.state === 'saving'
  const set = (key) => (v) => {
    setDraft((d) => ({ ...d, [key]: v }))
    setErrors((e) => ({ ...e, [key]: undefined }))
    if (!busy) setStatus({ state: 'idle' })
  }
  const input = (key) => ({ value: draft[key], disabled: busy, onChange: (e) => set(key)(e.target.value) })

  const save = async (e) => {
    e.preventDefault()
    const errs = validate(draft)
    setErrors(errs)
    if (Object.keys(errs).length) return setStatus({ state: 'error', message: 'Please fix the highlighted fields.' })
    setStatus({ state: 'saving' })
    try {
      const saved = await updateHall(
        hall.id,
        {
          name: draft.name.trim(),
          short_description: draft.short_description.trim() || null,
          description: draft.description.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean),
          capacity: draft.capacity.trim() ? Number(draft.capacity) : null,
          capacity_note: draft.capacity_note.trim() || null,
          pricing_unit: draft.pricing_unit,
          rate: draft.rate.trim() ? Number(draft.rate) : null,
          min_hours: draft.pricing_unit === 'per_hour' && draft.min_hours.trim() ? Number(draft.min_hours) : null,
          status: draft.status,
          is_placeholder: draft.is_placeholder,
        },
        hall.updated_at,
      )
      let savedSettings = settings
      if (Number(draft.buffer) !== settings.hall_buffer_minutes) savedSettings = await updateSettings({ hall_buffer_minutes: Number(draft.buffer) }, settings.updated_at)
      setStatus({ state: 'saved' })
      onSaved(saved, savedSettings)
    } catch (err) {
      setStatus({ state: 'error', message: err.message })
    }
  }

  return (
    <form onSubmit={save} noValidate>
      <Card title="Details & pricing" action={dirty && <span className="rounded-full bg-gold/15 px-2.5 py-1 text-[0.7rem] font-semibold text-gold-deep">Unsaved changes</span>}>
        <div className="grid gap-5 px-5 py-5 sm:grid-cols-2">
          <Field id="hall-name" label="Hall name" error={errors.name}>
            {(p) => <input {...p} {...input('name')} maxLength={120} className={inputCls(errors.name)} />}
          </Field>
          <Field id="hall-short" label="Short description" optional hint="Shown under the name at the top of the page.">
            {(p) => <input {...p} {...input('short_description')} maxLength={200} className={inputCls()} />}
          </Field>
          <Field id="hall-description" label="Description" optional hint="Leave a blank line between paragraphs." className="sm:col-span-2">
            {(p) => <textarea {...p} {...input('description')} rows={5} className={textareaCls()} />}
          </Field>
          <Field id="hall-capacity" label="Capacity (guests)" optional error={errors.capacity} hint="Requests for more guests are refused.">
            {(p) => <input {...p} {...input('capacity')} inputMode="numeric" className={inputCls(errors.capacity)} />}
          </Field>
          <Field id="hall-capacity-note" label="Capacity note" optional hint="e.g. 250 seated · 400 standing">
            {(p) => <input {...p} {...input('capacity_note')} maxLength={120} className={inputCls()} />}
          </Field>
          <Field id="hall-unit" label="Pricing">
            {(p) => (
              <select {...p} value={draft.pricing_unit} disabled={busy} onChange={(e) => set('pricing_unit')(e.target.value)} className={inputCls()}>
                <option value="per_hour">Per hour</option>
                <option value="per_event">Per event</option>
              </select>
            )}
          </Field>
          <Field id="hall-rate" label={draft.pricing_unit === 'per_hour' ? 'Rate per hour (₹)' : 'Rate per event (₹)'} optional error={errors.rate} hint="Empty = “price on request”.">
            {(p) => <input {...p} {...input('rate')} inputMode="decimal" className={inputCls(errors.rate)} />}
          </Field>
          {draft.pricing_unit === 'per_hour' && (
            <Field id="hall-min-hours" label="Minimum hours" optional error={errors.min_hours}>
              {(p) => <input {...p} {...input('min_hours')} inputMode="decimal" className={inputCls(errors.min_hours)} />}
            </Field>
          )}
          <Field id="hall-buffer" label="Setup / cleaning gap (minutes)" error={errors.buffer} hint="Kept free after every event. Applies to new requests.">
            {(p) => <input {...p} {...input('buffer')} inputMode="numeric" className={inputCls(errors.buffer)} />}
          </Field>
          <fieldset className="sm:col-span-2">
            <legend className="text-[0.8rem] font-semibold text-charcoal">Status</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              {STATUSES.map((s) => (
                <label key={s.value} className={`flex cursor-pointer items-start gap-2.5 rounded-[3px] px-3.5 py-3 ring-1 ${draft.status === s.value ? 'bg-ivory ring-gold' : 'ring-charcoal/12 hover:ring-charcoal/30'}`}>
                  <input type="radio" name="hall-status" value={s.value} checked={draft.status === s.value} disabled={busy} onChange={() => set('status')(s.value)} className="mt-1 accent-forest" />
                  <span>
                    <span className="block text-sm font-semibold text-charcoal">{s.label}</span>
                    <span className="block text-xs text-stone">{s.hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <SwitchRow id="hall-placeholder" label="Placeholder details" hint="On shows a “to be confirmed” label on the website." checked={draft.is_placeholder} onChange={set('is_placeholder')} disabled={busy} className="sm:col-span-2" />
        </div>
        <div className="flex flex-col-reverse gap-3 border-t border-charcoal/8 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-h-[1.25rem] text-sm" aria-live="polite" data-testid="status-hall">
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
            {busy && (
              <span className="flex items-center gap-1.5 text-stone">
                <LoaderCircle aria-hidden size={15} className="animate-spin" /> Saving…
              </span>
            )}
          </div>
          <div className="flex gap-2">
            <AdminButton icon={RotateCcw} disabled={!dirty || busy} onClick={() => (setDraft(base), setErrors({}), setStatus({ state: 'idle' }))}>
              Cancel
            </AdminButton>
            <AdminButton type="submit" variant="dark" icon={busy ? LoaderCircle : Save} disabled={!dirty || busy} data-testid="save-hall">
              {busy ? 'Saving…' : 'Save'}
            </AdminButton>
          </div>
        </div>
      </Card>
    </form>
  )
}

function HallAmenities({ hallId }) {
  const catalogue = useAdminQuery(listAmenityCatalogue, [])
  const ids = useAdminQuery(() => getHallAmenityIds(hallId), [hallId])
  const [value, setValue] = useState(null)
  const [status, setStatus] = useState({ state: 'idle' })
  const current = value ?? ids.data ?? []
  const dirty = value != null && !same(value, ids.data)
  if (catalogue.error || ids.error) return <Card title="Amenities"><ErrorState error={catalogue.error || ids.error} onRetry={() => (catalogue.reload(), ids.reload())} /></Card>
  if (!catalogue.data || !ids.data) return <Card title="Amenities"><Spinner className="py-8" /></Card>
  const save = async () => {
    setStatus({ state: 'saving' })
    try {
      await setHallAmenities(current)
      setStatus({ state: 'saved' })
      setValue(null)
      ids.reload()
    } catch (err) {
      setStatus({ state: 'error', message: err.message })
    }
  }
  return (
    <Card title="Amenities">
      <div className="px-5 py-5">
        <AmenitiesEditor value={current} onChange={(v) => (setValue(v), setStatus({ state: 'idle' }))} catalogue={catalogue.data} disabled={status.state === 'saving'} label="Hall amenities" scope="for_hall" scopeLabel="Hall amenities" />
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-charcoal/8 px-5 py-3.5">
        <span className="text-sm" data-testid="status-hall-amenities">
          {status.state === 'saved' && <span className="text-forest">Amenities saved.</span>}
          {status.state === 'error' && <span className="text-danger">{status.message}</span>}
        </span>
        <AdminButton variant="dark" icon={status.state === 'saving' ? LoaderCircle : Save} disabled={!dirty || status.state === 'saving'} onClick={save} data-testid="save-hall-amenities">
          Save amenities
        </AdminButton>
      </div>
    </Card>
  )
}

const localNow = () => {
  const d = new Date()
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
const fmtTs = (ts) => `${day(String(ts).slice(0, 10))}, ${String(ts).slice(11, 16)}`

function HallBlocks({ hallId }) {
  const now = useMemo(() => localNow(), [])
  const blocks = useAdminQuery(() => listHallBlocks(hallId, now.replace('T', ' ')), [hallId, now])
  const [form, setForm] = useState({ start: '', end: '', reason: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [removing, setRemoving] = useState(null)
  const add = async (e) => {
    e.preventDefault()
    if (!form.start || !form.end) return setError('Choose when the closure starts and ends.')
    if (form.end <= form.start) return setError('The end must be after the start.')
    setBusy(true)
    setError(null)
    try {
      await addHallBlock(hallId, { starts_at: form.start.replace('T', ' '), ends_at: form.end.replace('T', ' '), reason: form.reason.trim() })
      setForm({ start: '', end: '', reason: '' })
      blocks.reload()
    } catch (err) {
      setError(err.message)
    }
    setBusy(false)
  }
  const remove = async () => {
    setBusy(true)
    try {
      await removeHallBlock(removing.id)
      blocks.reload()
    } catch (err) {
      setError(err.message)
    }
    setRemoving(null)
    setBusy(false)
  }
  return (
    <Card title="Maintenance / closed periods">
      {blocks.error ? (
        <ErrorState error={blocks.error} onRetry={blocks.reload} />
      ) : !blocks.data ? (
        <Spinner className="py-8" />
      ) : blocks.data.length === 0 ? (
        <p className="px-5 py-4 text-sm text-mist" data-testid="no-hall-blocks">No current or upcoming closures.</p>
      ) : (
        <ul className="divide-y divide-charcoal/6 border-b border-charcoal/6" data-testid="hall-block-list">
          {blocks.data.map((b) => (
            <li key={b.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm" data-testid="hall-block-row">
              <div>
                <p className="text-charcoal">
                  {fmtTs(b.starts_at)} → {fmtTs(b.ends_at)}
                </p>
                <p className="text-xs text-stone">{b.reason || 'No reason given'}</p>
              </div>
              <AdminButton variant="ghost" icon={Trash2} onClick={() => setRemoving(b)} className="hover:text-danger">
                Remove
              </AdminButton>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={add} noValidate className="grid gap-4 px-5 py-5 sm:grid-cols-2" data-testid="hall-block-form">
        <Field id="hall-block-start" label="Closed from">
          {(p) => <input {...p} type="datetime-local" min={now} value={form.start} disabled={busy} onChange={(e) => setForm((f) => ({ ...f, start: e.target.value }))} className={inputCls()} />}
        </Field>
        <Field id="hall-block-end" label="Until">
          {(p) => <input {...p} type="datetime-local" min={form.start || now} value={form.end} disabled={busy} onChange={(e) => setForm((f) => ({ ...f, end: e.target.value }))} className={inputCls()} />}
        </Field>
        <Field id="hall-block-reason" label="Reason" optional className="sm:col-span-2">
          {(p) => <input {...p} value={form.reason} maxLength={200} disabled={busy} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} className={inputCls()} placeholder="e.g. Repainting" />}
        </Field>
        {error && (
          <div className="sm:col-span-2">
            <Notice tone="error" onDismiss={() => setError(null)}>
              <span data-testid="hall-block-error">{error}</span>
            </Notice>
          </div>
        )}
        <div className="sm:col-span-2">
          <AdminButton type="submit" variant="dark" icon={busy ? LoaderCircle : Plus} disabled={busy} data-testid="add-hall-block">
            Add closed period
          </AdminButton>
        </div>
      </form>
      <Dialog
        open={removing != null}
        onClose={() => setRemoving(null)}
        busy={busy}
        title="Remove this closed period?"
        description={removing ? `${fmtTs(removing.starts_at)} → ${fmtTs(removing.ends_at)}. The hall can be requested at that time again.` : ''}
        footer={
          <>
            <AdminButton onClick={() => setRemoving(null)} disabled={busy}>Keep</AdminButton>
            <AdminButton variant="danger" icon={Trash2} onClick={remove} disabled={busy} data-autofocus data-testid="confirm-remove-hall-block">
              Remove
            </AdminButton>
          </>
        }
      />
    </Card>
  )
}

export default function Hall() {
  useAdminTitle('Function hall')
  const hall = useAdminQuery(getHallAdmin, [])
  const settings = useAdminQuery(getSettings, [])
  const [saved, setSaved] = useState(null)

  if (hall.error && !hall.data) {
    return (
      <Card>
        <ErrorState error={hall.error} onRetry={hall.reload} />
      </Card>
    )
  }
  if (hall.data === undefined || settings.data === undefined) return <Spinner label="Loading the function hall…" className="py-24" />
  if (!hall.data) {
    return (
      <Card>
        <EmptyState title="No function hall set up" message="Run supabase/migrations/0001_core_schema.sql — it creates the single hall." />
      </Card>
    )
  }
  const h = saved?.hall ?? hall.data
  const s = saved?.settings ?? settings.data
  const isPublic = h.status === 'active'
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Function hall"
        title={
          <span className="flex flex-wrap items-center gap-3">
            {h.name}
            <span className={`rounded-full px-2.5 py-1 font-sans text-[0.72rem] leading-none font-semibold ${STATUS_STYLE[h.status]}`} data-testid="hall-status">
              {FACILITY_LABEL[h.status] ?? h.status}
            </span>
          </span>
        }
        description="The resort’s separate function hall — not one of the 7 guest rooms. Everything here appears on the public Function Hall page."
        actions={
          <>
            {h.status !== 'inactive' && (
              <AdminButton href="/function-hall" target="_blank" rel="noreferrer" icon={ExternalLink}>
                View on website
              </AdminButton>
            )}
            <RefreshButton onClick={() => (setSaved(null), hall.reload(), settings.reload())} loading={hall.loading} />
          </>
        }
      />

      <HallBookingsList />

      <h2 className="pt-2 text-[1.7rem] leading-tight font-normal" id="hall-setup">Hall setup</h2>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="space-y-6">
          <p
            className={`flex gap-2 rounded-[3px] px-4 py-3 text-sm ring-1 ${isPublic ? 'bg-sage/10 text-forest ring-sage/30' : 'bg-gold/10 text-gold-deep ring-gold/20'}`}
            data-testid="hall-visibility"
          >
            {isPublic ? <Eye aria-hidden size={16} className="mt-0.5 shrink-0" /> : <EyeOff aria-hidden size={16} className="mt-0.5 shrink-0" />}
            {isPublic
              ? 'The hall is active: its page, photos and request form are public.'
              : h.status === 'maintenance'
                ? 'The hall is under maintenance: its page is shown but takes no requests, and its photos are hidden from the public.'
                : 'The hall is inactive, so its page and photos are hidden from the public. They reappear when the hall is active again.'}
          </p>
          <DetailsForm key={`${h.updated_at}:${s?.updated_at}`} hall={h} settings={s} justSaved={Boolean(saved)} onSaved={(nh, ns) => setSaved({ hall: nh, settings: ns })} />
          <FacilityPhotos kind="hall" ownerId={h.id} ownerName={h.name} title="Hall photos" text={{ empty: 'No photos of the hall yet — the website shows a general resort photo until you add some.' }} />
          <HallAmenities hallId={h.id} />
        </div>
        <aside className="space-y-6">
          <HallBlocks hallId={h.id} />
          <p className="rounded-[3px] bg-cream px-4 py-3 text-xs leading-relaxed text-stone ring-1 ring-charcoal/6">
            Hall GST rate: <Link to="/admin/settings#gst" className="underline underline-offset-2 hover:text-gold-deep">Settings → GST & tax</Link>.
          </p>
        </aside>
      </div>
    </div>
  )
}
