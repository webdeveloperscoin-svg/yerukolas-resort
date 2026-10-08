import { useEffect } from 'react'
import { site } from '../config/site'

/**
 * Per-page <title>, meta description, canonical link, Open Graph and robots tags
 * for the single-page app. The canonical/OG URL uses VITE_SITE_URL (your live
 * domain, e.g. https://www.example.com) when set, otherwise the current origin.
 */
const SITE_URL = (import.meta.env.VITE_SITE_URL || '').replace(/\/+$/, '')
export const DEFAULT_DESCRIPTION =
  'Yerukola’s Resort at Ranipeta Junction, Paralakhemundi, Gajapati, Odisha. Garden cottages, outdoor pools and open lawns beneath the hills. Book direct — pay in cash at the resort.'

function setMeta(attr, key, content) {
  let el = document.head.querySelector(`meta[${attr}="${key}"]`)
  if (content == null) {
    el?.remove()
    return
  }
  if (!el) {
    el = document.createElement('meta')
    el.setAttribute(attr, key)
    document.head.appendChild(el)
  }
  el.setAttribute('content', content)
}

function setCanonical(href) {
  let el = document.head.querySelector('link[rel="canonical"]')
  if (!el) {
    el = document.createElement('link')
    el.rel = 'canonical'
    document.head.appendChild(el)
  }
  el.href = href
}

export function absoluteUrl(path = '/') {
  const origin = SITE_URL || (typeof window !== 'undefined' ? window.location.origin : '')
  return `${origin}${path.startsWith('/') ? path : `/${path}`}`
}

export function applySeo({ title, description = DEFAULT_DESCRIPTION, path, image = '/images/hero.jpg', noindex = false }) {
  const full = title ? `${title} · ${site.name}` : `${site.name} · Paralakhemundi, Odisha`
  document.title = full
  setMeta('name', 'description', description)
  setMeta('name', 'robots', noindex ? 'noindex, nofollow' : null)
  const url = absoluteUrl(path ?? window.location.pathname)
  setCanonical(url)
  setMeta('property', 'og:title', full)
  setMeta('property', 'og:description', description)
  setMeta('property', 'og:url', url)
  setMeta('property', 'og:image', /^https?:/.test(image) ? image : absoluteUrl(image))
  setMeta('name', 'twitter:title', full)
  setMeta('name', 'twitter:description', description)
}

/** useSeo({ title, description, path, image, noindex }) — re-applied when the values change. */
export function useSeo(meta) {
  const key = JSON.stringify(meta)
  useEffect(() => {
    if (meta) applySeo(meta)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
}

/** Titles and descriptions of the fixed public pages (detail pages set their own). */
export const PAGE_SEO = {
  '/': { title: null, description: DEFAULT_DESCRIPTION },
  '/rooms': { title: 'Rooms & cottages', description: 'Garden cottages, poolside rooms and family rooms at Yerukola’s Resort, Paralakhemundi. See prices, capacity and amenities, and book direct.' },
  '/rooms/physical': { title: 'Our 7 rooms', description: 'Meet each of the seven rooms at Yerukola’s Resort, Paralakhemundi — photos, room type and what to expect.' },
  '/amenities': { title: 'Amenities', description: 'Outdoor pools, open lawns, parking and more at Yerukola’s Resort, Ranipeta Junction, Paralakhemundi, Odisha.' },
  '/function-hall': { title: 'Function Hall', description: 'Host weddings, receptions, birthdays and meetings in the function hall at Yerukola’s Resort, Paralakhemundi. Check availability and send a request.' },
  '/gallery': { title: 'Gallery', description: 'Photos of the cottages, pools, lawns and function hall at Yerukola’s Resort, Paralakhemundi, Odisha.' },
  '/about': { title: 'About the resort', description: 'The story of Yerukola’s Resort — a garden retreat beneath the hills at Ranipeta Junction, Paralakhemundi, Gajapati, Odisha.' },
  '/contact': { title: 'Contact & directions', description: 'Call, WhatsApp or find your way to Yerukola’s Resort at Ranipeta Junction, Paralakhemundi, Gajapati, Odisha.' },
  '/booking': { title: 'Book your stay', description: 'Request a booking at Yerukola’s Resort. Pay in cash at the resort.', noindex: true },
  '/booking/confirmation': { title: 'Booking request received', noindex: true },
}
