import { Link } from 'react-router-dom'

// corners follow the website theme (--radius-btn, Admin → Appearance)
const base =
  'group rounded-[var(--radius-btn)] inline-flex items-center justify-center gap-3 whitespace-nowrap font-sans text-[0.7rem] font-semibold uppercase tracking-[0.24em] transition-colors duration-300 ease-[var(--ease-luxe)] disabled:pointer-events-none disabled:opacity-50'

const variants = {
  primary: 'bg-gold text-charcoal hover:bg-gold-soft',
  dark: 'bg-charcoal text-ivory hover:bg-ink hover:text-gold-soft',
  outline: 'border border-charcoal/25 text-charcoal hover:border-charcoal hover:bg-charcoal hover:text-ivory',
  light: 'border border-ivory/55 text-ivory hover:border-ivory hover:bg-ivory hover:text-charcoal',
  link: 'px-0! py-0! text-charcoal underline-offset-[6px] decoration-gold/70 hover:underline',
  'link-light': 'px-0! py-0! text-ivory underline-offset-[6px] decoration-gold hover:underline',
}

const sizes = {
  sm: 'h-10 px-5',
  md: 'h-12 px-7',
  lg: 'h-14 px-9',
}

/**
 * CTA button. Renders a router <Link> with `to`, an <a> with `href`,
 * otherwise a <button>.
 */
export default function Button({
  to,
  href,
  variant = 'primary',
  size = 'md',
  className = '',
  children,
  icon: Icon,
  iconPosition = 'end',
  ...rest
}) {
  const cls = `${base} ${variants[variant]} ${variant.startsWith('link') ? '' : sizes[size]} ${className}`
  const content = (
    <>
      {Icon && iconPosition === 'start' && <Icon aria-hidden size={16} strokeWidth={1.5} />}
      <span>{children}</span>
      {Icon && iconPosition === 'end' && (
        <Icon
          aria-hidden
          size={16}
          strokeWidth={1.5}
          className="transition-transform duration-300 group-hover:translate-x-0.5"
        />
      )}
    </>
  )
  if (to) {
    return (
      <Link to={to} className={cls} {...rest}>
        {content}
      </Link>
    )
  }
  if (href) {
    const external = /^https?:/.test(href)
    return (
      <a href={href} className={cls} {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})} {...rest}>
        {content}
      </a>
    )
  }
  return (
    <button type="button" className={cls} {...rest}>
      {content}
    </button>
  )
}
