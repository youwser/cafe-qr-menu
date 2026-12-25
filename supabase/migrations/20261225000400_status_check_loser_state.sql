-- =============================================================================
-- Security review 3, S3-09: claim_payment_status_check answered from an empty row.
--
-- When the atomic UPDATE ... RETURNING INTO v_order matched nothing (asked again within
-- 15 s, or the webhook paid the order meanwhile), v_order became all NULL, so the re-read
-- by v_order.id found nothing: 'paid' was reported as 'wait', and every wait as 1 second.
-- No order was ever marked paid wrongly. Now the id is kept in its own variable; nothing
-- else changes from 20261225000200.
-- =============================================================================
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
  c_ip_limit  constant integer  := 60;    -- calls per client per window
  c_ip_window constant integer  := 600;   -- seconds
  c_min_age   constant interval := interval '20 seconds';
  c_gap       constant interval := interval '15 seconds';
  c_max       constant integer  := 20;
  c_max_age   constant interval := interval '24 hours';
  v_order     public.orders%rowtype;
  v_id        uuid;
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

  v_id := v_order.id;  -- UPDATE ... INTO sets v_order to NULLs when no row matches
  -- Atomic claim: concurrent callers serialise on the row; losers re-check the WHERE.
  update public.orders o
     set status_check_count = o.status_check_count + 1,
         status_checked_at = now()
   where o.id = v_id
     and o.paid_at is null
     and o.status_check_count < c_max
     and (o.status_checked_at is null or o.status_checked_at <= now() - c_gap)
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
