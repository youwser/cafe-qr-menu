-- =============================================================================
-- Webhook-miss fallback: ask the gateway when its webhook is late or lost.
--
-- If the gateway's webhook never arrives, a paid order would sit in awaiting_payment and
-- then expire. The check-payment Edge Function asks the gateway for the payment status
-- (HitPay: GET /v1/payment-requests/{id}) and applies a completed payment through the
-- SAME apply_payment_event RPC, with the event id 'status-check:<gateway ref>':
-- repeated checks are duplicates (unique(provider, event_id)), and a check racing the
-- real webhook is serialised by apply_payment_event's row lock: the second one is
-- 'already_paid'. Exactly one paid transition, one order number.
--
-- claim_payment_status_check(token | return_ref, rate key) decides, atomically, whether
-- this caller may ask the gateway now. Bounds:
--   * per client IP (hashed, as create-order): 60 calls / 10 min, every call counts
--   * per order: not before 20 s after creation (the webhook normally wins), then at most
--     once per 15 s and at most 20 times in all
--   * only orders that can still become paid by the gateway: online, not yet paid,
--     awaiting_payment or expired (a late payment is real money), at most 24 h old
--   * return refs work for 24 h after creation (RT-04)
-- Results: check (go ahead: gateway + gateway_ref) | paid | unknown | wait (retry_after_s)
--          | closed (stop asking) | rate_limited.
-- No pg_cron sweep: calling the gateway from Postgres would need pg_net + the API key in
-- the database. The phone's status page drives the checks instead.
-- NOT applied to the live project by this branch (the project manager applies it).
-- =============================================================================

alter table public.orders
  add column status_check_count integer not null default 0
      check (status_check_count >= 0),
  add column status_checked_at timestamptz;

comment on column public.orders.status_check_count is
  'How many times check-payment asked the gateway about this order (at most 20).';
comment on column public.orders.status_checked_at is
  'When check-payment last asked the gateway about this order (at most once per 15 s).';

create function public.claim_payment_status_check(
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
  c_ip_limit  constant integer  := 60;    -- calls per client per window
  c_ip_window constant integer  := 600;   -- seconds
  c_min_age   constant interval := interval '20 seconds';
  c_gap       constant interval := interval '15 seconds';
  c_max       constant integer  := 20;
  c_max_age   constant interval := interval '24 hours';
  v_order     public.orders%rowtype;
begin
  -- Every call counts, also for unknown tokens (no free probing).
  if p_rate_key is not null
     and not private.hit_rate_limit('status_check:' || left(p_rate_key, 64), c_ip_limit, c_ip_window)
  then
    return jsonb_build_object('result', 'rate_limited');
  end if;

  if (p_token is null) = (p_return_ref is null) then
    return jsonb_build_object('result', 'unknown');
  end if;
  if p_token is not null then
    if p_token !~ '^[0-9a-f]{48}$' then
      return jsonb_build_object('result', 'unknown');
    end if;
    select * into v_order from public.orders o where o.public_token = p_token;
  else
    if p_return_ref !~ '^[0-9a-f]{32}$' then
      return jsonb_build_object('result', 'unknown');
    end if;
    select * into v_order from public.orders o
     where o.return_ref = p_return_ref and o.created_at > now() - c_max_age;
  end if;
  if not found then
    return jsonb_build_object('result', 'unknown');
  end if;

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

  -- Atomic claim: concurrent callers serialise on the row; losers re-check the WHERE.
  update public.orders o
     set status_check_count = o.status_check_count + 1,
         status_checked_at = now()
   where o.id = v_order.id
     and o.paid_at is null
     and o.status_check_count < c_max
     and (o.status_checked_at is null or o.status_checked_at <= now() - c_gap)
  returning o.* into v_order;

  if not found then
    select * into v_order from public.orders o where o.id = v_order.id;
    if v_order.paid_at is not null then
      return jsonb_build_object('result', 'paid');
    elsif v_order.status_check_count >= c_max then
      return jsonb_build_object('result', 'closed');
    end if;
    return jsonb_build_object(
      'result', 'wait',
      'retry_after_s', greatest(1, ceil(extract(epoch from (v_order.status_checked_at + c_gap - now()))))::integer
    );
  end if;

  return jsonb_build_object(
    'result', 'check',
    'gateway', v_order.gateway,
    'gateway_ref', v_order.gateway_ref
  );
end;
$$;

revoke all on function public.claim_payment_status_check(text, text, text)
  from public, anon, authenticated;
grant execute on function public.claim_payment_status_check(text, text, text) to service_role;
