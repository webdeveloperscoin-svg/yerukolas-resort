import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Archive, ArchiveRestore, ArrowLeft, CalendarPlus, EyeOff, Mail, MessageCircle, PartyPopper, Pencil, Phone, ShieldCheck, Trash2 } from 'lucide-react'
import { anonymizeGuest, archiveGuest, deleteGuest, getGuestDetail, updateGuest } from '../api'
import { useAdminQuery, useAdminTitle } from '../useAdminQuery'
import { AdminButton, Card, DetailList, Dialog, EmptyState, ErrorState, Notice, RefreshButton, Spinner, StatusBadge } from '../components/ui'
import { ActivityItems } from '../components/ActivityList'
import { GuestForm, validateGuestForm } from './Guests'
import { HALL_STATUS_META } from '../hallFormat'
import { SOURCE_LABEL, clockTime, dateTime, day, dayOf, money2, phone } from '../format'

function Stat({ label, value, testId }) {
  return (
    <div className="rounded-[4px] bg-paper px-4 py-3.5 ring-1 ring-charcoal/8" data-testid={testId}>
      <p className="text-[0.66rem] font-semibold tracking-[0.08em] text-stone uppercase">{label}</p>
      <p className="mt-1.5 text-[1.3rem] leading-tight font-semibold text-charcoal tabular-nums">{value}</p>
    </div>
  )
}

/**
 * /admin/guests/:id — guest profile: contact, history, spend, activity.
 * Actions: edit / notes, archive & restore, delete (only without any history),
 * anonymise (removes personal details, keeps bookings, payments and invoices).
 */
export default function GuestDetail() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const q = useAdminQuery(() => getGuestDetail(id), [id])
  const d = q.data
  const g = d?.guest
  useAdminTitle(g ? g.full_name : 'Guest')
  const [notice, setNotice] = useState(() => (params.get('created') ? { tone: 'success', text: 'Guest added.' } : null))
  const [dialog, setDialog] = useState(null) // 'edit' | 'archive' | 'restore' | 'delete' | 'anonymize'
  const [form, setForm] = useState(null)
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [dialogError, setDialogError] = useState('')
  const [confirmText, setConfirmText] = useState('')

  const back = (
    <AdminButton to="/admin/guests" variant="ghost" icon={ArrowLeft} className="-ml-3">
      All guests
    </AdminButton>
  )
  if (q.error && !d)
    return (
      <div className="space-y-4">
        {back}
        <Card><ErrorState error={q.error} onRetry={q.reload} /></Card>
      </div>
    )
  if (d === undefined) return <Spinner label="Loading guest…" className="py-24" />
  if (d === null)
    return (
      <div className="space-y-4">
        {back}
        <Card><EmptyState title="Guest not found" message="This guest doesn’t exist (or was deleted)." /></Card>
      </div>
    )

  const s = d.stats
  const anonymised = Boolean(g.anonymized_at)
  const open = (name) => {
    setDialogError('')
    setConfirmText('')
    if (name === 'edit') {
      setForm({ fullName: g.full_name, phone: g.phone, email: g.email || '', address: g.address || '', notes: g.notes || '' })
      setErrors({})
    }
    setDialog(name)
  }
  async function act(fn, success, after) {
    setBusy(true)
    setDialogError('')
    try {
      await fn()
      setDialog(null)
      if (after) after()
      else {
        setNotice({ tone: 'success', text: success })
        q.reload()
      }
    } catch (err) {
      setDialogError(err.message || 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }

  const timeline = [
    ...d.room_bookings.map((b) => ({ ...b, date: b.check_in })),
    ...d.hall_bookings.map((b) => ({ ...b, date: b.event_date })),
  ].sort((a, b) => (a.date < b.date ? 1 : -1))
  const wa = (g.phone || '').replace(/\D/g, '')

  return (
    <div className="space-y-6">
      {back}
      <header className="flex flex-col gap-4 border-b border-charcoal/8 pb-6 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="eyebrow text-[0.62rem] text-gold-deep">Guest</p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h1 className="text-[2.1rem] leading-tight font-normal sm:text-[2.5rem]" data-testid="guest-name">{g.full_name}</h1>
            {g.is_archived && (
              <span className="rounded-full bg-charcoal/8 px-2.5 py-1 text-[0.72rem] font-semibold text-stone" data-testid="guest-archived">
                {anonymised ? 'Anonymised' : 'Archived'}
              </span>
            )}
          </div>
          <p className="mt-1.5 text-sm text-stone">Guest since {dayOf(g.created_at)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2" data-testid="guest-actions">
          <RefreshButton onClick={q.reload} loading={q.loading} />
          {!anonymised && (
            <>
              <AdminButton icon={Pencil} onClick={() => open('edit')} data-testid="edit-guest">Edit</AdminButton>
              {g.is_archived ? (
                <AdminButton icon={ArchiveRestore} onClick={() => open('restore')} data-testid="restore-guest">Restore</AdminButton>
              ) : (
                <AdminButton icon={Archive} onClick={() => open('archive')} data-testid="archive-guest">Archive</AdminButton>
              )}
              {s.can_delete ? (
                <AdminButton icon={Trash2} onClick={() => open('delete')} data-testid="delete-guest">Delete</AdminButton>
              ) : (
                <AdminButton icon={EyeOff} onClick={() => open('anonymize')} data-testid="anonymize-guest">Anonymise</AdminButton>
              )}
              <AdminButton variant="dark" icon={CalendarPlus} to={`/admin/bookings/new?guest=${g.id}`} data-testid="guest-new-booking">New booking</AdminButton>
              <AdminButton icon={PartyPopper} to={`/admin/bookings/new?type=hall&guest=${g.id}`}>Hall booking</AdminButton>
            </>
          )}
        </div>
      </header>

      {notice && <Notice tone={notice.tone} onDismiss={() => setNotice(null)}>{notice.text}</Notice>}
      {anonymised ? (
        <Notice tone="info">
          Personal details were removed on {dateTime(g.anonymized_at)}. The guest’s bookings, payments and invoices are kept for the accounts (invoices keep the name printed on them).
        </Notice>
      ) : (
        g.is_archived && (
          <Notice tone="info">
            Archived {g.archived_at ? dateTime(g.archived_at) : ''}{g.archived_by_name ? ` by ${g.archived_by_name}` : ''}. Hidden from the guest list by default; history is kept. A new booking for this guest restores them automatically.
          </Notice>
        )
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7" data-testid="guest-stats">
        <Stat label="Room bookings" value={s.room_bookings} testId="gs-bookings" />
        <Stat label="Completed stays" value={s.completed_stays} testId="gs-stays" />
        <Stat label="Hall events" value={s.hall_events} testId="gs-hall" />
        <Stat label="Cancelled / no-show" value={`${s.cancelled} / ${s.no_shows}`} testId="gs-cancelled" />
        <Stat label="Billed" value={money2(s.total_billed)} testId="gs-billed" />
        <Stat label="Paid" value={money2(s.total_paid)} testId="gs-paid" />
        <Stat label="Balance due" value={money2(s.balance_due)} testId="gs-balance" />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          <Card title="Bookings & events">
            {timeline.length === 0 ? (
              <p className="px-5 py-4 text-sm text-mist">No bookings yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm" data-testid="guest-bookings">
                  <thead className="border-b border-charcoal/8 bg-cream/60 text-left text-[0.68rem] tracking-[0.12em] text-stone uppercase">
                    <tr>
                      <th className="px-4 py-3 pl-5 font-semibold">Reference</th>
                      <th className="px-4 py-3 font-semibold">What</th>
                      <th className="px-4 py-3 font-semibold">When</th>
                      <th className="px-4 py-3 font-semibold">Status</th>
                      <th className="px-4 py-3 text-right font-semibold">Total</th>
                      <th className="px-4 py-3 text-right font-semibold">Paid</th>
                      <th className="px-4 py-3 pr-5 text-right font-semibold">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-charcoal/6">
                    {timeline.map((b) => (
                      <tr key={b.id} data-kind={b.kind}>
                        <td className="px-4 py-3 pl-5 font-medium whitespace-nowrap">
                          <Link
                            to={b.kind === 'room' ? `/admin/bookings/${encodeURIComponent(b.reference)}` : `/admin/function-hall/bookings/${b.id}`}
                            className="hover:text-gold-deep"
                          >
                            {b.reference}
                          </Link>
                        </td>
                        <td className="px-4 py-3 text-stone">
                          {b.kind === 'room' ? `${b.room_type_name} · ${b.room_name}` : `Function Hall${b.event_type ? ` · ${b.event_type}` : ''}`}
                          <span className="block text-xs text-mist">{SOURCE_LABEL[b.source]}{b.invoice_number ? ` · ${b.invoice_number}` : ''}</span>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {b.kind === 'room' ? `${day(b.check_in)} → ${day(b.check_out)}` : `${day(b.event_date)}, ${clockTime(b.start_time)}–${clockTime(b.end_time)}`}
                          <span className="block text-xs text-stone">{b.kind === 'room' ? `${b.nights} night(s) · ${b.guests} guest(s)` : `${Number(b.hours)} h · ${b.expected_attendees} guests`}</span>
                        </td>
                        <td className="px-4 py-3"><StatusBadge status={b.status} meta={b.kind === 'hall' ? HALL_STATUS_META : undefined} /></td>
                        <td className="px-4 py-3 text-right tabular-nums">{b.total != null ? money2(b.total) : b.estimated_total != null ? <span className="text-stone">~{money2(b.estimated_total)}</span> : '—'}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{b.amount_paid ? money2(b.amount_paid) : '—'}</td>
                        <td className="px-4 py-3 pr-5 text-right tabular-nums">{b.balance_due != null ? money2(Math.max(0, b.balance_due)) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="border-t border-charcoal/6 px-5 py-2.5 text-[0.72rem] text-mist">Totals are shown once a stay is checked in or an event confirmed (~ = estimate from the frozen price, before GST and extras).</p>
          </Card>
          <Card title="Activity">
            <ActivityItems items={d.activity.map((a) => ({ ...a, showReference: true }))} />
          </Card>
        </div>
        <div className="space-y-6">
          <Card title="Contact">
            <DetailList
              items={[
                { label: 'Mobile', value: anonymised ? '—' : phone(g.phone) },
                { label: 'Email', value: g.email || null },
                { label: 'Address', value: g.address || null },
                { label: 'Last updated', value: dateTime(g.updated_at) },
              ]}
            />
            {!anonymised && (
              <div className="flex flex-wrap gap-2 border-t border-charcoal/6 px-5 py-4">
                <AdminButton href={`tel:${g.phone}`} icon={Phone}>Call</AdminButton>
                {wa && <AdminButton href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer" icon={MessageCircle}>WhatsApp</AdminButton>}
                {g.email && <AdminButton href={`mailto:${g.email}`} icon={Mail}>Email</AdminButton>}
              </div>
            )}
          </Card>
          <Card title="Notes">
            <p className="px-5 py-4 text-sm whitespace-pre-line text-charcoal" data-testid="guest-notes">{g.notes || <span className="text-mist">No notes yet.</span>}</p>
            {!anonymised && (
              <div className="border-t border-charcoal/6 px-5 py-3">
                <AdminButton icon={Pencil} onClick={() => open('edit')}>{g.notes ? 'Edit notes' : 'Add notes'}</AdminButton>
              </div>
            )}
          </Card>
          <p className="flex gap-2 rounded-[3px] bg-cream px-4 py-3 text-xs leading-relaxed text-stone ring-1 ring-charcoal/6">
            <ShieldCheck aria-hidden size={15} className="mt-0.5 shrink-0 text-forest" />
            Bookings, payments and invoices are never deleted. A guest with any booking can be archived (hidden) or anonymised (personal details removed) — their history stays in the accounts. Only a guest with no bookings can be deleted.
          </p>
        </div>
      </div>

      <Dialog
        open={dialog === 'edit'}
        title="Edit guest"
        description="Changes apply to future invoices; issued invoices keep the details printed on them."
        onClose={() => setDialog(null)}
        busy={busy}
        footer={
          <>
            <AdminButton size="md" onClick={() => setDialog(null)} disabled={busy}>Cancel</AdminButton>
            <AdminButton
              size="md"
              variant="dark"
              disabled={busy}
              data-testid="save-guest"
              onClick={() => {
                const e = validateGuestForm(form)
                setErrors(e)
                if (!Object.keys(e).length) act(() => updateGuest(g.id, form, g.updated_at), 'Guest details saved.')
              }}
            >
              {busy ? 'Saving…' : 'Save'}
            </AdminButton>
          </>
        }
      >
        {form && <GuestForm value={form} onChange={setForm} errors={errors} idPrefix="eg" />}
        {dialogError && <p role="alert" className="mt-4 rounded-[3px] bg-danger/8 px-3 py-2 text-sm text-danger">{dialogError}</p>}
      </Dialog>

      <Dialog
        open={dialog === 'archive' || dialog === 'restore'}
        title={dialog === 'archive' ? `Archive ${g.full_name}?` : `Restore ${g.full_name}?`}
        description={
          dialog === 'archive'
            ? 'The guest is hidden from the guest list (use the “Archived” filter to find them). Bookings, payments and invoices are kept unchanged.'
            : 'The guest appears in the guest list again.'
        }
        onClose={() => setDialog(null)}
        busy={busy}
        footer={
          <>
            <AdminButton size="md" onClick={() => setDialog(null)} disabled={busy}>Cancel</AdminButton>
            <AdminButton
              size="md"
              variant="dark"
              data-autofocus
              disabled={busy}
              data-testid="confirm-archive"
              onClick={() => act(() => archiveGuest(g.id, dialog === 'archive'), dialog === 'archive' ? 'Guest archived.' : 'Guest restored.')}
            >
              {dialog === 'archive' ? 'Archive guest' : 'Restore guest'}
            </AdminButton>
          </>
        }
      >
        {dialogError && <p role="alert" className="rounded-[3px] bg-danger/8 px-3 py-2 text-sm text-danger">{dialogError}</p>}
      </Dialog>

      <Dialog
        open={dialog === 'delete'}
        title={`Delete ${g.full_name}?`}
        description="This guest has no bookings, hall events, payments or invoices, so the record can be removed permanently. This can’t be undone."
        onClose={() => setDialog(null)}
        busy={busy}
        footer={
          <>
            <AdminButton size="md" onClick={() => setDialog(null)} disabled={busy}>Keep guest</AdminButton>
            <AdminButton size="md" variant="danger" disabled={busy} data-testid="confirm-delete" onClick={() => act(() => deleteGuest(g.id), '', () => navigate('/admin/guests?deleted=1'))}>
              {busy ? 'Deleting…' : 'Delete permanently'}
            </AdminButton>
          </>
        }
      >
        {dialogError && <p role="alert" className="rounded-[3px] bg-danger/8 px-3 py-2 text-sm text-danger">{dialogError}</p>}
      </Dialog>

      <Dialog
        open={dialog === 'anonymize'}
        title="Remove this guest’s personal details?"
        description={`${g.full_name} has bookings on record, so the guest can’t be deleted. Anonymising replaces the name with “Former guest” and clears the phone, email, address, ID details and notes. Bookings, payments and invoices stay in the accounts (issued invoices keep their printed details). This can’t be undone.`}
        onClose={() => setDialog(null)}
        busy={busy}
        footer={
          <>
            <AdminButton size="md" onClick={() => setDialog(null)} disabled={busy}>Cancel</AdminButton>
            <AdminButton
              size="md"
              variant="danger"
              disabled={busy || confirmText.trim().toUpperCase() !== 'ANONYMISE'}
              data-testid="confirm-anonymize"
              onClick={() => act(() => anonymizeGuest(g.id), 'Personal details removed. History kept.')}
            >
              {busy ? 'Saving…' : 'Anonymise guest'}
            </AdminButton>
          </>
        }
      >
        <label htmlFor="anon-confirm" className="text-[0.8rem] font-semibold text-charcoal">
          Type <strong>ANONYMISE</strong> to confirm
        </label>
        <input id="anon-confirm" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} className="mt-2 h-10 w-full rounded-[3px] bg-ivory px-3 text-sm ring-1 ring-charcoal/15 focus:ring-gold focus:outline-none" autoComplete="off" />
        {dialogError && <p role="alert" className="mt-3 rounded-[3px] bg-danger/8 px-3 py-2 text-sm text-danger">{dialogError}</p>}
      </Dialog>
    </div>
  )
}
