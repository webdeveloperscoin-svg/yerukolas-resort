import { useState } from 'react'
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, LoaderCircle, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react'
import { createAmenity, deleteAmenity, listAmenityCatalogue, reorderAmenities, updateAmenity } from '../api'
import { useAdminQuery, useAdminTitle } from '../useAdminQuery'
import { AdminButton, Card, Dialog, EmptyState, ErrorState, Notice, PageHeader, RefreshButton, Spinner } from '../components/ui'
import { Field, SwitchRow, inputCls, textareaCls } from '../components/forms'
import { AmenityIcon, amenityIcons } from '../../components/AmenityItem'

/* -----------------------------------------------------------------------------
   /admin/amenities — the ONE amenity list used across the website:
     “On the Amenities page”  resort-wide amenities on /amenities and the home page
     “For rooms”              offered when choosing a room type's amenities
     “For the hall”           offered when choosing the function hall's amenities
   Archive hides an amenity everywhere (room/hall pages included) and keeps it;
   delete is only possible while no room type or the hall uses it.
----------------------------------------------------------------------------- */

const blank = { name: '', description: '', icon: 'Sparkles', show_on_amenities_page: true, for_rooms: false, for_hall: false, is_active: true, is_placeholder: false }

function AmenityDialog({ open, amenity, nextOrder, onClose, onSaved }) {
  const editing = Boolean(amenity?.id)
  const [draft, setDraft] = useState(amenity ?? blank)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const set = (k) => (v) => (setError(null), setDraft((d) => ({ ...d, [k]: v })))
  const submit = async (e) => {
    e.preventDefault()
    if (!draft.name.trim()) return setError('Enter a name.')
    if (draft.name.trim().length > 80) return setError('Keep the name under 80 characters.')
    if (!draft.show_on_amenities_page && !draft.for_rooms && !draft.for_hall) return setError('Choose at least one place where this amenity is used.')
    setBusy(true)
    const values = {
      name: draft.name.trim(),
      description: draft.description?.trim() || null,
      icon: draft.icon,
      show_on_amenities_page: draft.show_on_amenities_page,
      for_rooms: draft.for_rooms,
      for_hall: draft.for_hall,
      is_placeholder: draft.is_placeholder,
    }
    try {
      const row = editing ? await updateAmenity(amenity.id, values, amenity.updated_at) : await createAmenity({ ...values, sort_order: nextOrder, is_active: true })
      onSaved(row, editing)
    } catch (err) {
      setError(err.message)
    }
    setBusy(false)
  }
  return (
    <Dialog
      open={open}
      onClose={() => !busy && onClose()}
      busy={busy}
      title={editing ? `Edit ${amenity.name}` : 'Add an amenity'}
      footer={
        <>
          <AdminButton onClick={onClose} disabled={busy}>
            Cancel
          </AdminButton>
          <AdminButton type="submit" form="amenity-form" variant="dark" icon={busy ? LoaderCircle : editing ? Pencil : Plus} disabled={busy} data-testid="save-amenity">
            {editing ? 'Save' : 'Add amenity'}
          </AdminButton>
        </>
      }
    >
      <form id="amenity-form" onSubmit={submit} noValidate className="max-h-[60vh] space-y-4 overflow-y-auto pr-1">
        <Field id="amenity-name" label="Name">
          {(p) => <input {...p} value={draft.name} maxLength={80} onChange={(e) => set('name')(e.target.value)} className={inputCls()} placeholder="e.g. Free Wi-Fi" />}
        </Field>
        <Field id="amenity-description" label="Description" optional hint="Shown under the name on the Amenities page.">
          {(p) => <textarea {...p} rows={2} maxLength={300} value={draft.description ?? ''} onChange={(e) => set('description')(e.target.value)} className={textareaCls()} />}
        </Field>
        <fieldset>
          <legend className="text-[0.8rem] font-semibold text-charcoal">Icon</legend>
          <div className="mt-2 grid grid-cols-7 gap-1.5" role="radiogroup" aria-label="Icon">
            {Object.keys(amenityIcons).map((name) => (
              <button
                key={name}
                type="button"
                role="radio"
                aria-checked={draft.icon === name}
                aria-label={name}
                title={name}
                onClick={() => set('icon')(name)}
                className={`flex h-10 items-center justify-center rounded-[3px] ring-1 ${draft.icon === name ? 'bg-gold/15 text-gold-deep ring-gold' : 'text-stone ring-charcoal/10 hover:text-charcoal'}`}
              >
                <AmenityIcon name={name} size={18} />
              </button>
            ))}
          </div>
        </fieldset>
        <SwitchRow id="amenity-page" label="On the Amenities page" hint="Listed on /amenities and the home page." checked={draft.show_on_amenities_page} onChange={set('show_on_amenities_page')} />
        <SwitchRow id="amenity-rooms" label="For rooms" hint="Offered when choosing a room type’s amenities." checked={draft.for_rooms} onChange={set('for_rooms')} />
        <SwitchRow id="amenity-hall" label="For the function hall" checked={draft.for_hall} onChange={set('for_hall')} />
        <SwitchRow id="amenity-placeholder" label="To be confirmed" hint="Shows a “to confirm” label on the website." checked={draft.is_placeholder} onChange={set('is_placeholder')} />
        {error && <Notice tone="error">{error}</Notice>}
      </form>
    </Dialog>
  )
}

export default function Amenities() {
  useAdminTitle('Amenities')
  const q = useAdminQuery(listAmenityCatalogue, [])
  const [editing, setEditing] = useState(null) // amenity | 'new'
  const [deleting, setDeleting] = useState(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)
  const list = q.data ?? []

  const act = async (fn, ok) => {
    setBusy(true)
    setNotice(null)
    try {
      await fn()
      if (ok) setNotice({ tone: 'success', text: ok })
      q.reload()
    } catch (err) {
      setNotice({ tone: 'error', text: err.message })
    }
    setBusy(false)
  }
  const move = (i, dir) => {
    const next = [...list]
    const [a] = next.splice(i, 1)
    next.splice(i + dir, 0, a)
    act(() => reorderAmenities(next.map((x, n) => ({ id: x.id, sort_order: (n + 1) * 10 })).filter((c, n) => next[n].sort_order !== c.sort_order)), 'Order saved.')
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Website"
        title="Amenities"
        description="One list for the whole website: the Amenities page, room types and the function hall all pick from it."
        actions={
          <>
            <RefreshButton onClick={q.reload} loading={q.loading} />
            <AdminButton variant="dark" icon={Plus} onClick={() => setEditing('new')} data-testid="add-amenity">
              Add amenity
            </AdminButton>
          </>
        }
      />
      {notice && (
        <Notice tone={notice.tone} onDismiss={() => setNotice(null)}>
          <span data-testid="amenities-notice">{notice.text}</span>
        </Notice>
      )}
      <Card>
        {q.error ? (
          <ErrorState error={q.error} onRetry={q.reload} />
        ) : !q.data ? (
          <Spinner label="Loading amenities…" className="py-14" />
        ) : list.length === 0 ? (
          <EmptyState icon={Sparkles} title="No amenities yet" message="Add the resort’s amenities with “Add amenity”." />
        ) : (
          <ul className="divide-y divide-charcoal/6" data-testid="amenity-catalogue">
            {list.map((a, i) => (
              <li key={a.id} className={`flex flex-wrap items-center gap-4 px-5 py-3.5 ${a.is_active ? '' : 'bg-charcoal/[0.02] opacity-70'}`} data-testid="amenity-row" data-name={a.name}>
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[3px] ring-1 ring-charcoal/10 text-gold-deep">
                  <AmenityIcon name={a.icon} size={18} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-charcoal">
                    {a.name} {!a.is_active && <span className="ml-1 rounded-full bg-charcoal/8 px-2 py-0.5 text-[0.68rem] font-semibold text-stone">Archived</span>}
                  </p>
                  <p className="truncate text-xs text-stone">{a.description || 'No description'}</p>
                  <div className="mt-1 flex flex-wrap gap-1.5 text-[0.68rem] font-semibold">
                    {a.show_on_amenities_page && <span className="rounded-full bg-sage/20 px-2 py-0.5 text-forest">Amenities page</span>}
                    {a.for_rooms && <span className="rounded-full bg-gold/15 px-2 py-0.5 text-gold-deep">Rooms</span>}
                    {a.for_hall && <span className="rounded-full bg-cream px-2 py-0.5 text-stone ring-1 ring-charcoal/10">Hall</span>}
                  </div>
                </div>
                <div className="flex gap-1">
                  <button type="button" onClick={() => move(i, -1)} disabled={i === 0 || busy} aria-label={`Move ${a.name} up`} className="rounded-[3px] p-1.5 text-stone ring-1 ring-charcoal/10 hover:text-charcoal disabled:opacity-30">
                    <ArrowUp size={14} />
                  </button>
                  <button type="button" onClick={() => move(i, 1)} disabled={i === list.length - 1 || busy} aria-label={`Move ${a.name} down`} className="rounded-[3px] p-1.5 text-stone ring-1 ring-charcoal/10 hover:text-charcoal disabled:opacity-30">
                    <ArrowDown size={14} />
                  </button>
                </div>
                <div className="flex gap-1.5">
                  <AdminButton icon={Pencil} onClick={() => setEditing(a)} disabled={busy} aria-label={`Edit ${a.name}`}>
                    Edit
                  </AdminButton>
                  <AdminButton
                    icon={a.is_active ? Archive : ArchiveRestore}
                    disabled={busy}
                    onClick={() => act(() => updateAmenity(a.id, { is_active: !a.is_active }), a.is_active ? `${a.name} archived — hidden on the website.` : `${a.name} restored.`)}
                    aria-label={`${a.is_active ? 'Archive' : 'Restore'} ${a.name}`}
                  >
                    {a.is_active ? 'Archive' : 'Restore'}
                  </AdminButton>
                  <AdminButton variant="ghost" icon={Trash2} disabled={busy} onClick={() => setDeleting(a)} aria-label={`Delete ${a.name}`} className="hover:text-danger" />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {editing && (
        <AmenityDialog
          open
          amenity={editing === 'new' ? null : editing}
          nextOrder={(list.reduce((m, a) => Math.max(m, a.sort_order ?? 0), 0) || 0) + 10}
          onClose={() => setEditing(null)}
          onSaved={(row, wasEditing) => {
            setEditing(null)
            setNotice({ tone: 'success', text: wasEditing ? `${row.name} saved.` : `${row.name} added.` })
            q.reload()
          }}
        />
      )}
      <Dialog
        open={deleting != null}
        onClose={() => setDeleting(null)}
        busy={busy}
        title={`Delete ${deleting?.name}?`}
        description="Only possible while no room type or the hall uses it. To hide it but keep it, archive it instead."
        footer={
          <>
            <AdminButton onClick={() => setDeleting(null)} disabled={busy}>
              Keep it
            </AdminButton>
            <AdminButton
              variant="danger"
              icon={Trash2}
              disabled={busy}
              data-autofocus
              data-testid="confirm-delete-amenity"
              onClick={() => {
                const a = deleting
                setDeleting(null)
                act(() => deleteAmenity(a.id), `${a.name} deleted.`)
              }}
            >
              Delete
            </AdminButton>
          </>
        }
      />
    </div>
  )
}
