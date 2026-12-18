import { timingSafeEqual } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { Notifier } from './notify.js'
import { BookingService } from './service.js'
import { Setmore } from './setmore.js'
import { SupabaseStore, type Viewer } from './store.js'

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}

export const connect = () => createClient(required('VITE_SUPABASE_URL'), required('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })

// Kept between requests so the Setmore access token is reused.
let service: BookingService | null = null
export function bookingService(): BookingService {
  service ??= new BookingService(new Setmore(required('SETMORE_REFRESH_TOKEN')), new SupabaseStore(connect()))
  return service
}

export const notifier = () => new Notifier(connect())

/** True for Vercel's scheduler. Refuses everyone if the secret is missing. */
export function isCron(authorization: string | undefined): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret || !authorization) return false
  const a = Buffer.from(authorization), b = Buffer.from(`Bearer ${secret}`)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Who is signed in, from their Supabase session. Null for guests. */
export async function viewerFrom(authorization: string | undefined): Promise<Viewer | null> {
  const token = authorization?.match(/^Bearer (.+)$/)?.[1]
  if (!token) return null
  const db = connect()
  const { data: { user } } = await db.auth.getUser(token)
  if (!user) return null
  const email = user.email ?? ''
  const { data, error } = await db.from('admins').select('email').eq('email', email).maybeSingle()
  if (error) throw error
  return { id: user.id, email, isAdmin: !!data }
}
