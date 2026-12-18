import { SLOT_STEP_MIN, TZ, internationalPhone, normalize, type SiteService } from './rules.js'

const BASE = 'https://developer.setmore.com/api/v2'

export interface SetmoreBooking {
  id: string
  type: string            // APPOINTMENT, SESSION, EVENT, OFFHOURS
  account_id: string
  provider_id: string
  consumer_ids: string[]
  service_id: string
  start_at: string
  end_at: string          // includes the service's clean-up time
  cost?: number
  title?: string
  notes?: string
  status: string          // CONFIRMED, CANCELLED
  label?: string
  location?: unknown
  created_at: string
  source?: string
  meta_data?: Record<string, string>
}

export interface SetmoreService { id: string; accountId: string; providerId: string; blockMin: number }

export type NewSetmoreBooking = Pick<SetmoreBooking,
  'account_id' | 'provider_id' | 'consumer_ids' | 'service_id' | 'start_at' | 'end_at' | 'cost' | 'title' | 'notes' | 'source' | 'meta_data'>

export class SetmoreError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'SetmoreError'
    this.status = status
  }
}

interface RawService {
  id: string; account_id: string; title: string; provider_ids: string[]
  duration: number; buffer?: { before?: number; after?: number }
}

export class Setmore {
  private refreshToken: string
  private token: { value: string; expires: number } | null = null
  private services: { value: RawService[]; expires: number } | null = null

  constructor(refreshToken: string) { this.refreshToken = refreshToken }

  // Never include the URL in an error here: it carries the refresh token.
  private async accessToken(): Promise<string> {
    if (this.token && this.token.expires > Date.now()) return this.token.value
    let res: Response
    try {
      res = await fetch(`${BASE}/o/oauth2/token?refreshToken=${encodeURIComponent(this.refreshToken)}`, {
        signal: AbortSignal.timeout(10_000),
      })
    } catch {
      throw new SetmoreError(0, 'Could not reach Setmore to sign in')
    }
    const body = await res.json().catch(() => null)
    const token = body?.data?.token
    if (!res.ok || !token?.access_token) throw new SetmoreError(res.status, 'Setmore rejected the refresh token')
    this.token = { value: token.access_token, expires: Date.now() + (Number(token.expires_in) - 300) * 1000 }
    return this.token.value
  }

  private async request<T>(method: string, path: string, opts: { query?: Record<string, string>; body?: unknown } = {}): Promise<T> {
    const url = `${BASE}${path}${opts.query ? `?${new URLSearchParams(opts.query)}` : ''}`
    for (let attempt = 0; ; attempt++) {
      const token = await this.accessToken()
      let res: Response
      try {
        res = await fetch(url, {
          method,
          headers: { Authorization: `Bearer ${token}`, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
          body: opts.body ? JSON.stringify(opts.body) : undefined,
          signal: AbortSignal.timeout(10_000),
        })
      } catch {
        throw new SetmoreError(0, `Setmore did not respond (${method} ${path})`)
      }
      if (res.ok) return await res.json() as T
      // Both mean the request was not carried out, so repeating it is safe.
      if (attempt === 0 && (res.status === 401 || res.status === 429)) {
        if (res.status === 401) this.token = null
        else await new Promise(r => setTimeout(r, 1000))
        continue
      }
      const error = await res.json().catch(() => null)
      throw new SetmoreError(res.status, `Setmore ${method} ${path} failed (${res.status}): ${error?.errors?.[0]?.message ?? 'unknown error'}`)
    }
  }

  async service(site: SiteService): Promise<SetmoreService> {
    if (!this.services || this.services.expires < Date.now()) {
      const { data } = await this.request<{ data: RawService[] }>('GET', '/services')
      this.services = { value: data, expires: Date.now() + 10 * 60_000 }
    }
    const match = this.services.value.find(s => normalize(s.title) === normalize(site.name) && s.provider_ids.length > 0)
    if (!match) throw new SetmoreError(404, `"${site.name}" was not found in Setmore`)
    return {
      id: match.id, accountId: match.account_id, providerId: match.provider_ids[0],
      blockMin: match.duration + (match.buffer?.after ?? 0),
    }
  }

  /** Start times Setmore offers in a range of up to 7 days. */
  async slotStarts(service: SetmoreService, start: string, end: string): Promise<string[]> {
    const { data } = await this.request<{ data: { days: Record<string, { start_at: string }[]> } }>('GET', '/slots', {
      query: {
        account_id: service.accountId, provider_id: service.providerId, duration: String(service.blockMin),
        slot_limit: String(SLOT_STEP_MIN), // despite its name, this is the minutes between start times
        start_at: start, end_at: end, timezone: TZ,
      },
    })
    return Object.values(data.days).flat().map(s => s.start_at)
  }

  async listBookings(providerId: string, start: string, end: string): Promise<SetmoreBooking[]> {
    const all: SetmoreBooking[] = []
    let cursor: string | undefined
    do {
      const page: { data: SetmoreBooking[]; cursor?: string } = await this.request('GET', `/bookings/staffs/${encodeURIComponent(providerId)}`, {
        query: { start_at: start, end_at: end, limit: '100', ...(cursor ? { cursor } : {}) },
      })
      all.push(...page.data)
      cursor = page.cursor
    } while (cursor)
    return all.filter(b => b.status !== 'CANCELLED')
  }

  /** Null when the booking was cancelled or no longer exists. */
  async getBooking(id: string): Promise<SetmoreBooking | null> {
    try {
      const { data } = await this.request<{ data: SetmoreBooking }>('GET', `/bookings/${encodeURIComponent(id)}`)
      return data.status === 'CANCELLED' ? null : data
    } catch (e) {
      if (e instanceof SetmoreError && e.status === 404) return null
      throw e
    }
  }

  async createBooking(booking: NewSetmoreBooking): Promise<SetmoreBooking> {
    return (await this.request<{ data: SetmoreBooking }>('POST', '/bookings', { body: { type: 'APPOINTMENT', ...booking } })).data
  }

  async updateBooking(booking: SetmoreBooking): Promise<SetmoreBooking> {
    const { type, account_id, provider_id, consumer_ids, service_id, start_at, end_at, cost, title, notes, label, location, source, meta_data } = booking
    return (await this.request<{ data: SetmoreBooking }>('PUT', `/bookings/${encodeURIComponent(booking.id)}`, {
      body: { type, account_id, provider_id, consumer_ids, service_id, start_at, end_at, cost, title, notes, label, location, source, meta_data },
    })).data
  }

  async cancelBooking(id: string): Promise<void> {
    try {
      await this.request('DELETE', `/bookings/${encodeURIComponent(id)}`)
    } catch (e) {
      if (!(e instanceof SetmoreError && e.status === 404)) throw e
    }
  }

  async createCustomer(c: { name: string; email: string; phone: string }): Promise<string> {
    const [first, ...rest] = c.name.trim().split(/\s+/)
    const person = {
      first_name: first, last_name: rest.join(' '),
      email_addresses: [{ value: c.email, primary: true }],
    }
    const create = async (body: object) =>
      (await this.request<{ data: { id: string } }>('POST', '/customers', { body })).data.id
    try {
      return await create({ ...person, phone_numbers: [{ value: internationalPhone(c.phone), primary: true }] })
    } catch (e) {
      // Don't lose the booking over a phone number Setmore dislikes: it is in the booking's notes too.
      if (e instanceof SetmoreError && e.status === 400 && e.message.includes('phone_numbers')) return create(person)
      throw e
    }
  }
}
