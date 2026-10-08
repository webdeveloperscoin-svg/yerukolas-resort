import { useEffect, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { Menu, X, Phone, MessageCircle } from 'lucide-react'
import Wordmark from './Wordmark'
import Button from '../ui/Button'
import { navLinks, whatsappLink } from '../../config/site'
import { useContact } from '../../hooks/useResortData'
import { useLockBodyScroll } from '../../hooks/useLockBodyScroll'

/** Pages that open with a full-bleed image — the navbar is transparent over them. */
const IMAGE_HEADER_ROUTES = ['/', '/rooms', '/rooms/physical', '/amenities', '/function-hall', '/gallery', '/about', '/contact']

export default function Navbar() {
  const { pathname } = useLocation()
  const { contact } = useContact()
  const waLink = whatsappLink('Hello, I would like to enquire about a stay at Yerukola’s Resort.', contact.whatsappNumber)
  const [scrolled, setScrolled] = useState(false)
  const [open, setOpen] = useState(false)
  useLockBodyScroll(open)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => setOpen(false), [pathname])

  useEffect(() => {
    if (!open) return
    const onKey = (e) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const overImage = IMAGE_HEADER_ROUTES.includes(pathname) && !scrolled
  const light = overImage // light (ivory) text over imagery

  return (
    <>
      <header
        className={`fixed inset-x-0 top-0 z-50 animate-fade-in transition-[background-color,box-shadow,padding] duration-500 ${
          overImage
            ? 'bg-transparent py-6 sm:py-7'
            : 'bg-ivory/95 py-3.5 shadow-[0_1px_0_rgba(29,28,26,0.08)] backdrop-blur-sm sm:py-4'
        }`}
      >
        {overImage && (
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-linear-to-b from-charcoal/45 to-transparent" />
        )}
        <nav className="relative mx-auto flex max-w-7xl items-center justify-between gap-6 px-6 sm:px-10" aria-label="Main">
          <Wordmark tone={light ? 'dark' : 'light'} />

          <ul className="hidden items-center gap-6 lg:flex xl:gap-9">
            {navLinks.map((link) => (
              <li key={link.to}>
                <NavLink
                  to={link.to}
                  end={link.end}
                  className={({ isActive }) =>
                    `relative py-2 font-sans text-[0.68rem] font-medium uppercase tracking-[0.26em] transition-colors after:absolute after:inset-x-0 after:-bottom-0.5 after:h-px after:origin-left after:scale-x-0 after:transition-transform after:duration-300 hover:after:scale-x-100 ${
                      light ? 'text-ivory/85 hover:text-ivory after:bg-gold-soft' : 'text-ink/75 hover:text-charcoal after:bg-gold'
                    } ${isActive ? (light ? 'text-ivory! after:scale-x-100' : 'text-charcoal! after:scale-x-100') : ''}`
                  }
                >
                  {link.label}
                </NavLink>
              </li>
            ))}
          </ul>

          <div className="flex items-center gap-3">
            <div className="hidden sm:block">
              <Button to="/booking" variant={light ? 'light' : 'dark'} size="sm">
                Book Now
              </Button>
            </div>
            <button
              type="button"
              onClick={() => setOpen(true)}
              className={`-mr-2 inline-flex h-11 w-11 items-center justify-center lg:hidden ${light ? 'text-ivory' : 'text-charcoal'}`}
              aria-label="Open menu"
              aria-expanded={open}
              aria-controls="mobile-menu"
            >
              <Menu size={24} strokeWidth={1.3} />
            </button>
          </div>
        </nav>
      </header>

      {/* Mobile menu */}
      <div
        id="mobile-menu"
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        className={`fixed inset-0 z-[60] flex flex-col bg-charcoal text-ivory transition-opacity duration-400 lg:hidden ${
          open ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
        <div className="flex items-center justify-between px-6 py-6 sm:px-10">
          <Wordmark tone="dark" tabIndex={open ? 0 : -1} />
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="-mr-2 inline-flex h-11 w-11 items-center justify-center text-ivory"
            aria-label="Close menu"
            tabIndex={open ? 0 : -1}
          >
            <X size={24} strokeWidth={1.3} />
          </button>
        </div>

        <ul className="flex flex-1 flex-col justify-center gap-1 px-6 sm:px-10">
          {navLinks.map((link, i) => (
            <li
              key={link.to}
              className={`transition-all duration-500 ${open ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0'}`}
              style={{ transitionDelay: open ? `${80 + i * 45}ms` : '0ms' }}
            >
              <NavLink
                to={link.to}
                end={link.end}
                tabIndex={open ? 0 : -1}
                className={({ isActive }) =>
                  `flex items-baseline gap-5 py-2 font-display text-[2.6rem] leading-tight font-light transition-colors sm:text-5xl ${
                    isActive ? 'text-gold-soft' : 'text-ivory hover:text-gold-soft'
                  }`
                }
              >
                <span className="w-6 font-sans text-[0.65rem] tracking-[0.2em] text-ivory/40">0{i + 1}</span>
                {link.label}
              </NavLink>
            </li>
          ))}
        </ul>

        <div className="border-t border-ivory/10 px-6 pt-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-10">
          <Button to="/booking" variant="primary" size="lg" className="w-full" tabIndex={open ? 0 : -1}>
            Book Now
          </Button>
          <div className="mt-5 grid grid-cols-2 gap-3 text-[0.7rem] font-medium tracking-[0.18em] uppercase">
            {contact.phoneHref && (
              <a href={contact.phoneHref} tabIndex={open ? 0 : -1} className="flex items-center justify-center gap-2 border border-ivory/15 py-3.5 text-ivory/85">
                <Phone size={15} strokeWidth={1.5} /> Call
              </a>
            )}
            {waLink && (
            <a
              href={waLink}
              target="_blank"
              rel="noopener noreferrer"
              tabIndex={open ? 0 : -1}
              className="flex items-center justify-center gap-2 border border-ivory/15 py-3.5 text-ivory/85"
            >
              <MessageCircle size={15} strokeWidth={1.5} /> WhatsApp
            </a>
            )}
          </div>
        </div>
      </div>
    </>
  )
}
