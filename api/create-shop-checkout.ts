import type { VercelRequest, VercelResponse } from '@vercel/node'
import Stripe from 'stripe'
import { connect } from './_lib/app.js'
import { priceItems } from './_lib/shop.js'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
const SITE   = process.env.VITE_SITE_URL || 'https://zoblends.com'

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).end()

  const { items: cart, customerEmail } = req.body ?? {}
  const items = await priceItems(connect(), cart)
  if (typeof items === 'string') return res.status(400).json({ error: items })

  const line_items = items.map(item => ({
    price_data: {
      currency: 'cad',
      product_data: {
        name: item.name,
      },
      unit_amount: item.cents,
    },
    quantity: item.qty,
  }))

  const session = await stripe.checkout.sessions.create({
    payment_method_types: ['card'],
    mode: 'payment',
    line_items,
    customer_email: customerEmail || undefined,
    success_url: `${SITE}/shop?order=success`,
    cancel_url:  `${SITE}/shop?order=cancelled`,
    metadata: {
      items: JSON.stringify(items.map(i => ({ id: i.id, name: i.name, price: i.price, qty: i.qty }))),
    },
  })

  res.json({ url: session.url })
}
