import { createClient } from '@supabase/supabase-js'

/**
 * Browser Supabase client — shared by the public website and the admin area.
 *
 * Configured from environment variables only (never hard-coded):
 *   VITE_SUPABASE_URL              e.g. https://<project-ref>.supabase.co
 *   VITE_SUPABASE_PUBLISHABLE_KEY  sb_publishable_…   (safe to ship to browsers)
 *
 * Put them in `.env.local` at the project root (see .env.example).
 * The publishable key only allows what the database's row-level security
 * permits: reading public content and calling the public booking functions.
 * Admins sign in through Supabase Auth (src/admin); their session is kept by
 * this same client, and RLS then lets active staff read the private tables.
 *
 * A secret / service_role key must NEVER be used here — it would bypass all
 * security and be visible to every visitor. This module refuses to start with one.
 */

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()

function isSecretKey(value) {
  if (value.startsWith('sb_secret_')) return true
  // Legacy JWT keys: refuse the service_role one
  const parts = value.split('.')
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')))
      return payload?.role === 'service_role'
    } catch {
      return false
    }
  }
  return false
}

function isValidUrl(value) {
  try {
    const u = new URL(value)
    return u.protocol === 'https:' || u.hostname === 'localhost' || u.hostname === '127.0.0.1'
  } catch {
    return false
  }
}

/** 'ready' | 'missing-config' | 'invalid-url' | 'secret-key' */
let status = 'ready'
let client = null

if (!url || !key) {
  status = 'missing-config'
} else if (!isValidUrl(url)) {
  status = 'invalid-url'
  console.error('[supabase] VITE_SUPABASE_URL is not a valid https URL.')
} else if (isSecretKey(key)) {
  status = 'secret-key'
  console.error(
    '[supabase] A secret/service_role key was provided in VITE_SUPABASE_PUBLISHABLE_KEY. ' +
      'Refusing to connect. Use the publishable key (sb_publishable_…) instead.',
  )
} else {
  client = createClient(url, key)
}

/** The shared client, or null when Supabase is not (correctly) configured. */
export const supabase = client
export const supabaseStatus = status
/** Project URL and publishable key (public values) — used for Storage uploads with progress. */
export const supabaseUrl = client ? url : null
export const supabasePublishableKey = client ? key : null
export const isSupabaseConfigured = status === 'ready'
