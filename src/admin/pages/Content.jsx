import { useMemo, useRef, useState } from 'react'
import { CircleCheck, ExternalLink, ImagePlus, LoaderCircle, RotateCcw, Save } from 'lucide-react'
import { checkRoomImage, getSettings, listSiteSections, removeStorageFiles, ROOM_IMAGE_TYPES, SITE_BUCKET, updateSettings, updateSiteSection, uploadSiteImage } from '../api'
import { useAdminQuery, useAdminTitle } from '../useAdminQuery'
import { AdminButton, Card, ErrorState, PageHeader, RefreshButton, Spinner } from '../components/ui'
import { Field, SwitchRow, inputCls, textareaCls } from '../components/forms'

/* -----------------------------------------------------------------------------
   /admin/content — the public website's copy (site_sections, 0010) and the
   contact details (settings). Each card saves on its own; the website reads
   the same rows, so the new text appears on the next page load.
   Hero / about images go to the public Storage bucket "site-images".
----------------------------------------------------------------------------- */

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const OVERLAYS = [
  { value: 'soft', label: 'Soft' },
  { value: 'medium', label: 'Medium (default)' },
  { value: 'strong', label: 'Strong' },
]

/** Image chooser: preview, upload with progress, alt text. Value: { image_src, image_path, image_alt }. */
function ImageField({ id, folder, value, onChange, disabled }) {
  const input = useRef(null)
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState(null)
  const choose = async (file) => {
    if (!file) return
    const problem = checkRoomImage(file)
    if (problem) return setError(problem)
    setError(null)
    setProgress(0)
    try {
      const { path, src } = await uploadSiteImage(folder, file, setProgress).promise
      onChange({ ...value, image_src: src, image_path: path })
    } catch (err) {
      setError(err.message)
    }
    setProgress(null)
  }
  return (
    <div className="sm:col-span-2">
      <p className="text-[0.8rem] font-semibold text-charcoal">Image</p>
      <div className="mt-2 flex flex-col gap-4 sm:flex-row">
        <div className="relative aspect-[16/10] w-full shrink-0 overflow-hidden rounded-[3px] bg-cream ring-1 ring-charcoal/10 sm:w-64">
          {value.image_src && <img src={value.image_src} alt="" className="h-full w-full object-cover" data-testid={`${id}-preview`} />}
          {progress != null && (
            <div className="absolute inset-x-3 bottom-3 h-1.5 overflow-hidden rounded-full bg-white/70" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full bg-forest" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-3">
          <AdminButton icon={progress != null ? LoaderCircle : ImagePlus} disabled={disabled || progress != null} onClick={() => input.current?.click()}>
            {progress != null ? `Uploading ${Math.round(progress * 100)}%` : value.image_src ? 'Replace image' : 'Upload image'}
          </AdminButton>
          <input
            ref={input}
            type="file"
            accept={Object.keys(ROOM_IMAGE_TYPES).join(',')}
            className="sr-only"
            tabIndex={-1}
            aria-label="Choose an image"
            data-testid={`${id}-input`}
            onChange={(e) => {
              choose(e.target.files?.[0])
              e.target.value = ''
            }}
          />
          <p className="text-xs text-mist">JPEG, PNG or WebP, up to 5 MB. Wide landscape photos work best.</p>
          {error && (
            <p role="alert" className="text-xs text-danger" data-testid={`${id}-error`}>
              {error}
            </p>
          )}
          <label htmlFor={`${id}-alt`} className="block text-[0.8rem] font-semibold text-charcoal">
            Image description (alt text)
          </label>
          <input id={`${id}-alt`} value={value.image_alt ?? ''} maxLength={200} disabled={disabled} onChange={(e) => onChange({ ...value, image_alt: e.target.value })} className={inputCls()} />
        </div>
      </div>
    </div>
  )
}

/** Field list → inputs. type: text | textarea | switch | select | image */
function Fields({ prefix, fields, draft, set, errors, busy }) {
  return fields.map((f) => {
    const id = `${prefix}-${f.key}`
    if (f.type === 'image') {
      return (
        <ImageField
          key={id}
          id={id}
          folder={f.folder}
          disabled={busy}
          value={{ image_src: draft.image_src, image_path: draft.image_path, image_alt: draft.image_alt }}
          onChange={(v) => set('__image')(v)}
        />
      )
    }
    if (f.type === 'switch') {
      return <SwitchRow key={id} id={id} label={f.label} hint={f.hint} checked={f.defaultOn ? draft[f.key] !== false : Boolean(draft[f.key])} onChange={set(f.key)} disabled={busy} className="sm:col-span-2" />
    }
    return (
      <Field key={id} id={id} label={f.label} optional={f.optional} hint={f.hint} error={errors[f.key]} className={f.wide || f.type === 'textarea' ? 'sm:col-span-2' : ''}>
        {(p) =>
          f.type === 'textarea' ? (
            <textarea {...p} rows={f.rows ?? 4} maxLength={f.max ?? 4000} value={draft[f.key] ?? ''} disabled={busy} onChange={(e) => set(f.key)(e.target.value)} className={textareaCls(errors[f.key])} />
          ) : f.type === 'select' ? (
            <select {...p} value={draft[f.key] ?? f.options[0].value} disabled={busy} onChange={(e) => set(f.key)(e.target.value)} className={inputCls()}>
              {f.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          ) : (
            <input {...p} value={draft[f.key] ?? ''} maxLength={f.max ?? 300} disabled={busy} placeholder={f.placeholder} onChange={(e) => set(f.key)(e.target.value)} className={inputCls(errors[f.key])} />
          )
        }
      </Field>
    )
  })
}

function SaveBar({ status, dirty, busy, onCancel, testid }) {
  return (
    <div className="flex flex-col-reverse gap-3 border-t border-charcoal/8 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-h-[1.25rem] text-sm" aria-live="polite" data-testid={`status-${testid}`}>
        {status.state === 'saved' && (
          <span className="flex items-center gap-1.5 text-forest">
            <CircleCheck aria-hidden size={15} /> Saved. The website shows it on the next page load.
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
        <AdminButton icon={RotateCcw} disabled={!dirty || busy} onClick={onCancel}>
          Cancel
        </AdminButton>
        <AdminButton type="submit" variant="dark" icon={busy ? LoaderCircle : Save} disabled={!dirty || busy} data-testid={`save-${testid}`}>
          {busy ? 'Saving…' : 'Save'}
        </AdminButton>
      </div>
    </div>
  )
}

/** One site_sections row: visibility + its content fields. */
function SectionCard({ title, description, sectionKey, row, fields, validate, visibilityLabel = 'Show on the website', preview }) {
  const [saved, setSaved] = useState(row)
  const base = useMemo(() => ({ ...saved.content, is_active: saved.is_active }), [saved])
  const [draft, setDraft] = useState(base)
  const [errors, setErrors] = useState({})
  const [status, setStatus] = useState({ state: 'idle' })
  const dirty = !same(draft, base)
  const busy = status.state === 'saving'
  const set = (key) => (v) => {
    setStatus({ state: 'idle' })
    if (key === '__image') return setDraft((d) => ({ ...d, ...v }))
    setErrors((e) => ({ ...e, [key]: undefined }))
    setDraft((d) => ({ ...d, [key]: v }))
  }
  const cancel = async () => {
    if (draft.image_path && draft.image_path !== base.image_path) await removeStorageFiles(SITE_BUCKET, [draft.image_path]) // drop an unsaved upload
    setDraft(base)
    setErrors({})
    setStatus({ state: 'idle' })
  }
  const save = async (e) => {
    e.preventDefault()
    const errs = validate ? validate(draft) : {}
    setErrors(errs)
    if (Object.keys(errs).length) return setStatus({ state: 'error', message: 'Please fix the highlighted fields.' })
    setStatus({ state: 'saving' })
    const { is_active, ...content } = draft
    const clean = Object.fromEntries(Object.entries(content).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]))
    try {
      const row2 = await updateSiteSection(sectionKey, { is_active, content: { ...saved.content, ...clean } }, saved.updated_at)
      if (saved.content.image_path && saved.content.image_path !== row2.content.image_path) await removeStorageFiles(SITE_BUCKET, [saved.content.image_path])
      setSaved(row2)
      setDraft({ ...row2.content, is_active: row2.is_active })
      setStatus({ state: 'saved' })
    } catch (err) {
      setStatus({ state: 'error', message: err.message })
    }
  }
  return (
    <form onSubmit={save} noValidate data-testid={`section-${sectionKey}`}>
      <Card
        title={title}
        action={
          <div className="flex items-center gap-2">
            {dirty && <span className="rounded-full bg-gold/15 px-2.5 py-1 text-[0.7rem] font-semibold text-gold-deep">Unsaved changes</span>}
            {!saved.is_active && <span className="rounded-full bg-charcoal/8 px-2.5 py-1 text-[0.7rem] font-semibold text-stone">Hidden</span>}
            {preview && (
              <AdminButton href={preview} target="_blank" rel="noreferrer" icon={ExternalLink} variant="ghost">
                Preview
              </AdminButton>
            )}
          </div>
        }
      >
        {description && <p className="px-5 pt-4 text-sm text-stone">{description}</p>}
        <div className="grid gap-5 px-5 py-5 sm:grid-cols-2">
          <SwitchRow id={`${sectionKey}-active`} label={visibilityLabel} hint="Off hides it without deleting the text." checked={draft.is_active} onChange={set('is_active')} disabled={busy} className="sm:col-span-2" />
          <Fields prefix={sectionKey} fields={fields} draft={draft} set={set} errors={errors} busy={busy} />
        </div>
        <SaveBar status={status} dirty={dirty} busy={busy} onCancel={cancel} testid={sectionKey} />
      </Card>
    </form>
  )
}

const required = (key, label) => (d) => (String(d[key] ?? '').trim() ? {} : { [key]: `${label} is required.` })
const linkCheck = (key) => (d) => (!d[key] || /^\/[a-z0-9/_-]*$/i.test(d[key].trim()) || /^https:\/\//.test(d[key].trim()) ? {} : { [key]: 'Use a page of this site (e.g. /about) or a full https:// link.' })
const all = (...checks) => (d) => Object.assign({}, ...checks.map((c) => c(d)))

/** Contact: settings fields (phone, WhatsApp …) + the contact page texts. */
function ContactCard({ settings, row }) {
  const toDraft = (s, r) => ({
    phone: s.phone ?? '',
    whatsapp_number: s.whatsapp_number ?? '',
    email: s.email ?? '',
    address: s.address ?? '',
    map_url: s.map_url ?? '',
    map_embed_url: s.map_embed_url ?? '',
    intro: r.content.intro ?? '',
    location_note: r.content.location_note ?? '',
  })
  const [saved, setSaved] = useState({ s: settings, r: row })
  const base = useMemo(() => toDraft(saved.s, saved.r), [saved])
  const [draft, setDraft] = useState(base)
  const [errors, setErrors] = useState({})
  const [status, setStatus] = useState({ state: 'idle' })
  const dirty = !same(draft, base)
  const busy = status.state === 'saving'
  const set = (key) => (v) => (setStatus({ state: 'idle' }), setErrors((e) => ({ ...e, [key]: undefined })), setDraft((d) => ({ ...d, [key]: v })))
  const validate = (d) => {
    const e = {}
    const digits = d.phone.replace(/\D/g, '')
    if (d.phone.trim() && (digits.length < 10 || digits.length > 13)) e.phone = 'Enter a phone number with 10–13 digits.'
    const wa = d.whatsapp_number.replace(/\D/g, '')
    if (d.whatsapp_number.trim() && (wa.length < 10 || wa.length > 13)) e.whatsapp_number = 'Enter the WhatsApp number with country code, e.g. 91 63715 35835.'
    if (d.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim())) e.email = 'Enter a valid email address.'
    if (d.map_url.trim() && !/^https:\/\//.test(d.map_url.trim())) e.map_url = 'Paste the full https:// link from Google Maps.'
    if (d.map_embed_url.trim() && !/^https:\/\/(www\.)?google\.[a-z.]+\/maps\/embed/.test(d.map_embed_url.trim())) e.map_embed_url = 'Paste the “src” link from Google Maps → Share → Embed a map.'
    return e
  }
  const save = async (ev) => {
    ev.preventDefault()
    const errs = validate(draft)
    setErrors(errs)
    if (Object.keys(errs).length) return setStatus({ state: 'error', message: 'Please fix the highlighted fields.' })
    setStatus({ state: 'saving' })
    try {
      let s = saved.s
      const sv = {
        phone: draft.phone.trim() || null,
        whatsapp_number: draft.whatsapp_number.replace(/\D/g, '').replace(/^0+/, '').replace(/^(\d{10})$/, '91$1') || null,
        email: draft.email.trim() || null,
        address: draft.address.trim() || null,
        map_url: draft.map_url.trim() || null,
        map_embed_url: draft.map_embed_url.trim() || null,
      }
      const changed = Object.fromEntries(Object.entries(sv).filter(([k, v]) => (saved.s[k] ?? null) !== v))
      if (Object.keys(changed).length) s = await updateSettings(changed, saved.s.updated_at)
      let r = saved.r
      if (draft.intro !== base.intro || draft.location_note !== base.location_note) {
        r = await updateSiteSection('contact', { content: { ...saved.r.content, intro: draft.intro.trim(), location_note: draft.location_note.trim() } }, saved.r.updated_at)
      }
      setSaved({ s, r })
      setDraft(toDraft(s, r))
      setStatus({ state: 'saved' })
    } catch (err) {
      setStatus({ state: 'error', message: err.message })
    }
  }
  const fields = [
    { key: 'phone', label: 'Phone', placeholder: '+91 63715 35835' },
    { key: 'whatsapp_number', label: 'WhatsApp number', hint: 'With country code; stored as digits.' },
    { key: 'email', label: 'Email', optional: true },
    { key: 'address', label: 'Address', type: 'textarea', rows: 2, max: 300, hint: 'Commas or line breaks separate the lines.' },
    { key: 'map_url', label: 'Google Maps link', optional: true, wide: true, hint: 'Opens when guests tap “Get directions”.', max: 600 },
    { key: 'map_embed_url', label: 'Google Maps embed link', optional: true, wide: true, hint: 'Shows a live map on the Contact page.', max: 1200 },
    { key: 'intro', label: 'Contact page introduction', type: 'textarea', rows: 2, max: 400 },
    { key: 'location_note', label: 'Directions note', type: 'textarea', rows: 2, max: 400 },
  ]
  return (
    <form onSubmit={save} noValidate data-testid="section-contact">
      <Card title="Contact" action={dirty && <span className="rounded-full bg-gold/15 px-2.5 py-1 text-[0.7rem] font-semibold text-gold-deep">Unsaved changes</span>}>
        <p className="px-5 pt-4 text-sm text-stone">Used everywhere on the website — header, footer, contact page, booking pages and WhatsApp buttons. Same values as Settings → Resort information.</p>
        <div className="grid gap-5 px-5 py-5 sm:grid-cols-2">
          <Fields prefix="contact" fields={fields} draft={draft} set={set} errors={errors} busy={busy} />
        </div>
        <SaveBar status={status} dirty={dirty} busy={busy} onCancel={() => (setDraft(base), setErrors({}), setStatus({ state: 'idle' }))} testid="contact" />
      </Card>
    </form>
  )
}

const NAV = [
  ['hero', 'Hero'],
  ['about', 'About'],
  ['home', 'Home sections'],
  ['contact', 'Contact'],
  ['footer', 'Footer'],
]

export default function Content() {
  useAdminTitle('Website content')
  const sections = useAdminQuery(listSiteSections, [])
  const settings = useAdminQuery(getSettings, [])
  const reload = () => (sections.reload(), settings.reload())
  const err = sections.error || settings.error
  const S = sections.data
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Website"
        title="Content"
        description="The words and pictures on the public website. Each card saves on its own; switched-off sections keep their text."
        actions={
          <>
            <AdminButton href="/" target="_blank" rel="noreferrer" icon={ExternalLink}>
              View website
            </AdminButton>
            <RefreshButton onClick={reload} loading={sections.loading} />
          </>
        }
      />
      {err && !S ? (
        <Card>
          <ErrorState error={err} onRetry={reload} />
        </Card>
      ) : !S || !settings.data ? (
        <Spinner label="Loading content…" className="py-20" />
      ) : (
        <div className="grid gap-8 lg:grid-cols-[12rem_minmax(0,1fr)]">
          <nav aria-label="Content sections" className="hidden lg:block">
            <ul className="sticky top-6 space-y-1 text-sm">
              {NAV.map(([id, label]) => (
                <li key={id}>
                  <a href={`#content-${id}`} onClick={(e) => (e.preventDefault(), document.getElementById(`content-${id}`)?.scrollIntoView({ behavior: 'smooth' }))} className="block rounded-[3px] px-3 py-2 text-stone hover:bg-charcoal/5 hover:text-charcoal">
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <div className="space-y-8" key={`${S.hero?.updated_at}:${settings.data.updated_at}`}>
            <div id="content-hero" className="scroll-mt-6">
              <SectionCard
                title="Hero"
                description="The large photo and title at the top of the home page."
                sectionKey="hero"
                row={S.hero}
                preview="/"
                visibilityLabel="Show the hero text and buttons"
                validate={required('heading', 'The main heading')}
                fields={[
                  { key: 'eyebrow', label: 'Eyebrow (small line above)', optional: true },
                  { key: 'heading', label: 'Main heading' },
                  { key: 'heading_accent', label: 'Line under the heading', optional: true, hint: 'e.g. RESORT' },
                  { key: 'overlay', label: 'Overlay strength', type: 'select', options: OVERLAYS, hint: 'Darkens the photo so the text stays readable.' },
                  { key: 'subtitle', label: 'Subtitle', type: 'textarea', rows: 2, max: 300 },
                  { key: 'primary_button_text', label: 'Primary button text', optional: true, hint: 'Opens the booking page.' },
                  { key: 'secondary_button_text', label: 'Secondary button text', optional: true, hint: 'Opens the rooms page.' },
                  { key: 'image', type: 'image', folder: 'hero' },
                ]}
              />
            </div>
            <div id="content-about" className="scroll-mt-6">
              <SectionCard
                title="About"
                description="The introduction on the home page (short description) and the story on the About page (full description)."
                sectionKey="about"
                row={S.about}
                preview="/about"
                validate={all(required('title', 'The title'), linkCheck('button_link'))}
                fields={[
                  { key: 'title', label: 'Section title', wide: true },
                  { key: 'short_description', label: 'Short description (home page)', type: 'textarea', rows: 4, hint: 'Leave a blank line between paragraphs.' },
                  { key: 'full_description', label: 'Full description (About page)', type: 'textarea', rows: 7, hint: 'Leave a blank line between paragraphs. The first paragraph is shown larger.' },
                  { key: 'button_text', label: 'Button text', optional: true },
                  { key: 'button_link', label: 'Button link', optional: true, placeholder: '/about' },
                  { key: 'is_placeholder', label: 'Placeholder text', type: 'switch', hint: 'On shows a “placeholder” label until the owner’s own words are in.' },
                  { key: 'image', type: 'image', folder: 'about' },
                ]}
              />
            </div>
            <div id="content-home" className="scroll-mt-6 space-y-8">
              <SectionCard title="Home — Rooms" sectionKey="home_rooms" row={S.home_rooms} preview="/" validate={required('title', 'The title')} fields={[{ key: 'title', label: 'Section title', wide: true }, { key: 'intro', label: 'Introduction', type: 'textarea', rows: 2, max: 400 }]} />
              <SectionCard title="Home — Amenities" sectionKey="home_amenities" row={S.home_amenities} preview="/" validate={required('title', 'The title')} fields={[{ key: 'title', label: 'Section title', wide: true }, { key: 'intro', label: 'Introduction', type: 'textarea', rows: 2, max: 400 }]} />
              <SectionCard title="Home — Gallery" sectionKey="home_gallery" row={S.home_gallery} preview="/" validate={required('title', 'The title')} fields={[{ key: 'title', label: 'Section title', wide: true }]} />
              {S.home_physical_rooms && (
                <SectionCard
                  title="Home — Our rooms"
                  description="The strip of the resort’s physical rooms (Room 1–7) with their own photos. The small line above shows the number of rooms."
                  sectionKey="home_physical_rooms"
                  row={S.home_physical_rooms}
                  preview="/"
                  validate={required('title', 'The title')}
                  fields={[{ key: 'title', label: 'Section title', wide: true }, { key: 'intro', label: 'Introduction', type: 'textarea', rows: 2, max: 400 }]}
                />
              )}
              <SectionCard
                title="Call to action"
                description="The closing “book now” band at the bottom of most pages."
                sectionKey="home_cta"
                row={S.home_cta}
                preview="/"
                validate={required('title', 'The title')}
                fields={[
                  { key: 'title', label: 'Title', wide: true },
                  { key: 'description', label: 'Description', type: 'textarea', rows: 2, max: 400 },
                  { key: 'button_text', label: 'Button text', hint: 'Opens the booking page.' },
                ]}
              />
            </div>
            <div id="content-contact" className="scroll-mt-6">
              <ContactCard settings={settings.data} row={S.contact} />
            </div>
            <div id="content-footer" className="scroll-mt-6">
              <SectionCard
                title="Footer"
                sectionKey="footer"
                row={S.footer}
                visibilityLabel="Show the footer text"
                fields={[
                  { key: 'description', label: 'Footer description', type: 'textarea', rows: 2, max: 400 },
                  { key: 'copyright', label: 'Copyright line', hint: '{year} becomes the current year.', wide: true },
                  { key: 'tagline', label: 'Small line on the right', optional: true, wide: true },
                  { key: 'show_contact', label: 'Show contact details in the footer', type: 'switch', defaultOn: true },
                ]}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
