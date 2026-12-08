-- =============================================================================
-- Row Level Security + explicit grants.
--
--   anon          : SELECT active menu/categories/option_prices + settings;
--                   EXECUTE get_order_status. Nothing else.
--   authenticated : same reads; owner (app_metadata.role = 'owner') may also read
--                   PAID orders + their items, and call the owner RPCs.
--   service_role  : Edge Functions only (bypasses RLS). Never ship its key to web/.
--
-- RLS is enabled on EVERY table, including private ones (defence in depth).
-- supabase/tests/rls.test.ts fails if any table lacks RLS or if anon can
-- execute any function other than the allow-list.
-- =============================================================================

-- RLS everywhere ---------------------------------------------------------------
alter table public.settings       enable row level security;
alter table public.categories     enable row level security;
alter table public.menu_items     enable row level security;
alter table public.option_prices  enable row level security;
alter table public.orders         enable row level security;
alter table public.order_items    enable row level security;
alter table public.payment_events enable row level security;
alter table private.order_counters enable row level security;
alter table private.rate_limits    enable row level security;
alter table private.heartbeat      enable row level security;

-- Start from zero ---------------------------------------------------------------
revoke all on all tables    in schema public  from public, anon, authenticated;
revoke all on all sequences in schema public  from public, anon, authenticated;
revoke all on all functions in schema public  from public, anon, authenticated;
revoke all on all tables    in schema private from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;
revoke all on schema private from public, anon, authenticated;

-- Table grants -------------------------------------------------------------------
grant select on public.settings, public.categories, public.menu_items, public.option_prices
  to anon, authenticated;
grant select on public.orders, public.order_items to authenticated;
-- payment_events: no grants to anon/authenticated at all.

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;

-- Policies -----------------------------------------------------------------------
create policy settings_public_read on public.settings
  for select to anon, authenticated
  using (true);

create policy categories_public_read on public.categories
  for select to anon, authenticated
  using (active or (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'owner'));

create policy menu_items_public_read on public.menu_items
  for select to anon, authenticated
  using (active or (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'owner'));

create policy option_prices_public_read on public.option_prices
  for select to anon, authenticated
  using (active or (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'owner'));

-- Staff board only ever sees PAID orders (received/preparing/ready/collected/cancelled).
create policy orders_owner_read on public.orders
  for select to authenticated
  using (
    paid_at is not null
    and (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'owner')
  );

create policy order_items_owner_read on public.order_items
  for select to authenticated
  using (
    (((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'owner')
    and exists (select 1 from public.orders o where o.id = order_id and o.paid_at is not null)
  );

-- No INSERT/UPDATE/DELETE policies: all writes go through the RPCs below.

-- Function grants ------------------------------------------------------------------
grant execute on function public.get_order_status(text) to anon, authenticated;

grant execute on function public.advance_order(uuid, public.order_status) to authenticated;
grant execute on function public.cancel_order(uuid) to authenticated;
grant execute on function public.create_cash_order(jsonb, text, text) to authenticated;
grant execute on function public.set_item_sold_out(text, boolean) to authenticated;
grant execute on function public.set_online_paused(boolean) to authenticated;
grant execute on function public.get_today_stats(date) to authenticated;

grant execute on function public.create_online_order(jsonb, text, text, public.payment_method, text, text) to service_role;
grant execute on function public.attach_payment_ref(uuid, text) to service_role;
grant execute on function public.apply_payment_event(text, text, text, text, integer, text, jsonb) to service_role;
grant execute on function public.get_order_by_gateway_ref(text, text) to service_role;
