-- =============================================================================
-- Opening hours for online orders, and limits that hit the abuser, not the neighbours.
--
--   * settings.online_hours: when online ordering is open (NULL = always, as before).
--     Outside it create_online_order raises 'shop_closed'. Orders already made can still
--     be paid. Text shown to people stays in settings.opening_hours.
--   * At most 6 simultaneous unpaid online orders per hashed client. A retry of the same
--     checkout (same request id) is the same order and is never counted again; an order
--     stops counting when it is paid or after 15 minutes. Who made an order is kept apart in
--     private.order_clients and deleted within a day (cleanup_rate_limits).
--   * Separate budgets per hashed client per 10 minutes: 30 new orders, 120 repeats (and 30
--     per checkout), 60 invalid requests. Invalid requests no longer use up real orders.
--   * Payment checks are limited per order; only unknown tokens count against the address.
--     Checks also last longer: 10 at 15 s, then 20 at 45 s (before: 20 at 15 s = 5 minutes).
--
-- What remains possible: the shop-wide cap of 100 unpaid orders still exists, so about 17
-- network addresses acting together can fill it for 15 minutes (before: 4). An address that
-- is shared by a crowd gets 6 unpaid orders at a time for everybody on it. Turnstile
-- (TURNSTILE_SECRET) is the real defence against robots and should be on at launch.
-- NOT applied to the live project by this branch (the project manager applies it).
-- =============================================================================

-- ---- opening hours -------------------------------------------------------------------
-- null, or exactly the keys "1".."7" (ISO weekday, 1 = Monday), each null (closed) or
-- {"open":"HH:MM","close":"HH:MM"} with close after open.
create function private.valid_online_hours(p_hours jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  c_time constant text := '^([01][0-9]|2[0-3]):[0-5][0-9]$';
  v_key text;
  v_day jsonb;
begin
  if p_hours is null then
    return true;
  end if;
  if jsonb_typeof(p_hours) <> 'object'
     or (select count(*) from jsonb_object_keys(p_hours)) <> 7
     or not p_hours ?& array['1', '2', '3', '4', '5', '6', '7']
  then
    return false;
  end if;
  for v_key, v_day in select e.key, e.value from jsonb_each(p_hours) e loop
    continue when jsonb_typeof(v_day) = 'null';
    if jsonb_typeof(v_day) <> 'object' then
      return false;
    end if;
    if (select count(*) from jsonb_object_keys(v_day)) <> 2
       or jsonb_typeof(v_day -> 'open') is distinct from 'string'
       or jsonb_typeof(v_day -> 'close') is distinct from 'string'
       or (v_day ->> 'open') !~ c_time
       or (v_day ->> 'close') !~ c_time
       or (v_day ->> 'close')::time <= (v_day ->> 'open')::time
    then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

alter table public.settings
  add column online_hours jsonb
    constraint settings_online_hours_valid check (private.valid_online_hours(online_hours));
comment on column public.settings.online_hours is
  'When online ordering is open, shop time: {"1".."7": null | {"open":"08:00","close":"14:00"}}, 1 = Monday. NULL: no schedule.';

-- Open from the opening minute up to, not including, the closing minute.
create function private.shop_is_open(p_at timestamptz)
returns boolean
language plpgsql
stable
set search_path = ''
as $$
declare
  v_hours jsonb;
  v_local timestamp;
  v_day   jsonb;
begin
  select s.online_hours, p_at at time zone s.timezone into v_hours, v_local
    from public.settings s where s.id;
  if v_hours is null then
    return true;
  end if;
  v_day := v_hours -> extract(isodow from v_local)::integer::text;
  if v_day is null or jsonb_typeof(v_day) = 'null' then
    return false;
  end if;
  return v_local::time >= (v_day ->> 'open')::time and v_local::time < (v_day ->> 'close')::time;
end;
$$;

-- ---- which client made which unpaid order ----------------------------------------------
create table private.order_clients (
  order_id    uuid primary key references public.orders (id) on delete cascade,
  client_key  text not null check (char_length(client_key) between 1 and 64),
  created_at  timestamptz not null default now()
);
alter table private.order_clients enable row level security;
revoke all on private.order_clients from public, anon, authenticated;
create index order_clients_key_idx on private.order_clients (client_key);
create index order_clients_created_idx on private.order_clients (created_at);
comment on table private.order_clients is
  'Hashed client address per recent online order, only for the "6 unpaid at a time" limit. Deleted within a day.';

-- hourly job (same name, so the schedule is unchanged): also forgets order_clients
create or replace function private.cleanup_rate_limits()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from private.order_clients where created_at < now() - interval '1 day';
  delete from private.rate_limits where window_start < now() - interval '1 day';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---- create_online_order: hours, open-order limit, separate budgets -----------------------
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
  c_rate_limit    constant integer := 30;   -- new orders per window per client
  c_rate_window   constant integer := 600;  -- seconds
  c_repeat_order  constant integer := 30;   -- repeats of one checkout per window
  c_repeat_client constant integer := 120;  -- repeats of all checkouts per window per client
  c_max_open      constant integer := 6;    -- simultaneous unpaid online orders per client
  c_max_awaiting  constant integer := 100;  -- simultaneous unpaid online orders, whole shop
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
$$;

-- ---- invalid requests: a budget of their own ----------------------------------------------
-- Returns true while the client is still under it. Over it, create-order answers further
-- INVALID requests with 429; valid orders from the same address are not affected.
create or replace function public.note_rejected_order_attempt(p_rate_key text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_rate_key is null then
    return true;
  end if;
  return private.hit_rate_limit('rejected_order:' || left(p_rate_key, 64), 60, 600);
end;
$$;

-- ---- payment checks: limited per order ------------------------------------------------------
create or replace function public.claim_payment_status_check(
  p_token      text,
  p_return_ref text,
  p_rate_key   text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_limit     constant integer  := 60;    -- calls per order, and misses per client, per window
  c_window    constant integer  := 600;   -- seconds
  c_min_age   constant interval := interval '20 seconds';
  c_gap_fast  constant interval := interval '15 seconds';  -- the first c_fast checks
  c_gap_slow  constant interval := interval '45 seconds';  -- after that
  c_fast      constant integer  := 10;
  c_max       constant integer  := 30;    -- about 17 minutes: longer than the payment window
  c_max_age   constant interval := interval '24 hours';
  v_order     public.orders%rowtype;
  v_id        uuid;
  v_gap       interval;
begin
  if (p_token is null) = (p_return_ref is null) then
    v_id := null;
  elsif p_token ~ '^[0-9a-f]{48}$' then
    select o.id into v_id from public.orders o where o.public_token = p_token;
  elsif p_return_ref ~ '^[0-9a-f]{32}$' then
    select o.id into v_id from public.orders o
     where o.return_ref = p_return_ref and o.created_at > now() - c_max_age;
  end if;

  -- Whoever knows a real order counts against THAT order only, so waiting customers behind
  -- one shared address never use up each other's checks. Unknown tokens count against the
  -- caller (no free probing).
  if v_id is null then
    if p_rate_key is not null
       and not private.hit_rate_limit('status_miss:' || left(p_rate_key, 64), c_limit, c_window)
    then
      return jsonb_build_object('result', 'rate_limited');
    end if;
    return jsonb_build_object('result', 'unknown');
  end if;
  if not private.hit_rate_limit('status_check:' || v_id::text, c_limit, c_window) then
    return jsonb_build_object('result', 'rate_limited');
  end if;
  select * into v_order from public.orders o where o.id = v_id;

  if v_order.paid_at is not null then
    return jsonb_build_object('result', 'paid');
  end if;
  if v_order.status not in ('awaiting_payment', 'expired')
     or v_order.payment_method = 'cash'
     or v_order.gateway_ref is null
     or v_order.created_at <= now() - c_max_age
     or v_order.status_check_count >= c_max
  then
    return jsonb_build_object('result', 'closed');
  end if;
  if v_order.created_at > now() - c_min_age then
    return jsonb_build_object(
      'result', 'wait',
      'retry_after_s', greatest(1, ceil(extract(epoch from (v_order.created_at + c_min_age - now()))))::integer
    );
  end if;

  v_gap := case when v_order.status_check_count < c_fast then c_gap_fast else c_gap_slow end;
  -- Atomic claim: concurrent callers serialise on the row; losers re-check the WHERE.
  update public.orders o
     set status_check_count = o.status_check_count + 1,
         status_checked_at = now()
   where o.id = v_id
     and o.paid_at is null
     and o.status_check_count < c_max
     and (o.status_checked_at is null or o.status_checked_at <= now() - v_gap)
  returning o.* into v_order;

  if not found then
    select * into v_order from public.orders o where o.id = v_id;
    if v_order.paid_at is not null then
      return jsonb_build_object('result', 'paid');
    elsif v_order.status_check_count >= c_max then
      return jsonb_build_object('result', 'closed');
    end if;
    return jsonb_build_object(
      'result', 'wait',
      'retry_after_s', greatest(1, ceil(extract(epoch from (v_order.status_checked_at + v_gap - now()))))::integer
    );
  end if;

  return jsonb_build_object(
    'result', 'check',
    'gateway', v_order.gateway,
    'gateway_ref', v_order.gateway_ref
  );
end;
$$;

-- ---- grants (explicit; default privileges were revoked) --------------------------------
-- replaced functions keep their signature and grants
revoke all on function private.valid_online_hours(jsonb) from public, anon, authenticated;
revoke all on function private.shop_is_open(timestamptz) from public, anon, authenticated;
