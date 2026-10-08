import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, CircleAlert, ImagePlus, Star, Trash2 } from 'lucide-react'
import { ROOM_IMAGE_TYPES, checkRoomImage } from '../api'
import { AdminButton } from './ui'

/* -----------------------------------------------------------------------------
   Photos chosen BEFORE a record exists (e.g. a new room type). Nothing is
   uploaded here: files are checked (type / size), previewed, ordered (first =
   main photo) and described; the form uploads them when it is saved and reports
   progress back through `progress` / `errors` (keyed by photo key).
     value     [{ key, file, alt }]
     onChange  (next) => void
----------------------------------------------------------------------------- */

const ACCEPT = Object.keys(ROOM_IMAGE_TYPES).join(',')
let seq = 0

function Preview({ file, alt }) {
  const [url, setUrl] = useState(null)
  useEffect(() => {
    const u = URL.createObjectURL(file)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [file])
  return url ? <img src={url} alt={alt || ''} className="h-full w-full object-cover" /> : null
}

export default function StagedPhotos({ value, onChange, disabled, progress = {}, errors = {}, title = 'Photos' }) {
  const [rejected, setRejected] = useState([])
  const [drag, setDrag] = useState(false)
  const input = useRef(null)

  const add = (files) => {
    const ok = []
    const bad = []
    for (const file of files) {
      const problem = checkRoomImage(file)
      if (problem) bad.push(problem)
      else ok.push({ key: `staged-${++seq}`, file, alt: '' })
    }
    setRejected(bad)
    if (ok.length) onChange([...value, ...ok].slice(0, 30))
  }
  const move = (i, dir) => {
    const next = [...value]
    const [p] = next.splice(i, 1)
    next.splice(i + dir, 0, p)
    onChange(next)
  }
  const primary = (i) => {
    const next = [...value]
    const [p] = next.splice(i, 1)
    onChange([p, ...next])
  }

  return (
    <div className="space-y-4" data-testid="staged-photos">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[0.8rem] font-semibold text-charcoal">{title}</p>
        <span className="text-xs text-stone">
          {value.length} photo{value.length === 1 ? '' : 's'} · first is the main photo · uploaded when you save
        </span>
      </div>
      <div
        onDragOver={(e) => {
          e.preventDefault()
          if (!disabled) setDrag(true)
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDrag(false)
          if (!disabled) add([...e.dataTransfer.files])
        }}
        className={`flex flex-col items-center gap-2 rounded-[4px] border border-dashed px-6 py-6 text-center transition-colors ${
          drag ? 'border-gold bg-gold/10' : 'border-charcoal/20 bg-paper'
        }`}
        data-testid="staged-drop-zone"
      >
        <ImagePlus aria-hidden size={22} strokeWidth={1.4} className="text-gold-deep" />
        <p className="text-sm text-charcoal">Drag photos here, or</p>
        <AdminButton onClick={() => input.current?.click()} disabled={disabled}>
          Choose photos
        </AdminButton>
        <p className="text-xs text-mist">JPEG, PNG or WebP · up to 5 MB each</p>
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-label="Choose photos for the new room type"
          data-testid="staged-input"
          onChange={(e) => {
            add([...e.target.files])
            e.target.value = ''
          }}
        />
      </div>

      {rejected.length > 0 && (
        <ul role="alert" className="space-y-1 rounded-[3px] bg-danger/8 px-3 py-2 text-xs text-danger" data-testid="staged-rejected">
          {rejected.map((r) => (
            <li key={r} className="flex gap-1.5">
              <CircleAlert aria-hidden size={13} className="mt-0.5 shrink-0" /> {r}
            </li>
          ))}
        </ul>
      )}

      {value.length > 0 && (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="staged-grid">
          {value.map((p, i) => {
            const pct = progress[p.key]
            const err = errors[p.key]
            return (
              <li key={p.key} className="overflow-hidden rounded-[3px] bg-paper ring-1 ring-charcoal/10" data-testid="staged-tile" data-name={p.file.name}>
                <div className="relative aspect-[4/3] bg-cream">
                  <Preview file={p.file} alt={p.alt} />
                  {i === 0 && (
                    <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-charcoal/85 px-2.5 py-1 text-[0.68rem] font-semibold text-gold-soft" data-testid="staged-primary">
                      <Star aria-hidden size={11} fill="currentColor" /> Main photo
                    </span>
                  )}
                  {pct != null && !err && (
                    <div className="absolute inset-x-3 bottom-3 h-1.5 overflow-hidden rounded-full bg-white/70" role="progressbar" aria-label={`Uploading ${p.file.name}`} aria-valuenow={Math.round(pct * 100)} aria-valuemin={0} aria-valuemax={100}>
                      <div className="h-full bg-forest transition-[width]" style={{ width: `${Math.round(pct * 100)}%` }} />
                    </div>
                  )}
                </div>
                <div className="space-y-2 px-3 py-2.5">
                  <p className="truncate text-xs text-stone" title={p.file.name}>
                    {p.file.name}
                  </p>
                  <label className="sr-only" htmlFor={`staged-alt-${p.key}`}>
                    Description of {p.file.name}
                  </label>
                  <input
                    id={`staged-alt-${p.key}`}
                    value={p.alt}
                    maxLength={160}
                    disabled={disabled}
                    onChange={(e) => onChange(value.map((x) => (x.key === p.key ? { ...x, alt: e.target.value } : x)))}
                    placeholder="Describe the photo (alt text)"
                    className="h-9 w-full rounded-[3px] bg-ivory px-2.5 text-xs text-charcoal ring-1 ring-charcoal/12 placeholder:text-mist focus:ring-gold focus:outline-none"
                    data-testid="staged-alt"
                  />
                  {err && (
                    <p role="alert" className="flex gap-1.5 text-xs text-danger" data-testid="staged-error">
                      <CircleAlert aria-hidden size={13} className="mt-0.5 shrink-0" /> {err}
                    </p>
                  )}
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex gap-1">
                      <button type="button" disabled={disabled || i === 0} onClick={() => move(i, -1)} aria-label={`Move ${p.file.name} earlier`} className="rounded-[3px] p-1.5 text-stone ring-1 ring-charcoal/10 hover:text-charcoal disabled:opacity-30">
                        <ArrowLeft size={14} />
                      </button>
                      <button type="button" disabled={disabled || i === value.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${p.file.name} later`} className="rounded-[3px] p-1.5 text-stone ring-1 ring-charcoal/10 hover:text-charcoal disabled:opacity-30">
                        <ArrowRight size={14} />
                      </button>
                    </div>
                    <div className="flex gap-1">
                      {i > 0 && (
                        <button type="button" disabled={disabled} onClick={() => primary(i)} aria-label={`Make ${p.file.name} the main photo`} className="inline-flex items-center gap-1 rounded-[3px] px-2 py-1.5 text-[0.75rem] font-semibold text-stone ring-1 ring-charcoal/10 hover:text-charcoal disabled:opacity-30">
                          <Star aria-hidden size={13} /> Main
                        </button>
                      )}
                      <button type="button" disabled={disabled} onClick={() => onChange(value.filter((x) => x.key !== p.key))} aria-label={`Remove ${p.file.name}`} className="rounded-[3px] p-1.5 text-stone ring-1 ring-charcoal/10 hover:text-danger disabled:opacity-30">
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
