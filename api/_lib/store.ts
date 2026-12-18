import type { SupabaseClient } from '@supabase/supabase-js'
import { DEFAULT_RULES, type BookingRules } from './rules.js'

export interface BookingRow {
  id: string
  user_id: string | null
  name: string
  email: string
  phone: string
  service_id: string | null
  service_name: string
  service_price: string
  service_duration: string
  starts_at: string
  status: string
  confirmation_number: string | null
  notes: string | null
  late_night_fee: boolean
  last_minute_fee: boolean
  addons: string | null
  google_event_id: string | null
  setmore_booking_id: string | null
  setmore_customer_id: string | null
}

export type NewBookingRow = Omit<BookingRow, 'id' | 'google_event_id'>
export interface Viewer { id: string; email: string; isAdmin: boolean }

/** Another confirmed site booking already has this start time. */
export class TimeTakenError extends Error {}

export interface BookingStore {
  rules(): Promise<BookingRules>
  get(id: string): Promise<BookingRow | null>
  insert(row: NewBookingRow): Promise<BookingRow>
  update(id: string, changes: Partial<BookingRow> & { reminder_24h_sent?: boolean; reminder_3h_sent?: boolean }): Promise<BookingRow>
  /** Confirmed bookings starting in the range; `to` is optional. */
  confirmed(from: string, to?: string): Promise<BookingRow[]>
  customerId(email: string, phone: string): Promise<string | null>
}

export class SupabaseStore implements BookingStore {
  private db: SupabaseClient
  constructor(db: SupabaseClient) { this.db = db }

  async rules() {
    const { data, error } = await this.db.from('booking_settings').select('*').eq('id', 1).maybeSingle()
    if (error) throw error
    return { ...DEFAULT_RULES, ...(data ?? {}) } as BookingRules
  }

  async get(id: string) {
    const { data, error } = await this.db.from('bookings').select('*').eq('id', id).maybeSingle()
    if (error) throw error
    return data as BookingRow | null
  }

  async insert(row: NewBookingRow) {
    const { data, error } = await this.db.from('bookings').insert(row).select('*').single()
    if (error) throw error.code === '23505' ? new TimeTakenError(error.message) : error
    return data as BookingRow
  }

  async update(id: string, changes: object) {
    const { data, error } = await this.db.from('bookings').update(changes).eq('id', id).select('*').single()
    if (error) throw error.code === '23505' ? new TimeTakenError(error.message) : error
    return data as BookingRow
  }

  async confirmed(from: string, to?: string) {
    let query = this.db.from('bookings').select('*').eq('status', 'confirmed').gte('starts_at', from)
    if (to) query = query.lt('starts_at', to)
    const { data, error } = await query.order('starts_at').limit(1000)
    if (error) throw error
    return (data ?? []) as BookingRow[]
  }

  async customerId(email: string, phone: string) {
    const { data, error } = await this.db.from('bookings').select('setmore_customer_id')
      .eq('email', email).eq('phone', phone).not('setmore_customer_id', 'is', null)
      .order('created_at', { ascending: false }).limit(1)
    if (error) throw error
    return (data?.[0]?.setmore_customer_id as string | undefined) ?? null
  }
}
