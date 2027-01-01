-- =============================================================================
-- Give back ONE item (wrong, missing or sold out) and keep the rest of the order, as the
-- refund policy promises. Like a cancelled order, this only remembers the refund: she gives
-- the money back herself (HitPay dashboard, or cash).
--
--   * order_items.refunded_qty: how many of this line were given back.
--   * orders.refund_sen: everything to give back for this order, all refunds together.
--     orders.refund_done_sen: how much of it she has given back. Owed = the difference.
--   * refund_order_item(order, line, qty, already): 'already' is the refunded_qty she was
--     looking at; if it changed meanwhile (double tap, second iPad) nothing happens.
--     When nothing is left on the order, the order is cancelled.
--   * Sales figures count what she keeps.
-- =============================================================================

alter table public.order_items
  add column refunded_qty integer not null default 0,
  add constraint order_items_refunded_qty check (refunded_qty between 0 and qty);
comment on column public.order_items.refunded_qty is 'How many of this line were given back.';

alter table public.orders
  add column refund_done_sen integer not null default 0,
  add column refund_undo_sen integer;
update public.orders set refund_done_sen = refund_sen where refund_status = 'done';
alter table public.orders
  drop constraint orders_refund_complete,
  add constraint orders_refund_complete check (
    (refund_status is null) = (refund_sen is null)
    and (refund_sen is null or refund_sen <= total_sen)
    and ((refund_done_at is not null) = (refund_status is not distinct from 'done'))
    and case coalesce(refund_status, '')
          when 'done' then refund_done_sen = refund_sen
          when 'owed' then refund_done_sen >= 0 and refund_done_sen < refund_sen
          else refund_done_sen = 0 end);
comment on column public.orders.refund_status is
  'NULL: nothing to give back. owed: money still to give back. done: all of it given back.';
comment on column public.orders.refund_sen is
  'To give back in total (single items, or the whole order when cancelled), in sen.';
comment on column public.orders.refund_done_sen is 'How much of refund_sen was given back.';
comment on column public.orders.refund_undo_sen is 'refund_done_sen before the last mark_refund_done.';

create function public.refund_order_item(
  p_order_id uuid, p_line_no integer, p_qty integer, p_already integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_line  public.order_items%rowtype;
  v_all   boolean;
begin
  perform private.require_owner();

  select * into v_order from public.orders o where o.id = p_order_id for update;
  if not found or v_order.paid_at is null or v_order.cash_pending
     or not (v_order.status in ('received', 'preparing', 'ready')
             or (v_order.status = 'collected'
                 and v_order.business_date >= private.business_date(now()) - 1))
  then
    perform private.order_error('invalid_transition', 'refund_item');
  end if;

  select * into v_line from public.order_items i
   where i.order_id = p_order_id and i.line_no = p_line_no;
  if not found or p_qty is null or p_qty < 1 then
    perform private.order_error('invalid_qty', 'refund_item');
  end if;
  if v_line.refunded_qty is distinct from p_already then
    perform private.order_error('stale_status', 'refund_item');
  end if;
  if p_qty > v_line.qty - v_line.refunded_qty then
    perform private.order_error('invalid_qty', 'refund_item');
  end if;

  update public.order_items i set refunded_qty = i.refunded_qty + p_qty
   where i.order_id = p_order_id and i.line_no = p_line_no;
  v_all := not exists (select 1 from public.order_items i
                        where i.order_id = p_order_id and i.refunded_qty < i.qty);

  update public.orders o
     set refund_sen = coalesce(o.refund_sen, 0) + p_qty * v_line.unit_price_sen,
         refund_status = 'owed',
         refund_done_at = null,
         status = case when v_all then 'cancelled'::public.order_status else o.status end,
         cancelled_at = case when v_all then now() else o.cancelled_at end,
         status_updated_at = case when v_all then now() else o.status_updated_at end
   where o.id = p_order_id
  returning * into v_order;

  return jsonb_build_object(
    'status', v_order.status,
    'refund_sen', p_qty * v_line.unit_price_sen,
    'owed_sen', v_order.refund_sen - v_order.refund_done_sen
  );
end;
$$;
revoke all on function public.refund_order_item(uuid, integer, integer, integer) from public, anon;
grant execute on function public.refund_order_item(uuid, integer, integer, integer) to authenticated;

CREATE OR REPLACE FUNCTION public.cancel_order(p_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_order public.orders%rowtype;
begin
  perform private.require_owner();

  update public.orders o
     set status = 'cancelled',
         cancelled_at = now(),
         status_updated_at = now(),
         refund_status = case when o.payment_method <> 'cash' or not o.cash_pending then 'owed' end,
         refund_done_at = null, -- part of it may have been given back (refund_order_item)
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
$function$
;

create or replace function public.mark_refund_done(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_owner();
  update public.orders
     set refund_status = 'done', refund_done_at = now(),
         refund_undo_sen = refund_done_sen, refund_done_sen = refund_sen
   where id = p_order_id and refund_status = 'owed';
  if not found then
    perform private.order_error('invalid_transition', 'refund_done');
  end if;
end;
$$;

create or replace function public.undo_mark_refund_done(p_order_id uuid)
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
     set refund_status = 'owed', refund_done_at = null,
         refund_done_sen = coalesce(refund_undo_sen, 0), refund_undo_sen = null
   where id = p_order_id and refund_status = 'done' and refund_done_at > now() - c_window;
  if not found then
    perform private.order_error('stale_status', 'undo_refund_done');
  end if;
end;
$$;

-- refund_sen here is what is STILL owed; items: what it is for (NULL: the whole order).
create or replace function public.list_refunds_owed()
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
             'refund_sen', o.refund_sen - o.refund_done_sen,
             'items', case when o.status <> 'cancelled' then (
                select jsonb_agg(jsonb_build_object('name', i.name, 'qty', i.refunded_qty)
                                 order by i.line_no)
                  from public.order_items i
                 where i.order_id = o.id and i.refunded_qty > 0) end
           ) order by coalesce(o.cancelled_at, o.paid_at), o.id), '[]'::jsonb)
      from public.orders o
     where o.refund_status = 'owed'
  );
end;
$$;

CREATE OR REPLACE FUNCTION public.get_today_stats(p_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_date date;
  v_tz   text;
  v_res  jsonb;
begin
  perform private.require_owner();
  v_date := coalesce(p_date, private.business_date(now()));
  v_tz := coalesce((select s.timezone from public.settings s where s.id), 'Asia/Kuala_Lumpur');

  with o as (
    -- net: what she keeps after single items were given back
    select x.*, x.total_sen - coalesce(x.refund_sen, 0) as net_sen
      from public.orders x
     where x.business_date = v_date and x.paid_at is not null
  ),
  ok as (select * from o where status <> 'cancelled')
  select jsonb_build_object(
    'business_date', v_date,
    'order_count', (select count(*) from ok),
    'gross_sen', (select coalesce(sum(net_sen), 0) from ok),
    'online_sen', (select coalesce(sum(net_sen), 0) from ok where payment_method <> 'cash'),
    'cash_sen', (select coalesce(sum(net_sen), 0) from ok where payment_method = 'cash'),
    'tng_sen', (select coalesce(sum(net_sen), 0) from ok where payment_method = 'tng'),
    'fpx_sen', (select coalesce(sum(net_sen), 0) from ok where payment_method = 'fpx'),
    'duitnow_sen', (select coalesce(sum(net_sen), 0) from ok where payment_method = 'duitnow'),
    'avg_sen', (select coalesce(round(avg(net_sen))::integer, 0) from ok),
    'cash_pending_count', (select count(*) from ok where cash_pending),
    'cash_pending_sen', (select coalesce(sum(net_sen), 0) from ok where cash_pending),
    'cash_received_sen', (select coalesce(sum(net_sen), 0) from ok
                           where payment_method = 'cash' and not cash_pending),
    'cancelled_count', (select count(*) from o where status = 'cancelled'),
    'cancelled_sen', (select coalesce(sum(total_sen), 0) from o where status = 'cancelled'),
    'refunded_sen', (select coalesce(sum(refund_done_sen), 0) from o),
    'refund_owed_sen', (select coalesce(sum(refund_sen - refund_done_sen), 0) from o where refund_status = 'owed'),
    'by_hour', (
      select coalesce(jsonb_agg(jsonb_build_object('hour', h, 'orders', n, 'sales_sen', s) order by h), '[]'::jsonb)
        from (
          select extract(hour from paid_at at time zone v_tz)::integer as h,
                 count(*) as n, sum(net_sen) as s
            from ok group by 1
        ) x
    ),
    'top_items', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'qty', q) order by q desc, name), '[]'::jsonb)
        from (
          select i.name, sum(i.qty - i.refunded_qty)::integer as q
            from public.order_items i join ok on ok.id = i.order_id
           group by i.name
          having sum(i.qty - i.refunded_qty) > 0
           order by q desc, i.name
           limit 10
        ) t
    )
  ) into v_res;

  return v_res;
end;
$function$
;
