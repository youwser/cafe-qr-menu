-- =============================================================================
-- Public RPCs. All are SECURITY DEFINER with an empty search_path, and every
-- grant is explicit in 20261208000400_rls_grants.sql:
--   anon/authenticated : get_order_status
--   authenticated(owner): advance_order, cancel_order, create_cash_order,
--                         set_item_sold_out, set_online_paused, get_today_stats
--   service_role only   : create_online_order, attach_payment_ref,
--                         apply_payment_event, get_order_by_gateway_ref
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Service role (called only from Edge Functions)
-- -----------------------------------------------------------------------------

-- Validate + price (server-side, from DB) + insert an awaiting_payment order.
-- p_rate_key: opaque hash of the client IP (never the raw IP).
create function public.create_online_order(
  p_lines        jsonb,
  p_pickup_name  text,
  p_note         text,
  p_method       public.payment_method,
  p_gateway      text,
  p_rate_key     text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_rate_limit  constant integer := 10;   -- orders per window per client
  c_rate_window constant integer := 600;  -- seconds
  v_name   text;
  v_note   text;
  v_priced jsonb;
  v_order  public.orders%rowtype;
begin
  if p_method is null or p_method = 'cash' then
    perform private.order_error('invalid_method');
  end if;
  if p_gateway is null or p_gateway not in ('mock', 'chip', 'hitpay') then
    perform private.order_error('invalid_gateway');
  end if;
  if coalesce((select s.online_paused from public.settings s where s.id), true) then
    perform private.order_error('online_paused');
  end if;
  if p_rate_key is not null
     and not private.hit_rate_limit('create_order:' || left(p_rate_key, 64), c_rate_limit, c_rate_window)
  then
    perform private.order_error('rate_limited');
  end if;

  v_name := private.clean_text(p_pickup_name);
  if v_name is null or char_length(v_name) > 30 then
    perform private.order_error('invalid_name');
  end if;
  v_note := private.clean_text(p_note);
  if char_length(v_note) > 80 then
    perform private.order_error('invalid_note');
  end if;

  v_priced := private.price_lines(p_lines, false);

  insert into public.orders (payment_method, gateway, total_sen, pickup_name, note, expires_at)
  values (p_method, p_gateway, (v_priced ->> 'total_sen')::integer, v_name, v_note,
          now() + interval '15 minutes')
  returning * into v_order;

  perform private.insert_order_items(v_order.id, v_priced -> 'lines');

  return jsonb_build_object(
    'order_id', v_order.id,
    'public_token', v_order.public_token,
    'total_sen', v_order.total_sen,
    'expires_at', v_order.expires_at
  );
end;
$$;

-- Store the gateway's payment reference after provider.createPayment().
create function public.attach_payment_ref(p_order_id uuid, p_gateway_ref text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_gateway_ref is null or char_length(p_gateway_ref) not between 1 and 128 then
    raise exception 'invalid gateway_ref';
  end if;
  update public.orders
     set gateway_ref = p_gateway_ref
   where id = p_order_id and status = 'awaiting_payment' and gateway_ref is null;
  if not found then
    raise exception 'order % not awaiting a payment reference', p_order_id;
  end if;
end;
$$;

-- Idempotently apply a VERIFIED provider webhook event (signature already checked by
-- the Edge Function). Always records the event; marks the order paid only if
-- type = 'payment.paid', currency = MYR and amount == total_sen.
-- Returns { outcome, order_id? }. outcome is one of:
--   applied | duplicate | already_paid | unknown_order | ignored |
--   amount_mismatch | currency_mismatch | invalid_state
create function public.apply_payment_event(
  p_provider     text,
  p_event_id     text,
  p_event_type   text,
  p_gateway_ref  text,
  p_amount_sen   integer,
  p_currency     text,
  p_raw          jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event_pk bigint;
  v_order    public.orders%rowtype;
  v_found    boolean;
  v_outcome  text;
  v_no       record;
begin
  insert into public.payment_events (provider, event_id, event_type, gateway_ref, amount_sen, currency, raw)
  values (p_provider, p_event_id, p_event_type, p_gateway_ref, p_amount_sen, p_currency, coalesce(p_raw, '{}'::jsonb))
  on conflict (provider, event_id) do nothing
  returning id into v_event_pk;

  if v_event_pk is null then
    return jsonb_build_object('outcome', 'duplicate');
  end if;

  select * into v_order from public.orders o
   where o.gateway = p_provider and o.gateway_ref = p_gateway_ref
   for update;
  v_found := found;

  if not v_found then
    v_outcome := 'unknown_order';
  elsif p_event_type <> 'payment.paid' then
    v_outcome := 'ignored';
  elsif v_order.paid_at is not null then
    v_outcome := 'already_paid';
  elsif v_order.status not in ('awaiting_payment', 'expired') then
    v_outcome := 'invalid_state';
  elsif upper(coalesce(p_currency, '')) <> 'MYR' then
    v_outcome := 'currency_mismatch';
  elsif p_amount_sen is distinct from v_order.total_sen then
    v_outcome := 'amount_mismatch';
  else
    -- A payment that arrives after expiry is still real money: accept it.
    -- (The owner can cancel + refund if an item is no longer available.)
    select * into v_no from private.assign_order_no(now());
    update public.orders
       set status = 'received',
           paid_at = now(),
           status_updated_at = now(),
           order_no = v_no.o_order_no,
           business_date = v_no.o_business_date
     where id = v_order.id;
    v_outcome := 'applied';
  end if;

  update public.payment_events
     set processed_at = now(),
         outcome = v_outcome,
         order_id = case when v_found then v_order.id end
   where id = v_event_pk;

  return jsonb_strip_nulls(jsonb_build_object(
    'outcome', v_outcome,
    'order_id', case when v_found then v_order.id end
  ));
end;
$$;

-- Used by the mock gateway page (dev only) to show the amount to "pay".
create function public.get_order_by_gateway_ref(p_gateway text, p_gateway_ref text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'order_id', o.id,
           'public_token', o.public_token,
           'total_sen', o.total_sen,
           'status', case when o.status = 'awaiting_payment' and o.expires_at < now()
                          then 'expired'::public.order_status else o.status end,
           'business_name', (select s.business_name from public.settings s where s.id)
         )
    from public.orders o
   where o.gateway = p_gateway and o.gateway_ref = p_gateway_ref;
$$;

-- -----------------------------------------------------------------------------
-- Customer (anon): order status by unguessable token. Returns only what the
-- status page needs. Returns null for unknown/malformed tokens.
-- -----------------------------------------------------------------------------
create function public.get_order_status(p_token text)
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
    'pickup_name', v_order.pickup_name,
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

-- -----------------------------------------------------------------------------
-- Owner actions (authenticated + app_metadata.role = 'owner')
-- -----------------------------------------------------------------------------

-- Move a paid order one step: received -> preparing -> ready -> collected.
-- p_from must match the current status (protects against double taps / stale boards).
create function public.advance_order(p_order_id uuid, p_from public.order_status)
returns public.order_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_next public.order_status;
begin
  perform private.require_owner();

  v_next := case p_from
    when 'received'  then 'preparing'::public.order_status
    when 'preparing' then 'ready'::public.order_status
    when 'ready'     then 'collected'::public.order_status
  end;
  if v_next is null then
    perform private.order_error('invalid_transition', p_from::text);
  end if;

  update public.orders
     set status = v_next, status_updated_at = now()
   where id = p_order_id and status = p_from and paid_at is not null;
  if not found then
    perform private.order_error('stale_status');
  end if;
  return v_next;
end;
$$;

-- Cancel a paid order that has not been collected. Refunds are done manually
-- outside the app; refund_required tells the UI to remind the owner.
create function public.cancel_order(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
begin
  perform private.require_owner();

  update public.orders
     set status = 'cancelled', cancelled_at = now(), status_updated_at = now()
   where id = p_order_id
     and status in ('received', 'preparing', 'ready')
     and paid_at is not null
  returning * into v_order;
  if not found then
    perform private.order_error('invalid_transition', 'cancel');
  end if;

  return jsonb_build_object(
    'status', v_order.status,
    'refund_required', v_order.payment_method <> 'cash',
    'total_sen', v_order.total_sen
  );
end;
$$;

-- Walk-in cash order: priced server-side, paid + numbered at creation.
-- Allowed while online ordering is paused; sold-out items are still rejected.
create function public.create_cash_order(p_lines jsonb, p_pickup_name text default null, p_note text default null)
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

  v_priced := private.price_lines(p_lines, false);
  select * into v_no from private.assign_order_no(now());

  insert into public.orders (
    payment_method, gateway, total_sen, pickup_name, note,
    status, paid_at, order_no, business_date
  )
  values (
    'cash', null, (v_priced ->> 'total_sen')::integer, v_name, v_note,
    'received', now(), v_no.o_order_no, v_no.o_business_date
  )
  returning * into v_order;

  perform private.insert_order_items(v_order.id, v_priced -> 'lines');

  return jsonb_build_object(
    'order_id', v_order.id,
    'order_no', v_order.order_no,
    'total_sen', v_order.total_sen,
    'public_token', v_order.public_token
  );
end;
$$;

create function public.set_item_sold_out(p_item_id text, p_sold_out boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_owner();
  update public.menu_items
     set sold_out = coalesce(p_sold_out, false), updated_at = now()
   where id = p_item_id;
  if not found then
    perform private.order_error('unknown_item', p_item_id);
  end if;
end;
$$;

create function public.set_online_paused(p_paused boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_owner();
  update public.settings set online_paused = coalesce(p_paused, true), updated_at = now() where id;
end;
$$;

-- Sales summary for one business day (default: today in the business timezone).
-- Cancelled orders are excluded from sales and reported separately.
create function public.get_today_stats(p_date date default null)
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
