import type { SupabaseClient } from '@supabase/supabase-js'
import { addEvent, removeEvent } from './calendar.js'
import { sendEmail } from './email.js'
import { shopDateLabel, shopTime, timeLabel } from './rules.js'
import type { SyncResult } from './service.js'
import type { BookingRow } from './store.js'

/** The booking as the email templates want it, in shop time. */
export const emailFields = (b: BookingRow) => ({
  to: b.email, name: b.name, service: b.service_name,
  date: shopDateLabel(shopTime(b.starts_at).date), time: timeLabel(shopTime(b.starts_at).min),
  duration: b.service_duration, price: b.service_price, confirmationNumber: b.confirmation_number ?? '',
})

// The booking itself is already saved, so a failed email or calendar update is logged, not thrown.
async function all(...jobs: Promise<unknown>[]) {
  for (const r of await Promise.allSettled(jobs)) if (r.status === 'rejected') console.error('[notify]', r.reason?.message ?? r.reason)
}

export class Notifier {
  private db: SupabaseClient
  constructor(db: SupabaseClient) { this.db = db }

  private async toCalendar(b: BookingRow) {
    const id = await addEvent(b)
    if (id) await this.db.from('bookings').update({ google_event_id: id }).eq('id', b.id)
  }

  private async offCalendar(b: BookingRow) {
    if (b.google_event_id) await removeEvent(b.google_event_id)
  }

  /** Tells the first person waiting for that day that a spot opened. */
  private async waitlist(b: BookingRow) {
    if (Date.parse(b.starts_at) <= Date.now()) return
    const { date } = shopTime(b.starts_at)
    const { data } = await this.db.from('waitlist').select('*').eq('desired_date', date).eq('status', 'waiting').order('created_at').limit(1)
    const next = data?.[0]
    if (next && await sendEmail({ type: 'waitlist-spot-open', to: next.email, name: next.name, date: shopDateLabel(date) })) {
      await this.db.from('waitlist').update({ status: 'notified' }).eq('id', next.id)
    }
  }

  created(b: BookingRow) {
    return all(
      this.toCalendar(b),
      sendEmail({ type: 'booking-confirmation', ...emailFields(b) }),
      sendEmail({ type: 'admin-new-booking', ...emailFields(b), phone: b.phone, email: b.email }),
    )
  }

  cancelled(b: BookingRow) {
    return all(this.offCalendar(b), sendEmail({ type: 'booking-cancellation', ...emailFields(b) }), this.waitlist(b))
  }

  async rescheduled(before: BookingRow, after: BookingRow) {
    await all(
      this.offCalendar(before).finally(() => this.toCalendar(after)),
      sendEmail({ type: 'booking-cancellation', ...emailFields(before) }),
      sendEmail({ type: 'booking-confirmation', ...emailFields(after) }),
      this.waitlist(before),
    )
  }

  /** Changes made in Setmore go to the Google Calendar; Setmore tells the customer. */
  async synced({ cancelled, moved }: SyncResult) {
    for (const b of cancelled) await all(this.offCalendar(b))
    for (const { before, after } of moved) await all(this.offCalendar(before).finally(() => this.toCalendar(after)))
  }
}
