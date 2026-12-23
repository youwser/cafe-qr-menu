-- =============================================================================
-- Privacy: payment_events keep only what accounting and support need.
--
-- Before: payment_events.raw held the whole gateway webhook, which can carry the payer's
-- name, email, phone, card or bank details: more personal data than the privacy notice
-- promises ("pickup name only").
--
-- Now each event keeps: provider, event_id, event_type, gateway_ref, amount_sen,
-- currency, gateway_status (new), outcome and timestamps, plus `raw` = a REDACTED copy
-- with an allowlist of non-personal keys (scalars only; one nested 'data' level).
--   * The Edge Function redacts in parseEvent (_shared/providers/redact.ts).
--   * apply_payment_event redacts again here (defence in depth), so no caller can store
--     a full payload.
--   * Rows already stored are scrubbed once by this migration.
-- apply_payment_event gains p_status (default null): dropped and recreated so PostgREST
-- sees one unambiguous function; grants re-applied below.
-- NOT applied to the live project by this branch (the project manager applies it).
-- =============================================================================

alter table public.payment_events
  add column gateway_status text check (gateway_status is null or char_length(gateway_status) <= 40);

comment on column public.payment_events.gateway_status is
  'The gateway''s own status word for this event (e.g. paid, failed).';
comment on column public.payment_events.raw is
  'REDACTED webhook: allowlisted non-personal keys only (private.redact_payment_payload). Never payer details.';

-- ---- allowlist redactor (mirror of _shared/providers/redact.ts; keep in sync) ----------
create function private.redact_payment_payload(p_raw jsonb, p_depth integer default 0)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  c_keys constant text[] := array[
    'id', 'type', 'event', 'event_type', 'created', 'created_at', 'status', 'ref',
    'reference', 'amount', 'amount_sen', 'currency', 'payment_id', 'purchase_id'];
  c_containers constant text[] := array['data'];
  v_out jsonb := '{}'::jsonb;
  v_key text;
  v_val jsonb;
begin
  if p_raw is null or jsonb_typeof(p_raw) <> 'object' then
    return '{}'::jsonb;
  end if;
  for v_key, v_val in select e.key, e.value from jsonb_each(p_raw) e loop
    if v_key = any (c_keys) and jsonb_typeof(v_val) in ('string', 'number', 'boolean') then
      v_out := v_out || jsonb_build_object(v_key, v_val);
    elsif p_depth = 0 and v_key = any (c_containers) and jsonb_typeof(v_val) = 'object' then
      v_out := v_out || jsonb_build_object(v_key, private.redact_payment_payload(v_val, 1));
    end if;
  end loop;
  return v_out;
end;
$$;

-- ---- apply_payment_event: + p_status, raw is redacted -----------------------------------
drop function public.apply_payment_event(text, text, text, text, integer, text, jsonb);

create function public.apply_payment_event(
  p_provider     text,
  p_event_id     text,
  p_event_type   text,
  p_gateway_ref  text,
  p_amount_sen   integer,
  p_currency     text,
  p_raw          jsonb,
  p_status       text default null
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
  insert into public.payment_events (provider, event_id, event_type, gateway_ref, amount_sen,
                                     currency, gateway_status, raw)
  values (p_provider, p_event_id, p_event_type, p_gateway_ref, p_amount_sen, p_currency,
          left(p_status, 40), private.redact_payment_payload(p_raw))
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

-- ---- scrub what is already stored --------------------------------------------------------
update public.payment_events
   set raw = private.redact_payment_payload(raw)
 where raw is distinct from private.redact_payment_payload(raw);

-- ---- grants (explicit; default privileges were revoked) --------------------------------
revoke all on function private.redact_payment_payload(jsonb, integer) from public, anon, authenticated;
revoke all on function public.apply_payment_event(text, text, text, text, integer, text, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.apply_payment_event(text, text, text, text, integer, text, jsonb, text)
  to service_role;
