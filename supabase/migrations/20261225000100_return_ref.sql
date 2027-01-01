-- =============================================================================
-- Security review RT-04: the gateway return URL no longer carries the status token.
--
-- Before: returnUrl = SITE_URL/order/<public_token>. The 192-bit status token (shows the
-- pickup name and items) travelled to the payment gateway and back in its redirect.
--
-- Now:
--   * orders.return_ref: a separate random 128-bit value, single purpose. The return URL
--     is SITE_URL/r/<return_ref>.
--   * create_online_order / replayed_order also answer 'return_ref' (create-order passes it
--     to the gateway and to the phone, which keeps it beside the token).
--   * get_order_status_by_return_ref(ref), anon: status, order number (once paid) and
--     total ONLY. Never the token, the name or the items. Useful for 24 h after the order
--     was created; a ref that is unknown, malformed or older than that gets NULL, the same
--     generic answer. Rate-limited per order (150 lookups / 10 min = a 5 s poll with room
--     to spare); misses write nothing, so guessing cannot fill the rate-limit table.
--   * get_order_by_gateway_ref (service role, mock gateway only) answers 'return_ref'
--     instead of 'public_token'.
-- NOT applied to the live project by this branch (the project manager applies it).
-- =============================================================================

alter table public.orders
  add column return_ref text not null
      default encode(extensions.gen_random_bytes(16), 'hex');
alter table public.orders
  add constraint orders_return_ref_key unique (return_ref),
  add constraint orders_return_ref_format check (return_ref ~ '^[0-9a-f]{32}$');

comment on column public.orders.return_ref is
  'RT-04: opaque per-order reference in the gateway return URL (/r/<return_ref>). Not the status token; resolves only to status / order number / total, for 24 h.';

-- ---- create_online_order: unchanged from 20261224000100 except the result now also
--      carries 'return_ref' (same signature, grants kept) -----------------------------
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
    'return_ref', v_order.return_ref,
    'total_sen', v_order.total_sen,
    'expires_at', v_order.expires_at,
    'gateway_ref', null,
    'payment_url', null,
    'payment', 'create',
    'payment_claim', v_order.payment_started_at
  );
end;
$$;

-- ---- replayed_order: unchanged except 'return_ref' in the result ---------------------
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
    'return_ref', v_cur.return_ref,
    'total_sen', v_cur.total_sen,
    'expires_at', v_cur.expires_at,
    'gateway_ref', v_cur.gateway_ref,
    'payment_url', v_cur.payment_url,
    'payment', v_state,
    'payment_claim', v_claim
  );
end;
$$;


-- ---- anon: minimal status for a return ref (other browser after the gateway) ----------
create function public.get_order_status_by_return_ref(p_ref text)
returns jsonb
language plpgsql
volatile            -- writes the per-order rate-limit bucket
security definer
set search_path = ''
as $$
declare
  c_limit   constant integer := 150;  -- lookups per order per window
  c_window  constant integer := 600;  -- seconds
  v_order   public.orders%rowtype;
begin
  if p_ref is null or p_ref !~ '^[0-9a-f]{32}$' then
    return null;
  end if;

  select * into v_order from public.orders o
   where o.return_ref = p_ref
     and o.created_at > now() - interval '24 hours';
  if not found then
    return null;   -- unknown, or too old: the same answer
  end if;

  if not private.hit_rate_limit('return_ref:' || v_order.id::text, c_limit, c_window) then
    perform private.order_error('rate_limited');
  end if;

  return jsonb_build_object(
    'status', case when v_order.status = 'awaiting_payment' and v_order.expires_at < now()
                   then 'expired'::public.order_status else v_order.status end,
    'order_no', case when v_order.paid_at is not null then v_order.order_no end,
    'total_sen', v_order.total_sen
  );
end;
$$;

-- ---- service role (mock gateway): the return ref, no longer the token ------------------
create or replace function public.get_order_by_gateway_ref(p_gateway text, p_gateway_ref text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
           'order_id', o.id,
           'return_ref', o.return_ref,
           'total_sen', o.total_sen,
           'status', case when o.status = 'awaiting_payment' and o.expires_at < now()
                          then 'expired'::public.order_status else o.status end,
           'business_name', (select s.business_name from public.settings s where s.id)
         )
    from public.orders o
   where o.gateway = p_gateway and o.gateway_ref = p_gateway_ref;
$$;

-- ---- grants (explicit; default privileges were revoked) --------------------------------
revoke all on function public.get_order_status_by_return_ref(text) from public;
grant execute on function public.get_order_status_by_return_ref(text) to anon, authenticated;
revoke all on function public.get_order_by_gateway_ref(text, text) from public, anon, authenticated;
grant execute on function public.get_order_by_gateway_ref(text, text) to service_role;
revoke all on function public.create_online_order(jsonb, text, text, public.payment_method, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.create_online_order(jsonb, text, text, public.payment_method, text, text, uuid)
  to service_role;
revoke all on function private.replayed_order(public.orders, text, public.payment_method, text)
  from public, anon, authenticated;
