-- =============================================================================
-- Privacy: retention of personal data on orders.
--
-- After settings.personal_data_retention_days (default 90) a FINISHED order
-- (collected, cancelled, expired) loses its pickup name, its order note and its item
-- notes (free text that may name someone). Amounts, items, status, order number and
-- timestamps stay for accounting. A pg_cron job runs it daily.
--   * orders.pickup_name may now be NULL, but only on finished orders (check below).
--   * get_order_status returns '' for a removed name (the status page needs a string).
--   * Expired unpaid orders are still deleted after 7 days (purge_expired_orders); this
--     job covers them too in case that job is off.
-- NOT applied to the live project by this branch (the project manager applies it).
-- =============================================================================

alter table public.settings
  add column personal_data_retention_days integer not null default 90
    constraint settings_retention_days_range check (personal_data_retention_days between 7 and 3650);

comment on column public.settings.personal_data_retention_days is
  'Days after which finished orders lose pickup name and notes (private.anonymise_finished_orders). Public: the privacy notice may quote it.';

alter table public.orders alter column pickup_name drop not null;
alter table public.orders
  add constraint orders_name_removed_only_when_finished check (
    pickup_name is not null or status in ('collected', 'cancelled', 'expired'));

comment on column public.orders.pickup_name is
  'Name called out at pickup. NULL only after retention removed it from a finished order.';

-- finished orders by age, without scanning open ones
create index orders_finished_created_idx on public.orders (created_at)
  where status in ('collected', 'cancelled', 'expired') and pickup_name is not null;

-- ---- the job -------------------------------------------------------------------------
-- Returns how many orders were anonymised.
create function private.anonymise_finished_orders()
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
           note = null
     where o.status in ('collected', 'cancelled', 'expired')
       and o.pickup_name is not null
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

revoke all on function private.anonymise_finished_orders() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('anonymise-finished-orders', '53 19 * * *', 'select private.anonymise_finished_orders()');
  else
    raise notice 'pg_cron not available; run private.anonymise_finished_orders() daily externally';
  end if;
end;
$$;

-- ---- status page: a removed name reads as '' ---------------------------------------------
create or replace function public.get_order_status(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{48}$' then
    return null;
  end if;

  select * into v_order from public.orders o where o.public_token = p_token;
  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'order_no', v_order.order_no,
    'status', case when v_order.status = 'awaiting_payment' and v_order.expires_at < now()
                   then 'expired'::public.order_status else v_order.status end,
    'pickup_name', coalesce(v_order.pickup_name, ''),
    'total_sen', v_order.total_sen,
    'method', v_order.payment_method,
    'items', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'name', i.name,
               'qty', i.qty,
               'options', i.options,
               'note', i.note,
               'unit_price_sen', i.unit_price_sen,
               'line_total_sen', i.line_total_sen
             ) order by i.line_no), '[]'::jsonb)
        from public.order_items i
       where i.order_id = v_order.id
    )
  );
end;
$$;

-- grants unchanged by create or replace; restated so this file reads on its own
revoke all on function public.get_order_status(text) from public;
grant execute on function public.get_order_status(text) to anon, authenticated;
