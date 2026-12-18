import { randomInt } from 'node:crypto'
import {
  addDays, addonNames, dayBounds, findService, isDate, lateNightFee, openSlots, overlaps, parseDurationMin, priceFor,
  serviceOf, shopTime, DAYS_AHEAD, SERVICES, type Interval, type OpenSlot, type SiteService,
} from './rules.js'
import type { Setmore, SetmoreBooking, SetmoreService } from './setmore.js'
import { TimeTakenError, type BookingRow, type BookingStore, type Viewer } from './store.js'

/** A problem the customer can be told about as written. */
export class BookingError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const TAKEN = 'That time was just taken. Please pick another one.'

export interface BookingInput {
  serviceId: string; startsAt: string
  name: string; email: string; phone: string
  notes?: string; addons?: string[]
}

export interface SyncResult {
  cancelled: BookingRow[]
  moved: { before: BookingRow; after: BookingRow }[]
}

type SetmoreDetails = Pick<BookingRow, 'name' | 'email' | 'phone' | 'starts_at' | 'confirmation_number' | 'notes' | 'addons'>

const iso = (ms: number) => new Date(ms).toISOString()
const setmoreTime = (ms: number) => iso(ms).replace(/\.\d{3}Z$/, 'Z') // Setmore rejects fractional seconds
const intervalOf = (b: SetmoreBooking): Interval => ({ start: Date.parse(b.start_at), end: Date.parse(b.end_at) })

function confirmationNumber(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return 'ZB' + Array.from({ length: 6 }, () => chars[randomInt(chars.length)]).join('')
}

export class BookingService {
  private setmore: Setmore
  private store: BookingStore
  private now: () => number

  constructor(setmore: Setmore, store: BookingStore, now: () => number = Date.now) {
    this.setmore = setmore
    this.store = store
    this.now = now
  }

  // ── Reading ───────────────────────────────────────────────────────
  private async siteInterval(row: BookingRow): Promise<Interval> {
    const start = Date.parse(row.starts_at)
    const service = serviceOf(row)
    const min = service ? (await this.setmore.service(service)).blockMin : parseDurationMin(row.service_duration)
    return { start, end: start + min * 60_000 }
  }

  /** Site bookings not in Setmore yet. They still have to block their time. */
  private async unlinked(from: string, to?: string) {
    const rows = (await this.store.confirmed(from, to)).filter(r => !r.setmore_booking_id)
    return Promise.all(rows.map(async row => ({ row, interval: await this.siteInterval(row) })))
  }

  private static countByDay(booked: SetmoreBooking[], unlinked: { interval: Interval }[]): Map<string, number> {
    const counts = new Map<string, number>()
    const add = (ms: number) => { const d = shopTime(ms).date; counts.set(d, (counts.get(d) ?? 0) + 1) }
    booked.filter(b => b.type === 'APPOINTMENT').forEach(b => add(Date.parse(b.start_at)))
    // One that overlaps a Setmore booking was probably typed into Setmore by hand: don't count it twice.
    unlinked.filter(u => !booked.some(b => overlaps(intervalOf(b), u.interval))).forEach(u => add(u.interval.start))
    return counts
  }

  async slots(date: string, serviceId: string, moving?: BookingRow): Promise<{ dayFull: boolean; slots: OpenSlot[] }> {
    if (!isDate(date)) throw new BookingError(400, 'Please pick a valid date.')
    const site = findService(serviceId)
    if (!site) throw new BookingError(400, 'Please pick a service.')
    const day = dayBounds(date)
    const service = await this.setmore.service(site)
    const [rules, starts, booked, allUnlinked] = await Promise.all([
      this.store.rules(),
      this.setmore.slotStarts(service, day.start, day.end),
      this.setmore.listBookings(service.providerId, day.start, day.end),
      this.unlinked(iso(Date.parse(day.start)), iso(Date.parse(day.end))),
    ])
    const unlinked = allUnlinked.filter(u => u.row.id !== moving?.id)
    const others = booked.filter(b => b.id !== moving?.setmore_booking_id)
    return openSlots({
      starts, blockMin: service.blockMin, busy: unlinked.map(u => u.interval),
      dayCount: BookingService.countByDay(others, unlinked).get(date) ?? 0,
      rules, now: this.now(),
    })
  }

  /** Days in the booking window with at least one open time for this service. */
  async openDates(serviceId: string): Promise<string[]> {
    const site = findService(serviceId)
    if (!site) throw new BookingError(400, 'Please pick a service.')
    const service = await this.setmore.service(site)
    const today = shopTime(this.now()).date
    const last = addDays(today, DAYS_AHEAD)
    const start = dayBounds(today).start, end = dayBounds(last).end
    const weeks: Promise<string[]>[] = []
    for (let day = today; day <= last; day = addDays(day, 7)) {
      const weekEnd = addDays(day, 6) < last ? addDays(day, 6) : last
      weeks.push(this.setmore.slotStarts(service, dayBounds(day).start, dayBounds(weekEnd).end))
    }
    const [rules, booked, unlinked, ...starts] = await Promise.all([
      this.store.rules(),
      this.setmore.listBookings(service.providerId, start, end),
      this.unlinked(iso(Date.parse(start)), iso(Date.parse(end))),
      ...weeks,
    ])
    const counts = BookingService.countByDay(booked, unlinked)
    const byDay = new Map<string, string[]>()
    for (const s of starts.flat()) {
      const day = shopTime(s).date
      byDay.set(day, [...(byDay.get(day) ?? []), s])
    }
    return [...byDay].filter(([day, list]) => openSlots({
      starts: list, blockMin: service.blockMin, busy: unlinked.map(u => u.interval), dayCount: counts.get(day) ?? 0, rules, now: this.now(),
    }).slots.length > 0).map(([day]) => day).sort()
  }

  private async requireOpen(site: SiteService, startsAt: string, moving?: BookingRow): Promise<number> {
    const ms = Date.parse(startsAt)
    if (Number.isNaN(ms)) throw new BookingError(400, 'Please pick a time.')
    const { date } = shopTime(ms)
    if (date > addDays(shopTime(this.now()).date, DAYS_AHEAD)) throw new BookingError(400, `Bookings open ${DAYS_AHEAD} days ahead.`)
    const { slots } = await this.slots(date, site.id, moving)
    if (!slots.some(s => Date.parse(s.startsAt) === ms)) throw new BookingError(409, TAKEN)
    return ms
  }

  // ── Writing to Setmore ────────────────────────────────────────────
  /** True when another booking overlaps this one. With `firstWins`, only earlier-made bookings count. */
  private async clashes(mine: SetmoreBooking, firstWins: boolean): Promise<boolean> {
    const day = dayBounds(shopTime(mine.start_at).date)
    const others = (await this.setmore.listBookings(mine.provider_id, day.start, day.end)).filter(b => b.id !== mine.id)
    const earlier = (b: SetmoreBooking) => {
      const diff = Date.parse(b.created_at) - Date.parse(mine.created_at)
      return diff < 0 || (diff === 0 && b.id < mine.id)
    }
    return others.some(b => overlaps(intervalOf(b), intervalOf(mine)) && (!firstWins || earlier(b)))
  }

  private async undo(id: string) {
    await this.setmore.cancelBooking(id).catch(e => console.error(`[setmore] booking ${id} needs removing by hand:`, e.message))
  }

  private async removeStray(service: SetmoreService, startMs: number, conf: string) {
    const day = dayBounds(shopTime(startMs).date)
    const booked = await this.setmore.listBookings(service.providerId, day.start, day.end).catch(() => [])
    const stray = booked.find(b => b.meta_data?.confirmation === conf)
    if (stray) await this.undo(stray.id)
  }

  private async addToSetmore(site: SiteService, row: SetmoreDetails, price: number, customerId: string | null) {
    const service = await this.setmore.service(site)
    const startMs = Date.parse(row.starts_at)
    const customer = customerId ?? await this.setmore.createCustomer(row)
    const conf = row.confirmation_number ?? ''
    let booking: SetmoreBooking
    try {
      booking = await this.setmore.createBooking({
        account_id: service.accountId, provider_id: service.providerId, service_id: service.id, consumer_ids: [customer],
        start_at: setmoreTime(startMs), end_at: setmoreTime(startMs + service.blockMin * 60_000),
        cost: price, title: `${site.name} - ${row.name}`.slice(0, 255), source: 'zoblends.com',
        notes: [
          `Total: $${price}`,
          row.addons ? `Add-ons: ${row.addons}` : '',
          `Phone: ${row.phone}`, `Email: ${row.email}`,
          conf ? `Confirmation: ${conf}` : '',
          row.notes ? `Notes: ${row.notes}` : '',
        ].filter(Boolean).join('\n').slice(0, 1500),
        meta_data: { confirmation: conf },
      })
    } catch (e) {
      // It may have been saved even though the reply never arrived.
      if (conf) await this.removeStray(service, startMs, conf)
      throw e
    }
    try {
      if (await this.clashes(booking, true)) throw new BookingError(409, TAKEN)
    } catch (e) {
      await this.undo(booking.id)
      throw e
    }
    return { booking, customer }
  }

  // ── Customer actions ──────────────────────────────────────────────
  async create(input: BookingInput, viewer: Viewer | null): Promise<BookingRow> {
    const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
    const name = text(input.name, 120), email = text(input.email, 254), phone = text(input.phone, 40), notes = text(input.notes, 800)
    const site = findService(input.serviceId)
    if (!site) throw new BookingError(400, 'Please pick a service.')
    if (!name) throw new BookingError(400, 'Name is required.')
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new BookingError(400, 'A valid email is required.')
    if (!/^\+?[\d\s\-()]{7,}$/.test(phone)) throw new BookingError(400, 'A valid phone number is required.')

    const startMs = await this.requireOpen(site, input.startsAt)
    const fee = lateNightFee(iso(startMs), await this.store.rules())
    const addons = addonNames(Array.isArray(input.addons) ? input.addons : [])
    const price = priceFor(site, fee, addons)
    const fields = {
      user_id: viewer?.id ?? null, name, email, phone,
      service_id: site.id, service_name: site.name, service_duration: site.duration, service_price: `$${price}`,
      starts_at: iso(startMs), status: 'confirmed', confirmation_number: confirmationNumber(),
      notes: notes || null, addons: addons.join(', ') || null, late_night_fee: fee > 0, last_minute_fee: false,
    }
    const { booking, customer } = await this.addToSetmore(site, fields, price, await this.store.customerId(email, phone))
    const row = { ...fields, setmore_booking_id: booking.id, setmore_customer_id: customer }
    try {
      return await this.saveOverStale(fields.starts_at, () => this.store.insert(row))
    } catch (e) {
      await this.undo(booking.id)
      throw e instanceof TimeTakenError ? new BookingError(409, TAKEN) : e
    }
  }

  /** The site may still hold a booking that Setmore has since cancelled or moved. Catch up, then retry once. */
  private async saveOverStale(startsAt: string, save: () => Promise<BookingRow>): Promise<BookingRow> {
    try {
      return await save()
    } catch (e) {
      if (!(e instanceof TimeTakenError)) throw e
      await this.syncRows(await this.store.confirmed(startsAt, iso(Date.parse(startsAt) + 1)))
      return save()
    }
  }

  private static canSee(row: BookingRow, viewer: Viewer) {
    return viewer.isAdmin || row.user_id === viewer.id
      || (!!viewer.email && row.email.toLowerCase() === viewer.email.toLowerCase())
  }

  private async owned(id: string, viewer: Viewer | null): Promise<BookingRow> {
    if (!viewer) throw new BookingError(401, 'Please sign in again.')
    const row = typeof id === 'string' ? await this.store.get(id) : null
    if (!row || !BookingService.canSee(row, viewer)) throw new BookingError(404, 'Booking not found.')
    return row
  }

  /** `changed` is false when it was cancelled already, so nobody is told twice. */
  async cancel(id: string, viewer: Viewer | null): Promise<{ booking: BookingRow; changed: boolean }> {
    const row = await this.owned(id, viewer)
    if (row.status === 'cancelled') return { booking: row, changed: false }
    if (!viewer!.isAdmin && (row.status !== 'confirmed' || Date.parse(row.starts_at) <= this.now())) {
      throw new BookingError(409, 'This booking can no longer be cancelled.')
    }
    if (row.setmore_booking_id) await this.setmore.cancelBooking(row.setmore_booking_id)
    return { booking: await this.store.update(id, { status: 'cancelled' }), changed: true }
  }

  /** The booking, for an admin to email its customer about. */
  async forAdmin(id: string, viewer: Viewer | null): Promise<BookingRow> {
    BookingService.requireAdmin(viewer)
    return this.owned(id, viewer)
  }

  async reschedule(id: string, startsAt: string, viewer: Viewer | null): Promise<{ before: BookingRow; after: BookingRow }> {
    const row = await this.owned(id, viewer)
    if (row.status !== 'confirmed' || Date.parse(row.starts_at) <= this.now()) {
      throw new BookingError(409, 'This booking can no longer be rescheduled.')
    }
    const site = serviceOf(row)
    if (!site) throw new BookingError(409, 'This service is no longer offered. Please make a new booking.')
    const startMs = await this.requireOpen(site, startsAt, row)
    const fee = lateNightFee(iso(startMs), await this.store.rules())
    const price = priceFor(site, fee, row.addons?.split(', ') ?? [])
    const changes = {
      starts_at: iso(startMs), service_price: `$${price}`, late_night_fee: fee > 0, last_minute_fee: false,
      confirmation_number: confirmationNumber(), reminder_24h_sent: false, reminder_3h_sent: false, google_event_id: null,
    }
    const save = async (link: Partial<BookingRow>) => ({
      before: row,
      after: await this.saveOverStale(changes.starts_at, () => this.store.update(id, { ...changes, ...link })),
    })
    const taken = (e: unknown) => (e instanceof TimeTakenError ? new BookingError(409, TAKEN) : e)

    if (!row.setmore_booking_id) {
      const { booking, customer } = await this.addToSetmore(site, { ...row, ...changes }, price,
        row.setmore_customer_id ?? await this.store.customerId(row.email, row.phone))
      try {
        return await save({ setmore_booking_id: booking.id, setmore_customer_id: customer })
      } catch (e) {
        await this.undo(booking.id)
        throw taken(e)
      }
    }

    const before = await this.setmore.getBooking(row.setmore_booking_id)
    if (!before) {
      await this.store.update(id, { status: 'cancelled' })
      throw new BookingError(409, 'This booking was already cancelled. Please make a new one.')
    }
    const length = Date.parse(before.end_at) - Date.parse(before.start_at)
    try {
      const after = await this.setmore.updateBooking({
        ...before, start_at: setmoreTime(startMs), end_at: setmoreTime(startMs + length), cost: price,
        notes: before.notes
          ?.replace(/^Total: .*$/m, () => `Total: $${price}`)
          .replace(/^Confirmation: .*$/m, () => `Confirmation: ${changes.confirmation_number}`),
      })
      if (await this.clashes(after, false)) throw new BookingError(409, TAKEN)
      return await save({})
    } catch (e) {
      await this.setmore.updateBooking(before)
        .catch(err => console.error(`[setmore] booking ${before.id} needs moving back to ${before.start_at}:`, err.message))
      throw taken(e)
    }
  }

  // ── Keeping the site in step with Setmore ─────────────────────────
  private async syncRows(rows: BookingRow[]): Promise<SyncResult> {
    const result: SyncResult = { cancelled: [], moved: [] }
    const linked = rows.filter(r => r.setmore_booking_id)
    if (linked.length === 0) return result

    let listed = new Map<string, SetmoreBooking>()
    if (linked.length > 3) {
      const { providerId } = await this.setmore.service(SERVICES[0])
      const times = linked.map(r => Date.parse(r.starts_at))
      const booked = await this.setmore.listBookings(providerId,
        setmoreTime(Math.min(...times) - 86_400_000), setmoreTime(Math.max(...times) + 86_400_000))
      listed = new Map(booked.map(b => [b.id, b]))
    }
    for (const before of linked) {
      const live = listed.get(before.setmore_booking_id!) ?? await this.setmore.getBooking(before.setmore_booking_id!)
      if (!live) {
        result.cancelled.push(await this.store.update(before.id, { status: 'cancelled' }))
      } else if (Date.parse(live.start_at) !== Date.parse(before.starts_at)) {
        try {
          const after = await this.store.update(before.id, {
            starts_at: iso(Date.parse(live.start_at)), reminder_24h_sent: false, reminder_3h_sent: false,
          })
          result.moved.push({ before, after })
        } catch (e) {
          if (!(e instanceof TimeTakenError)) throw e
          console.error(`[setmore] site booking ${before.id} could not move to ${live.start_at}: time already used`)
        }
      }
    }
    return result
  }

  /** Applies cancellations and moves made in Setmore. Pass a viewer to limit it to what they can see. */
  async sync(viewer?: Viewer): Promise<SyncResult> {
    const rows = await this.store.confirmed(iso(this.now()))
    return this.syncRows(viewer ? rows.filter(r => BookingService.canSee(r, viewer)) : rows)
  }

  // ── Copying older site bookings across ────────────────────────────
  private static requireAdmin(viewer: Viewer | null) {
    if (!viewer?.isAdmin) throw new BookingError(403, 'Admins only.')
  }

  /** Upcoming site bookings missing from Setmore. `clash` means Setmore already has something then. */
  async uncopied(viewer: Viewer | null): Promise<{ booking: BookingRow; clash: boolean }[]> {
    BookingService.requireAdmin(viewer)
    const rows = await this.unlinked(iso(this.now()))
    if (rows.length === 0) return []
    const { providerId } = await this.setmore.service(SERVICES[0])
    const booked = await this.setmore.listBookings(providerId,
      setmoreTime(rows[0].interval.start - 86_400_000), setmoreTime(rows[rows.length - 1].interval.start + 86_400_000))
    return rows.map(({ row, interval }) => ({ booking: row, clash: booked.some(b => overlaps(intervalOf(b), interval)) }))
  }

  async copy(id: string, viewer: Viewer | null): Promise<BookingRow> {
    BookingService.requireAdmin(viewer)
    const row = await this.owned(id, viewer)
    if (row.setmore_booking_id) return row
    if (row.status !== 'confirmed') throw new BookingError(409, 'Only confirmed bookings can be copied.')
    const site = serviceOf(row)
    if (!site) throw new BookingError(409, 'Setmore has no matching service.')
    const price = Number(row.service_price.replace(/[^\d.]/g, '')) || site.price
    const { booking, customer } = await this.addToSetmore(site, row, price,
      row.setmore_customer_id ?? await this.store.customerId(row.email, row.phone))
    try {
      return await this.store.update(id, { setmore_booking_id: booking.id, setmore_customer_id: customer })
    } catch (e) {
      await this.undo(booking.id)
      throw e
    }
  }
}
