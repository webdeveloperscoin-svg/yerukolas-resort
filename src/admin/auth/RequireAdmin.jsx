import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from './AuthProvider'
import { AdminButton, FullPageMessage, Spinner } from '../components/ui'

/**
 * Gate for every /admin page except /admin/login.
 * Not signed in (or not an admin) → redirected to /admin/login, remembering
 * where they were going so they land there after signing in.
 */
export default function RequireAdmin({ children }) {
  const { status, error, retry, signOut } = useAuth()
  const location = useLocation()

  if (status === 'admin') return children

  if (status === 'loading' || status === 'checking') {
    return (
      <FullPageMessage>
        <Spinner label="Checking your session…" />
      </FullPageMessage>
    )
  }

  if (status === 'error') {
    return (
      <FullPageMessage
        title="We couldn’t confirm your access"
        message={error?.message || 'Please check your internet connection and try again.'}
      >
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <AdminButton variant="dark" size="md" onClick={retry}>
            Try again
          </AdminButton>
          <AdminButton size="md" onClick={signOut}>
            Sign out
          </AdminButton>
        </div>
      </FullPageMessage>
    )
  }

  // signed_out | unconfigured
  const from = `${location.pathname}${location.search}`
  return <Navigate to="/admin/login" replace state={from !== '/admin' ? { from } : undefined} />
}
