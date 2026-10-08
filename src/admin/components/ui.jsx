import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { CircleAlert, LoaderCircle, RefreshCw, Search, X } from 'lucide-react'
import { STATUS_META } from '../format'

/* Small building blocks for the admin area, in the site's palette:
   ivory/paper surfaces, charcoal text, gold accents, Cormorant headings. */

const btnBase =
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[3px] font-sans font-semibold transition-colors duration-200 disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-1 focus-visible:outline-gold'
const btnVariants = {
  danger: 'bg-danger text-ivory hover:bg-danger/90',
  dark: 'bg-charcoal text-ivory hover:bg-ink hover:text-gold-soft',
  gold: 'bg-gold text-charcoal hover:bg-gold-soft',
  outline: 'border border-charcoal/15 bg-paper text-charcoal hover:border-charcoal/40',
  ghost: 'text-stone hover:bg-charcoal/5 hover:text-charcoal',
}
const btnSizes = { sm: 'h-9 px-3.5 text-[0.78rem]', md: 'h-11 px-5 text-[0.82rem]' }

export function AdminButton({ to, href, variant = 'outline', size = 'sm', icon: Icon, className = '', children, ...rest }) {
  const cls = `${btnBase} ${btnVariants[variant]} ${btnSizes[size]} ${className}`
  const content = (
    <>
      {Icon && <Icon aria-hidden size={15} strokeWidth={1.8} />}
      {children}
    </>
  )
  if (to)
    return (
      <Link to={to} className={cls} {...rest}>
        {content}
      </Link>
    )
  if (href)
    return (
      <a href={href} className={cls} {...rest}>
        {content}
      </a>
    )
  return (
    <button type="button" className={cls} {...rest}>
      {content}
    </button>
  )
}

export function RefreshButton({ onClick, loading }) {
  return (
    <AdminButton onClick={onClick} disabled={loading} icon={loading ? LoaderCircle : RefreshCw} aria-label="Refresh">
      <span className="hidden sm:inline">{loading ? 'Refreshing' : 'Refresh'}</span>
    </AdminButton>
  )
}

export function PageHeader({ eyebrow, title, description, actions }) {
  return (
    <header className="flex flex-col gap-4 border-b border-charcoal/8 pb-6 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && <p className="eyebrow text-[0.62rem] text-gold-deep">{eyebrow}</p>}
        <h1 className="mt-2 text-[2.1rem] leading-tight font-normal sm:text-[2.5rem]">{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl text-sm text-stone">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

export function Card({ title, action, className = '', bodyClassName = '', children }) {
  return (
    <section className={`rounded-[4px] bg-paper ring-1 ring-charcoal/8 ${className}`}>
      {(title || action) && (
        <div className="flex items-center justify-between gap-4 border-b border-charcoal/8 px-5 py-4">
          {title && <h2 className="font-sans text-[0.78rem] font-semibold tracking-[0.14em] text-charcoal uppercase">{title}</h2>}
          {action}
        </div>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  )
}

export function StatusBadge({ status, meta: metaMap = STATUS_META, className = '' }) {
  const meta = metaMap[status] ?? { label: status ?? '—', badge: 'bg-charcoal/5 text-stone', dot: 'bg-mist' }
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[0.72rem] leading-none font-semibold whitespace-nowrap ${meta.badge} ${className}`}
      data-status={status}
    >
      <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
      {meta.label}
    </span>
  )
}

export function Spinner({ label = 'Loading…', className = '' }) {
  return (
    <p role="status" className={`flex items-center justify-center gap-2.5 text-sm text-stone ${className}`}>
      <LoaderCircle aria-hidden size={16} className="animate-spin text-gold-deep" />
      {label}
    </p>
  )
}

export function FullPageMessage({ title, message, children }) {
  return (
    <div className="flex min-h-svh items-center justify-center bg-ivory px-6">
      <div className="max-w-md text-center">
        {title && <h1 className="text-3xl font-normal">{title}</h1>}
        {message && <p className="mt-3 text-sm text-stone">{message}</p>}
        {children}
      </div>
    </div>
  )
}

export function ErrorState({ error, onRetry, className = '' }) {
  return (
    <div role="alert" className={`flex flex-col items-center gap-3 px-6 py-12 text-center ${className}`}>
      <CircleAlert aria-hidden size={22} strokeWidth={1.6} className="text-danger" />
      <p className="max-w-md text-sm text-charcoal">{error?.message || 'Something went wrong while loading this.'}</p>
      {onRetry && (
        <AdminButton onClick={onRetry} icon={RefreshCw}>
          Try again
        </AdminButton>
      )}
    </div>
  )
}

export function EmptyState({ icon: Icon, title, message, className = '' }) {
  return (
    <div className={`flex flex-col items-center gap-2 px-6 py-14 text-center ${className}`}>
      {Icon && <Icon aria-hidden size={24} strokeWidth={1.3} className="mb-1 text-gold" />}
      <p className="font-display text-xl text-charcoal">{title}</p>
      {message && <p className="max-w-sm text-sm text-stone">{message}</p>}
    </div>
  )
}

export function SearchInput({ id, value, onChange, placeholder, className = '' }) {
  return (
    <div
      className={`flex h-10 items-center gap-2 rounded-[3px] bg-paper px-3 ring-1 ring-charcoal/12 focus-within:ring-gold ${className}`}
    >
      <Search aria-hidden size={15} className="shrink-0 text-mist" />
      <label htmlFor={id} className="sr-only">
        {placeholder}
      </label>
      <input
        id={id}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full min-w-0 bg-transparent text-sm text-charcoal placeholder:text-mist focus:outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button type="button" onClick={() => onChange('')} aria-label="Clear search" className="text-mist hover:text-charcoal">
          <X size={15} />
        </button>
      )}
    </div>
  )
}

/** Label/value pairs used on the detail and settings pages. */
export function DetailList({ items, className = '' }) {
  return (
    <dl className={`divide-y divide-charcoal/6 ${className}`}>
      {items.map(({ label, value, hint }) => (
        <div key={label} className="grid gap-1 px-5 py-3.5 sm:grid-cols-[minmax(10rem,40%)_1fr] sm:gap-6">
          <dt className="text-[0.8rem] text-stone">{label}</dt>
          <dd className="min-w-0 text-sm break-words text-charcoal">
            {value ?? <span className="text-mist">Not set</span>}
            {hint && <span className="mt-0.5 block text-xs text-mist">{hint}</span>}
          </dd>
        </div>
      ))}
    </dl>
  )
}

export function LoadMore({ hasMore, loading, onClick, shown }) {
  if (!hasMore && !loading) return null
  return (
    <div className="flex items-center justify-between gap-4 border-t border-charcoal/8 px-5 py-3 text-xs text-stone">
      <span>Showing {shown}</span>
      <AdminButton onClick={onClick} disabled={loading} icon={loading ? LoaderCircle : undefined}>
        {loading ? 'Loading…' : 'Load more'}
      </AdminButton>
    </div>
  )
}

/**
 * Modal dialog. Escape or the backdrop closes it unless `busy`.
 * Focus moves into the dialog when it opens and back when it closes.
 */
export function Dialog({ open, title, description, onClose, busy = false, children, footer, labelledBy = 'admin-dialog-title' }) {
  const panel = useRef(null)
  const latest = useRef({ onClose, busy })
  latest.current = { onClose, busy }
  useEffect(() => {
    if (!open) return undefined
    const previous = document.activeElement
    const first = panel.current?.querySelector('textarea, input, select, [data-autofocus]')
    first?.focus()
    const onKey = (e) => e.key === 'Escape' && !latest.current.busy && latest.current.onClose()
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      previous?.focus?.()
    }
  }, [open])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-4 sm:items-center">
      <button type="button" aria-label="Close" tabIndex={-1} className="absolute inset-0 bg-charcoal/45" onClick={() => !busy && onClose()} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        className="relative w-full max-w-lg rounded-[4px] bg-paper shadow-[0_30px_80px_-20px_rgba(29,28,26,0.5)] ring-1 ring-charcoal/10"
      >
        <div className="border-b border-charcoal/8 px-6 pt-6 pb-4">
          <h2 id={labelledBy} className="text-[1.7rem] leading-tight font-normal">
            {title}
          </h2>
          {description && <p className="mt-1.5 text-sm text-stone">{description}</p>}
        </div>
        <div className="px-6 py-5">{children}</div>
        {footer && <div className="flex flex-col-reverse gap-2 border-t border-charcoal/8 px-6 py-4 sm:flex-row sm:justify-end">{footer}</div>}
      </div>
    </div>
  )
}

/** Inline success / error banner. */
export function Notice({ tone = 'success', children, onDismiss }) {
  const tones = {
    success: 'bg-sage/15 text-forest ring-sage/30',
    error: 'bg-danger/8 text-danger ring-danger/20',
    info: 'bg-cream text-stone ring-charcoal/8',
  }
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`flex items-start justify-between gap-4 rounded-[4px] px-4 py-3 text-sm ring-1 ${tones[tone]}`}>
      <div>{children}</div>
      {onDismiss && (
        <button type="button" onClick={onDismiss} aria-label="Dismiss" className="opacity-60 hover:opacity-100">
          <X size={15} />
        </button>
      )}
    </div>
  )
}
