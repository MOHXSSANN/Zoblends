import { afterEach, expect, test, vi } from 'vitest'
import { sendEmail } from '../api/_lib/email'
import { priceItems } from '../api/_lib/shop'

afterEach(() => vi.unstubAllGlobals())

test('customer text cannot add HTML to an email', async () => {
  let sent: { html: string; to: string[]; subject: string } | undefined
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => { sent = JSON.parse(init.body as string); return new Response('{}') })
  await sendEmail({
    type: 'admin-new-booking', name: '<a href="https://evil.example">Click</a>\nBcc: x', service: 'Haircut', date: 'd', time: 't',
    phone: '1', email: 'a@example.com,b@example.com', confirmationNumber: 'ZB1',
  })
  expect(sent!.html).not.toContain('<a href="https://evil.example">')
  expect(sent!.html).toContain('&lt;a href=')
  expect(sent!.subject).not.toContain('\n')
  await sendEmail({ type: 're-engagement', to: 'a@example.com,b@example.com', name: 'A' })
  expect(sent!.to).toEqual(['a@example.com,b@example.com'])
})

test('shop prices come from the catalogue, not the browser', async () => {
  const db = (rows: object[]) => ({ from: () => ({ select: () => ({ eq: async () => ({ data: rows, error: null }) }) }) }) as never
  expect(await priceItems(db([]), [{ id: 'p2', qty: 2, price: '$0.01', name: 'hacked' }])).toMatchObject([{ cents: 250, qty: 2, name: 'ELV8 Fade Brush & Comb' }])
  expect(await priceItems(db([{ id: 'a', name: 'A', price_cents: 900, stock: 1 }]), [{ id: 'a', qty: 1 }])).toMatchObject([{ cents: 900 }])
  for (const bad of [[], 'x', [{ id: 'nope', qty: 1 }], [{ id: 'p2', qty: -5 }], [{ id: 'p2', qty: 1.5 }], [null]]) {
    expect(typeof await priceItems(db([]), bad)).toBe('string')
  }
})
