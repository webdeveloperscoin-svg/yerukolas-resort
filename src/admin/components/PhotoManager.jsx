import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, CircleAlert, ImagePlus, LoaderCircle, RotateCcw, Star, Trash2, X } from 'lucide-react'
import { ROOM_IMAGE_TYPES, checkRoomImage } from '../api'
import { AdminButton, Card, Dialog, Notice } from './ui'

/* -----------------------------------------------------------------------------
   Photo manager shared by room types, physical rooms and the function hall:
   drag & drop / file picker, type & size checks, preview + progress per upload
   (Cancel, Retry), main photo, reorder, alt text, delete with confirmation.
   Where the photos are stored is up to the caller (`store`):
     images                [{ key, src, alt, builtIn? }] in order, first = main photo
     upload(file, onProgress) → { promise → uploaded, abort }
     add(uploaded, file)   records the uploaded file as the last photo
     discard(uploaded)     deletes an uploaded file whose record couldn't be saved
     reorder(images)       saves a new order
     setAlt(image, alt)    saves a description
     remove(image)         deletes a photo → { fileLeft }
----------------------------------------------------------------------------- */

const ACCEPT = Object.keys(ROOM_IMAGE_TYPES).join(',')

function useObjectUrl(file) {
  const [url, setUrl] = useState(null)
  useEffect(() => {
    if (!file) return undefined
    const u = URL.createObjectURL(file)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [file])
  return url
}

function UploadTile({ item, onRetry, onDismiss, onCancel }) {
  const preview = useObjectUrl(item.file)
  return (
    <li className="overflow-hidden rounded-[3px] bg-ivory ring-1 ring-charcoal/10" data-testid="upload-tile" data-state={item.state}>
      <div className="relative aspect-[4/3] bg-cream">
        {preview && <img src={preview} alt="" className={`h-full w-full object-cover ${item.state === 'error' ? 'opacity-40' : 'opacity-70'}`} />}
        {item.state !== 'error' && (
          <div className="absolute inset-x-3 bottom-3">
            <div className="h-1.5 overflow-hidden rounded-full bg-white/70" role="progressbar" aria-label={`Uploading ${item.file.name}`} aria-valuenow={Math.round(item.progress * 100)} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full bg-forest transition-[width]" style={{ width: `${Math.round(item.progress * 100)}%` }} />
            </div>
          </div>
        )}
      </div>
      <div className="space-y-2 px-3 py-2.5 text-xs">
        <p className="truncate text-charcoal" title={item.file.name}>
          {item.file.name}
        </p>
        {item.state === 'error' ? (
          <>
            <p role="alert" className="flex gap-1.5 text-danger" data-testid="upload-error">
              <CircleAlert aria-hidden size={13} className="mt-0.5 shrink-0" /> {item.error}
            </p>
            <div className="flex gap-2">
              {item.retryable && (
                <AdminButton icon={RotateCcw} onClick={onRetry}>
                  Retry
                </AdminButton>
              )}
              <AdminButton variant="ghost" icon={X} onClick={onDismiss}>
                Dismiss
              </AdminButton>
            </div>
          </>
        ) : (
          <div className="flex items-center justify-between gap-2 text-stone">
            <span className="flex items-center gap-1.5">
              <LoaderCircle aria-hidden size={13} className="animate-spin" />
              {item.state === 'waiting' ? 'Waiting…' : item.state === 'saving' ? 'Saving…' : `Uploading ${Math.round(item.progress * 100)}%`}
            </span>
            {item.state === 'uploading' && (
              <button type="button" onClick={onCancel} className="underline underline-offset-2 hover:text-charcoal">
                Cancel
              </button>
            )}
          </div>
        )}
      </div>
    </li>
  )
}

function ImageTile({ image, index, count, busy, onMove, onPrimary, onDelete, onAlt }) {
  const [alt, setAlt] = useState(image.alt ?? '')
  useEffect(() => setAlt(image.alt ?? ''), [image.alt])
  const commit = () => {
    const v = alt.replace(/\s+/g, ' ').trim()
    if (v !== (image.alt ?? '')) onAlt(v)
  }
  return (
    <li className="overflow-hidden rounded-[3px] bg-paper ring-1 ring-charcoal/10" data-testid="image-tile" data-src={image.src ?? ''} data-key={image.key}>
      <div className="relative aspect-[4/3] bg-cream">
        {image.src ? (
          <img src={image.src} alt={image.alt || ''} className="h-full w-full object-cover" />
        ) : (
          <span className="flex h-full items-center justify-center text-xs text-mist">Preview unavailable</span>
        )}
        {index === 0 && (
          <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-charcoal/85 px-2.5 py-1 text-[0.68rem] font-semibold text-gold-soft" data-testid="primary-badge">
            <Star aria-hidden size={11} fill="currentColor" /> Main photo
          </span>
        )}
        {image.builtIn && (
          <span className="absolute top-2 right-2 rounded-full bg-paper/90 px-2 py-0.5 text-[0.65rem] text-stone" title="One of the website’s built-in photos">
            Built-in
          </span>
        )}
      </div>
      <div className="space-y-2 px-3 py-2.5">
        <label className="sr-only" htmlFor={`alt-${index}`}>
          Description of photo {index + 1}
        </label>
        <input
          id={`alt-${index}`}
          value={alt}
          maxLength={160}
          disabled={busy}
          onChange={(e) => setAlt(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), e.currentTarget.blur())}
          placeholder="Describe the photo (for screen readers)"
          className="h-9 w-full rounded-[3px] bg-ivory px-2.5 text-xs text-charcoal ring-1 ring-charcoal/12 placeholder:text-mist focus:ring-gold focus:outline-none"
          data-testid="image-alt"
        />
        <div className="flex items-center justify-between gap-1">
          <div className="flex gap-1">
            <button
              type="button"
              disabled={busy || index === 0}
              onClick={() => onMove(index, -1)}
              aria-label={`Move photo ${index + 1} earlier`}
              className="rounded-[3px] p-1.5 text-stone ring-1 ring-charcoal/10 hover:text-charcoal disabled:opacity-30"
            >
              <ArrowLeft size={14} />
            </button>
            <button
              type="button"
              disabled={busy || index === count - 1}
              onClick={() => onMove(index, 1)}
              aria-label={`Move photo ${index + 1} later`}
              className="rounded-[3px] p-1.5 text-stone ring-1 ring-charcoal/10 hover:text-charcoal disabled:opacity-30"
            >
              <ArrowRight size={14} />
            </button>
          </div>
          <div className="flex gap-1">
            {index > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onPrimary(index)}
                aria-label={`Make photo ${index + 1} the main photo`}
                title="Make this the main photo"
                className="inline-flex items-center gap-1 rounded-[3px] px-2 py-1.5 text-[0.75rem] font-semibold text-stone ring-1 ring-charcoal/10 hover:text-charcoal disabled:opacity-30"
              >
                <Star aria-hidden size={13} /> Main
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => onDelete(index)}
              aria-label={`Delete photo ${index + 1}`}
              title="Delete photo"
              className="rounded-[3px] p-1.5 text-stone ring-1 ring-charcoal/10 hover:text-danger disabled:opacity-30"
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>
      </div>
    </li>
  )
}

const DEFAULT_TEXT = {
  empty: 'No photos yet.',
  deleteDescription: () => 'The photo is removed and its file is deleted from storage. This can’t be undone.',
  lastPhoto: null,
  fileLeft: 'Photo removed. Its file couldn’t be deleted from storage — it isn’t shown anywhere and can be deleted later in Supabase Storage.',
}

export default function PhotoManager({ title = 'Photos', store, text: textOverrides, loading = false }) {
  const text = { ...DEFAULT_TEXT, ...textOverrides }
  const [queue, setQueue] = useState([]) // { key, file, state: waiting|uploading|saving|error, progress, error, retryable }
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null) // { tone, text }
  const [confirm, setConfirm] = useState(null) // index to delete
  const [drag, setDrag] = useState(false)
  const input = useRef(null)
  const running = useRef(false)
  const aborts = useRef(new Map())
  const storeRef = useRef(store)
  storeRef.current = store
  const images = store.images

  const patch = (key, values) => setQueue((q) => q.map((i) => (i.key === key ? { ...i, ...values } : i)))

  // Upload queued files one at a time, so each new record starts from the latest list
  useEffect(() => {
    if (running.current) return
    const item = queue.find((i) => i.state === 'waiting')
    if (!item) return
    running.current = true
    ;(async () => {
      patch(item.key, { state: 'uploading', progress: 0, error: null })
      let uploaded = null
      try {
        const job = storeRef.current.upload(item.file, (p) => patch(item.key, { progress: p }))
        aborts.current.set(item.key, job.abort)
        uploaded = await job.promise
        aborts.current.delete(item.key)
        patch(item.key, { state: 'saving', progress: 1 })
        await storeRef.current.add(uploaded, item.file)
        setQueue((q) => q.filter((i) => i.key !== item.key))
        setNotice({ tone: 'success', text: `${item.file.name} uploaded. Add a short description below it.` })
      } catch (err) {
        aborts.current.delete(item.key)
        if (uploaded) await storeRef.current.discard(uploaded).catch(() => {}) // don't leave an unused file behind
        if (err.code === 'ABORTED') setQueue((q) => q.filter((i) => i.key !== item.key))
        else patch(item.key, { state: 'error', error: err.message, retryable: !['INVALID_IMAGE'].includes(err.code) })
      } finally {
        running.current = false
        setQueue((q) => [...q]) // pick up the next file
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue])

  const addFiles = (files) => {
    const list = [...files]
    if (!list.length) return
    setNotice(null)
    setQueue((q) => [
      ...q,
      ...list.map((file, n) => {
        const problem = checkRoomImage(file)
        return { key: `${Date.now()}-${n}-${file.name}`, file, progress: 0, state: problem ? 'error' : 'waiting', error: problem, retryable: false }
      }),
    ])
  }

  const act = async (fn, success) => {
    setBusy(true)
    setNotice(null)
    try {
      await fn()
      if (success) setNotice({ tone: 'success', text: success })
    } catch (err) {
      setNotice({ tone: 'error', text: err.message })
    }
    setBusy(false)
  }

  const move = (index, dir) => {
    const next = [...images]
    const [img] = next.splice(index, 1)
    next.splice(index + dir, 0, img)
    act(() => store.reorder(next), index + dir === 0 || index === 0 ? 'Main photo changed.' : 'Order saved.')
  }
  const primary = (index) => {
    const next = [...images]
    const [img] = next.splice(index, 1)
    act(() => store.reorder([img, ...next]), 'Main photo changed.')
  }
  const setAlt = (index, alt) => act(() => store.setAlt(images[index], alt), 'Description saved.')

  const remove = async () => {
    const img = images[confirm]
    setBusy(true)
    setNotice(null)
    try {
      const { fileLeft } = await store.remove(img)
      setNotice(fileLeft ? { tone: 'info', text: text.fileLeft } : { tone: 'success', text: 'Photo deleted.' })
    } catch (err) {
      setNotice({ tone: 'error', text: err.message })
    }
    setConfirm(null)
    setBusy(false)
  }

  const uploading = queue.some((i) => i.state !== 'error')
  const target = confirm != null ? images[confirm] : null

  return (
    <Card title={title} action={<span className="text-xs text-stone">{images.length} photo{images.length === 1 ? '' : 's'} · first is the main photo</span>}>
      <div className="space-y-5 px-5 py-5">
        <div
          onDragOver={(e) => {
            e.preventDefault()
            setDrag(true)
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDrag(false)
            addFiles(e.dataTransfer.files)
          }}
          className={`flex flex-col items-center gap-2 rounded-[4px] border border-dashed px-6 py-8 text-center transition-colors ${
            drag ? 'border-gold bg-gold/10' : 'border-charcoal/20 bg-ivory'
          }`}
          data-testid="drop-zone"
        >
          <ImagePlus aria-hidden size={24} strokeWidth={1.4} className="text-gold-deep" />
          <p className="text-sm text-charcoal">Drag photos here, or</p>
          <AdminButton variant="dark" onClick={() => input.current?.click()} disabled={busy || loading}>
            Choose photos
          </AdminButton>
          <p className="text-xs text-mist">JPEG, PNG or WebP · up to 5 MB each · landscape photos look best</p>
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            multiple
            className="sr-only"
            tabIndex={-1}
            aria-label="Choose photos to upload"
            data-testid="image-input"
            onChange={(e) => {
              addFiles(e.target.files)
              e.target.value = ''
            }}
          />
        </div>

        {notice && (
          <Notice tone={notice.tone} onDismiss={() => setNotice(null)}>
            <span data-testid="images-notice">{notice.text}</span>
          </Notice>
        )}

        {loading && images.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-stone">
            <LoaderCircle aria-hidden size={15} className="animate-spin" /> Loading photos…
          </p>
        ) : images.length === 0 && queue.length === 0 ? (
          <p className="rounded-[3px] bg-cream px-4 py-3 text-sm text-stone" data-testid="no-images">
            {text.empty}
          </p>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="image-grid">
            {images.map((img, i) => (
              <ImageTile
                key={img.key}
                image={img}
                index={i}
                count={images.length}
                busy={busy || uploading}
                onMove={move}
                onPrimary={primary}
                onDelete={setConfirm}
                onAlt={(alt) => setAlt(i, alt)}
              />
            ))}
            {queue.map((item) => (
              <UploadTile
                key={item.key}
                item={item}
                onRetry={() => patch(item.key, { state: 'waiting', progress: 0, error: null })}
                onDismiss={() => setQueue((q) => q.filter((i) => i.key !== item.key))}
                onCancel={() => aborts.current.get(item.key)?.()}
              />
            ))}
          </ul>
        )}
      </div>

      <Dialog
        open={confirm != null}
        onClose={() => setConfirm(null)}
        busy={busy}
        title="Delete this photo?"
        description={target ? text.deleteDescription(target) : ''}
        footer={
          <>
            <AdminButton onClick={() => setConfirm(null)} disabled={busy}>
              Keep photo
            </AdminButton>
            <AdminButton variant="danger" icon={busy ? LoaderCircle : Trash2} onClick={remove} disabled={busy} data-autofocus data-testid="confirm-delete-image">
              {busy ? 'Deleting…' : 'Delete photo'}
            </AdminButton>
          </>
        }
      >
        {target && (
          <div className="flex gap-4">
            {target.src ? <img src={target.src} alt="" className="h-20 w-28 shrink-0 rounded-[2px] object-cover" /> : <span className="h-20 w-28 shrink-0 rounded-[2px] bg-cream" />}
            <div className="text-sm text-stone">
              <p className="text-charcoal">{target.alt || 'No description'}</p>
              {confirm === 0 && images.length > 1 && <p className="mt-1 text-xs">The next photo becomes the main photo.</p>}
              {images.length === 1 && text.lastPhoto && <p className="mt-1 text-xs">{text.lastPhoto}</p>}
            </div>
          </div>
        )}
      </Dialog>
    </Card>
  )
}
