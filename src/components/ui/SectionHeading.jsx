import Reveal from './Reveal'

/**
 * Editorial section heading: eyebrow, display title, optional intro.
 * tone="dark" for use on charcoal / forest backgrounds.
 */
export default function SectionHeading({
  eyebrow,
  title,
  intro,
  align = 'left',
  tone = 'light',
  as: Heading = 'h2',
  className = '',
  children,
}) {
  const centered = align === 'center'
  const dark = tone === 'dark'
  return (
    <Reveal className={`${centered ? 'mx-auto text-center' : ''} max-w-2xl ${className}`}>
      {eyebrow && (
        <p
          className={`eyebrow flex items-center gap-4 ${centered ? 'justify-center' : ''} ${
            dark ? 'text-gold-soft' : 'text-gold-deep'
          }`}
        >
          <span aria-hidden className={`h-px w-8 ${dark ? 'bg-gold-soft/60' : 'bg-gold'}`} />
          {eyebrow}
          {centered && <span aria-hidden className={`h-px w-8 ${dark ? 'bg-gold-soft/60' : 'bg-gold'}`} />}
        </p>
      )}
      <Heading
        className={`mt-5 text-[2.4rem] leading-[1.05] font-light sm:text-5xl lg:text-[3.6rem] ${
          dark ? 'text-ivory' : 'text-charcoal'
        }`}
      >
        {title}
      </Heading>
      {intro && (
        <p className={`mt-6 text-[0.95rem] leading-relaxed sm:text-base ${dark ? 'text-ivory/70' : 'text-stone'}`}>
          {intro}
        </p>
      )}
      {children}
    </Reveal>
  )
}
