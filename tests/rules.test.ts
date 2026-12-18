import { expect, test } from 'vitest'
import {
  DEFAULT_RULES, dayBounds, findService, internationalPhone, isDate, lateNightFee, openSlots, parseDurationMin, priceFor, reminderDue, shopDateLabel, shopTime, timeLabel,
} from '../api/_lib/rules'

test('shop time follows Toronto, including daylight saving', () => {
  expect(shopTime('2026-12-21T17:00:00Z')).toEqual({ date: '2026-12-21', min: 720 })
  expect(shopTime('2027-07-01T16:00:00Z')).toEqual({ date: '2027-07-01', min: 720 })
  expect(shopTime('2026-12-22T04:30:00Z').date).toBe('2026-12-21')
})

test('day bounds are 23 and 25 hours long when clocks change', () => {
  const hours = (d: string) => { const b = dayBounds(d); return (Date.parse(b.end) - Date.parse(b.start)) / 3_600_000 }
  expect(hours('2027-03-14')).toBe(23)
  expect(hours('2026-11-01')).toBe(25)
  expect(hours('2026-12-21')).toBe(24)
})

test('late fee tiers start at 7 PM and 9 PM shop time', () => {
  expect(lateNightFee('2026-12-21T18:59:00-05:00', DEFAULT_RULES)).toBe(0)
  expect(lateNightFee('2026-12-21T19:00:00-05:00', DEFAULT_RULES)).toBe(15)
  expect(lateNightFee('2026-12-21T21:00:00-05:00', DEFAULT_RULES)).toBe(20)
})

test('services match by id, name, or an old slug', () => {
  for (const s of ['lineup', 'Line Up / Clean Up', 'Line up/clean up', 'line-up-/-clean-up']) {
    expect(findService(s)?.id).toBe('lineup')
  }
  expect(findService('nope')).toBeUndefined()
})

test('price adds the late fee and add-ons', () => {
  expect(priceFor(findService('haircut')!, 15, ['Hot Towel', 'Face Wash & Massage'])).toBe(65)
})

test('durations, labels and dates parse', () => {
  expect(parseDurationMin('1 hr')).toBe(60)
  expect(parseDurationMin('35 min')).toBe(35)
  expect([timeLabel(0), timeLabel(720), timeLabel(1170)]).toEqual(['12:00 AM', '12:00 PM', '7:30 PM'])
  expect(['2026-12-21', '2026-02-31', 'x', '2026-13-01'].map(isDate)).toEqual([true, false, false, false])
})

test('slots respect notice, uncopied bookings and the daily maximum', () => {
  const at = (t: string) => `2026-12-21T${t}:00-05:00`
  const opts = {
    starts: [at('12:00'), at('15:00'), at('15:45'), at('19:00')], blockMin: 45,
    busy: [{ start: Date.parse(at('15:30')), end: Date.parse(at('15:45')) }],
    dayCount: 11, rules: DEFAULT_RULES, now: Date.parse(at('08:00')),
  }
  expect(openSlots(opts).slots.map(s => [s.label, s.lateNightFee])).toEqual([['3:45 PM', 0], ['7:00 PM', 15]])
  expect(openSlots({ ...opts, dayCount: 12 })).toEqual({ dayFull: true, slots: [] })
})

test('phone numbers get a country code', () => {
  for (const p of ['416 555 0100', '(416) 555-0100', '1-416-555-0100', '+1 (416) 555-0100']) {
    expect(internationalPhone(p)).toBe('+14165550100')
  }
  expect(internationalPhone('+44 20 7946 0000')).toBe('+442079460000')
})

test('reminders go out the day before and a few hours before, once each', () => {
  const b = { starts_at: '2026-12-21T17:00:00-05:00', reminder_24h_sent: false, reminder_3h_sent: false }
  const at = (t: string) => Date.parse(`${t}:00-05:00`)
  expect(reminderDue(b, at('2026-12-19T12:00'))).toBeNull()
  expect(reminderDue(b, at('2026-12-20T08:00'))).toBeNull()
  expect(reminderDue(b, at('2026-12-20T10:00'))).toBe('24h')
  expect(reminderDue({ ...b, reminder_24h_sent: true }, at('2026-12-20T12:00'))).toBeNull()
  expect(reminderDue(b, at('2026-12-21T10:00'))).toBeNull()
  expect(reminderDue(b, at('2026-12-21T14:00'))).toBe('3h')
  expect(reminderDue({ ...b, reminder_3h_sent: true }, at('2026-12-21T14:00'))).toBeNull()
  expect(shopDateLabel('2026-12-21')).toBe('Monday, December 21')
})
