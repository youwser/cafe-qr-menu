-- =============================================================================
-- Names and notes go after the retention period from EVERY order (security M3), and a
-- payment for an order whose name is already gone no longer fails (security L2).
--
-- Before: only collected / cancelled / expired orders were cleaned, so an order left at
-- "received" kept its name and notes for ever; and the rule "no name only when finished"
-- made apply_payment_event fail (HTTP 500, for ever) when a correct payment arrived for an
-- expired order that had been cleaned.
-- Now orders.personal_data_removed_at records the removal, and a missing name is allowed
-- exactly then, whatever the status. Same job name, so the schedule is unchanged.
-- NOT applied to the live project by this branch (the project manager applies it).
-- =============================================================================

alter table public.orders add column personal_data_removed_at timestamptz;
comment on column public.orders.personal_data_removed_at is
  'When retention removed the pickup name and notes. NULL: still there.';

update public.orders set personal_data_removed_at = now() where pickup_name is null;

alter table public.orders drop constraint orders_name_removed_only_when_finished;
alter table public.orders
  add constraint orders_name_removed_by_retention check (
    pickup_name is not null or personal_data_removed_at is not null);
comment on column public.orders.pickup_name is
  'Name called out at pickup. NULL only after retention removed it (personal_data_removed_at).';

drop index public.orders_finished_created_idx;
create index orders_with_name_created_idx on public.orders (created_at) where pickup_name is not null;

create or replace function private.anonymise_finished_orders()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_days  integer;
  v_ids   uuid[];
begin
  select s.personal_data_retention_days into v_days from public.settings s where s.id;
  v_days := coalesce(v_days, 90);

  with done as (
    update public.orders o
       set pickup_name = null,
           note = null,
           personal_data_removed_at = now()
     where o.pickup_name is not null
       and o.created_at < now() - make_interval(days => v_days)
    returning o.id
  )
  select coalesce(array_agg(id), '{}') into v_ids from done;

  update public.order_items i
     set note = null
   where i.order_id = any (v_ids) and i.note is not null;

  return cardinality(v_ids);
end;
$$;

comment on column public.settings.personal_data_retention_days is
  'Days after which every order loses pickup name and notes (private.anonymise_finished_orders). Public: the privacy notice may quote it.';

revoke all on function private.anonymise_finished_orders() from public, anon, authenticated;
