import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { getStaffProfile } from '../api'

/**
 * Admin authentication (Supabase Auth, email + password).
 *
 * A signed-in user is let into the admin area only when their own row in
 * public.staff exists, is active and has role 'admin' — the same rule the
 * database's is_admin() uses for row-level security. Anyone else is signed
 * straight back out. There is no sign-up here: accounts are created by the
 * owner in the Supabase dashboard (see README).
 *
 * status: 'unconfigured' | 'loading' | 'signed_out' | 'checking' | 'admin' | 'error'
 */
const AuthContext = createContext(null)

const DENIED = 'This account doesn’t have admin access. Please sign in with a staff account.'
const DEACTIVATED = 'This admin account has been deactivated. Please contact the resort owner.'

function friendlySignInError(error) {
  const message = error?.message || ''
  const code = error?.code || ''
  if (code === 'invalid_credentials' || /invalid login credentials/i.test(message)) return 'Email or password is incorrect.'
  if (code === 'email_not_confirmed' || /not confirmed/i.test(message))
    return 'This email address hasn’t been confirmed yet. Confirm it in Supabase (Authentication → Users).'
  if (error?.status === 429 || /rate limit|too many/i.test(message)) return 'Too many attempts. Please wait a few minutes and try again.'
  if (error?.name === 'AuthRetryableFetchError' || /fetch|network|load failed/i.test(message))
    return 'We couldn’t reach the server. Please check your internet connection.'
  return 'Sign-in failed. Please try again.'
}

/** Last resort if the sign-out request can't reach the server: forget the session in this browser. */
function forgetStoredSession() {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith('sb-') && k.includes('auth-token')) localStorage.removeItem(k)
  } catch {
    /* storage unavailable */
  }
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(undefined) // undefined = not known yet
  const [staff, setStaff] = useState(null)
  const [status, setStatus] = useState(supabase ? 'loading' : 'unconfigured')
  const [notice, setNotice] = useState('') // why access was refused
  const [info, setInfo] = useState('') // e.g. 'You have been signed out.'
  const [error, setError] = useState(null)
  const [attempt, setAttempt] = useState(0)

  // Follow the Supabase session (restored from storage, sign-in, sign-out, token refresh)
  useEffect(() => {
    if (!supabase) return undefined
    let active = true
    supabase.auth.getSession().then(
      ({ data }) => active && setSession(data?.session ?? null),
      () => active && setSession(null),
    )
    // Only store the session here: Supabase advises against calling it again inside this callback.
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next ?? null))
    return () => {
      active = false
      data?.subscription?.unsubscribe()
    }
  }, [])

  // Whenever the signed-in user changes, confirm they are an active admin
  const userId = session?.user?.id ?? null
  useEffect(() => {
    if (!supabase || session === undefined) return undefined
    if (!userId) {
      setStaff(null)
      setStatus('signed_out')
      return undefined
    }
    let active = true
    setStatus('checking')
    setError(null)
    getStaffProfile(userId).then(
      (profile) => {
        if (!active) return
        if (profile && profile.is_active && profile.role === 'admin') {
          setStaff(profile)
          setNotice('')
          setStatus('admin')
        } else {
          setStaff(null)
          setNotice(profile ? DEACTIVATED : DENIED)
          setStatus('checking') // stays out until the sign-out below lands
          supabase.auth.signOut().then(({ error: e } = {}) => {
            if (e) {
              forgetStoredSession()
              setSession(null)
            }
          })
        }
      },
      (err) => {
        if (!active) return
        setError(err)
        setStatus('error')
      },
    )
    return () => {
      active = false
    }
    // `session` only matters for the first undefined → known transition
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, session === undefined, attempt])

  const signIn = useCallback(async (email, password) => {
    if (!supabase) return 'The admin area is not connected to Supabase yet.'
    setNotice('')
    setInfo('')
    try {
      const { error: e } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
      return e ? friendlySignInError(e) : null
    } catch (e) {
      return friendlySignInError(e)
    }
  }, [])

  const signOut = useCallback(async () => {
    if (!supabase) return
    setInfo('You have been signed out.')
    let failed = false
    try {
      const { error: e } = await supabase.auth.signOut()
      failed = Boolean(e)
    } catch {
      failed = true
    }
    if (failed) {
      // Offline: make sure this browser forgets the session anyway, then start clean.
      forgetStoredSession()
      const login = import.meta.env.VITE_ROUTER_MODE === 'hash' ? '/#/admin/login' : '/admin/login'
      window.location.replace(login)
      return
    }
    setStaff(null)
    setNotice('')
  }, [])

  const value = useMemo(
    () => ({
      status,
      session,
      staff,
      notice,
      info,
      error,
      signIn,
      signOut,
      retry: () => setAttempt((a) => a + 1),
    }),
    [status, session, staff, notice, info, error, signIn, signOut],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}
