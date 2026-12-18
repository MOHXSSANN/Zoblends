-- Tightens who can read and change what. Safe to run with the older site code still live.

-- One place that decides who is an admin. Runs as its owner, so the admins list itself can be private.
create or replace function public.is_admin() returns boolean
  language sql stable security definer set search_path = ''
  as $$ select exists (select 1 from public.admins where lower(email) = lower(auth.email())) $$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated, service_role;

-- Admins: was readable by anyone.
alter table admins enable row level security;
revoke all on admins from anon, authenticated;

-- Bookings: anonymous visitors could read every booking made in the last hour.
drop policy if exists "select_bookings" on bookings;
create policy "select_bookings" on bookings for select to authenticated
  using (user_id = auth.uid() or email = auth.email() or (select public.is_admin()));
drop policy if exists "update_bookings" on bookings;
create policy "update_bookings" on bookings for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists "update_booking_settings" on booking_settings;
create policy "update_booking_settings" on booking_settings for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- Waitlist: people could edit their own entry, including its status.
drop policy if exists "insert_waitlist" on waitlist;
create policy "insert_waitlist" on waitlist for insert to anon, authenticated
  with check (status = 'waiting' and char_length(name) <= 200 and char_length(email) <= 254 and char_length(phone) <= 40);
drop policy if exists "select_waitlist" on waitlist;
create policy "select_waitlist" on waitlist for select to authenticated
  using (email = auth.email() or (select public.is_admin()));
drop policy if exists "update_waitlist" on waitlist;
create policy "update_waitlist" on waitlist for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- Expenses: was open to the whole internet, including deletes.
drop policy if exists "admin_all" on product_expenses;
create policy "admin_all" on product_expenses for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- Products: any signed-in customer could change prices and stock.
drop policy if exists "Authenticated can manage products" on products;
create policy "Admins manage products" on products for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- Orders: any signed-in customer could read and edit everyone's orders.
drop policy if exists "Authenticated users can read orders" on shop_orders;
drop policy if exists "Authenticated users can update orders" on shop_orders;
create policy "Admins read orders" on shop_orders for select to authenticated using ((select public.is_admin()));
create policy "Admins update orders" on shop_orders for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- The Wall: any signed-in customer could edit any post, or publish without review.
drop policy if exists "Authenticated update" on community_posts;
drop policy if exists "Insert own" on community_posts;
drop policy if exists "Read approved" on community_posts;
create policy "Insert own" on community_posts for insert to authenticated
  with check (auth.uid() = user_id and status = 'pending' and char_length(coalesce(caption, '')) <= 2000
    and image_url like 'https://mhhagaztfurgivlspdss.supabase.co/storage/v1/object/public/community/' || auth.uid() || '/%');
create policy "Read approved" on community_posts for select
  using (status = 'approved' or auth.uid() = user_id or (select public.is_admin()));
create policy "Admins review posts" on community_posts for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "Admins delete posts" on community_posts for delete to authenticated using ((select public.is_admin()));

drop policy if exists "Auth users can comment" on community_comments;
create policy "Auth users can comment" on community_comments for insert to authenticated
  with check (auth.uid() = user_id and char_length(body) between 1 and 2000
    and exists (select 1 from community_posts p where p.id = post_id and p.status = 'approved'));
create policy "Admins delete comments" on community_comments for delete to authenticated using ((select public.is_admin()));

-- Uploads: any file type, any size, into anyone's folder; and anyone could list unreviewed photos.
update storage.buckets set file_size_limit = 52428800, allowed_mime_types = array[
  'image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif','image/avif',
  'video/mp4','video/quicktime','video/webm'] where id = 'community';
drop policy if exists "Public read community" on storage.objects;
drop policy if exists "Auth upload community" on storage.objects;
create policy "Auth upload community" on storage.objects for insert to authenticated
  with check (bucket_id = 'community' and (storage.foldername(name))[1] = auth.uid()::text);

-- Lets the admin page read every product column, including cost.
create or replace function public.admin_products() returns setof public.products
  language sql stable security definer set search_path = ''
  as $$ select * from public.products where public.is_admin() order by id $$;
revoke all on function public.admin_products() from public, anon;
grant execute on function public.admin_products() to authenticated;
