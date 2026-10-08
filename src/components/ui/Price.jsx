import { formatPrice } from '../../lib/format'

/** Nightly price. Falls back gracefully when no price is loaded yet. */
export default function Price({ amount, currency, tone = 'light', size = 'md', prefix = 'From', className = '' }) {
  const formatted = formatPrice(amount, currency)
  const dark = tone === 'dark'
  const sizes = { sm: 'text-2xl', md: 'text-3xl', lg: 'text-4xl' }
  if (!formatted) {
    return <p className={`font-display text-xl italic ${dark ? 'text-ivory/80' : 'text-stone'} ${className}`}>Rates on request</p>
  }
  return (
    <p className={`flex items-baseline gap-2 ${className}`}>
      {prefix && <span className={`eyebrow text-[0.6rem] ${dark ? 'text-ivory/60' : 'text-mist'}`}>{prefix}</span>}
      <span className={`font-display ${sizes[size]} ${dark ? 'text-ivory' : 'text-charcoal'}`}>{formatted}</span>
      <span className={`text-xs ${dark ? 'text-ivory/60' : 'text-stone'}`}>/ night</span>
    </p>
  )
}
