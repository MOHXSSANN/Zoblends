# Setmore Booking Implementation Plan

**Goal:** zoblends.com books into Setmore, which owns the calendar.
**Architecture:** One serverless function, `api/bookings.ts`, fronts pure rules, a Setmore client and a Supabase store. The browser never writes bookings or sees the token.
**Tech stack:** TypeScript, Vercel functions, Supabase, Vitest.
**Spec:** `docs/superpowers/specs/2026-12-18-setmore-booking-design.md`

## Verified Setmore behaviour (read-only, 2026-12-18)
- `slot_limit` is the step in minutes between start times, not a result cap. Use 15.
- A booking's `end_at` includes the service's after-buffer (Haircut 35+10 is stored as 45 minutes).
- The staff booking list returned no cancelled rows, so a linked booking missing from it is looked up by id.
- Blocked time appears as type `OFFHOURS`; it must not count toward the daily maximum.
- `GET /customers` has no search, and paging the full list is slow. Reuse the id stored on earlier site bookings.

## Global constraints
- Times are America/Toronto. Fees: +$15 from 7 PM, +$20 from 9 PM. Price is computed on the server.
- Token only in `SETMORE_REFRESH_TOKEN`; never logged.
- No live Setmore writes and no deploy without the user's go-ahead.

## Tasks
- [x] 1. `api/_lib/rules.ts`: services, pricing, Toronto time, slot filtering. Tests: `tests/rules.test.ts`.
- [x] 2. `api/_lib/setmore.ts`: token cache, 401/429 retry, slots, bookings, customers. Tests: `tests/setmore.test.ts`.
- [x] 3. `api/_lib/store.ts` and `api/_lib/service.ts`: create, cancel, reschedule, sync, copy. Tests: `tests/service.test.ts`.
- [x] 4. `api/bookings.ts`, sync before reminders, and two migrations (link columns; lock direct writes after deploy).
- [x] 5. Booking page, My Bookings and Admin call the new function; hours editor removed, copy list added.

## Review focus (each has a test)
- Two people confirm the same time: one wins, the other is told it was taken.
- Setmore succeeds but the site's save fails: the Setmore booking is removed.
- A request times out after Setmore saved it: the stray booking is found and removed.
- Daylight-saving days and browsers outside Toronto: the time shown is shop time.
- A site booking not yet copied to Setmore still blocks its time.
