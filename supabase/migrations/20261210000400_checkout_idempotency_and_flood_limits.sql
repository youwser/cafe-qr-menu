-- =============================================================================
-- Quality pass Q9 + Q16 (security review SEC-01, owner decisions):
--
--   Q9  Idempotent checkout. The phone sends a random request id (UUID) per checkout
--       attempt. create_online_order returns the SAME order for a repeated id, so a lost
--       reply + retry never creates a second order. The gateway's payment page URL is
--       stored with the order so the retry can be sent to the same page.
--   Q16a Retention: expired unpaid orders (and their items, by cascade) are deleted 7
--       days after they expired. payment_events keep their audit row (order_id is
--       ON DELETE SET NULL); a payment arriving after that is 'unknown_order' and is
--       handled by hand (refund), as noted in docs/security-review.md.
--   Q16b Global cap: at most 100 simultaneous awaiting_payment orders (not yet expired).
--       Beyond that create_online_order raises 'busy' ("We're very busy, try again in a
--       minute"). Cash orders (owner) are not affected.
--   Q16c Rejected create-order attempts count toward the per-IP limit: the Edge
--       Function calls note_rejected_order_attempt() in its own transaction after a
--       rejection (the hit inside create_online_order rolls back with the order).
--       A successful order still counts once (inside create_online_order).
--
-- Functions whose signature changes are dropped and recreated (not overloaded), so
-- PostgREST sees one unambiguous function; grants are re-applied explicitly below.
-- NOT applied to the live project by this branch (the project manager applies it).
-- =============================================================================

-- ---- columns -----------------------------------------------------------------------
alter table public.orders
  add column request_id  uuid,
  add column payment_url text;

alter table public.orders
  add constraint orders_request_id_unique unique (request_id),
  add constraint orders_payment_url_http check (
    payment_url is null
    or (char_length(payment_url) <= 1000 and payment_url ~ '^https?://[^\s"''<>\\]+$'));

comment on column public.orders.request_id is
  'Client-generated id of the checkout attempt (create-order retries return this order).';
comment on column public.orders.payment_url is
  'Gateway payment page for this order (sent again when a checkout is retried).';

-- retention job: find expired orders by expiry time without scanning paid ones
create index orders_expired_idx on public.orders (expires_at) where status = 'expired';

-- ---- create_online_order -------------------------------------------------------------
drop function public.create_online_order(jsonb, text, text, public.payment_method, text, text);

create function public.create_online_order(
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
  c_rate_limit    constant integer := 30;   -- orders (+ rejected attempts) per window per client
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

  -- A retry of a checkout we already accepted: answer with that order (before the
  -- paused / busy / rate checks, which the first attempt already passed).
  if p_request_id is not null then
    select o.* into v_order from public.orders o where o.request_id = p_request_id;
    if found then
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

  insert into public.orders (payment_method, gateway, total_sen, pickup_name, note, expires_at,
                             request_id)
  values (p_method, p_gateway, (v_priced ->> 'total_sen')::integer, v_name, v_note,
          now() + interval '15 minutes', p_request_id)
  on conflict (request_id) do nothing
  returning * into v_order;

  if not found then
    -- The same request id was committed by a concurrent call a moment ago.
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
    'payment_url', null
  );
end;
$$;

-- The answer for a repeated request id. Refuses an id reused for another checkout
-- (different name / method / gateway): the id is only ever meant for one checkout.
create function private.replayed_order(
  p_order       public.orders,
  p_pickup_name text,
  p_method      public.payment_method,
  p_gateway     text
)
returns jsonb
language plpgsql
set search_path = ''
as $$
begin
  if p_order.pickup_name is distinct from private.clean_text(p_pickup_name)
     or p_order.payment_method is distinct from p_method
     or p_order.gateway is distinct from p_gateway
  then
    perform private.order_error('invalid_cart', 'request id already used');
  end if;
  return jsonb_build_object(
    'order_id', p_order.id,
    'public_token', p_order.public_token,
    'total_sen', p_order.total_sen,
    'expires_at', p_order.expires_at,
    'gateway_ref', p_order.gateway_ref,
    'payment_url', p_order.payment_url
  );
end;
$$;

-- ---- attach_payment_ref: also stores the payment page; idempotent ---------------------
-- Returns the reference/URL the order ends up with. When two copies of one checkout race,
-- the first attach wins and the second gets the first one's payment page.
drop function public.attach_payment_ref(uuid, text);

create function public.attach_payment_ref(
  p_order_id    uuid,
  p_gateway_ref text,
  p_payment_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ref text;
  v_url text;
begin
  if p_gateway_ref is null or char_length(p_gateway_ref) not between 1 and 128 then
    raise exception 'invalid gateway_ref';
  end if;
  update public.orders
     set gateway_ref = p_gateway_ref, payment_url = p_payment_url
   where id = p_order_id and status = 'awaiting_payment' and gateway_ref is null
  returning gateway_ref, payment_url into v_ref, v_url;
  if not found then
    select o.gateway_ref, o.payment_url into v_ref, v_url
      from public.orders o
     where o.id = p_order_id and o.gateway_ref is not null;
    if not found then
      raise exception 'order % not awaiting a payment reference', p_order_id;
    end if;
  end if;
  return jsonb_build_object('gateway_ref', v_ref, 'payment_url', v_url);
end;
$$;

-- ---- Q16c: count a rejected attempt (its own transaction) -----------------------------
-- Returns true while the client is still under the limit.
create function public.note_rejected_order_attempt(p_rate_key text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_rate_key is null then
    return true;
  end if;
  -- same bucket, limit and window as create_online_order
  return private.hit_rate_limit('create_order:' || left(p_rate_key, 64), 30, 600);
end;
$$;

-- ---- Q16a: retention -------------------------------------------------------------------
create function private.purge_expired_orders()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from public.orders
   where status = 'expired' and expires_at < now() - interval '7 days';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('purge-expired-orders', '41 19 * * *', 'select private.purge_expired_orders()');
  else
    raise notice 'pg_cron not available; run private.purge_expired_orders() daily externally';
  end if;
end;
$$;

-- ---- grants (explicit; default privileges were revoked) --------------------------------
revoke all on function public.create_online_order(jsonb, text, text, public.payment_method, text, text, uuid)
  from public, anon, authenticated;
revoke all on function public.attach_payment_ref(uuid, text, text) from public, anon, authenticated;
revoke all on function public.note_rejected_order_attempt(text) from public, anon, authenticated;
revoke all on function private.replayed_order(public.orders, text, public.payment_method, text)
  from public, anon, authenticated;
revoke all on function private.purge_expired_orders() from public, anon, authenticated;

grant execute on function public.create_online_order(jsonb, text, text, public.payment_method, text, text, uuid)
  to service_role;
grant execute on function public.attach_payment_ref(uuid, text, text) to service_role;
grant execute on function public.note_rejected_order_attempt(text) to service_role;
