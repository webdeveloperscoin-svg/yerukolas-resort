import { useEffect } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { useTheme } from '../../hooks/useResortData'
import { applyTheme, isTheme, rememberTheme } from '../../config/themes'
import Navbar from './Navbar'
import Footer from './Footer'
import ScrollToTop from './ScrollToTop'
import { PAGE_SEO, applySeo } from '../../lib/seo'

/**
 * Applies the website theme saved in Admin → Appearance. `?theme-preview=<key>`
 * shows another theme in this tab only (used by the admin's “Preview on website”).
 * The admin area itself always keeps its own neutral look.
 */
function useWebsiteTheme() {
  const { theme, loading } = useTheme()
  const { search } = useLocation()
  const preview = new URLSearchParams(search).get('theme-preview')
  useEffect(() => {
    if (isTheme(preview)) return applyTheme(preview)
    if (loading) return undefined
    applyTheme(theme)
    rememberTheme(theme)
    return undefined
  }, [theme, loading, preview])
  useEffect(() => () => applyTheme(null), []) // leaving the public site (e.g. to /admin)
}

/** Title, description and canonical for the fixed pages; detail pages and the 404 set their own. */
function useRouteSeo() {
  const { pathname } = useLocation()
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : '/'
  useEffect(() => {
    const meta = PAGE_SEO[path]
    if (meta) applySeo({ ...meta, path })
  }, [path])
}

export default function Layout() {
  useWebsiteTheme()
  useRouteSeo()
  return (
    <div className="flex min-h-svh flex-col">
      <ScrollToTop />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[70] focus:bg-charcoal focus:px-4 focus:py-2 focus:text-ivory"
      >
        Skip to content
      </a>
      <Navbar />
      <main id="main" className="flex-1">
        <Outlet />
      </main>
      <Footer />
    </div>
  )
}
