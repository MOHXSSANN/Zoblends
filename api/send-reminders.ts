import type { VercelRequest, VercelResponse } from '@vercel/node'
import { bookingService, connect, isCron, notifier } from './_lib/app.js'
import { sendEmail } from './_lib/email.js'
import { emailFields } from './_lib/notify.js'
import { reminderDue } from './_lib/rules.js'
import type { BookingRow } from './_lib/store.js'

type Row = BookingRow & { reminder_24h_sent: boolean; reminder_3h_sent: boolean }

// Runs several times a day (see vercel.json).
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!isCron(req.headers.authorization)) return res.status(401).json({ error: 'unauthorized' })

  // Catch cancellations and moves made in Setmore first. If Setmore is down, still send reminders.
  try {
    await notifier().synced(await bookingService().sync())
  } catch (e) {
    console.error('[send-reminders] Setmore sync failed:', e)
  }

  const db = connect()
  const now = Date.now()
  const { data, error } = await db.from('bookings').select('*').eq('status', 'confirmed')
    .gte('starts_at', new Date(now).toISOString()).lte('starts_at', new Date(now + 48 * 3_600_000).toISOString())
  if (error) {
    console.error('[send-reminders]', error)
    return res.status(500).json({ error: 'could not load bookings' })
  }

  const sent = { '24h': 0, '3h': 0 }
  for (const b of data as Row[]) {
    const due = reminderDue(b, now)
    if (!due) continue
    if (await sendEmail({ type: 'booking-reminder', ...emailFields(b), hoursUntil: due === '3h' ? 3 : 24 })) {
      await db.from('bookings').update(due === '3h' ? { reminder_3h_sent: true } : { reminder_24h_sent: true }).eq('id', b.id)
      sent[due]++
    }
  }
  return res.json({ ok: true, sent })
}
