import { useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Eye, EyeOff, ImagePlus, Images, LoaderCircle, Save, Trash2 } from 'lucide-react'
import {
  addGalleryPhoto,
  checkRoomImage,
  deleteGalleryPhoto,
  listGalleryAdmin,
  removeStorageFiles,
  GALLERY_BUCKET,
  reorderGallery,
  ROOM_IMAGE_TYPES,
  updateGalleryPhoto,
  uploadGalleryPhoto,
} from '../api'
import { useAdminQuery, useAdminTitle } from '../useAdminQuery'
import { AdminButton, Card, Dialog, EmptyState, ErrorState, Notice, PageHeader, RefreshButton, Spinner } from '../components/ui'
import { inputCls } from '../components/forms'

/* -----------------------------------------------------------------------------
   /admin/gallery — the public gallery (gallery_images). Uploads go to the
   public Storage bucket "gallery" (images/…). Order here = order on /gallery
   (the home page shows the first five). Hidden photos stay saved.
----------------------------------------------------------------------------- */

const LAYOUTS = [
  { value: 'third', label: 'Standard' },
  { value: 'medium', label: 'Medium' },
  { value: 'wide', label: 'Wide' },
  { value: 'tall', label: 'Tall' },
  { value: 'feature', label: 'Large feature' },
  { value: 'panorama', label: 'Panorama' },
  { value: 'full', label: 'Full width' },
]
const fromFile = (name) => name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim()

function PhotoCard({ photo, index, count, busy, onMove, onSaved, onDelete }) {
  const toDraft = (p) => ({ title: p.title ?? '', caption: p.caption ?? '', alt: p.alt ?? '', category: p.category ?? '', layout: p.layout ?? 'third' })
  const [draft, setDraft] = useState(toDraft(photo))
  const [state, setState] = useState({ s: 'idle' })
  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(photo))
  const set = (k) => (e) => (setState({ s: 'idle' }), setDraft((d) => ({ ...d, [k]: e.target.value })))
  const save = async () => {
    if (!draft.alt.trim()) return setState({ s: 'error', m: 'A description (alt text) is required.' })
    setState({ s: 'saving' })
    try {
      const row = await updateGalleryPhoto(photo.id, {
        title: draft.title.trim() || null,
        caption: draft.caption.trim() || null,
        alt: draft.alt.trim(),
        category: draft.category.trim() || null,
        layout: draft.layout,
      })
      setState({ s: 'saved' })
      onSaved(row)
    } catch (err) {
      setState({ s: 'error', m: err.message })
    }
  }
  const toggle = async () => {
    setState({ s: 'saving' })
    try {
      onSaved(await updateGalleryPhoto(photo.id, { is_active: !photo.is_active }))
      setState({ s: 'idle' })
    } catch (err) {
      setState({ s: 'error', m: err.message })
    }
  }
  const locked = busy || state.s === 'saving'
  return (
    <li className={`overflow-hidden rounded-[3px] bg-paper ring-1 ring-charcoal/10 ${photo.is_active ? '' : 'opacity-75'}`} data-testid="gallery-tile" data-src={photo.src}>
      <div className="relative aspect-[4/3] bg-cream">
        <img src={photo.src} alt="" className="h-full w-full object-cover" />
        <span className="absolute top-2 left-2 rounded-full bg-charcoal/80 px-2 py-0.5 text-[0.68rem] font-semibold text-ivory">{index + 1}</span>
        {!photo.is_active && <span className="absolute top-2 right-2 rounded-full bg-paper/90 px-2 py-0.5 text-[0.68rem] font-semibold text-stone">Hidden</span>}
        {!photo.storage_path && <span className="absolute right-2 bottom-2 rounded-full bg-paper/90 px-2 py-0.5 text-[0.65rem] text-stone">Built-in</span>}
      </div>
      <div className="space-y-2 px-3 py-3">
        <input value={draft.title} onChange={set('title')} maxLength={120} disabled={locked} placeholder="Title" aria-label={`Title of photo ${index + 1}`} className={`${inputCls()} mt-0 h-9 text-xs`} data-testid="gallery-title" />
        <input value={draft.caption} onChange={set('caption')} maxLength={200} disabled={locked} placeholder="Caption (shown in the viewer)" aria-label={`Caption of photo ${index + 1}`} className={`${inputCls()} mt-0 h-9 text-xs`} data-testid="gallery-caption" />
        <input value={draft.alt} onChange={set('alt')} maxLength={200} disabled={locked} placeholder="Description for screen readers" aria-label={`Description of photo ${index + 1}`} className={`${inputCls()} mt-0 h-9 text-xs`} data-testid="gallery-alt" />
        <div className="grid grid-cols-2 gap-2">
          <input value={draft.category} onChange={set('category')} list="gallery-categories" maxLength={40} disabled={locked} placeholder="Category" aria-label={`Category of photo ${index + 1}`} className={`${inputCls()} mt-0 h-9 text-xs`} data-testid="gallery-category" />
          <select value={draft.layout} onChange={set('layout')} disabled={locked} aria-label={`Size of photo ${index + 1}`} className={`${inputCls()} mt-0 h-9 text-xs`}>
            {LAYOUTS.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </div>
        {state.s === 'error' && <p role="alert" className="text-xs text-danger">{state.m}</p>}
        {state.s === 'saved' && !dirty && <p className="text-xs text-forest">Saved.</p>}
        <div className="flex items-center justify-between gap-1 pt-1">
          <div className="flex gap-1">
            <button type="button" disabled={locked || index === 0} onClick={() => onMove(index, -1)} aria-label={`Move photo ${index + 1} earlier`} className="rounded-[3px] p-1.5 text-stone ring-1 ring-charcoal/10 hover:text-charcoal disabled:opacity-30">
              <ArrowLeft size={14} />
            </button>
            <button type="button" disabled={locked || index === count - 1} onClick={() => onMove(index, 1)} aria-label={`Move photo ${index + 1} later`} className="rounded-[3px] p-1.5 text-stone ring-1 ring-charcoal/10 hover:text-charcoal disabled:opacity-30">
              <ArrowRight size={14} />
            </button>
          </div>
          <div className="flex gap-1">
            <button type="button" onClick={toggle} disabled={locked} aria-label={`${photo.is_active ? 'Hide' : 'Show'} photo ${index + 1}`} title={photo.is_active ? 'Hide from the website' : 'Show on the website'} className="rounded-[3px] p-1.5 text-stone ring-1 ring-charcoal/10 hover:text-charcoal disabled:opacity-30">
              {photo.is_active ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
            <button type="button" onClick={() => onDelete(photo)} disabled={locked} aria-label={`Delete photo ${index + 1}`} className="rounded-[3px] p-1.5 text-stone ring-1 ring-charcoal/10 hover:text-danger disabled:opacity-30">
              <Trash2 size={14} />
            </button>
            <AdminButton variant="dark" icon={state.s === 'saving' ? LoaderCircle : Save} disabled={!dirty || locked} onClick={save} aria-label={`Save photo ${index + 1}`}>
              Save
            </AdminButton>
          </div>
        </div>
      </div>
    </li>
  )
}

export default function GalleryAdmin() {
  useAdminTitle('Gallery')
  const q = useAdminQuery(listGalleryAdmin, [])
  const [rows, setRows] = useState(null)
  const list = rows ?? q.data ?? []
  const [uploads, setUploads] = useState([]) // { key, name, progress, error }
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const input = useRef(null)
  const [drag, setDrag] = useState(false)
  const categories = [...new Set(list.map((p) => p.category).filter(Boolean))]

  const reload = () => (setRows(null), q.reload())
  const replace = (row) => setRows(list.map((p) => (p.id === row.id ? row : p)))

  const addFiles = async (files) => {
    const items = [...files]
    if (!items.length) return
    setNotice(null)
    let current = [...list]
    for (const file of items) {
      const key = `${Date.now()}-${file.name}`
      const problem = checkRoomImage(file)
      if (problem) {
        setUploads((u) => [...u, { key, name: file.name, progress: 0, error: problem }])
        continue
      }
      setUploads((u) => [...u, { key, name: file.name, progress: 0, error: null }])
      let uploaded = null
      try {
        uploaded = await uploadGalleryPhoto(file, (p) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, progress: p } : x)))).promise
        const label = fromFile(file.name) || 'Resort photo'
        const row = await addGalleryPhoto({
          src: uploaded.src,
          storage_path: uploaded.path,
          alt: label,
          title: label,
          layout: 'third',
          sort_order: current.reduce((m, p) => Math.max(m, p.sort_order ?? 0), 0) + 1,
          is_active: true,
        })
        current = [...current, row]
        setRows(current)
        setUploads((u) => u.filter((x) => x.key !== key))
        setNotice({ tone: 'success', text: `${file.name} added to the gallery. Check its title and description.` })
      } catch (err) {
        if (uploaded) await removeStorageFiles(GALLERY_BUCKET, [uploaded.path])
        setUploads((u) => u.map((x) => (x.key === key ? { ...x, error: err.message } : x)))
      }
    }
  }

  const move = async (i, dir) => {
    const next = [...list]
    const [p] = next.splice(i, 1)
    next.splice(i + dir, 0, p)
    setBusy(true)
    setNotice(null)
    try {
      await reorderGallery(next.map((x) => x.id))
      setRows(next.map((x, n) => ({ ...x, sort_order: n + 1 })))
      setNotice({ tone: 'success', text: 'Order saved.' })
    } catch (err) {
      setNotice({ tone: 'error', text: err.message })
      if (err.code === 'GALLERY_CHANGED') reload()
    }
    setBusy(false)
  }

  const remove = async () => {
    const p = deleting
    setBusy(true)
    try {
      const { fileLeft } = await deleteGalleryPhoto(p)
      setRows(list.filter((x) => x.id !== p.id))
      setNotice(fileLeft ? { tone: 'info', text: 'Photo removed. Its file couldn’t be deleted from storage; it isn’t shown anywhere.' } : { tone: 'success', text: 'Photo deleted.' })
    } catch (err) {
      setNotice({ tone: 'error', text: err.message })
    }
    setDeleting(null)
    setBusy(false)
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Website"
        title="Gallery"
        description="Photos on the Gallery page — the first five also appear on the home page. Hidden photos stay saved."
        actions={<RefreshButton onClick={reload} loading={q.loading} />}
      />
      <Card>
        <div className="space-y-5 px-5 py-5">
          <div
            onDragOver={(e) => (e.preventDefault(), setDrag(true))}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => (e.preventDefault(), setDrag(false), addFiles(e.dataTransfer.files))}
            className={`flex flex-col items-center gap-2 rounded-[4px] border border-dashed px-6 py-8 text-center ${drag ? 'border-gold bg-gold/10' : 'border-charcoal/20 bg-ivory'}`}
            data-testid="gallery-drop"
          >
            <ImagePlus aria-hidden size={24} strokeWidth={1.4} className="text-gold-deep" />
            <p className="text-sm text-charcoal">Drag photos here, or</p>
            <AdminButton variant="dark" onClick={() => input.current?.click()}>
              Upload photos
            </AdminButton>
            <p className="text-xs text-mist">JPEG, PNG or WebP · up to 5 MB each · new photos go to the end</p>
            <input
              ref={input}
              type="file"
              multiple
              accept={Object.keys(ROOM_IMAGE_TYPES).join(',')}
              className="sr-only"
              tabIndex={-1}
              aria-label="Choose photos"
              data-testid="gallery-input"
              onChange={(e) => (addFiles(e.target.files), (e.target.value = ''))}
            />
          </div>
          {uploads.length > 0 && (
            <ul className="space-y-2" data-testid="gallery-uploads">
              {uploads.map((u) => (
                <li key={u.key} className="flex items-center justify-between gap-3 rounded-[3px] bg-ivory px-3 py-2 text-xs ring-1 ring-charcoal/8">
                  <span className="truncate">{u.name}</span>
                  {u.error ? (
                    <span className="flex items-center gap-2 text-danger" role="alert" data-testid="gallery-upload-error">
                      {u.error}
                      <button type="button" className="underline" onClick={() => setUploads((x) => x.filter((y) => y.key !== u.key))}>
                        Dismiss
                      </button>
                    </span>
                  ) : (
                    <span className="flex items-center gap-2 text-stone">
                      <span className="h-1.5 w-24 overflow-hidden rounded-full bg-charcoal/10" role="progressbar" aria-valuenow={Math.round(u.progress * 100)} aria-valuemin={0} aria-valuemax={100}>
                        <span className="block h-full bg-forest" style={{ width: `${Math.round(u.progress * 100)}%` }} />
                      </span>
                      {Math.round(u.progress * 100)}%
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {notice && (
            <Notice tone={notice.tone} onDismiss={() => setNotice(null)}>
              <span data-testid="gallery-notice">{notice.text}</span>
            </Notice>
          )}
        </div>
        {q.error && !q.data ? (
          <ErrorState error={q.error} onRetry={reload} />
        ) : !q.data ? (
          <Spinner label="Loading the gallery…" className="py-14" />
        ) : list.length === 0 ? (
          <EmptyState icon={Images} title="No photos yet" message="Upload the first photos above." />
        ) : (
          <>
            <datalist id="gallery-categories">
              {categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            <ul className="grid gap-4 px-5 pb-5 sm:grid-cols-2 xl:grid-cols-3" data-testid="gallery-grid">
              {list.map((p, i) => (
                <PhotoCard key={p.id} photo={p} index={i} count={list.length} busy={busy} onMove={move} onSaved={replace} onDelete={setDeleting} />
              ))}
            </ul>
          </>
        )}
      </Card>
      <Dialog
        open={deleting != null}
        onClose={() => setDeleting(null)}
        busy={busy}
        title="Delete this photo?"
        description={deleting?.storage_path ? 'It is removed from the gallery and its file is deleted from storage. This can’t be undone. (To keep it but not show it, hide it instead.)' : 'This is one of the website’s built-in photos. It is removed from the gallery; the file stays with the website.'}
        footer={
          <>
            <AdminButton onClick={() => setDeleting(null)} disabled={busy}>
              Keep photo
            </AdminButton>
            <AdminButton variant="danger" icon={Trash2} onClick={remove} disabled={busy} data-autofocus data-testid="confirm-delete-gallery">
              Delete photo
            </AdminButton>
          </>
        }
      >
        {deleting && <img src={deleting.src} alt="" className="h-24 w-36 rounded-[2px] object-cover" />}
      </Dialog>
    </div>
  )
}
