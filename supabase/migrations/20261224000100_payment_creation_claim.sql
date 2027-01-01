-- =============================================================================
-- Security review SR-01: one gateway payment per order.
--
-- Before: a repeated request id returned the stored order before the rate-limit check,
-- and while that order had no payment page yet (first gateway call still in flight, or
-- it failed) every repeat called provider.createPayment() again: N parallel copies of
-- one checkout = N gateway purchases, none counted toward the per-IP limit.
--
-- Now:
--   * orders.payment_started_at is a claim on "create this order's payment". Exactly one
--     caller wins it, atomically (UPDATE ... WHERE payment_started_at IS NULL, or older
--     than 30 s = the winner died mid-call). A new order is claimed by its creator.
--   * create_online_order tells the Edge Function what to do in `payment`:
--       'create'  : you hold the claim (`payment_claim`), call the gateway
--       'ready'   : the payment exists, send the phone to `payment_url`
--       'pending' : someone else is creating it, retry in a moment
--     and raises 'order_expired' when the payment is missing and the order can no longer
--     be paid (expired, past its expiry time, cancelled, ...): no gateway call then.
--   * Every repeat of a request id counts toward the per-IP limit (same bucket).
--   * release_payment_claim(order, claim) frees the claim after a failed gateway call,
--     so the customer's retry can create the payment right away. Service role only.
-- NOT applied to the live project by this branch (the project manager applies it).
-- =============================================================================

alter table public.orders add column payment_started_at timestamptz;

comment on column public.orders.payment_started_at is
  'When the Edge Function claimed creating this order''s gateway payment (SR-01). One caller at a time; a claim older than 30 s may be taken over.';

-- ---- create_online_order (same signature; repeats are rate-limited and claim-aware) ----
create or replace function public.create_online_order(
  p_lines        jsonb,
  p_pickup_name  text,
  p_note         text,
  p_method       public.payment_method,
  p_gateway      text,
  p_rate_key     text,
  p_request_id   uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_rate_limit    constant integer := 30;   -- orders (+ rejected attempts + repeats) per window
  c_rate_window   constant integer := 600;  -- seconds
  c_max_awaiting  constant integer := 100;  -- simultaneous unpaid online orders, whole shop
  v_name     text;
  v_note     text;
  v_priced   jsonb;
  v_awaiting integer;
  v_order    public.orders%rowtype;
begin
  if p_method is null or p_method = 'cash' then
    perform private.order_error('invalid_method');
  end if;
  if p_gateway is null or p_gateway not in ('mock', 'chip', 'hitpay') then
    perform private.order_error('invalid_gateway');
  end if;

  -- A retry of a checkout we already accepted: answer with that order. It skips the
  -- paused / busy checks (the first attempt passed them) but NOT the rate limit (SR-01).
  if p_request_id is not null then
    select o.* into v_order from public.orders o where o.request_id = p_request_id;
    if found then
      if p_rate_key is not null
         and not private.hit_rate_limit('create_order:' || left(p_rate_key, 64), c_rate_limit, c_rate_window)
      then
        perform private.order_error('rate_limited');
      end if;
      return private.replayed_order(v_order, p_pickup_name, p_method, p_gateway);
    end if;
  end if;

  if coalesce((select s.online_paused from public.settings s where s.id), true) then
    perform private.order_error('online_paused');
  end if;
  if p_rate_key is not null
     and not private.hit_rate_limit('create_order:' || left(p_rate_key, 64), c_rate_limit, c_rate_window)
  then
    perform private.order_error('rate_limited');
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

  return jsonb_build_object(
    'order_id', v_order.id,
    'public_token', v_order.public_token,
    'total_sen', v_order.total_sen,
    'expires_at', v_order.expires_at,
    'gateway_ref', null,
    'payment_url', null,
    'payment', 'create',
    'payment_claim', v_order.payment_started_at
  );
end;
$$;

-- ---- the answer for a repeated request id: ready / create (claimed) / pending -----------
create or replace function private.replayed_order(
  p_order       public.orders,
  p_pickup_name text,
  p_method      public.payment_method,
  p_gateway     text
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_claim timestamptz;
  v_cur   public.orders%rowtype;
  v_state text;
begin
  if p_order.pickup_name is distinct from private.clean_text(p_pickup_name)
     or p_order.payment_method is distinct from p_method
     or p_order.gateway is distinct from p_gateway
  then
    perform private.order_error('invalid_cart', 'request id already used');
  end if;

  if p_order.gateway_ref is not null then
    v_cur := p_order;
    v_state := 'ready';
  else
    -- Atomic claim: concurrent callers serialise on the row lock, and the losers
    -- re-check the WHERE clause against the winner's committed row.
    update public.orders o
       set payment_started_at = now()
     where o.id = p_order.id
       and o.gateway_ref is null
       and o.status = 'awaiting_payment'
       and o.expires_at > now()
       and (o.payment_started_at is null or o.payment_started_at < now() - interval '30 seconds')
    returning o.* into v_cur;
    if found then
      v_state := 'create';
      v_claim := v_cur.payment_started_at;
    else
      select o.* into v_cur from public.orders o where o.id = p_order.id;
      if v_cur.gateway_ref is not null then
        v_state := 'ready';
      elsif v_cur.status <> 'awaiting_payment' or v_cur.expires_at <= now() then
        perform private.order_error('order_expired');
      else
        v_state := 'pending';
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'order_id', v_cur.id,
    'public_token', v_cur.public_token,
    'total_sen', v_cur.total_sen,
    'expires_at', v_cur.expires_at,
    'gateway_ref', v_cur.gateway_ref,
    'payment_url', v_cur.payment_url,
    'payment', v_state,
    'payment_claim', v_claim
  );
end;
$$;

-- ---- release a claim after a failed gateway call ---------------------------------------
-- Only the holder's claim (matched by its timestamp) is released, and only while the
-- order still has no payment. Returns true when released.
create function public.release_payment_claim(p_order_id uuid, p_claim timestamptz)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.orders o
     set payment_started_at = null
   where o.id = p_order_id
     and o.gateway_ref is null
     and o.payment_started_at = p_claim;
  return found;
end;
$$;

-- ---- grants (explicit; default privileges were revoked) --------------------------------
revoke all on function public.release_payment_claim(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.release_payment_claim(uuid, timestamptz) to service_role;
-- create or replace keeps the existing grants of create_online_order / replayed_order;
-- restated here so this file reads on its own.
revoke all on function public.create_online_order(jsonb, text, text, public.payment_method, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.create_online_order(jsonb, text, text, public.payment_method, text, text, uuid)
  to service_role;
revoke all on function private.replayed_order(public.orders, text, public.payment_method, text)
  from public, anon, authenticated;
