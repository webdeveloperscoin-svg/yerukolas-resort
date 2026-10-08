/**
 * Website colour themes (presentation only). The admin picks one in
 * Admin → Appearance; it is stored in Supabase (site_sections "appearance")
 * and applied to the public website as <html data-theme="…">.
 *
 * Each theme only re-points the design tokens declared in src/index.css
 * (--color-ivory, --color-gold, --color-charcoal …) plus the button corner
 * radius — layouts, type and imagery stay the same. "none" = the original
 * Yerukola’s design (no overrides).
 *
 * `swatches` is only for the admin cards: [background, surface, accent, deep tone].
 */
export const THEMES = [
  {
    key: 'none',
    name: 'None',
    description: 'The original Yerukola’s look — warm ivory, charcoal and muted gold.',
    swatches: ['#f8f5ef', '#fcfaf6', '#bf9d67', '#1d1c1a'],
  },
  {
    key: 'ivory-gold',
    name: 'Ivory + Gold',
    description: 'Brighter ivory with a richer antique gold and espresso tones.',
    swatches: ['#fbf8f1', '#fffdf8', '#c19a52', '#2a2318'],
  },
  {
    key: 'forest-cream',
    name: 'Forest + Cream',
    description: 'Soft cream grounds with deep forest greens and brass details.',
    swatches: ['#f5f0e4', '#faf7ee', '#a99260', '#1e3326'],
  },
  {
    key: 'midnight-champagne',
    name: 'Midnight + Champagne',
    description: 'Cool ivory, midnight blue for depth and a champagne accent.',
    swatches: ['#f6f4ef', '#fbfaf7', '#cdb88a', '#141c2e'],
  },
  {
    key: 'sand-olive',
    name: 'Sand + Olive',
    description: 'Sun-warmed sand with olive greens — earthy and relaxed.',
    swatches: ['#f4eee3', '#faf6ee', '#a5a065', '#34361f'],
  },
  {
    key: 'ocean-ivory',
    name: 'Ocean + Ivory',
    description: 'Clean ivory with sea-glass blues and deep ocean tones.',
    swatches: ['#f8f6f1', '#fcfbf8', '#86aab5', '#16323d'],
  },
]

export const THEME_KEYS = THEMES.map((t) => t.key)
export const DEFAULT_THEME = 'none'
export const isTheme = (key) => THEME_KEYS.includes(key)

const STORAGE_KEY = 'yr-theme'

/** Sets the theme on <html>. "none" removes the attribute (original design). */
export function applyTheme(key) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (!key || key === DEFAULT_THEME || !isTheme(key)) delete root.dataset.theme
  else root.dataset.theme = key
}

/** Last theme this browser saw — applied before the first paint to avoid a colour flash. */
export function rememberedTheme() {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    return isTheme(v) ? v : DEFAULT_THEME
  } catch {
    return DEFAULT_THEME
  }
}

export function rememberTheme(key) {
  try {
    localStorage.setItem(STORAGE_KEY, isTheme(key) ? key : DEFAULT_THEME)
  } catch {
    /* storage unavailable — the theme still applies after the content loads */
  }
}
