import { Link } from 'react-router-dom'

/** Text wordmark (the resort has no logo yet). */
export default function Wordmark({ tone = 'light', size = 'md', className = '', ...rest }) {
  const dark = tone === 'dark'
  return (
    <Link to="/" aria-label="Yerukola’s Resort — home" className={`group inline-flex flex-col leading-none ${className}`} {...rest}>
      <span
        className={`font-display font-medium tracking-[0.16em] transition-colors ${
          size === 'lg' ? 'text-3xl' : 'text-[1.35rem] sm:text-2xl'
        } ${dark ? 'text-ivory' : 'text-charcoal'}`}
      >
        YERUKOLA’S
      </span>
      <span
        className={`mt-1 flex items-center gap-2 font-sans text-[0.55rem] font-semibold tracking-[0.62em] ${
          dark ? 'text-gold-soft' : 'text-gold-deep'
        }`}
      >
        <span aria-hidden className={`h-px w-4 ${dark ? 'bg-gold-soft/60' : 'bg-gold/70'}`} />
        RESORT
      </span>
    </Link>
  )
}
