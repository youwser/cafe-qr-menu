-- =============================================================================
-- Staff app support:
--   * Walk-up cash orders can be entered BEFORE the cash is handed over.
--     orders.cash_pending = true means "cash not received yet" (badge: Unpaid).
--     For cash orders paid_at keeps its existing meaning "accepted onto the board and
--     numbered" (CLAUDE.md section 6: cash orders are numbered at creation and start
--     at received), so the board/RLS/numbering rules are unchanged.
--   * mark_cash_paid(order_id): owner confirms the cash was received.
--   * undo_advance_order(order_id, from): the board's 5-second Undo. Moves an order
--     back exactly one step, only if nobody changed it since and only shortly after
--     the advance (60 s server window; the UI offers 5 s).
--   * get_today_stats also reports outstanding (unpaid) cash.
-- All new RPCs: SECURITY DEFINER, empty search_path, owner check, explicit grants.
-- =============================================================================

alter table public.orders
  add column cash_pending boolean not null default false;
alter table public.orders
  add constraint orders_cash_pending_only_cash check (not cash_pending or payment_method = 'cash');
comment on column public.orders.cash_pending is
  'Cash order created before the cash was received. Cleared by mark_cash_paid().';

-- -----------------------------------------------------------------------------
-- create_cash_order gains p_cash_received (default true = previous behaviour).
-- Dropped and recreated (instead of overloaded) so PostgREST has one unambiguous
-- function; grants are re-applied explicitly below.
-- -----------------------------------------------------------------------------
drop function public.create_cash_order(jsonb, text, text);

create function public.create_cash_order(
  p_lines         jsonb,
  p_pickup_name   text default null,
  p_note          text default null,
  p_cash_received boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name   text;
  v_note   text;
  v_priced jsonb;
  v_no     record;
  v_order  public.orders%rowtype;
begin
  perform private.require_owner();

  v_name := coalesce(private.clean_text(p_pickup_name), 'Walk-in');
  if char_length(v_name) > 30 then
    perform private.order_error('invalid_name');
  end if;
  v_note := private.clean_text(p_note);
  if char_length(v_note) > 80 then
    perform private.order_error('invalid_note');
  end if;

  -- Priced from the DB only; sold-out/inactive items rejected. Allowed while
  -- online ordering is paused (this is the walk-up window).
  v_priced := private.price_lines(p_lines, false);
  select * into v_no from private.assign_order_no(now());

  insert into public.orders (
    payment_method, gateway, total_sen, pickup_name, note,
    status, paid_at, order_no, business_date, cash_pending
  )
  values (
    'cash', null, (v_priced ->> 'total_sen')::integer, v_name, v_note,
    'received', now(), v_no.o_order_no, v_no.o_business_date,
    not coalesce(p_cash_received, true)
  )
  returning * into v_order;

  perform private.insert_order_items(v_order.id, v_priced -> 'lines');

  return jsonb_build_object(
    'order_id', v_order.id,
    'order_no', v_order.order_no,
    'total_sen', v_order.total_sen,
    'public_token', v_order.public_token,
    'cash_pending', v_order.cash_pending
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Owner confirms an unpaid cash order was paid. Works in any non-cancelled status
-- (the customer may pay at pickup, after the order was collected).
-- -----------------------------------------------------------------------------
create function public.mark_cash_paid(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_owner();
  update public.orders
     set cash_pending = false
   where id = p_order_id
     and payment_method = 'cash'
     and cash_pending
     and status <> 'cancelled';
  if not found then
    perform private.order_error('invalid_transition', 'mark_paid');
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Undo the last advance_order: p_from is the status the order is in NOW.
-- preparing -> received, ready -> preparing, collected -> ready.
-- -----------------------------------------------------------------------------
create function public.undo_advance_order(p_order_id uuid, p_from public.order_status)
returns public.order_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_window constant interval := interval '60 seconds';
  v_prev public.order_status;
begin
  perform private.require_owner();

  v_prev := case p_from
    when 'preparing' then 'received'::public.order_status
    when 'ready'     then 'preparing'::public.order_status
    when 'collected' then 'ready'::public.order_status
  end;
  if v_prev is null then
    perform private.order_error('invalid_transition', p_from::text);
  end if;

  update public.orders
     set status = v_prev, status_updated_at = now()
   where id = p_order_id
     and status = p_from
     and paid_at is not null
     and status_updated_at > now() - c_window;
  if not found then
    perform private.order_error('stale_status');
  end if;
  return v_prev;
end;
$$;

-- -----------------------------------------------------------------------------
-- Stats: same as before plus outstanding cash (cash_pending_count / cash_pending_sen).
-- Unpaid cash orders still count as sales (the order was taken); the UI shows the
-- outstanding amount separately.
-- -----------------------------------------------------------------------------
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
    'cancelled_count', (select count(*) from o where status = 'cancelled'),
    'cancelled_sen', (select coalesce(sum(total_sen), 0) from o where status = 'cancelled'),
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

-- -----------------------------------------------------------------------------
-- Grants (default privileges were revoked: nothing is reachable unless granted)
-- -----------------------------------------------------------------------------
revoke all on function public.create_cash_order(jsonb, text, text, boolean) from public, anon;
revoke all on function public.mark_cash_paid(uuid) from public, anon;
revoke all on function public.undo_advance_order(uuid, public.order_status) from public, anon;

grant execute on function public.create_cash_order(jsonb, text, text, boolean) to authenticated;
grant execute on function public.mark_cash_paid(uuid) to authenticated;
grant execute on function public.undo_advance_order(uuid, public.order_status) to authenticated;
