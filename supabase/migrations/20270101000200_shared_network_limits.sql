-- A "client" here is an internet address, and phones on one mobile network or Wi-Fi share
-- one: with 6 unpaid orders per address, the 7th customer in a lunch queue was refused.
--   * 20 unpaid online orders per address (was 6), 200 for the whole shop (was 100), so it
--     takes 10 addresses to fill the shop's limit, and each order needs the robot check.
-- Everything else in create_online_order is unchanged.
CREATE OR REPLACE FUNCTION public.create_online_order(p_lines jsonb, p_pickup_name text, p_note text, p_method payment_method, p_gateway text, p_rate_key text, p_request_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c_rate_limit    constant integer := 30;   -- new orders per window per client
  c_rate_window   constant integer := 600;  -- seconds
  c_repeat_order  constant integer := 30;   -- repeats of one checkout per window
  c_repeat_client constant integer := 120;  -- repeats of all checkouts per window per client
  c_max_open      constant integer := 20;   -- simultaneous unpaid online orders per client
  c_max_awaiting  constant integer := 200;  -- simultaneous unpaid online orders, whole shop
  v_name     text;
  v_note     text;
  v_priced   jsonb;
  v_awaiting integer;
  v_key      text := left(p_rate_key, 64);
  v_order    public.orders%rowtype;
begin
  if p_method is null or p_method = 'cash' then
    perform private.order_error('invalid_method');
  end if;
  if p_gateway is null or p_gateway not in ('mock', 'chip', 'hitpay') then
    perform private.order_error('invalid_gateway');
  end if;

  -- A retry of a checkout we already accepted: answer with that order. It skips the
  -- paused / hours / busy / open-order checks (the first attempt passed them) but it is
  -- still limited (SR-01): per checkout, and per client in a budget of its own, so one
  -- person's retries never use up the neighbours' new orders.
  if p_request_id is not null then
    select o.* into v_order from public.orders o where o.request_id = p_request_id;
    if found then
      if p_rate_key is not null
         and not (private.hit_rate_limit('repeat_order:' || v_order.id::text, c_repeat_order, c_rate_window)
                  and private.hit_rate_limit('repeat_client:' || v_key, c_repeat_client, c_rate_window))
      then
        perform private.order_error('rate_limited');
      end if;
      return private.replayed_order(v_order, p_pickup_name, p_method, p_gateway);
    end if;
  end if;

  if coalesce((select s.online_paused from public.settings s where s.id), true) then
    perform private.order_error('online_paused');
  end if;
  if not private.shop_is_open(now()) then
    perform private.order_error('shop_closed');
  end if;
  if p_rate_key is not null then
    -- One client's new orders are counted one at a time, so parallel requests cannot all
    -- see "5 open". Held until commit (a few milliseconds).
    perform pg_advisory_xact_lock(hashtextextended('open_orders:' || v_key, 0));
    -- A concurrent copy of this same checkout may have committed while we waited.
    if p_request_id is not null then
      select o.* into v_order from public.orders o where o.request_id = p_request_id;
      if found then
        return private.replayed_order(v_order, p_pickup_name, p_method, p_gateway);
      end if;
    end if;
    if not private.hit_rate_limit('create_order:' || v_key, c_rate_limit, c_rate_window) then
      perform private.order_error('rate_limited');
    end if;
    if (select count(*) from private.order_clients oc join public.orders o on o.id = oc.order_id
         where oc.client_key = v_key
           and o.status = 'awaiting_payment' and o.expires_at > now()) >= c_max_open
    then
      perform private.order_error('rate_limited', 'open_orders');
    end if;
  end if;

  -- Global ceiling (SEC-01). Counts at most c_max_awaiting rows via orders_expiry_idx.
  select count(*) into v_awaiting
    from (select 1 from public.orders o
           where o.status = 'awaiting_payment' and o.expires_at > now()
           limit c_max_awaiting) s;
  if v_awaiting >= c_max_awaiting then
    perform private.order_error('busy');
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

  -- The creator holds the payment claim from the start.
  insert into public.orders (payment_method, gateway, total_sen, pickup_name, note, expires_at,
                             request_id, payment_started_at)
  values (p_method, p_gateway, (v_priced ->> 'total_sen')::integer, v_name, v_note,
          now() + interval '15 minutes', p_request_id, now())
  on conflict (request_id) do nothing
  returning * into v_order;

  if not found then
    -- The same request id was committed by a concurrent call a moment ago (this call
    -- already counted toward the rate limit above).
    select o.* into v_order from public.orders o where o.request_id = p_request_id;
    return private.replayed_order(v_order, p_pickup_name, p_method, p_gateway);
  end if;

  perform private.insert_order_items(v_order.id, v_priced -> 'lines');
  if v_key is not null then
    insert into private.order_clients (order_id, client_key) values (v_order.id, v_key);
  end if;

  return jsonb_build_object(
    'order_id', v_order.id,
    'public_token', v_order.public_token,
    'return_ref', v_order.return_ref,
    'total_sen', v_order.total_sen,
    'expires_at', v_order.expires_at,
    'gateway_ref', null,
    'payment_url', null,
    'payment', 'create',
    'payment_claim', v_order.payment_started_at
  );
end;
$function$
;
