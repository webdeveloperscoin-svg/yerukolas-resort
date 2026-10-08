import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { CircleCheck, Info, LoaderCircle, RotateCcw, Save, TriangleAlert } from 'lucide-react'
import { countRooms, getLastInvoiceNumber, getSettings, updateSettings } from '../api'
import { useAdminQuery, useAdminTitle } from '../useAdminQuery'
import { AdminButton, Card, EmptyState, ErrorState, PageHeader, RefreshButton, Spinner } from '../components/ui'
import { clockTime, dateTime, RESORT_TIME_ZONE } from '../format'
import { Switch, inputCls } from '../components/forms'

/* -----------------------------------------------------------------------------
   /admin/settings — the single `settings` row, edited section by section.
   Every section saves only its own fields; the database's CHECK constraints and
   the existing “Admin can update settings” policy remain the final word.
   Nothing here invents values: empty stays empty (null).
----------------------------------------------------------------------------- */

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/

/** Indian financial year (April–March) for today in resort time, e.g. '2026-27'. */
function currentFinancialYear() {
  const [y, m] = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', timeZone: RESORT_TIME_ZONE })
    .format(new Date())
    .split('-')
    .map(Number)
  const start = m >= 4 ? y : y - 1
  return `${start}-${String(start + 1).slice(2)}`
}

// Field types: how a database value becomes form text and back
const TYPES = {
  text: { toDraft: (v) => v ?? '', toDb: (v) => v.trim() || null },
  digits: { toDraft: (v) => v ?? '', toDb: (v) => v.replace(/\D/g, '') || null },
  upper: { toDraft: (v) => v ?? '', toDb: (v) => v.trim().toUpperCase() || null },
  time: { toDraft: (v) => (v ? v.slice(0, 5) : ''), toDb: (v) => v || null },
  percent: { toDraft: (v) => (v == null ? '' : String(Number(v))), toDb: (v) => (v.trim() === '' ? null : Number(v)) },
  int: { toDraft: (v) => (v == null ? '' : String(v)), toDb: (v) => (v.trim() === '' ? null : Number(v)) },
  switch: { toDraft: (v) => Boolean(v), toDb: (v) => Boolean(v) },
}

const required = (label) => (v) => (String(v).trim() === '' ? `${label} is required.` : null)
const intBetween = (label, min, max) => (v) => {
  if (String(v).trim() === '') return `${label} is required.`
  if (!/^\d+$/.test(String(v).trim())) return `${label} must be a whole number.`
  const n = Number(v)
  return n < min || n > max ? `${label} must be between ${min} and ${max}.` : null
}
const percentOrEmpty = (label) => (v) => {
  const s = String(v).trim()
  if (s === '') return null
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return `${label}: enter a percentage such as 12 or 12.5 (up to 2 decimals).`
  return Number(s) > 100 ? `${label} can’t be more than 100%.` : null
}

// -----------------------------------------------------------------------------
// Sections
// -----------------------------------------------------------------------------
const SECTIONS = [
  {
    id: 'resort',
    title: 'Resort information',
    description: 'The resort’s name and contact details, printed on new invoices.',
    fields: [
      { key: 'resort_name', label: 'Resort name', type: 'text', validate: required('Resort name'), maxLength: 120 },
      {
        key: 'phone',
        label: 'Phone',
        type: 'text',
        placeholder: '+91 98765 43210',
        validate: (v) => (v.trim() && !/^\+?[\d\s()-]{8,20}$/.test(v.trim()) ? 'Enter a phone number, e.g. +91 63715 35835.' : null),
      },
      {
        key: 'whatsapp_number',
        label: 'WhatsApp number',
        type: 'digits',
        hint: 'Digits with the country code, no spaces — e.g. 916371535835.',
        validate: (v) => {
          const d = v.replace(/\D/g, '')
          return v.trim() && !/^\d{11,15}$/.test(d) ? 'Enter the number with country code, e.g. 916371535835.' : null
        },
      },
      {
        key: 'email',
        label: 'Email',
        type: 'text',
        optional: true,
        validate: (v) => (v.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) ? 'Enter a valid email address, or leave it empty.' : null),
      },
      { key: 'address', label: 'Address', type: 'text', wide: true, maxLength: 300, validate: (v) => (v.length > 300 ? 'Keep the address under 300 characters.' : null) },
      {
        key: 'map_url',
        label: 'Google Maps link',
        type: 'text',
        wide: true,
        optional: true,
        placeholder: 'https://maps.app.goo.gl/…',
        validate: (v) => {
          if (!v.trim()) return null
          try {
            return new URL(v.trim()).protocol === 'https:' ? null : 'The link must start with https://'
          } catch {
            return 'Paste the full link, starting with https://'
          }
        },
      },
    ],
  },
  {
    id: 'stay',
    title: 'Stay & booking',
    description: 'Standard times for arrival and departure.',
    fields: [
      { key: 'check_in_time', label: 'Default check-in time', type: 'time', optional: true },
      { key: 'check_out_time', label: 'Default check-out time', type: 'time', optional: true },
    ],
    note: () => (
      <>
        Used for the <strong className="font-semibold">early check-in</strong> and <strong className="font-semibold">late check-out</strong>{' '}
        notices at the front desk and for the stay period printed on new invoices. Guests’ booked dates never change, and
        check-in is still only possible from the planned arrival date. Times are in the resort’s time zone ({RESORT_TIME_ZONE}).
      </>
    ),
  },
  {
    id: 'gst',
    title: 'GST & tax',
    description: 'How GST is added to bills and shown on invoices.',
    emphasis: true,
    fields: [
      { key: 'gst_enabled', label: 'GST enabled', type: 'switch', wide: true, hint: 'When off, no GST is added to bills.' },
      {
        key: 'room_gst_rate',
        label: 'Room GST rate (%)',
        type: 'percent',
        optional: true,
        placeholder: 'Not set',
        hint: 'The rate your accountant confirms for room stays.',
        validate: percentOrEmpty('Room GST rate'),
      },
      {
        key: 'hall_gst_rate',
        label: 'Function hall GST rate (%)',
        type: 'percent',
        optional: true,
        placeholder: 'Not set',
        hint: 'Used for function hall bills.',
        validate: percentOrEmpty('Function hall GST rate'),
      },
      {
        key: 'gstin',
        label: 'GSTIN',
        type: 'upper',
        optional: true,
        maxLength: 15,
        placeholder: 'Not registered yet',
        hint: '15 characters. Printed on invoices only when entered.',
        validate: (v) => (v.trim() && !GSTIN_RE.test(v.trim().toUpperCase()) ? 'This isn’t a valid GSTIN format (15 characters, e.g. 22AAAAA0000A1Z5).' : null),
      },
      {
        key: 'sac_code',
        label: 'SAC code',
        type: 'text',
        optional: true,
        maxLength: 8,
        placeholder: 'Not set',
        hint: 'Services accounting code printed on invoices, if you use one.',
        validate: (v) => (v.trim() && !/^\d{4,8}$/.test(v.trim()) ? 'A SAC code is 4–8 digits.' : null),
      },
      {
        key: 'prices_include_gst',
        label: 'Prices include GST',
        type: 'switch',
        wide: true,
        hint: 'On: room prices and charges already contain GST (GST is worked out from within). Off: GST is added on top.',
      },
    ],
    warnings: (d) => {
      const w = []
      if (d.gst_enabled && d.room_gst_rate.trim() === '')
        w.push('GST is on but no room GST rate is set — room payments, invoices and check-out wait until it is.')
      if (d.gst_enabled && d.hall_gst_rate.trim() === '') w.push('No function hall GST rate yet — hall invoices will wait for it.')
      if (d.gst_enabled && d.gstin.trim() === '') w.push('No GSTIN yet — invoices are titled “Invoice” rather than “Tax invoice”.')
      return w
    },
    note: () => (
      <>
        Changes apply <strong className="font-semibold">immediately</strong> to every bill that hasn’t been invoiced yet. Issued invoices keep
        the GST they were issued with. If a guest has already paid in full, changing GST can change their balance — check open bills
        after a change.
      </>
    ),
  },
  {
    id: 'invoice',
    title: 'Invoice',
    description: 'How new invoice numbers start.',
    fields: [
      {
        key: 'invoice_prefix',
        label: 'Invoice prefix',
        type: 'upper',
        maxLength: 10,
        hint: 'Capital letters, digits or “-”, up to 10.',
        validate: (v) => (!/^[A-Z0-9-]{1,10}$/.test(v.trim().toUpperCase()) ? 'Use 1–10 capital letters, digits or “-”.' : null),
      },
    ],
    extra: 'invoice-numbering',
  },
  {
    id: 'hall',
    title: 'Function hall & room capacity',
    description: 'Gap between hall events, and how many guest rooms the resort has.',
    fields: [
      {
        key: 'hall_buffer_minutes',
        label: 'Hall buffer (minutes)',
        type: 'int',
        hint: 'Set-up / cleaning gap kept free after every hall event. New hall bookings use the new value.',
        validate: intBetween('Hall buffer', 0, 240),
      },
      {
        key: 'max_physical_rooms',
        label: 'Maximum physical rooms',
        type: 'int',
        hint: 'The most guest rooms that can be set up (not the hall).',
        validate: (v, _d, ctx) =>
          intBetween('Maximum physical rooms', 1, 100)(v) ||
          (ctx.roomCount != null && Number(v) < ctx.roomCount ? `There are already ${ctx.roomCount} rooms set up — the maximum can’t be lower.` : null),
      },
    ],
  },
  {
    id: 'limits',
    title: 'Booking limits',
    description: 'Limits the website applies to guest requests.',
    fields: [
      { key: 'max_nights', label: 'Longest stay (nights)', type: 'int', hint: 'Per booking request.', validate: intBetween('Longest stay', 1, 365) },
      { key: 'booking_window_days', label: 'Bookable ahead (days)', type: 'int', hint: 'How far in advance guests can request.', validate: intBetween('Booking window', 1, 1095) },
      {
        key: 'max_pending_per_phone',
        label: 'Pending requests per phone',
        type: 'int',
        hint: 'Unconfirmed website requests allowed per mobile number (rooms and hall counted separately).',
        validate: intBetween('Pending requests per phone', 1, 50),
      },
    ],
  },
]

const draftFrom = (section, row) => Object.fromEntries(section.fields.map((f) => [f.key, TYPES[f.type].toDraft(row[f.key])]))

// -----------------------------------------------------------------------------
// Inputs
// -----------------------------------------------------------------------------
function FieldRow({ field, value, error, onChange, disabled }) {
  const id = `setting-${field.key}`
  if (field.type === 'switch') {
    return (
      <div className="flex items-start justify-between gap-6 rounded-[3px] bg-ivory px-4 py-3 ring-1 ring-charcoal/8 sm:col-span-2">
        <div>
          <label htmlFor={id} className="text-sm font-semibold text-charcoal">
            {field.label}
          </label>
          {field.hint && <p className="mt-0.5 text-xs text-stone">{field.hint}</p>}
        </div>
        <div className="flex items-center gap-2.5">
          <span className="text-xs font-semibold text-stone" aria-hidden>
            {value ? 'ON' : 'OFF'}
          </span>
          <Switch id={id} checked={value} onChange={onChange} label={field.label} disabled={disabled} />
        </div>
      </div>
    )
  }
  return (
    <div className={field.wide ? 'sm:col-span-2' : ''}>
      <label htmlFor={id} className="text-[0.8rem] font-semibold text-charcoal">
        {field.label} {field.optional && <span className="font-normal text-mist">(optional)</span>}
      </label>
      <input
        id={id}
        type={field.type === 'time' ? 'time' : 'text'}
        inputMode={field.type === 'percent' ? 'decimal' : field.type === 'int' || field.type === 'digits' ? 'numeric' : undefined}
        value={value}
        maxLength={field.maxLength}
        placeholder={field.placeholder}
        disabled={disabled}
        onChange={(e) => onChange(field.type === 'upper' ? e.target.value.toUpperCase() : e.target.value)}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : field.hint ? `${id}-hint` : undefined}
        className={inputCls(error)}
      />
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-1 text-xs text-danger">
          {error}
        </p>
      ) : (
        field.hint && (
          <p id={`${id}-hint`} className="mt-1 text-xs text-mist">
            {field.hint}
          </p>
        )
      )}
    </div>
  )
}

// -----------------------------------------------------------------------------
function InvoiceNumbering({ prefix, refreshKey }) {
  const fy = currentFinancialYear()
  const last = useAdminQuery(() => getLastInvoiceNumber(fy), [fy, refreshKey]) // re-read after every save/refresh
  const nextSeq = (last.data?.sequence_number ?? 0) + 1
  const shownPrefix = /^[A-Z0-9-]{1,10}$/.test(prefix) ? prefix : '…'
  return (
    <div className="rounded-[3px] bg-ivory px-4 py-3 text-sm ring-1 ring-charcoal/8 sm:col-span-2" data-testid="invoice-numbering">
      <dl className="grid gap-y-1.5 sm:grid-cols-[13rem_1fr]">
        <dt className="text-stone">Financial year</dt>
        <dd className="text-charcoal">{fy} (April–March)</dd>
        <dt className="text-stone">Last number issued</dt>
        <dd className="text-charcoal">{last.loading && !last.data ? '…' : last.data ? last.data.invoice_number : 'None yet this year'}</dd>
        <dt className="text-stone">Next invoice will be</dt>
        <dd className="font-medium text-charcoal" data-testid="next-invoice-number">
          {last.loading && !last.data ? '…' : `${shownPrefix}/${fy}/${String(nextSeq).padStart(4, '0')}`}
        </dd>
      </dl>
      <p className="mt-2 text-xs text-mist">
        Numbers run in one gapless sequence per financial year, shared by room and function hall invoices, and can’t be edited here.
        A new prefix applies to new invoices only; issued invoices keep theirs.
      </p>
    </div>
  )
}

function SettingsSection({ section, row, ctx, onSaved, lock, setLock }) {
  const [draft, setDraft] = useState(() => draftFrom(section, row))
  const [errors, setErrors] = useState({})
  const [status, setStatus] = useState({ state: 'idle', message: '' }) // idle | saving | saved | error
  const base = useMemo(() => draftFrom(section, row), [section, row])
  const dirty = JSON.stringify(draft) !== JSON.stringify(base)
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty

  // When the row changes (e.g. another section saved), refresh untouched sections
  useEffect(() => {
    if (!dirtyRef.current) setDraft(draftFrom(section, row))
  }, [row, section])

  const set = (key) => (value) => {
    setDraft((d) => ({ ...d, [key]: value }))
    setErrors((e) => ({ ...e, [key]: undefined }))
    if (status.state !== 'saving') setStatus({ state: 'idle', message: '' })
  }

  const save = async (e) => {
    e.preventDefault()
    if (lock || !dirty) return
    const found = {}
    for (const f of section.fields) {
      const msg = f.validate?.(draft[f.key], draft, ctx)
      if (msg) found[f.key] = msg
    }
    setErrors(found)
    if (Object.keys(found).length) {
      setStatus({ state: 'error', message: 'Please correct the highlighted fields.' })
      return
    }
    const values = {}
    for (const f of section.fields) {
      const v = TYPES[f.type].toDb(draft[f.key])
      if (JSON.stringify(v) !== JSON.stringify(TYPES[f.type].toDb(base[f.key]))) values[f.key] = v
    }
    setLock(true)
    setStatus({ state: 'saving', message: '' })
    try {
      const saved = await updateSettings(values, row.updated_at)
      onSaved(saved)
      setDraft(draftFrom(section, saved))
      setStatus({ state: 'saved', message: `Saved ${dateTime(saved.updated_at) ?? ''}.` })
    } catch (err) {
      setStatus({ state: 'error', message: err.message || 'Not saved. Please try again.' })
    } finally {
      setLock(false)
    }
  }

  const reset = () => {
    setDraft(base)
    setErrors({})
    setStatus({ state: 'idle', message: '' })
  }

  const warnings = section.warnings?.(draft) ?? []

  return (
    <section id={section.id} aria-labelledby={`${section.id}-title`} className="scroll-mt-6">
      <Card className={section.emphasis ? 'ring-gold/40' : ''}>
        <form onSubmit={save} noValidate aria-label={section.title} data-testid={`section-${section.id}`}>
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-charcoal/8 px-5 py-4">
            <div>
              <h2 id={`${section.id}-title`} className="font-sans text-[0.8rem] font-semibold tracking-[0.14em] text-charcoal uppercase">
                {section.title}
              </h2>
              <p className="mt-1 text-sm text-stone">{section.description}</p>
            </div>
            {dirty && <span className="rounded-full bg-gold/15 px-2.5 py-1 text-[0.7rem] font-semibold text-gold-deep">Unsaved changes</span>}
          </div>

          <div className="grid gap-5 px-5 py-5 sm:grid-cols-2">
            {section.fields.map((f) => (
              <FieldRow key={f.key} field={f} value={draft[f.key]} error={errors[f.key]} onChange={set(f.key)} disabled={status.state === 'saving'} />
            ))}
            {section.extra === 'invoice-numbering' && <InvoiceNumbering prefix={draft.invoice_prefix.trim().toUpperCase()} refreshKey={row.updated_at} />}
          </div>

          {(warnings.length > 0 || section.note) && (
            <div className="space-y-2 px-5 pb-5">
              {warnings.map((w) => (
                <p key={w} className="flex gap-2 rounded-[3px] bg-gold/10 px-3 py-2 text-xs text-gold-deep" data-testid="setting-warning">
                  <TriangleAlert aria-hidden size={14} className="mt-0.5 shrink-0" />
                  {w}
                </p>
              ))}
              {section.note && (
                <p className="flex gap-2 rounded-[3px] bg-cream px-3 py-2 text-xs text-stone ring-1 ring-charcoal/6">
                  <Info aria-hidden size={14} className="mt-0.5 shrink-0 text-gold-deep" />
                  <span>{section.note()}</span>
                </p>
              )}
            </div>
          )}

          <div className="flex flex-col-reverse gap-3 border-t border-charcoal/8 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-h-[1.25rem] text-sm" aria-live="polite" data-testid={`status-${section.id}`}>
              {status.state === 'saved' && (
                <span className="flex items-center gap-1.5 text-forest">
                  <CircleCheck aria-hidden size={15} /> {status.message}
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
              <AdminButton icon={RotateCcw} onClick={reset} disabled={!dirty || status.state === 'saving'}>
                Undo changes
              </AdminButton>
              <AdminButton type="submit" variant="dark" icon={Save} disabled={!dirty || lock}>
                {status.state === 'saving' ? 'Saving…' : 'Save'}
              </AdminButton>
            </div>
          </div>
        </form>
      </Card>
    </section>
  )
}

// -----------------------------------------------------------------------------
export default function Settings() {
  useAdminTitle('Settings')
  const settings = useAdminQuery(getSettings, [])
  const rooms = useAdminQuery(countRooms, [])
  const [row, setRow] = useState(null)
  const [lock, setLock] = useState(false)

  useEffect(() => {
    if (settings.data) setRow(settings.data)
  }, [settings.data])

  const ctx = { roomCount: rooms.data ?? null }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Configuration"
        title="Settings"
        description="Each section saves on its own. Changes take effect immediately."
        actions={<RefreshButton onClick={settings.reload} loading={settings.loading} />}
      />

      {settings.error && !row ? (
        <Card>
          <ErrorState error={settings.error} onRetry={settings.reload} />
        </Card>
      ) : settings.data === null && !row ? (
        <Card>
          <EmptyState title="Settings row missing" message="Run migration 0001 again — it creates the single settings row." />
        </Card>
      ) : !row ? (
        <Spinner label="Loading settings…" className="py-16" />
      ) : (
        <>
          <nav aria-label="Settings sections" className="flex flex-wrap gap-1.5">
            {SECTIONS.map((s) => (
              <a key={s.id} href={`#${s.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(s.id)?.scrollIntoView({ behavior: 'smooth' }) }}
                className="rounded-full bg-paper px-3 py-1.5 text-[0.78rem] text-stone ring-1 ring-charcoal/10 hover:text-charcoal">
                {s.title}
              </a>
            ))}
          </nav>

          <div className="max-w-5xl space-y-6" data-testid="settings">
            {SECTIONS.map((s) => (
              <SettingsSection key={s.id} section={s} row={row} ctx={ctx} onSaved={setRow} lock={lock} setLock={setLock} />
            ))}
          </div>

          <p className="text-xs text-mist">
            Last saved {dateTime(row.updated_at) ?? '—'} · Time zone {row.timezone} · Currency {row.currency} · Payment method: Direct cash at resort.{' '}
            {row.check_in_time && row.check_out_time ? `Standard times ${clockTime(row.check_in_time)} – ${clockTime(row.check_out_time)}. ` : ''}
            Room types and rooms are managed in a later update; see <Link to="/admin/rooms" className="underline">Rooms</Link>.
          </p>
        </>
      )}
    </div>
  )
}
