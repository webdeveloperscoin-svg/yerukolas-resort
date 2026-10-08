import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Loads admin data. Unlike the public hooks nothing is cached between pages,
 * so staff always see the current state and nothing outlives a logout.
 *
 *   const { data, loading, error, reload } = useAdminQuery(() => listRooms(), [])
 *
 * `deps` work like useEffect's. While a reload of the same query runs, the
 * previous data stays on screen; when the deps change it is cleared.
 */
export function useAdminQuery(loader, deps) {
  const key = JSON.stringify(deps)
  const [state, setState] = useState({ key, data: undefined, loading: true, error: null })
  const [nonce, setNonce] = useState(0)
  const loaderRef = useRef(loader)
  loaderRef.current = loader

  useEffect(() => {
    let active = true
    setState((s) => (s.key === key ? { ...s, loading: true, error: null } : { key, data: undefined, loading: true, error: null }))
    loaderRef.current().then(
      (data) => active && setState({ key, data, loading: false, error: null }),
      (error) => {
        if (!active) return
        console.error('[admin]', error.cause ?? error)
        setState((s) => ({ key, data: s.key === key ? s.data : undefined, loading: false, error }))
      },
    )
    return () => {
      active = false
    }
  }, [key, nonce])

  const reload = useCallback(() => setNonce((n) => n + 1), [])
  const current = state.key === key ? state : { key, data: undefined, loading: true, error: null }
  return { ...current, reload }
}

/** Sets the browser tab title for an admin page. */
export function useAdminTitle(title) {
  useEffect(() => {
    const previous = document.title
    document.title = `${title} · Admin · Yerukola’s Resort`
    return () => {
      document.title = previous
    }
  }, [title])
}
