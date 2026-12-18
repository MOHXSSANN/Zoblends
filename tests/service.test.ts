import { beforeEach, expect, test, vi, type Mock } from 'vitest'
import { BookingService } from '../api/_lib/service'
import { DEFAULT_RULES, overlaps } from '../api/_lib/rules'
import { SetmoreError, type Setmore, type SetmoreBooking } from '../api/_lib/setmore'
import { TimeTakenError, type BookingRow, type BookingStore } from '../api/_lib/store'

const at = (t: string) => new Date(`2026-12-21T${t}:00-05:00`).toISOString()
const NOW = Date.parse('2026-12-20T08:00:00-05:00')
const ada = { id: 'u1', email: 'ada@example.com', isAdmin: false }
const admin = { id: 'boss', email: 'boss@example.com', isAdmin: true }
const input = {
  serviceId: 'haircut', startsAt: at('12:00'), name: 'Ada Example', email: 'ada@example.com', phone: '555 010 0000', addons: ['hot-towel'],
}

let booked: SetmoreBooking[], rows: BookingRow[], n: number
let setmore: Record<string, Mock>, store: BookingStore, app: BookingService

const external = (start: string, end: string, extra: Partial<SetmoreBooking> = {}): SetmoreBooking => ({
  id: `ext${++n}`, type: 'APPOINTMENT', account_id: 'a', provider_id: 'zo', consumer_ids: ['c'], service_id: 'haircut',
  start_at: at(start), end_at: at(end), status: 'CONFIRMED', created_at: '2026-12-01T00:00:00Z', ...extra,
})

const site = (start: string, extra: Partial<BookingRow> = {}): BookingRow => ({
  id: `row${++n}`, user_id: 'u1', name: 'Ada', email: 'ada@example.com', phone: '555 010 0000',
  service_id: 'haircut', service_name: 'Haircut', service_price: '$40', service_duration: '35 min',
  starts_at: at(start), status: 'confirmed', confirmation_number: 'ZBOLD', notes: null,
  late_night_fee: false, last_minute_fee: false, addons: null, google_event_id: null,
  setmore_booking_id: null, setmore_customer_id: null, ...extra,
})

beforeEach(() => {
  booked = []; rows = []; n = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
  setmore = {
    service: vi.fn(async s => ({ id: s.id, accountId: 'a', providerId: 'zo', blockMin: 45 })),
    slotStarts: vi.fn(async (_service, from, to) => ['12:00', '12:45', '13:30', '15:00', '19:00'].map(at).filter(s => {
      const start = Date.parse(s)
      return start >= Date.parse(from) && start < Date.parse(to) && !booked.some(b => overlaps({ start, end: start + 45 * 60_000 }, { start: Date.parse(b.start_at), end: Date.parse(b.end_at) }))
    })),
    listBookings: vi.fn(async () => [...booked]),
    getBooking: vi.fn(async id => booked.find(b => b.id === id) ?? null),
    createBooking: vi.fn(async b => {
      const created = { type: 'APPOINTMENT', status: 'CONFIRMED', id: `sm${++n}`, created_at: '2026-12-20T13:00:00Z', ...b }
      booked.push(created)
      return created
    }),
    updateBooking: vi.fn(async b => { booked = booked.map(x => (x.id === b.id ? b : x)); return b }),
    cancelBooking: vi.fn(async id => { booked = booked.filter(b => b.id !== id) }),
    createCustomer: vi.fn(async () => 'cust1'),
  }
  const unique = (id: string, startsAt: string) => {
    if (rows.some(r => r.id !== id && r.status === 'confirmed' && r.starts_at === startsAt)) throw new TimeTakenError()
  }
  store = {
    rules: async () => DEFAULT_RULES,
    get: async id => rows.find(r => r.id === id) ?? null,
    insert: async r => {
      unique('', r.starts_at)
      const row = { ...r, id: `row${++n}`, google_event_id: null }
      rows.push(row)
      return row
    },
    update: async (id, changes) => {
      const row = { ...rows.find(r => r.id === id)!, ...changes }
      if (row.status === 'confirmed') unique(id, row.starts_at)
      rows = rows.map(r => (r.id === id ? row : r))
      return row
    },
    confirmed: async (from, to) => rows.filter(r => r.status === 'confirmed' && r.starts_at >= from && (!to || r.starts_at < to)),
    customerId: async email => rows.find(r => r.email === email && r.setmore_customer_id)?.setmore_customer_id ?? null,
  }
  app = new BookingService(setmore as unknown as Setmore, store, () => NOW)
})

test('a booking is saved in both places with clean-up time, add-ons and total', async () => {
  const row = await app.create(input, ada)
  expect(row).toMatchObject({ user_id: 'u1', service_price: '$45', addons: 'Hot Towel', starts_at: at('12:00'), setmore_booking_id: booked[0].id })
  expect(booked[0]).toMatchObject({ start_at: '2026-12-21T17:00:00Z', end_at: '2026-12-21T17:45:00Z', cost: 45 })
  expect(booked[0].notes).toContain('Add-ons: Hot Towel')
})

test('a returning customer keeps their Setmore record', async () => {
  await app.create(input, null)
  await app.create({ ...input, startsAt: at('15:00') }, null)
  expect(setmore.createCustomer).toHaveBeenCalledTimes(1)
})

test('late slots are charged on the server', async () => {
  expect((await app.create({ ...input, startsAt: at('19:00'), addons: [] }, null)).service_price).toBe('$55')
})

test('bookings cannot be made beyond the booking window', async () => {
  await expect(app.create({ ...input, startsAt: '2027-06-01T16:00:00Z' }, null)).rejects.toMatchObject({ status: 400 })
})

test('only admins can email customers', async () => {
  const row = await app.create(input, ada)
  await expect(app.forAdmin(row.id, ada)).rejects.toMatchObject({ status: 403 })
  expect((await app.forAdmin(row.id, admin)).id).toBe(row.id)
})

test('a time Setmore does not offer is refused', async () => {
  booked.push(external('12:00', '12:45'))
  await expect(app.create(input, null)).rejects.toMatchObject({ status: 409 })
  expect(setmore.createBooking).not.toHaveBeenCalled()
})

test('when two people confirm at once, the later booking is withdrawn', async () => {
  const create = setmore.createBooking.getMockImplementation()!
  setmore.createBooking.mockImplementation(async b => { booked.push(external('12:15', '13:00')); return create(b) })
  await expect(app.create(input, null)).rejects.toMatchObject({ status: 409 })
  expect(booked.map(b => b.id.slice(0, 3))).toEqual(['ext'])
  expect(rows).toEqual([])
})

test('if the site cannot save, the Setmore booking is removed', async () => {
  store.insert = async () => { throw new Error('database down') }
  await expect(app.create(input, null)).rejects.toThrow('database down')
  expect(booked).toEqual([])
})

test('if Setmore saves but never answers, the stray booking is removed', async () => {
  const create = setmore.createBooking.getMockImplementation()!
  setmore.createBooking.mockImplementation(async b => { await create(b); throw new SetmoreError(0, 'timeout') })
  await expect(app.create(input, null)).rejects.toThrow('timeout')
  expect([booked, rows]).toEqual([[], []])
})

test('a site booking already cancelled in Setmore does not block its old time', async () => {
  rows.push(site('12:00', { setmore_booking_id: 'gone' }))
  await app.create(input, null)
  expect(rows.map(r => r.status)).toEqual(['cancelled', 'confirmed'])
})

test('a site booking not copied to Setmore still blocks its time', async () => {
  rows.push(site('12:00'))
  expect((await app.slots('2026-12-21', 'haircut')).slots.map(s => s.label)).toEqual(['12:45 PM', '1:30 PM', '3:00 PM', '7:00 PM'])
})

test('blocked time does not count toward the daily maximum', async () => {
  for (let i = 0; i < 11; i++) booked.push(external('09:00', '09:45'))
  booked.push(external('08:00', '09:00', { type: 'OFFHOURS' }))
  expect(await app.openDates('haircut')).toEqual(['2026-12-21'])
  expect((await app.slots('2026-12-21', 'haircut')).dayFull).toBe(false)
  booked.push(external('09:00', '09:45'))
  expect((await app.slots('2026-12-21', 'haircut')).dayFull).toBe(true)
  expect(await app.openDates('haircut')).toEqual([])
})

test('cancelling needs the owner or an admin, and frees Setmore', async () => {
  const row = await app.create(input, ada)
  await expect(app.cancel(row.id, null)).rejects.toMatchObject({ status: 401 })
  await expect(app.cancel(row.id, { id: 'u2', email: 'x@example.com', isAdmin: false })).rejects.toMatchObject({ status: 404 })
  expect(await app.cancel(row.id, ada)).toMatchObject({ changed: true, booking: { status: 'cancelled' } })
  expect((await app.cancel(row.id, ada)).changed).toBe(false)
  expect(booked).toEqual([])
})

test('if Setmore cannot cancel, the site does not claim it did', async () => {
  const row = await app.create(input, ada)
  setmore.cancelBooking.mockRejectedValue(new SetmoreError(500, 'down'))
  await expect(app.cancel(row.id, admin)).rejects.toThrow('down')
  expect(rows[0].status).toBe('confirmed')
})

test('rescheduling moves the same Setmore booking and keeps add-ons', async () => {
  const row = await app.create(input, ada)
  const { before, after: moved } = await app.reschedule(row.id, at('19:00'), ada)
  expect(before.starts_at).toBe(at('12:00'))
  expect(moved).toMatchObject({ id: row.id, starts_at: at('19:00'), service_price: '$60', late_night_fee: true })
  expect(moved.confirmation_number).not.toBe(row.confirmation_number)
  expect(booked).toHaveLength(1)
  expect(booked[0]).toMatchObject({ start_at: '2026-12-22T00:00:00Z', end_at: '2026-12-22T00:45:00Z', cost: 60 })
  expect(booked[0].notes).toContain('Total: $60')
})

test('a reschedule that cannot be saved is put back', async () => {
  const row = await app.create(input, ada)
  const original = { ...booked[0] }
  store.update = async () => { throw new Error('database down') }
  await expect(app.reschedule(row.id, at('15:00'), ada)).rejects.toThrow('database down')
  expect(booked).toEqual([original])
})

test('sync applies Setmore cancellations and moves', async () => {
  booked.push(external('13:30', '14:15', { id: 'moved' }), external('15:00', '15:45', { id: 'same' }))
  rows.push(
    site('09:00', { setmore_booking_id: 'gone' }), site('10:00', { setmore_booking_id: 'moved' }),
    site('15:00', { setmore_booking_id: 'same' }), site('16:00'), site('17:00', { setmore_booking_id: 'gone2' }))
  const result = await app.sync()
  expect(result.cancelled).toHaveLength(2)
  expect(result.moved.map(m => m.after.starts_at)).toEqual([at('13:30')])
  expect(rows.map(r => r.status)).toEqual(['cancelled', 'confirmed', 'confirmed', 'confirmed', 'cancelled'])
})

test('a Setmore outage during sync cancels nothing', async () => {
  rows.push(site('09:00', { setmore_booking_id: 'x' }))
  setmore.getBooking.mockRejectedValue(new SetmoreError(500, 'down'))
  await expect(app.sync()).rejects.toThrow('down')
  expect(rows[0].status).toBe('confirmed')
})

test('copying older bookings is admin-only and flags clashes', async () => {
  booked.push(external('15:00', '15:45'))
  rows.push(site('12:00'), site('15:00'))
  await expect(app.uncopied(ada)).rejects.toMatchObject({ status: 403 })
  expect((await app.uncopied(admin)).map(u => u.clash)).toEqual([false, true])
  expect((await app.copy(rows[0].id, admin)).setmore_booking_id).toBeTruthy()
  await expect(app.copy(rows[1].id, admin)).rejects.toMatchObject({ status: 409 })
  expect(booked).toHaveLength(2)
})
