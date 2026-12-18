-- Links site bookings to Setmore. Run BEFORE deploying the Setmore booking code.
alter table bookings
  add column if not exists setmore_booking_id  text unique,
  add column if not exists setmore_customer_id text;
