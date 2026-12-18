import { afterEach, expect, test, vi } from 'vitest'
import { Setmore } from '../api/_lib/setmore'
import { findService } from '../api/_lib/rules'

afterEach(() => vi.unstubAllGlobals())

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const token = () => json({ data: { token: { access_token: 'access', expires_in: 604799 } } })

function stub(...replies: (() => Response)[]) {
  const calls: string[] = []
  vi.stubGlobal('fetch', async (url: string) => {
    calls.push(url)
    if (url.includes('/o/oauth2/token')) return token()
    const next = replies.shift()
    if (!next) throw new Error('unexpected request')
    return next()
  })
  return calls
}

test('an expired access token is renewed once', async () => {
  const calls = stub(() => json({ errors: [] }, 401), () => json({ data: { id: 'b1', status: 'CONFIRMED' } }))
  expect((await new Setmore('r').getBooking('b1'))?.id).toBe('b1')
  expect(calls.filter(c => c.includes('token')).length).toBe(2)
})

test('the refresh token never appears in an error', async () => {
  vi.stubGlobal('fetch', async () => { throw new Error('failed: ?refreshToken=SECRET') })
  const error = await new Setmore('SECRET').getBooking('x').catch(e => e)
  expect(error).toBeInstanceOf(Error)
  expect(`${error.message}${error.stack}`).not.toContain('SECRET')
})

test('booking lists follow the cursor and drop cancelled rows', async () => {
  stub(
    () => json({ data: [{ id: '1', status: 'CONFIRMED' }], cursor: 'next' }),
    () => json({ data: [{ id: '2', status: 'CANCELLED' }, { id: '3', status: 'CONFIRMED' }] }))
  expect((await new Setmore('r').listBookings('zo', 'a', 'b')).map(b => b.id)).toEqual(['1', '3'])
})

test('cancelled and missing bookings read as null', async () => {
  stub(() => json({ data: { status: 'CANCELLED' } }), () => json({ errors: [] }, 404))
  const s = new Setmore('r')
  expect([await s.getBooking('a'), await s.getBooking('b')]).toEqual([null, null])
})

test('slots ask for the full block on the 45-minute grid', async () => {
  const calls = stub(
    () => json({ data: [{ id: 's', account_id: 'a', title: 'Haircut', provider_ids: ['zo'], duration: 35, buffer: { after: 10 } }] }),
    () => json({ data: { days: { '2026-12-21': [{ start_at: '2026-12-21T12:00:00-05:00' }] } } }))
  const s = new Setmore('r')
  const service = await s.service(findService('haircut')!)
  expect(await s.slotStarts(service, 'x', 'y')).toEqual(['2026-12-21T12:00:00-05:00'])
  expect(calls.at(-1)).toContain('duration=45&slot_limit=45')
})

test('a rejected phone number does not stop the customer being created', async () => {
  const calls = stub(
    () => json({ errors: [{ message: 'phone_numbers[0].value: Must be a valid phone number' }] }, 400),
    () => json({ data: { id: 'c1' } }, 201))
  expect(await new Setmore('r').createCustomer({ name: 'Ada Example', email: 'ada@example.com', phone: '1234567' })).toBe('c1')
  expect(calls.filter(c => c.endsWith('/customers'))).toHaveLength(2)
})
