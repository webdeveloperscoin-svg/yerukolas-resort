import { Component, lazy, Suspense } from 'react'

// The admin area is a separate bundle, downloaded only when someone opens /admin.
const AdminApp = lazy(() => import('./AdminApp'))

/** If the admin bundle can't be downloaded (offline, or a new version was just deployed), offer a reload. */
class LoadBoundary extends Component {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(error) {
    console.error('[admin] failed to load', error)
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="flex min-h-svh flex-col items-center justify-center gap-4 bg-ivory px-6 text-center">
        <p className="font-display text-3xl text-charcoal">The admin area couldn’t load</p>
        <p className="text-sm text-stone">Please check your internet connection and reload the page.</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="h-11 rounded-[3px] bg-charcoal px-5 text-[0.82rem] font-semibold text-ivory"
        >
          Reload
        </button>
      </div>
    )
  }
}

export default function AdminEntry() {
  return (
    <LoadBoundary>
      <Suspense fallback={<div className="min-h-svh bg-ivory" />}>
        <AdminApp />
      </Suspense>
    </LoadBoundary>
  )
}
