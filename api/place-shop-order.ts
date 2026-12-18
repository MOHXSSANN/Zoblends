import type { VercelRequest, VercelResponse } from '@vercel/node'
import { connect } from './_lib/app.js'
import { priceItems } from './_lib/shop.js'

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).end()
  try {
    const { items, name, email } = req.body ?? {}
    if (typeof email !== 'string' || email.length > 254 || !/^\S+@\S+\.\S+$/.test(email)) {
      return res.status(400).json({ error: 'A valid email is required.' })
    }
    const db = connect()
    const priced = await priceItems(db, items)
    if (typeof priced === 'string') return res.status(400).json({ error: priced })

    const total_cents = priced.reduce((sum, i) => sum + i.cents * i.qty, 0)
    const { error } = await db.from('shop_orders').insert({
      customer_email: email,
      customer_name: typeof name === 'string' ? name.trim().slice(0, 120) || null : null,
      items: priced.map(({ id, name, price, qty }) => ({ id, name, price, qty })),
      total_cents,
      status: 'pending',
    })
    if (error) throw error
    return res.json({ total_cents })
  } catch (e) {
    console.error('[place-shop-order]', e)
    return res.status(500).json({ error: 'Your order could not be placed. Please try again.' })
  }
}
