import type { SupabaseClient } from '@supabase/supabase-js'
import { PRODUCTS } from '../../src/lib/products.js'

export interface PricedItem { id: string; name: string; price: string; qty: number; cents: number }

/** Looks up each item's real name and price. Returns a message instead if the cart is not valid. */
export async function priceItems(db: SupabaseClient, items: unknown): Promise<PricedItem[] | string> {
  if (!Array.isArray(items) || items.length === 0) return 'Your cart is empty.'
  if (items.length > 50) return 'That is too many items for one order.'
  const { data, error } = await db.from('products').select('id,name,price_cents,stock').eq('active', true)
  if (error) throw error
  // Like the shop page: the built-in list is used until products are added in the database.
  const catalogue = data.length > 0
    ? data.map(p => ({ id: p.id as string, name: p.name as string, cents: p.price_cents as number, stock: p.stock as number }))
    : PRODUCTS.map(p => ({ id: p.id, name: p.name, cents: Math.round(parseFloat(p.price.slice(1)) * 100), stock: p.stock ?? 0 }))
  const priced: PricedItem[] = []
  for (const item of items) {
    const product = catalogue.find(p => p.id === item?.id)
    const qty = item?.qty
    if (!product) return 'Something in your cart is no longer sold. Please remove it and try again.'
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) return 'Please check the quantities in your cart.'
    if (product.stock === 0) return `${product.name} is sold out.`
    priced.push({ id: product.id, name: product.name, price: `$${(product.cents / 100).toFixed(2)}`, qty, cents: product.cents })
  }
  return priced
}
