-- =============================================================================
-- A cash order typed once is created once.
--
-- create_cash_order gains p_request_id (default null = as before). On bad signal the reply
-- can get lost after the order was made; sending the same id again returns that order
-- instead of a second one. The id belongs to one ticket: with other lines, name or note it
-- is refused (invalid_cart, 'request id already used'), so the app must take a new id when
-- the ticket changes. "Cash received" may differ; the answer says what the order has.
-- NOT applied to the live project by this branch (the project manager applies it).
-- =============================================================================

alter table public.orders add column request_fingerprint text;
comment on column public.orders.request_fingerprint is
  'Hash of the ticket behind request_id (cash orders): a repeat must be the same ticket.';

drop function public.create_cash_order(jsonb, text, text, boolean);

create function public.create_cash_order(
  p_lines         jsonb,
  p_pickup_name   text default null,
  p_note          text default null,
  p_cash_received boolean default true,
  p_request_id    uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name   text;
  v_note   text;
  v_print  text;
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

  if p_request_id is not null then
    -- Copies of one ticket wait for each other here, before an order number is taken.
    perform pg_advisory_xact_lock(hashtextextended('cash_order:' || p_request_id::text, 0));
    v_print := encode(extensions.digest(
      jsonb_build_array(p_lines, v_name, v_note)::text, 'sha256'), 'hex');
    select * into v_order from public.orders o where o.request_id = p_request_id;
    if found then
      if v_order.payment_method <> 'cash' or v_order.request_fingerprint is distinct from v_print then
        perform private.order_error('invalid_cart', 'request id already used');
      end if;
      return jsonb_build_object(
        'order_id', v_order.id,
        'order_no', v_order.order_no,
        'total_sen', v_order.total_sen,
        'public_token', v_order.public_token,
        'cash_pending', v_order.cash_pending
      );
    end if;
  end if;

  -- Priced from the DB only; sold-out/inactive items rejected. Allowed while online
  -- ordering is paused or closed (this is the walk-up window).
  v_priced := private.price_lines(p_lines, false);
  select * into v_no from private.assign_order_no(now());

  insert into public.orders (
    payment_method, gateway, total_sen, pickup_name, note,
    status, paid_at, order_no, business_date, cash_pending, request_id, request_fingerprint
  )
  values (
    'cash', null, (v_priced ->> 'total_sen')::integer, v_name, v_note,
    'received', now(), v_no.o_order_no, v_no.o_business_date,
    not coalesce(p_cash_received, true), p_request_id, v_print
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

revoke all on function public.create_cash_order(jsonb, text, text, boolean, uuid) from public, anon;
grant execute on function public.create_cash_order(jsonb, text, text, boolean, uuid) to authenticated;
