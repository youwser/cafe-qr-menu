-- =============================================================================
-- Refunds are tracked; end-of-day numbers match the cash box.
--
--   * orders.refund_status ('owed' | 'done') and refund_sen: set by cancel_order when money
--     was received (online, or cash that was handed over). The refund itself is still done
--     by hand (gateway dashboard / cash box); this only remembers it.
--   * cancel_order also works on a COLLECTED order of today or yesterday (wrong drink).
--   * mark_refund_done / undo_mark_refund_done (60 s) / list_refunds_owed.
--   * get_today_stats: + cash_received_sen, refunded_sen, refund_owed_sen.
-- Orders cancelled before this migration keep refund_status NULL (we do not know).
-- NOT applied to the live project by this branch (the project manager applies it).
-- =============================================================================

alter table public.orders
  add column refund_status text check (refund_status in ('owed', 'done')),
  add column refund_sen integer check (refund_sen > 0),
  add column refund_done_at timestamptz;
alter table public.orders
  add constraint orders_refund_complete check (
    (refund_status is null) = (refund_sen is null)
    and (refund_status is null or status = 'cancelled')
    and ((refund_done_at is not null) = (refund_status is not distinct from 'done'))
    and (refund_sen is null or refund_sen <= total_sen));

comment on column public.orders.refund_status is
  'NULL: nothing to give back. owed: cancelled after money was received. done: owner refunded it.';
comment on column public.orders.refund_sen is 'How much to give back, in sen.';

create index orders_refund_owed_idx on public.orders (cancelled_at) where refund_status = 'owed';

-- ---- cancel_order --------------------------------------------------------------------
create or replace function public.cancel_order(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
begin
  perform private.require_owner();

  update public.orders o
     set status = 'cancelled',
         cancelled_at = now(),
         status_updated_at = now(),
         refund_status = case when o.payment_method <> 'cash' or not o.cash_pending then 'owed' end,
         refund_sen = case when o.payment_method <> 'cash' or not o.cash_pending then o.total_sen end
   where o.id = p_order_id
     and o.paid_at is not null
     and (o.status in ('received', 'preparing', 'ready')
          or (o.status = 'collected'
              and o.business_date >= private.business_date(now()) - 1))
  returning * into v_order;
  if not found then
    perform private.order_error('invalid_transition', 'cancel');
  end if;

  return jsonb_build_object(
    'status', v_order.status,
    'refund_required', v_order.refund_status is not null,
    'total_sen', v_order.total_sen
  );
end;
$$;

-- ---- refund done / undo / list ---------------------------------------------------------
create function public.mark_refund_done(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_owner();
  update public.orders
     set refund_status = 'done', refund_done_at = now()
   where id = p_order_id and refund_status = 'owed';
  if not found then
    perform private.order_error('invalid_transition', 'refund_done');
  end if;
end;
$$;

create function public.undo_mark_refund_done(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_window constant interval := interval '60 seconds';
begin
  perform private.require_owner();
  update public.orders
     set refund_status = 'owed', refund_done_at = null
   where id = p_order_id and refund_status = 'done' and refund_done_at > now() - c_window;
  if not found then
    perform private.order_error('stale_status', 'undo_refund_done');
  end if;
end;
$$;

-- Every refund still owed, oldest first (no limit in days: it is somebody's money).
create function public.list_refunds_owed()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_owner();
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'order_id', o.id,
             'order_no', o.order_no,
             'business_date', o.business_date,
             'pickup_name', o.pickup_name,
             'payment_method', o.payment_method,
             'refund_sen', o.refund_sen
           ) order by o.cancelled_at, o.id), '[]'::jsonb)
      from public.orders o
     where o.refund_status = 'owed'
  );
end;
$$;

-- ---- stats ------------------------------------------------------------------------------
-- Unchanged except the three new keys. All figures belong to the ORDER's business day.
create or replace function public.get_today_stats(p_date date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_date date;
  v_tz   text;
  v_res  jsonb;
begin
  perform private.require_owner();
  v_date := coalesce(p_date, private.business_date(now()));
  v_tz := coalesce((select s.timezone from public.settings s where s.id), 'Asia/Kuala_Lumpur');

  with o as (
    select * from public.orders
     where business_date = v_date and paid_at is not null
  ),
  ok as (select * from o where status <> 'cancelled')
  select jsonb_build_object(
    'business_date', v_date,
    'order_count', (select count(*) from ok),
    'gross_sen', (select coalesce(sum(total_sen), 0) from ok),
    'online_sen', (select coalesce(sum(total_sen), 0) from ok where payment_method in ('tng', 'fpx')),
    'cash_sen', (select coalesce(sum(total_sen), 0) from ok where payment_method = 'cash'),
    'tng_sen', (select coalesce(sum(total_sen), 0) from ok where payment_method = 'tng'),
    'fpx_sen', (select coalesce(sum(total_sen), 0) from ok where payment_method = 'fpx'),
    'avg_sen', (select coalesce(round(avg(total_sen))::integer, 0) from ok),
    'cash_pending_count', (select count(*) from ok where cash_pending),
    'cash_pending_sen', (select coalesce(sum(total_sen), 0) from ok where cash_pending),
    'cash_received_sen', (select coalesce(sum(total_sen), 0) from ok
                           where payment_method = 'cash' and not cash_pending),
    'cancelled_count', (select count(*) from o where status = 'cancelled'),
    'cancelled_sen', (select coalesce(sum(total_sen), 0) from o where status = 'cancelled'),
    'refunded_sen', (select coalesce(sum(refund_sen), 0) from o where refund_status = 'done'),
    'refund_owed_sen', (select coalesce(sum(refund_sen), 0) from o where refund_status = 'owed'),
    'by_hour', (
      select coalesce(jsonb_agg(jsonb_build_object('hour', h, 'orders', n, 'sales_sen', s) order by h), '[]'::jsonb)
        from (
          select extract(hour from paid_at at time zone v_tz)::integer as h,
                 count(*) as n, sum(total_sen) as s
            from ok group by 1
        ) x
    ),
    'top_items', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'qty', q) order by q desc, name), '[]'::jsonb)
        from (
          select i.name, sum(i.qty)::integer as q
            from public.order_items i join ok on ok.id = i.order_id
           group by i.name
           order by q desc, i.name
           limit 10
        ) t
    )
  ) into v_res;

  return v_res;
end;
$$;

-- ---- grants (explicit; default privileges were revoked) --------------------------------
revoke all on function public.mark_refund_done(uuid) from public, anon;
revoke all on function public.undo_mark_refund_done(uuid) from public, anon;
revoke all on function public.list_refunds_owed() from public, anon;
grant execute on function public.mark_refund_done(uuid) to authenticated;
grant execute on function public.undo_mark_refund_done(uuid) to authenticated;
grant execute on function public.list_refunds_owed() to authenticated;
-- cancel_order / get_today_stats keep their grants (same signature)
