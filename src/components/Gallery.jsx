import { useCallback, useEffect, useRef, useState } from 'react'
import { X, ChevronLeft, ChevronRight, Maximize2 } from 'lucide-react'
import { useLockBodyScroll } from '../hooks/useLockBodyScroll'
import Reveal from './ui/Reveal'

/** Editorial grid spans, keyed by each image's `layout` hint. */
const SPANS = {
  feature: 'col-span-2 row-span-2 md:col-span-8 md:row-span-2',
  third: 'col-span-1 md:col-span-4',
  medium: 'col-span-1 md:col-span-5',
  wide: 'col-span-1 md:col-span-7',
  tall: 'col-span-1 row-span-2 md:col-span-4 md:row-span-2',
  panorama: 'col-span-2 md:col-span-8',
  full: 'col-span-2 row-span-2 md:col-span-12 md:row-span-1',
}

/**
 * Editorial image mosaic with a full-screen lightbox.
 * Pass `images` from useGallery(); each may carry a `layout` hint.
 */
export default function Gallery({ images, className = '' }) {
  const [active, setActive] = useState(null)

  return (
    <>
      <div
        className={`grid grid-flow-dense auto-rows-[150px] grid-cols-2 gap-2 sm:auto-rows-[210px] sm:gap-3 md:grid-cols-12 md:auto-rows-[200px] lg:auto-rows-[250px] lg:gap-4 ${className}`}
      >
        {images.map((img, i) => (
          <Reveal key={img.id} delay={(i % 3) * 70} className={`${SPANS[img.layout] || SPANS.third}`}>
            <button
              type="button"
              onClick={() => setActive(i)}
              className="group relative block h-full w-full overflow-hidden bg-sand text-left"
              aria-label={`Open image: ${img.caption || img.alt}`}
            >
              <img
                src={img.src}
                alt={img.alt}
                loading="lazy"
                className="h-full w-full object-cover transition-transform duration-[1400ms] ease-[var(--ease-luxe)] group-hover:scale-[1.04]"
              />
              <span
                aria-hidden
                className="absolute inset-0 bg-linear-to-t from-charcoal/55 via-transparent to-transparent opacity-0 transition-opacity duration-500 group-hover:opacity-100"
              />
              {img.caption && (
                <span className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-4 p-4 text-ivory opacity-0 transition-all duration-500 group-hover:opacity-100 sm:p-5">
                  <span className="font-display text-lg leading-tight italic sm:text-xl">{img.caption}</span>
                  <Maximize2 size={16} strokeWidth={1.4} className="shrink-0" />
                </span>
              )}
            </button>
          </Reveal>
        ))}
      </div>
      {active !== null && <Lightbox images={images} index={active} onChange={setActive} onClose={() => setActive(null)} />}
    </>
  )
}

export function Lightbox({ images, index, onChange, onClose }) {
  const closeRef = useRef(null)
  const touchX = useRef(null)
  useLockBodyScroll(true)
  const count = images.length
  const img = images[index]

  const go = useCallback((dir) => onChange((index + dir + count) % count), [index, count, onChange])

  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowRight') go(1)
      if (e.key === 'ArrowLeft') go(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go, onClose])

  const ctrl =
    'h-12 w-12 items-center justify-center text-ivory/80 transition-colors hover:text-ivory focus-visible:text-ivory'

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Image viewer"
      className="fixed inset-0 z-[80] flex animate-fade-in flex-col bg-charcoal"
      onTouchStart={(e) => (touchX.current = e.touches[0].clientX)}
      onTouchEnd={(e) => {
        if (touchX.current == null) return
        const dx = e.changedTouches[0].clientX - touchX.current
        if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1)
        touchX.current = null
      }}
    >
      <div className="flex items-center justify-between px-4 py-3 sm:px-8 sm:py-5">
        <p className="eyebrow text-ivory/50">
          {String(index + 1).padStart(2, '0')} <span className="text-ivory/25">/ {String(count).padStart(2, '0')}</span>
        </p>
        <button ref={closeRef} type="button" onClick={onClose} className={`${ctrl} inline-flex`} aria-label="Close viewer">
          <X size={24} strokeWidth={1.2} />
        </button>
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center px-4 sm:px-24" onClick={onClose}>
        <img
          key={img.id}
          src={img.src}
          alt={img.alt}
          onClick={(e) => e.stopPropagation()}
          className="max-h-full w-auto max-w-full animate-fade-in object-contain"
          style={{ maxWidth: img.width ? `min(100%, ${Math.round(img.width * 1.15)}px)` : undefined }}
        />
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            go(-1)
          }}
          className={`${ctrl} absolute left-2 hidden sm:inline-flex`}
          aria-label="Previous image"
        >
          <ChevronLeft size={30} strokeWidth={1} />
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            go(1)
          }}
          className={`${ctrl} absolute right-2 hidden sm:inline-flex`}
          aria-label="Next image"
        >
          <ChevronRight size={30} strokeWidth={1} />
        </button>
      </div>

      <div className="flex items-center justify-between gap-4 px-4 py-5 sm:justify-center sm:px-8 sm:py-7">
        <button type="button" onClick={() => go(-1)} className={`${ctrl} inline-flex sm:hidden`} aria-label="Previous image">
          <ChevronLeft size={26} strokeWidth={1} />
        </button>
        <p className="text-center font-display text-xl text-ivory/90 italic">{img.caption || img.alt}</p>
        <button type="button" onClick={() => go(1)} className={`${ctrl} inline-flex sm:hidden`} aria-label="Next image">
          <ChevronRight size={26} strokeWidth={1} />
        </button>
      </div>
    </div>
  )
}
