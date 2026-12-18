import { google } from 'googleapis'
import { TZ, parseDurationMin } from './rules.js'
import type { BookingRow } from './store.js'

function connect() {
  const { GOOGLE_CLIENT_EMAIL, GOOGLE_PRIVATE_KEY, GOOGLE_CALENDAR_ID } = process.env
  if (!GOOGLE_CLIENT_EMAIL || !GOOGLE_PRIVATE_KEY || !GOOGLE_CALENDAR_ID) return null
  const auth = new google.auth.GoogleAuth({
    credentials: { client_email: GOOGLE_CLIENT_EMAIL, private_key: GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n') },
    scopes: ['https://www.googleapis.com/auth/calendar.events'],
  })
  return { calendarId: GOOGLE_CALENDAR_ID, events: google.calendar({ version: 'v3', auth }).events }
}

/** Adds the booking and returns the event's id, or null when no calendar is set up. */
export async function addEvent(b: BookingRow): Promise<string | null> {
  const cal = connect()
  if (!cal) return null
  const start = new Date(b.starts_at)
  const end   = new Date(start.getTime() + parseDurationMin(b.service_duration) * 60_000)
  const { data } = await cal.events.insert({
    calendarId: cal.calendarId,
    requestBody: {
      summary: `${b.service_name} — ${b.name}`,
      description: [
        `📱 ${b.phone}`, `✉️  ${b.email}`, `💰 ${b.service_price}`,
        b.confirmation_number ? `#${b.confirmation_number}` : '',
        b.addons ? `Add-ons: ${b.addons}` : '',
        b.notes  ? `Notes: ${b.notes}`   : '',
      ].filter(Boolean).join('\n'),
      start: { dateTime: start.toISOString(), timeZone: TZ },
      end:   { dateTime: end.toISOString(),   timeZone: TZ },
      colorId: '5',
    },
  })
  return data.id ?? null
}

export async function removeEvent(eventId: string): Promise<void> {
  const cal = connect()
  if (cal) await cal.events.delete({ calendarId: cal.calendarId, eventId })
}
