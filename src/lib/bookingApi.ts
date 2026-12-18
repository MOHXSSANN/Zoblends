import { supabase } from './supabase'

/** Calls /api/bookings as the signed-in user, if there is one. Throws an Error with a message fit to show. */
async function request<T>(init: { query?: Record<string, string>; body?: unknown }): Promise<T> {
  const headers: Record<string, string> = {}
  if (init.body) {
    headers['Content-Type'] = 'application/json'
    const { data: { session } } = await supabase.auth.getSession()
    if (session) headers.Authorization = `Bearer ${session.access_token}`
  }
  const query = init.query ? `?${new URLSearchParams(init.query)}` : ''
  const res = await fetch(`/api/bookings${query}`, {
    method: init.body ? 'POST' : 'GET', headers, body: init.body ? JSON.stringify(init.body) : undefined,
  }).catch(() => null)
  const data = await res?.json().catch(() => null)
  if (!res?.ok || !data) throw new Error(data?.error ?? 'Something went wrong. Please try again.')
  return data as T
}

export interface OpenSlot { startsAt: string; label: string; lateNightFee: number }

export interface SavedBooking {
  id: string; starts_at: string; status: string
  name: string; email: string; phone: string
  service_name: string; service_price: string; service_duration: string
  confirmation_number: string | null; late_night_fee: boolean
}

export interface BookingInput {
  serviceId: string; startsAt: string; name: string; email: string; phone: string; notes: string; addons: string[]
}

export const getSlots = (date: string, serviceId: string) =>
  request<{ dayFull: boolean; slots: OpenSlot[] }>({ query: { view: 'slots', date, service: serviceId } })
/** Days with at least one open time for this service. */
export const getOpenDates = (serviceId: string) =>
  request<{ dates: string[] }>({ query: { view: 'days', service: serviceId } }).then(r => r.dates)

const act = <T,>(action: string, fields: object = {}) => request<T>({ body: { action, ...fields } })

export const createBooking = (booking: BookingInput) =>
  act<{ booking: SavedBooking }>('create', { booking }).then(r => r.booking)
export const cancelBooking = (id: string) =>
  act<{ booking: SavedBooking }>('cancel', { id }).then(r => r.booking)
export const rescheduleBooking = (id: string, startsAt: string) =>
  act<{ booking: SavedBooking }>('reschedule', { id, startsAt }).then(r => r.booking)
/** Admins only: emails the customer about a finished or missed appointment. */
export const emailCustomer = (id: string, type: 'receipt-and-review' | 'no-show-warning') =>
  act<{ sent: boolean }>('email', { id, type })
/** Picks up cancellations and moves made in Setmore. Returns how many bookings changed. */
export const syncBookings = () => act<{ changed: number }>('sync').then(r => r.changed)
export const getUncopied = () =>
  act<{ bookings: { booking: SavedBooking; clash: boolean }[] }>('uncopied').then(r => r.bookings)
export const copyToSetmore = (id: string) => act<{ booking: SavedBooking }>('copy', { id }).then(r => r.booking)
