import { useEffect, useState } from 'react'
import { Check, CircleCheck, ExternalLink, LoaderCircle, RotateCcw, Save, Users } from 'lucide-react'
import { listSiteSections, updateSiteSection } from '../api'
import { useAdminQuery, useAdminTitle } from '../useAdminQuery'
import { AdminButton, Card, ErrorState, PageHeader, Spinner } from '../components/ui'
import { DEFAULT_THEME, THEMES, isTheme } from '../../config/themes'

/* -----------------------------------------------------------------------------
   /admin/appearance — the website's colour theme. Stored in Supabase
   (site_sections "appearance"); the public site applies it on its next page
   view. Themes only change colours and button corners — never the layout.
   Previews below render with the theme's real tokens (data-theme on the box).
----------------------------------------------------------------------------- */

const themeAttr = (key) => (key === DEFAULT_THEME ? undefined : key)

/** A small sketch of the website in one theme, for the cards. */
function MiniPreview({ themeKey }) {
  return (
    <div data-theme={themeAttr(themeKey)} className="overflow-hidden bg-ivory ring-1 ring-charcoal/10" aria-hidden>
      <div className="flex items-center justify-between bg-charcoal px-3 py-2">
        <span className="font-display text-[0.7rem] tracking-[0.2em] text-ivory">YERUKOLA’S</span>
        <span className="rounded-[var(--radius-btn)] bg-gold px-2 py-0.5 text-[0.45rem] font-semibold tracking-[0.15em] text-charcoal">BOOK</span>
      </div>
      <div className="space-y-2 px-3 py-3">
        <span className="block h-px w-6 bg-gold" />
        <p className="font-display text-[0.95rem] leading-tight text-charcoal">Places to rest</p>
        <div className="flex gap-1.5">
          <span className="h-6 flex-1 bg-cream ring-1 ring-charcoal/8" />
          <span className="h-6 flex-1 bg-paper ring-1 ring-charcoal/8" />
          <span className="h-6 flex-1 bg-sand ring-1 ring-charcoal/8" />
        </div>
        <div className="flex items-center gap-1.5 pt-0.5">
          <span className="rounded-[var(--radius-btn)] bg-charcoal px-2 py-1 text-[0.45rem] font-semibold tracking-[0.15em] text-ivory">BOOK NOW</span>
          <span className="text-[0.5rem] font-semibold tracking-[0.12em] text-gold-deep">VIEW ROOM</span>
        </div>
      </div>
      <div className="bg-forest px-3 py-2">
        <span className="text-[0.5rem] tracking-[0.18em] text-gold-soft">AMENITIES</span>
      </div>
    </div>
  )
}

/** A larger, more faithful preview of the public pages in the selected theme. */
function LivePreview({ themeKey }) {
  return (
    <div data-theme={themeAttr(themeKey)} className="overflow-hidden bg-ivory font-sans text-ink ring-1 ring-charcoal/10" data-testid="theme-live-preview" data-preview-theme={themeKey}>
      <div className="relative isolate h-56 overflow-hidden bg-charcoal">
        <img src="/images/hero.webp" alt="" className="absolute inset-0 -z-10 h-full w-full object-cover" />
        <div className="absolute inset-0 -z-10 bg-linear-to-b from-charcoal/55 via-charcoal/30 to-charcoal/80" />
        <div className="flex items-center justify-between px-6 py-4">
          <span className="font-display text-lg tracking-[0.16em] text-ivory">YERUKOLA’S</span>
          <span className="rounded-[var(--radius-btn)] border border-ivory/60 px-3 py-1.5 text-[0.55rem] font-semibold tracking-[0.2em] text-ivory">BOOK NOW</span>
        </div>
        <div className="px-6 pt-6 text-center">
          <p className="eyebrow text-[0.55rem] text-ivory/85">Welcome to</p>
          <p className="mt-2 font-display text-4xl font-light text-ivory">Yerukola’s</p>
          <p className="mt-2 text-[0.55rem] font-medium tracking-[0.6em] text-gold-soft">RESORT</p>
        </div>
      </div>
      <div className="grid gap-6 bg-cream px-6 py-7 sm:grid-cols-[1.1fr_1fr]">
        <div>
          <p className="eyebrow flex items-center gap-3 text-[0.55rem] text-gold-deep">
            <span className="h-px w-6 bg-gold" /> Rooms & Cottages
          </p>
          <p className="mt-3 font-display text-3xl leading-tight font-light text-charcoal">Places to rest</p>
          <p className="mt-2 text-xs leading-relaxed text-stone">Simple, comfortable rooms set around the lawns and pools.</p>
          <div className="mt-5 flex flex-wrap gap-2">
            <span className="rounded-[var(--radius-btn)] bg-gold px-4 py-2 text-[0.55rem] font-semibold tracking-[0.2em] text-charcoal">BOOK NOW</span>
            <span className="rounded-[var(--radius-btn)] bg-charcoal px-4 py-2 text-[0.55rem] font-semibold tracking-[0.2em] text-ivory">CHECK DATES</span>
            <span className="rounded-[var(--radius-btn)] border border-charcoal/25 px-4 py-2 text-[0.55rem] font-semibold tracking-[0.2em] text-charcoal">ALL ROOMS</span>
          </div>
        </div>
        <div className="bg-paper ring-1 ring-charcoal/8">
          <img src="/images/cottages.webp" alt="" className="aspect-[16/9] w-full object-cover" />
          <div className="px-4 py-3">
            <p className="eyebrow text-[0.5rem] text-gold-deep">Cottage</p>
            <p className="mt-1 font-display text-xl text-charcoal">Garden Cottage</p>
            <div className="mt-2 flex items-center justify-between border-t border-charcoal/10 pt-2">
              <span className="flex items-center gap-1 text-[0.6rem] text-stone">
                <Users size={11} /> Up to 2 guests
              </span>
              <span className="font-display text-lg text-charcoal">₹2,500</span>
            </div>
          </div>
        </div>
      </div>
      <div className="bg-forest px-6 py-6">
        <p className="eyebrow text-[0.55rem] text-gold-soft">Amenities</p>
        <p className="mt-2 font-display text-2xl font-light text-ivory">Unhurried days, open air</p>
        <p className="mt-1 text-xs text-ivory/70">Pools, lawns and a courtyard lounge.</p>
      </div>
      <div className="flex items-center justify-between bg-charcoal px-6 py-3 text-[0.6rem] text-ivory/60">
        <span>© Yerukola’s Resort</span>
        <span className="text-gold-soft">Payment: direct cash at resort</span>
      </div>
    </div>
  )
}

export default function Appearance() {
  useAdminTitle('Appearance')
  const sections = useAdminQuery(listSiteSections, [])
  const [row, setRow] = useState(null)
  const [selected, setSelected] = useState(DEFAULT_THEME)
  const [status, setStatus] = useState({ state: 'idle' })

  useEffect(() => {
    const r = sections.data?.appearance
    if (r) {
      setRow(r)
      setSelected(isTheme(r.content?.theme) ? r.content.theme : DEFAULT_THEME)
    }
  }, [sections.data])

  const saved = isTheme(row?.content?.theme) ? row.content.theme : DEFAULT_THEME
  const busy = status.state === 'saving'

  const save = async (theme) => {
    setStatus({ state: 'saving' })
    try {
      const next = await updateSiteSection('appearance', { content: { theme } }, row.updated_at)
      setRow(next)
      setSelected(theme)
      setStatus({ state: 'saved', theme })
    } catch (err) {
      setStatus({ state: 'error', message: err.message })
    }
  }

  if (sections.error && !row) {
    return (
      <Card>
        <ErrorState error={sections.error} onRetry={sections.reload} />
      </Card>
    )
  }
  if (!sections.data) return <Spinner label="Loading appearance…" className="py-24" />
  if (!row) {
    return (
      <Card>
        <ErrorState error={{ message: 'The appearance setting is missing. Apply supabase/migrations/0011_physical_room_showcase_and_themes.sql.' }} onRetry={sections.reload} />
      </Card>
    )
  }

  const current = THEMES.find((t) => t.key === selected)
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Website"
        title="Appearance"
        description="Choose the colour theme of the public website. Themes change colours and button corners only — the layout, fonts and photos stay the same. The admin area keeps its own look."
        actions={
          <AdminButton href={`/?theme-preview=${selected}`} target="_blank" rel="noreferrer" icon={ExternalLink} data-testid="preview-on-website">
            Preview on website
          </AdminButton>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_30rem]">
        <Card title="Themes" action={<span className="text-xs text-stone">Saved: {THEMES.find((t) => t.key === saved)?.name}</span>}>
          <div role="radiogroup" aria-label="Website theme" className="grid gap-4 px-5 py-5 sm:grid-cols-2 2xl:grid-cols-3">
            {THEMES.map((t) => {
              const on = t.key === selected
              return (
                <button
                  key={t.key}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={busy}
                  onClick={() => {
                    setSelected(t.key)
                    if (status.state !== 'saving') setStatus({ state: 'idle' })
                  }}
                  className={`group flex flex-col gap-3 rounded-[4px] p-3 text-left transition-shadow ${on ? 'bg-ivory ring-2 ring-gold' : 'ring-1 ring-charcoal/10 hover:ring-charcoal/30'}`}
                  data-testid="theme-card"
                  data-theme-key={t.key}
                >
                  <MiniPreview themeKey={t.key} />
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-charcoal">{t.name}</p>
                      <p className="mt-0.5 text-xs leading-snug text-stone">{t.description}</p>
                    </div>
                    {on && (
                      <span className="mt-0.5 rounded-full bg-forest p-1 text-ivory">
                        <Check size={12} />
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5" aria-hidden>
                    {t.swatches.map((c) => (
                      <span key={c} className="h-4 w-4 rounded-full ring-1 ring-charcoal/15" style={{ background: c }} />
                    ))}
                    {t.key === saved && <span className="ml-auto rounded-full bg-sage/20 px-2 py-0.5 text-[0.65rem] font-semibold text-forest">Live</span>}
                  </div>
                </button>
              )
            })}
          </div>
          <div className="flex flex-col-reverse gap-3 border-t border-charcoal/8 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-h-[1.25rem] text-sm" aria-live="polite" data-testid="status-theme">
              {status.state === 'saved' && (
                <span className="flex items-center gap-1.5 text-forest">
                  <CircleCheck aria-hidden size={15} /> Saved — the website now uses {THEMES.find((t) => t.key === status.theme)?.name}.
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
              {status.state === 'idle' && selected !== saved && <span className="text-stone">Not saved yet — the website still uses {THEMES.find((t) => t.key === saved)?.name}.</span>}
            </div>
            <div className="flex gap-2">
              <AdminButton icon={RotateCcw} disabled={busy || (saved === DEFAULT_THEME && selected === DEFAULT_THEME)} onClick={() => save(DEFAULT_THEME)} data-testid="reset-theme">
                Reset to None
              </AdminButton>
              <AdminButton variant="dark" icon={busy ? LoaderCircle : Save} disabled={busy || selected === saved} onClick={() => save(selected)} data-testid="save-theme">
                Save theme
              </AdminButton>
            </div>
          </div>
        </Card>

        <div className="space-y-3 xl:sticky xl:top-6 xl:self-start">
          <Card title="Live preview" action={<span className="text-xs text-stone">{current?.name}</span>}>
            <div className="p-4">
              <LivePreview themeKey={selected} />
            </div>
          </Card>
          <p className="px-1 text-xs text-stone">The preview uses the website’s real colours. “Preview on website” opens the site in this theme in a new tab without saving it.</p>
        </div>
      </div>
    </div>
  )
}
