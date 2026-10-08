import { useState } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { ArrowLeft, Eye, EyeOff, LoaderCircle, Lock, Mail } from 'lucide-react'
import { useAuth } from '../auth/AuthProvider'
import { useAdminTitle } from '../useAdminQuery'

const inputWrap =
  'mt-2 flex h-12 items-center gap-3 rounded-[3px] bg-paper px-4 ring-1 transition-shadow focus-within:ring-gold'
const input = 'w-full min-w-0 bg-transparent text-[0.95rem] text-charcoal placeholder:text-mist focus:outline-none'

/**
 * /admin/login — email + password through Supabase Auth.
 * No sign-up: staff accounts are created by the owner in Supabase.
 */
export default function Login() {
  useAdminTitle('Sign in')
  const { status, notice, info, signIn } = useAuth()
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const from = typeof location.state?.from === 'string' && location.state.from.startsWith('/admin') ? location.state.from : '/admin'
  if (status === 'admin') return <Navigate to={from} replace />

  const busy = submitting || status === 'checking'
  const signedOut = info && !formError && !notice

  const submit = async (e) => {
    e.preventDefault()
    if (busy || status === 'loading') return
    const next = {}
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) next.email = 'Enter your email address'
    if (!password) next.password = 'Enter your password'
    setErrors(next)
    setFormError('')
    if (Object.keys(next).length) return
    setSubmitting(true)
    const message = await signIn(email, password)
    setSubmitting(false)
    if (message) setFormError(message)
    // On success the auth state changes; this page then redirects (or shows why access was refused).
  }

  const message = formError || notice

  return (
    <div className="grid min-h-svh bg-ivory lg:grid-cols-[1.1fr_1fr]">
      <div className="relative hidden overflow-hidden lg:block">
        <img src="/images/hero.webp" alt="" className="absolute inset-0 h-full w-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-charcoal/85 via-charcoal/35 to-charcoal/20" />
        <div className="absolute inset-x-12 bottom-12 text-ivory">
          <p className="font-display text-[2.6rem] leading-none font-medium tracking-[0.14em]">YERUKOLA’S</p>
          <p className="mt-2 flex items-center gap-3 text-[0.62rem] font-semibold tracking-[0.6em] text-gold-soft">
            <span aria-hidden className="h-px w-6 bg-gold-soft/60" />
            RESORT
          </p>
          <p className="mt-8 max-w-sm text-sm leading-relaxed text-ivory/75">
            Resort management — bookings, rooms and guests in one place.
          </p>
        </div>
      </div>

      <div className="flex flex-col px-6 py-10 sm:px-12">
        <Link to="/" className="inline-flex items-center gap-2 self-start text-xs text-stone hover:text-charcoal">
          <ArrowLeft size={14} /> Back to website
        </Link>

        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-12">
          <div className="lg:hidden">
            <p className="font-display text-2xl font-medium tracking-[0.16em] text-charcoal">YERUKOLA’S RESORT</p>
          </div>
          <p className="eyebrow mt-8 text-[0.62rem] text-gold-deep lg:mt-0">Staff only</p>
          <h1 className="mt-3 text-4xl font-normal">Admin sign in</h1>
          <p className="mt-3 text-sm text-stone">Sign in with the staff account created for you by the resort owner.</p>

          {status === 'unconfigured' ? (
            <div role="alert" className="mt-8 rounded-[3px] bg-danger/8 px-4 py-3 text-sm text-danger">
              The admin area isn’t connected to Supabase. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to
              .env.local and restart.
            </div>
          ) : (
            <form onSubmit={submit} noValidate className="mt-8 space-y-5" aria-label="Admin sign in">
              {message && (
                <div role="alert" className="rounded-[3px] bg-danger/8 px-4 py-3 text-sm text-danger">
                  {message}
                </div>
              )}
              {signedOut && (
                <div role="status" className="rounded-[3px] bg-sage/15 px-4 py-3 text-sm text-forest">
                  {info}
                </div>
              )}

              <div>
                <label htmlFor="admin-email" className="text-[0.78rem] font-semibold text-charcoal">
                  Email
                </label>
                <div className={`${inputWrap} ${errors.email ? 'ring-danger/60' : 'ring-charcoal/12'}`}>
                  <Mail aria-hidden size={16} className="shrink-0 text-mist" />
                  <input
                    id="admin-email"
                    type="email"
                    autoComplete="username"
                    autoFocus
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className={input}
                    placeholder="you@example.com"
                    aria-invalid={Boolean(errors.email)}
                  />
                </div>
                {errors.email && <p className="mt-1.5 text-xs text-danger">{errors.email}</p>}
              </div>

              <div>
                <label htmlFor="admin-password" className="text-[0.78rem] font-semibold text-charcoal">
                  Password
                </label>
                <div className={`${inputWrap} ${errors.password ? 'ring-danger/60' : 'ring-charcoal/12'}`}>
                  <Lock aria-hidden size={16} className="shrink-0 text-mist" />
                  <input
                    id="admin-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={input}
                    aria-invalid={Boolean(errors.password)}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="text-mist hover:text-charcoal"
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                {errors.password && <p className="mt-1.5 text-xs text-danger">{errors.password}</p>}
              </div>

              <button
                type="submit"
                disabled={busy || status === 'loading'}
                aria-busy={busy}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-[3px] bg-charcoal text-[0.85rem] font-semibold text-ivory transition-colors hover:bg-ink hover:text-gold-soft disabled:opacity-60"
              >
                {busy && <LoaderCircle aria-hidden size={16} className="animate-spin" />}
                {busy ? 'Signing in…' : 'Sign in'}
              </button>
            </form>
          )}

          <p className="mt-10 text-xs leading-relaxed text-mist">
            Forgotten your password? Ask the resort owner to reset it in Supabase (Authentication → Users).
          </p>
        </div>
      </div>
    </div>
  )
}
