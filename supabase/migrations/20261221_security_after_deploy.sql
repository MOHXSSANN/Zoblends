-- Run once the site version that places orders through /api/place-shop-order is live.

-- Orders now go through the server, which sets the prices.
drop policy if exists "Anyone can place orders" on shop_orders;

-- What the shop paid for stock is not public. Admins read it through admin_products().
revoke select on products from anon, authenticated;
grant select (id, name, description, price_cents, stock, image_url, active) on products to anon, authenticated;
