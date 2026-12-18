-- Run AFTER the Setmore booking code is live and working.
-- Bookings must go through /api/bookings, which uses the service role. Without this,
-- a browser could still write a booking straight to the table and Setmore would never see it.
drop policy if exists "insert_bookings" on bookings;
drop policy if exists "update_bookings" on bookings;
drop policy if exists "cancel_own_bookings" on bookings;

-- Admins still mark cuts complete, record no-shows and set payment method directly.
create policy "update_bookings" on bookings
  for update
  using (exists (select 1 from admins where email = auth.email()))
  with check (exists (select 1 from admins where email = auth.email()));
