/**
 * Image-led page header used on inner pages. The navbar sits transparently on top.
 * `position` sets the image focal point (CSS object-position).
 */
export default function PageHero({ image, alt = '', position = '50% 50%', eyebrow, title, intro, size = 'md' }) {
  const heights = {
    md: 'h-[62svh] min-h-[440px] max-h-[640px]',
    sm: 'h-[54svh] min-h-[460px] max-h-[580px]',
  }
  return (
    <section className={`relative isolate flex items-end overflow-hidden bg-charcoal ${heights[size]}`}>
      <img
        src={image}
        alt={alt}
        className="absolute inset-0 -z-10 h-full w-full animate-hero-settle object-cover"
        style={{ objectPosition: position }}
      />
      <div aria-hidden className="absolute inset-0 -z-10 bg-linear-to-b from-charcoal/65 via-charcoal/35 to-charcoal/80" />
      <div className="mx-auto w-full max-w-7xl px-6 pb-14 sm:px-10 sm:pb-20">
        {eyebrow && (
          <p className="eyebrow flex animate-fade-up items-center gap-4 text-gold-soft">
            <span aria-hidden className="h-px w-8 bg-gold-soft/70" />
            {eyebrow}
          </p>
        )}
        <h1
          className="mt-5 max-w-3xl animate-fade-up text-5xl leading-[1.02] font-light text-ivory sm:text-6xl lg:text-7xl"
          style={{ animationDelay: '120ms' }}
        >
          {title}
        </h1>
        {intro && (
          <p
            className="mt-6 max-w-xl animate-fade-up text-[0.95rem] leading-relaxed text-ivory/80 sm:text-base"
            style={{ animationDelay: '240ms' }}
          >
            {intro}
          </p>
        )}
      </div>
    </section>
  )
}
