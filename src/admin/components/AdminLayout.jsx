import { useEffect, useState } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { ChartColumn, BedDouble, Building2, CalendarCheck, CalendarDays, Images, PenLine, Sparkles, ExternalLink, FileText, LayoutDashboard, LogOut, Menu, Settings, Users, X, Palette } from 'lucide-react'
import { useAuth } from '../auth/AuthProvider'
import { initials } from '../format'

const NAV = [
  { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/admin/bookings', label: 'Bookings', icon: CalendarCheck },
  { to: '/admin/availability', label: 'Availability', icon: CalendarDays },
  { to: '/admin/rooms', label: 'Rooms', icon: BedDouble },
  { to: '/admin/function-hall', label: 'Function Hall', icon: Building2 },
  { to: '/admin/guests', label: 'Guests', icon: Users },
  { to: '/admin/invoices', label: 'Billing & Invoices', icon: FileText },
  { to: '/admin/reports', label: 'Reports', icon: ChartColumn },
  { to: '/admin/content', label: 'Content', icon: PenLine },
  { to: '/admin/amenities', label: 'Amenities', icon: Sparkles },
  { to: '/admin/gallery', label: 'Gallery', icon: Images },
  { to: '/admin/appearance', label: 'Appearance', icon: Palette },
  { to: '/admin/settings', label: 'Settings', icon: Settings },
]

function Brand() {
  return (
    <Link to="/admin" className="group flex flex-col leading-none" aria-label="Yerukola’s Resort admin — dashboard">
      <span className="font-display text-[1.45rem] font-medium tracking-[0.16em] text-ivory">YERUKOLA’S</span>
      <span className="mt-1.5 flex items-center gap-2 font-sans text-[0.52rem] font-semibold tracking-[0.5em] text-gold-soft">
        <span aria-hidden className="h-px w-4 bg-gold-soft/60" />
        RESORT
      </span>
    </Link>
  )
}

function Sidebar({ onNavigate }) {
  const { staff, signOut } = useAuth()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [signingOut, setSigningOut] = useState(false)
  const isActive = (to, end) => (end ? pathname === to || pathname === `${to}/` : pathname === to || pathname.startsWith(`${to}/`))

  const logout = async () => {
    setSigningOut(true)
    await signOut()
    navigate('/admin/login', { replace: true })
  }

  return (
    <div className="flex h-full flex-col bg-charcoal text-ivory">
      <div className="px-7 pt-8 pb-7">
        <Brand />
        <p className="mt-4 text-[0.68rem] tracking-[0.18em] text-ivory/45 uppercase">Resort management</p>
      </div>

      <nav aria-label="Admin" className="flex-1 overflow-y-auto px-3">
        <ul className="space-y-0.5">
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <li key={to}>
              <Link
                to={to}
                onClick={onNavigate}
                aria-current={isActive(to, end) ? 'page' : undefined}
                className={`relative flex items-center gap-3 rounded-[3px] px-4 py-2.5 text-[0.88rem] transition-colors ${
                  isActive(to, end) ? 'bg-ivory/[0.07] text-ivory' : 'text-ivory/60 hover:bg-ivory/[0.04] hover:text-ivory'
                }`}
              >
                {isActive(to, end) && <span aria-hidden className="absolute top-2 bottom-2 left-0 w-[2px] bg-gold" />}
                <Icon aria-hidden size={17} strokeWidth={1.6} className={isActive(to, end) ? 'text-gold-soft' : ''} />
                {label}
              </Link>
            </li>
          ))}
        </ul>
        <a
          href="/"
          target="_blank"
          rel="noopener noreferrer"
          className="mt-6 flex items-center gap-3 px-4 py-2 text-[0.8rem] text-ivory/45 transition-colors hover:text-ivory"
        >
          <ExternalLink aria-hidden size={15} strokeWidth={1.6} />
          View website
        </a>
      </nav>

      <div className="border-t border-ivory/10 px-5 py-5">
        <div className="flex items-center gap-3" data-testid="admin-user">
          <span
            aria-hidden
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gold/90 text-[0.75rem] font-semibold text-charcoal"
          >
            {initials(staff?.full_name)}
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm text-ivory">{staff?.full_name}</p>
            <p className="truncate text-[0.72rem] text-ivory/45">{staff?.email || 'Administrator'}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={logout}
          disabled={signingOut}
          className="mt-4 flex w-full items-center justify-center gap-2 rounded-[3px] border border-ivory/15 py-2 text-[0.8rem] text-ivory/80 transition-colors hover:border-ivory/40 hover:text-ivory disabled:opacity-50"
        >
          <LogOut aria-hidden size={15} strokeWidth={1.6} />
          {signingOut ? 'Signing out…' : 'Log out'}
        </button>
      </div>
    </div>
  )
}

/** Admin shell: fixed sidebar on wide screens, slide-in drawer on tablets and phones. */
export default function AdminLayout() {
  const [open, setOpen] = useState(false)
  const location = useLocation()
  const { staff } = useAuth()

  useEffect(() => {
    setOpen(false)
    window.scrollTo(0, 0)
  }, [location.pathname])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <div className="min-h-svh bg-ivory print:bg-white">
      {/* Wide screens */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 lg:block print:hidden!">
        <Sidebar />
      </aside>

      {/* Tablet / phone top bar */}
      <div className="sticky top-0 z-30 flex h-14 items-center justify-between bg-charcoal px-4 text-ivory lg:hidden print:hidden">
        <button type="button" onClick={() => setOpen(true)} aria-label="Open menu" className="-ml-1 p-2">
          <Menu size={20} strokeWidth={1.6} />
        </button>
        <span className="font-display text-lg tracking-[0.16em]">YERUKOLA’S RESORT</span>
        <span
          aria-hidden
          className="flex h-8 w-8 items-center justify-center rounded-full bg-gold/90 text-[0.7rem] font-semibold text-charcoal"
        >
          {initials(staff?.full_name)}
        </span>
      </div>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button type="button" aria-label="Close menu" className="absolute inset-0 bg-charcoal/50" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-72 max-w-[85vw] shadow-2xl">
            <Sidebar onNavigate={() => setOpen(false)} />
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close menu"
              className="absolute top-4 right-3 p-2 text-ivory/70 hover:text-ivory"
            >
              <X size={18} />
            </button>
          </div>
        </div>
      )}

      <main id="admin-main" className="lg:pl-64 print:pl-0!">
        <div className="mx-auto max-w-7xl px-5 py-7 sm:px-8 lg:px-10 lg:py-10 print:max-w-none print:p-0!">
          <Outlet />
        </div>
      </main>
    </div>
  )
}
