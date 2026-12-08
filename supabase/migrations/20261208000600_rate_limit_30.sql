-- =============================================================================
-- Raise the create-order rate limit from 10 to 30 orders per 10 minutes per hashed
-- client IP (approved change: a busy queue behind one shared mobile/NAT IP, e.g. an
-- office ordering together, hit the old limit). Same signature, so the explicit
-- grant to service_role from 20261208000400_rls_grants.sql is kept.
-- =============================================================================

create or replace function public.create_online_order(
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
  c_rate_limit  constant integer := 30;   -- orders per window per client (was 10)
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
