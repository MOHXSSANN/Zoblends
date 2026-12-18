import type { VercelRequest, VercelResponse } from '@vercel/node'
import { bookingService, notifier, viewerFrom } from './_lib/app.js'
import { sendEmail } from './_lib/email.js'
import { emailFields } from './_lib/notify.js'
import { BookingError } from './_lib/service.js'

const UNAVAILABLE = 'Booking is unavailable right now. Please try again in a minute, or message @zo_blendz_ on Instagram.'

// GET  ?view=slots&date=YYYY-MM-DD&service=haircut   open times for a day
// GET  ?view=days&service=haircut                    days with at least one open time
// POST { action: create | cancel | reschedule | sync | uncopied | copy | email, ... }
export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    const app = bookingService()

    if (req.method === 'GET') {
      if (req.query.view === 'days') {
        const dates = await app.openDates(String(req.query.service ?? ''))
        res.setHeader('Cache-Control', 'public, s-maxage=60')
        return res.json({ dates })
      }
      res.setHeader('Cache-Control', 'no-store')
      return res.json(await app.slots(String(req.query.date ?? ''), String(req.query.service ?? '')))
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

    const body = req.body ?? {}
    const viewer = await viewerFrom(req.headers.authorization)
    switch (body.action) {
      case 'create': {
        const booking = await app.create(body.booking ?? {}, viewer)
        await notifier().created(booking)
        return res.json({ booking })
      }
      case 'cancel': {
        const { booking, changed } = await app.cancel(body.id, viewer)
        if (changed) await notifier().cancelled(booking)
        return res.json({ booking })
      }
      case 'reschedule': {
        const { before, after } = await app.reschedule(body.id, body.startsAt, viewer)
        await notifier().rescheduled(before, after)
        return res.json({ booking: after })
      }
      case 'email': {
        const booking = await app.forAdmin(body.id, viewer)
        if (body.type !== 'receipt-and-review' && body.type !== 'no-show-warning') throw new BookingError(400, 'Unknown email')
        return res.json({ sent: await sendEmail({ type: body.type, ...emailFields(booking) }) })
      }
      case 'uncopied':   return res.json({ bookings: await app.uncopied(viewer) })
      case 'copy':       return res.json({ booking: await app.copy(body.id, viewer) })
      case 'sync': {
        if (!viewer) throw new BookingError(401, 'Please sign in again.')
        const result = await app.sync(viewer)
        await notifier().synced(result)
        return res.json({ changed: result.cancelled.length + result.moved.length })
      }
      default: return res.status(400).json({ error: 'Unknown action' })
    }
  } catch (e) {
    if (e instanceof BookingError) return res.status(e.status).json({ error: e.message })
    console.error('[bookings]', e)
    return res.status(502).json({ error: UNAVAILABLE })
  }
}
