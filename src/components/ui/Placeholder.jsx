import { SHOW_PLACEHOLDERS } from '../../config/site'

/**
 * Small marker for content that still needs real data.
 * Visible only when VITE_SHOW_PLACEHOLDERS=true (on in `npm run dev`).
 */
export default function Placeholder({ label = 'Placeholder', tone = 'light', className = '' }) {
  if (!SHOW_PLACEHOLDERS) return null
  return (
    <span
      className={`inline-flex items-center border border-dashed px-2 py-0.5 align-middle font-sans text-[0.58rem] font-semibold uppercase tracking-[0.18em] ${
        tone === 'dark' ? 'border-gold-soft/70 text-gold-soft' : 'border-gold-deep/60 text-gold-deep'
      } ${className}`}
      title="Placeholder content — replace with confirmed details"
    >
      {label}
    </span>
  )
}
