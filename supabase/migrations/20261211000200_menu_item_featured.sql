-- =============================================================================
-- "Popular" row at the top of the customer menu (fewer first choices: Hick's law).
--
--   * menu_items.featured: the owner picks a handful of items (4-6 work best) that the
--     menu shows first, with a one-tap "Add" using the default options. Default false;
--     with nothing featured the row is hidden.
--   * set_item_featured(item_id, featured): the owner's switch in the staff Menu tab.
--
-- Access: RLS stays enabled on menu_items and its policies are unchanged (anon sees
-- active items, the owner all). anon/authenticated read the new column through the
-- existing table-level SELECT; the column grant below states it explicitly. Nobody but
-- service_role writes the table directly: the owner goes through the RPC
-- (SECURITY DEFINER, empty search_path, owner check, explicit grants).
-- =============================================================================

alter table public.menu_items
  add column featured boolean not null default false;

comment on column public.menu_items.featured is
  'Shown in the "Popular" row at the top of the customer menu (one-tap Add with default options).';

alter table public.menu_items enable row level security;
grant select (featured) on public.menu_items to anon, authenticated;

-- -----------------------------------------------------------------------------
-- Owner switch (same shape as set_item_sold_out).
-- -----------------------------------------------------------------------------
create function public.set_item_featured(p_item_id text, p_featured boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_owner();
  update public.menu_items
     set featured = coalesce(p_featured, false), updated_at = now()
   where id = p_item_id;
  if not found then
    perform private.order_error('unknown_item', p_item_id);
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Grants (default privileges were revoked: nothing is reachable unless granted)
-- -----------------------------------------------------------------------------
revoke all on function public.set_item_featured(text, boolean) from public, anon;
grant execute on function public.set_item_featured(text, boolean) to authenticated;
