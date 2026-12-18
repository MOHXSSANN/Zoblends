// Booking rules shared by the API. Pure functions only: no network, no database.

export const TZ = 'America/Toronto'

/** Minutes between start times, whatever the service. Matches the setting behind Zawad's Setmore page. */
export const SLOT_STEP_MIN = 45

/** How far ahead customers can book. */
export const DAYS_AHEAD = 60

export interface BookingRules {
  regular_end_min: number     // late-night fee starts
  premium_start_min: number   // premium late-night fee starts
  max_per_day: number
  booking_notice_min: number
}

export const DEFAULT_RULES: BookingRules = {
  regular_end_min: 19 * 60,
  premium_start_min: 21 * 60,
  max_per_day: 12,
  booking_notice_min: 6 * 60,
}

export interface SiteService { id: string; name: string; duration: string; price: number }

export const SERVICES: SiteService[] = [
  { id: 'kids-cut',     name: 'Kids Cut',             duration: '30 min', price: 30 },
  { id: 'haircut',      name: 'Haircut',              duration: '35 min', price: 40 },
  { id: 'cut-beard',    name: 'Full Haircut + Beard', duration: '40 min', price: 45 },
  { id: 'full-service', name: 'Full Service',         duration: '1 hr',   price: 50 },
  { id: 'lineup',       name: 'Line Up / Clean Up',   duration: '25 min', price: 25 },
]

const ADDONS: Record<string, { name: string; price: number }> = {
  'hot-towel': { name: 'Hot Towel', price: 5 },
  'face-wash': { name: 'Face Wash & Massage', price: 5 },
}

/** "Line Up / Clean Up", "line-up-/-clean-up" and "Line up/clean up" all compare equal. */
export const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

export function findService(idOrName: string | null | undefined): SiteService | undefined {
  const key = normalize(idOrName ?? '')
  return SERVICES.find(s => normalize(s.id) === key || normalize(s.name) === key)
}

export function addonNames(ids: string[]): string[] {
  return Object.keys(ADDONS).filter(id => ids.includes(id)).map(id => ADDONS[id].name)
}

export function priceFor(service: SiteService, lateNightFee: number, addons: string[]): number {
  const extras = Object.values(ADDONS).filter(a => addons.includes(a.name)).reduce((n, a) => n + a.price, 0)
  return service.price + lateNightFee + extras
}

/** Setmore needs a country code. Ten digits means a Canadian or US number. */
export function internationalPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  return !phone.trim().startsWith('+') && digits.length === 10 ? `+1${digits}` : `+${digits}`
}

export function parseDurationMin(duration: string): number {
  const n = parseFloat(duration)
  if (!n) return 30
  return duration.includes('hr') ? Math.round(n * 60) : n
}

// ── Shop time ───────────────────────────────────────────────────────
const shopFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})

/** Calendar date and minutes after midnight, as the shop's clock shows them. */
export function shopTime(when: string | number | Date): { date: string; min: number } {
  const p = Object.fromEntries(shopFormat.formatToParts(new Date(when)).map(x => [x.type, x.value]))
  return { date: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) }
}

function shopMidnight(date: string): string {
  for (const offset of ['-04:00', '-05:00']) {
    const t = shopTime(`${date}T00:00:00${offset}`)
    if (t.date === date && t.min === 0) return `${date}T00:00:00${offset}`
  }
  throw new Error(`Invalid date: ${date}`)
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export function isDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(`${value}T12:00:00Z`)) && addDays(value, 0) === value
}

export function dayBounds(date: string): { start: string; end: string } {
  return { start: shopMidnight(date), end: shopMidnight(addDays(date, 1)) }
}

export function timeLabel(min: number): string {
  const h = Math.floor(min / 60)
  return `${h % 12 || 12}:${String(min % 60).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
}

/** "Monday, December 21" */
export function shopDateLabel(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })
}

/**
 * Which reminder a booking needs now. Runs every couple of hours, so each window is wider than the gap between runs;
 * the caller records what was sent so nobody gets the same one twice.
 */
export function reminderDue(b: { starts_at: string; reminder_24h_sent: boolean; reminder_3h_sent: boolean }, now: number): '24h' | '3h' | null {
  const hours = (Date.parse(b.starts_at) - now) / 3_600_000
  if (hours >= 1 && hours <= 4) return b.reminder_3h_sent ? null : '3h'
  const today = shopTime(now)
  const isTomorrow = shopTime(b.starts_at).date === addDays(today.date, 1)
  return isTomorrow && today.min >= 9 * 60 && !b.reminder_24h_sent ? '24h' : null
}

export function lateNightFee(startsAt: string, rules: BookingRules): number {
  const { min } = shopTime(startsAt)
  return min >= rules.premium_start_min ? 20 : min >= rules.regular_end_min ? 15 : 0
}

// ── Slots ───────────────────────────────────────────────────────────
export interface Interval { start: number; end: number }
export const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end

export interface OpenSlot { startsAt: string; label: string; lateNightFee: number }

export function openSlots(opts: {
  starts: string[]        // start times Setmore offers
  blockMin: number        // service length plus clean-up time
  busy: Interval[]        // site bookings Setmore does not know about yet
  dayCount: number
  rules: BookingRules
  now: number
}): { dayFull: boolean; slots: OpenSlot[] } {
  const { starts, blockMin, busy, dayCount, rules, now } = opts
  if (dayCount >= rules.max_per_day) return { dayFull: true, slots: [] }
  const slots = starts.filter(s => {
    const start = Date.parse(s)
    return start - now >= rules.booking_notice_min * 60_000
      && !busy.some(b => overlaps({ start, end: start + blockMin * 60_000 }, b))
  }).map(s => ({
    startsAt: new Date(s).toISOString(),
    label: timeLabel(shopTime(s).min),
    lateNightFee: lateNightFee(s, rules),
  }))
  return { dayFull: false, slots }
}

/** The site's service for a stored booking, whichever way its id was saved. */
export const serviceOf = (b: { service_id?: string | null; service_name: string }) =>
  findService(b.service_id) ?? findService(b.service_name)
