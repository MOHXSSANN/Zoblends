# Setmore-backed booking: design

Approved 2026-12-18.

## Intent
Customers keep booking on zoblends.com. Setmore is the source of truth for the calendar, so Zawad has one calendar and nobody is double-booked.

## Goals
- The booking page looks the same but offers only Setmore's open times.
- On confirm, the server rechecks the time and writes to Setmore first (with add-ons, total and notes). If Setmore fails, the customer sees an error, never a false confirmation.
- Site cancellations and reschedules, including from the admin page, update Setmore.
- Setmore changes are pulled into the site regularly, so reminders are not sent for cancelled cuts.
- Hours are set only in Setmore; the hours editor leaves the admin page.
- Late nights stay. Zawad extends his Setmore hours to 10 PM. The site adds $15 from 7 PM and $20 from 9 PM.
- The 6-hour notice, daily maximum and late fees stay on the site.
- Existing upcoming site bookings are copied into Setmore before launch, after the user and Zawad check the list.

## Non-goals
- Replacing accounts, emails, waitlist or Google Calendar.
- Adding the late fee to Zawad's own Setmore booking page.

## Constraints
- The refresh token is a server-only secret. It is never committed, logged or sent to the browser.
- Setmore's docs show no webhooks, so changes are found by polling.
- Setmore offsets and the shop's hours use America/Toronto.
- Nothing is written to the live Setmore account, and nothing is deployed, without the user's go-ahead.

## Approaches
1. **Setmore as source of truth, behind the existing page (picked).** One calendar and the same customer experience; needs server endpoints and a sync.
2. **Embed or link to the Setmore page.** Least work, but loses the site's design, add-ons, late fees and accounts.
3. **Keep both calendars and copy between them.** Both can accept the same time between syncs, so double-booking remains.

## Left to the builder
Endpoint layout, token caching, sync timing within hosting limits, and tests.
