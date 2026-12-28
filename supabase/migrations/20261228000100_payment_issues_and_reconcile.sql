-- =============================================================================
-- Money that does not become an order is shown to the owner, and lost webhooks are found.
--
--   * private.payment_issues: one row per payment that needs a person (wrong amount or
--     currency, paid twice, paid after cancel, no such order) plus at most ONE open row
--     "the gateway's messages are being refused". Read with list_payment_issues(), closed
--     with resolve_payment_issue(). No payer data.
--   * "Paid twice" is decided by the gateway's own PAYMENT id, never by our event id: a
--     repeated webhook and a status check of the same payment have different event ids but
--     the same payment id, so they never raise an issue. When a payment id is missing we
--     cannot prove there were two payments, so nothing is raised.
--   * Refused webhooks (wrong signature): note_refused_webhook() writes at most one
--     timestamp on an EXISTING recent order, and nothing at all for anything else. The owner
--     is told only once the gateway itself confirms (status check) that such an order was
--     really paid, or when a correctly signed message cannot be read. So junk from a
--     stranger adds no rows and raises no alarm.
--   * claim_reconcile_checks(): which unpaid orders the reconcile-payments function may ask
--     the gateway about now. Results go through apply_payment_event like every payment.
-- NOT applied to the live project by this branch (the project manager applies it).
-- =============================================================================

-- ---- columns -----------------------------------------------------------------------
alter table public.payment_events
  add column payment_id text check (payment_id is null or char_length(payment_id) between 1 and 128);
comment on column public.payment_events.payment_id is
  'The gateway''s id of the payment itself (one request can hold several). NULL: not given.';

update public.payment_events
   set payment_id = raw ->> 'payment_id'
 where char_length(raw ->> 'payment_id') between 1 and 128;

alter table public.orders
  add column gateway_payment_id text
    check (gateway_payment_id is null or char_length(gateway_payment_id) between 1 and 128),
  add column webhook_refused_at timestamptz;
comment on column public.orders.gateway_payment_id is
  'The gateway payment that paid this order. Another payment id on a paid order = paid twice.';
comment on column public.orders.webhook_refused_at is
  'First time a webhook naming this order failed its signature check (note_refused_webhook).';

update public.orders o
   set gateway_payment_id = e.payment_id
  from public.payment_events e
 where e.order_id = o.id and e.outcome = 'applied' and e.payment_id is not null;

-- unpaid online orders by age: owner list + reconcile sweep
create index orders_unpaid_created_idx on public.orders (created_at) where paid_at is null;

-- ---- issues ------------------------------------------------------------------------
create table private.payment_issues (
  id            bigint generated always as identity primary key,
  kind          text not null check (kind in (
                  'amount_mismatch', 'currency_mismatch', 'paid_twice',
                  'unknown_order', 'paid_after_cancel', 'webhook_refused')),
  provider      text not null check (provider in ('mock', 'chip', 'hitpay')),
  -- which payment this is about: payment id, else 'ref:' + payment request id (the webhook
  -- and the status check of one payment must land on the same key). One issue per payment.
  payment_key   text not null,
  gateway_ref   text,
  amount_sen    integer,
  expected_sen  integer,
  currency      text,
  order_id      uuid references public.orders (id) on delete set null,
  created_at    timestamptz not null default now(),
  resolved_at   timestamptz
);
alter table private.payment_issues enable row level security;
revoke all on private.payment_issues from public, anon, authenticated;

-- one issue per real payment, also after it was resolved
create unique index payment_issues_payment_key on private.payment_issues (provider, payment_key)
  where kind <> 'webhook_refused';
-- never more than one open "refused" alarm
create unique index payment_issues_one_refused on private.payment_issues ((true))
  where kind = 'webhook_refused' and resolved_at is null;
create index payment_issues_open_idx on private.payment_issues (created_at desc)
  where resolved_at is null;
create index payment_issues_order_idx on private.payment_issues (order_id);

create function private.raise_webhook_refused(p_provider text, p_order_id uuid)
returns void
language sql
set search_path = ''
as $$
  insert into private.payment_issues (kind, provider, payment_key, order_id)
  values ('webhook_refused', p_provider, 'webhook', p_order_id)
  on conflict do nothing;
$$;

-- ---- apply_payment_event -------------------------------------------------------------
-- As before, plus: p_payment_id, p_conflict, issues, and 'order_paid' in the result.
-- New outcomes: paid_twice, paid_after_cancel (before: already_paid for both).
-- p_conflict: the gateway's own numbers contradict each other ('amount' | 'currency'); such
-- a payment is recorded and shown but never pays an order.
drop function public.apply_payment_event(text, text, text, text, integer, text, jsonb, text);

create function public.apply_payment_event(
  p_provider     text,
  p_event_id     text,
  p_event_type   text,
  p_gateway_ref  text,
  p_amount_sen   integer,
  p_currency     text,
  p_raw          jsonb,
  p_status       text default null,
  p_payment_id   text default null,
  p_conflict     text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_uuid constant text := '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$';
  v_raw       jsonb := private.redact_payment_payload(p_raw);
  v_payment   text;
  v_event_id  text := p_event_id;
  v_event_pk  bigint;
  v_order     public.orders%rowtype;
  v_found     boolean;
  v_outcome   text;
  v_reference text;
  v_link      uuid;
  v_no        record;
  v_is_check  boolean := p_event_id like 'status-check:%';
begin
  -- a webhook function deployed before this migration sends the id only inside raw
  v_payment := coalesce(p_payment_id, v_raw ->> 'payment_id');
  if char_length(v_payment) not between 1 and 128 then
    v_payment := null;
  end if;

  for v_try in 1..2 loop
    insert into public.payment_events (provider, event_id, event_type, gateway_ref, amount_sen,
                                       currency, gateway_status, raw, payment_id)
    values (p_provider, v_event_id, p_event_type, p_gateway_ref, p_amount_sen, p_currency,
            left(p_status, 40), v_raw, v_payment)
    on conflict (provider, event_id) do nothing
    returning id into v_event_pk;
    exit when v_event_pk is not null or v_try = 2;
    -- Same event id but provably another payment (a status check has one id per payment
    -- request): it gets its own id instead of being dropped as a duplicate.
    exit when v_payment is null or not exists (
      select 1 from public.payment_events e
       where e.provider = p_provider and e.event_id = p_event_id and e.payment_id <> v_payment);
    v_event_id := left(p_event_id, 200 - 1 - char_length(v_payment)) || ':' || v_payment;
  end loop;

  if v_event_pk is null then
    select * into v_order from public.orders o
     where o.gateway = p_provider and o.gateway_ref = p_gateway_ref;
    return jsonb_build_object('outcome', 'duplicate', 'order_paid', v_order.paid_at is not null);
  end if;

  select * into v_order from public.orders o
   where o.gateway = p_provider and o.gateway_ref = p_gateway_ref
   for update;
  v_found := found;
  v_link := v_order.id;

  if p_event_type <> 'payment.paid' then
    v_outcome := case when v_found then 'ignored' else 'unknown_order' end;
  elsif not v_found then
    v_outcome := 'unknown_order';
  elsif v_order.paid_at is not null then
    if v_payment is null or v_order.gateway_payment_id is null
       or v_payment = v_order.gateway_payment_id
    then
      v_outcome := 'already_paid';
      if v_order.gateway_payment_id is null and v_payment is not null then
        -- paid by an event without a payment id: this is the first one we can name
        update public.orders set gateway_payment_id = v_payment where id = v_order.id;
      end if;
    elsif v_order.status = 'cancelled' then
      v_outcome := 'paid_after_cancel';
    else
      v_outcome := 'paid_twice';
    end if;
  elsif v_order.status not in ('awaiting_payment', 'expired') then
    v_outcome := 'invalid_state';
  elsif upper(coalesce(p_currency, '')) <> 'MYR' or p_conflict = 'currency' then
    v_outcome := 'currency_mismatch';
  elsif p_amount_sen is distinct from v_order.total_sen or p_conflict is not null then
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
           business_date = v_no.o_business_date,
           gateway_payment_id = v_payment
     where id = v_order.id
    returning * into v_order;
    v_outcome := 'applied';
  end if;

  update public.payment_events
     set processed_at = now(),
         outcome = v_outcome,
         order_id = v_order.id
   where id = v_event_pk;

  -- ---- what the owner must see ----
  if p_event_type = 'payment.paid' then
    if v_outcome in ('amount_mismatch', 'currency_mismatch', 'paid_twice', 'paid_after_cancel',
                     'unknown_order')
    then
      v_reference := v_raw ->> 'reference';
      if v_outcome = 'unknown_order' and v_reference ~ c_uuid then
        -- a second payment request for one of our orders (its first reply was lost)
        select o.id into v_link from public.orders o where o.id = v_reference::uuid;
      end if;
      -- We always send the order id (a UUID) as the reference. Any other reference is
      -- something else sold through the same gateway account: recorded, not an alarm.
      if v_outcome <> 'unknown_order' or v_reference is null or v_reference ~ c_uuid then
        insert into private.payment_issues (kind, provider, payment_key, gateway_ref, amount_sen,
                                            expected_sen, currency, order_id)
        values (v_outcome, p_provider, coalesce(v_payment, 'ref:' || p_gateway_ref, v_event_id),
                p_gateway_ref,
                p_amount_sen,
                (select o.total_sen from public.orders o where o.id = v_link),
                upper(p_currency), v_link)
        on conflict do nothing;
      end if;
    elsif v_outcome = 'applied' and v_is_check and v_order.webhook_refused_at is not null then
      -- The gateway says it is paid, and a message about this order was refused.
      perform private.raise_webhook_refused(p_provider, v_order.id);
    end if;
    if not v_is_check and v_found then
      -- A correctly signed message about the very order behind the alarm: the secret works.
      update private.payment_issues
         set resolved_at = now()
       where kind = 'webhook_refused' and resolved_at is null and order_id = v_order.id;
    end if;
  end if;

  return jsonb_strip_nulls(jsonb_build_object(
    'outcome', v_outcome,
    'order_id', v_order.id,
    'order_paid', v_order.paid_at is not null
  ));
end;
$$;

-- ---- refused webhooks ------------------------------------------------------------------
-- p_signed = false: the signature was wrong; the body is untrusted and p_gateway_ref is only
--   a hint. Writes at most once per existing order of the last 48 h.
-- p_signed = true: the signature was right but the message could not be understood.
-- Returns true when the message named one of our recent orders (for the log line).
create function public.note_refused_webhook(
  p_provider    text,
  p_gateway_ref text,
  p_signed      boolean default false
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id   uuid;
  v_paid boolean;
begin
  if p_signed then
    perform private.raise_webhook_refused(p_provider, null);
    return true;
  end if;
  if p_gateway_ref is null or char_length(p_gateway_ref) not between 1 and 128 then
    return false;
  end if;

  update public.orders o
     set webhook_refused_at = now()
   where o.gateway = p_provider and o.gateway_ref = p_gateway_ref
     and o.webhook_refused_at is null
     and o.created_at > now() - interval '48 hours'
  returning o.id, o.paid_at is not null into v_id, v_paid;
  if v_id is null then
    return exists (select 1 from public.orders o
                    where o.gateway = p_provider and o.gateway_ref = p_gateway_ref);
  end if;

  -- Already found paid by asking the gateway, and no signed message ever came for it.
  if v_paid and not exists (
    select 1 from public.payment_events e
     where e.order_id = v_id and e.event_type = 'payment.paid'
       and e.event_id not like 'status-check:%')
  then
    perform private.raise_webhook_refused(p_provider, v_id);
  end if;
  return true;
end;
$$;

-- ---- reconcile-payments: which orders may be asked about now ------------------------------
-- p_order_id null: up to 10 unpaid online orders of the last 24 h, at least 20 s old, each
--   at most every 2 minutes. Orders with a refused webhook first, then the longest waiting.
-- p_order_id set: that order, at most every 10 s.
-- Does not use up the customer's own checks (status_check_count), only shares the clock.
-- result: check | none | paid | unpaid | busy | unknown | unsupported
create function public.claim_reconcile_checks(p_gateway text, p_order_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_batch     constant integer  := 10;
  c_sweep_gap constant interval := interval '2 minutes';
  c_one_gap   constant interval := interval '10 seconds';
  v_order  public.orders%rowtype;
  v_orders jsonb;
begin
  if p_order_id is null then
    with due as (
      select o.id from public.orders o
       where o.paid_at is null
         and o.status in ('awaiting_payment', 'expired')
         and o.gateway = p_gateway
         and o.gateway_ref is not null
         and o.created_at > now() - interval '24 hours'
         and o.created_at < now() - interval '20 seconds'
         and (o.status_checked_at is null or o.status_checked_at <= now() - c_sweep_gap)
       order by (o.webhook_refused_at is null), o.status_checked_at nulls first, o.created_at desc
       limit c_batch
       for update skip locked
    ), claimed as (
      update public.orders o set status_checked_at = now()
        from due where o.id = due.id
      returning o.id, o.gateway_ref
    )
    select jsonb_agg(jsonb_build_object('order_id', c.id, 'gateway_ref', c.gateway_ref))
      into v_orders from claimed c;
    return jsonb_build_object(
      'result', case when v_orders is null then 'none' else 'check' end,
      'orders', coalesce(v_orders, '[]'::jsonb));
  end if;

  select * into v_order from public.orders o where o.id = p_order_id for update;
  if not found then
    return jsonb_build_object('result', 'unknown', 'orders', '[]'::jsonb);
  elsif v_order.paid_at is not null then
    return jsonb_build_object('result', 'paid', 'orders', '[]'::jsonb);
  elsif v_order.gateway_ref is null then
    -- the payment page was never created, so nobody was sent to pay
    return jsonb_build_object('result', 'unpaid', 'orders', '[]'::jsonb);
  elsif v_order.gateway is distinct from p_gateway then
    return jsonb_build_object('result', 'unsupported', 'orders', '[]'::jsonb);
  elsif v_order.status_checked_at > now() - c_one_gap then
    return jsonb_build_object('result', 'busy', 'orders', '[]'::jsonb);
  end if;
  update public.orders set status_checked_at = now() where id = p_order_id;
  return jsonb_build_object('result', 'check', 'orders', jsonb_build_array(
    jsonb_build_object('order_id', v_order.id, 'gateway_ref', v_order.gateway_ref)));
end;
$$;

-- ---- owner: unpaid orders and issues -------------------------------------------------------
create function public.list_unpaid_orders()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_owner();
  return (
    select coalesce(jsonb_agg(x.j order by x.created_at desc, x.id), '[]'::jsonb)
      from (
        select o.created_at, o.id, jsonb_build_object(
                 'order_id', o.id,
                 'pickup_name', o.pickup_name,
                 'total_sen', o.total_sen,
                 'payment_method', o.payment_method,
                 'status', case when o.expires_at < now() then 'expired'::public.order_status
                                else o.status end,
                 'created_at', o.created_at,
                 'items', (select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'qty', i.qty)
                                                     order by i.line_no), '[]'::jsonb)
                             from public.order_items i where i.order_id = o.id),
                 'last_checked_at', o.status_checked_at
               ) as j
          from public.orders o
         where o.paid_at is null
           and o.status in ('awaiting_payment', 'expired')
           and o.payment_method <> 'cash'
           and o.created_at > now() - interval '24 hours'
         order by o.created_at desc, o.id
         limit 50
      ) x
  );
end;
$$;

create function public.list_payment_issues()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_owner();
  return (
    select coalesce(jsonb_agg(x.j order by x.created_at desc, x.id desc), '[]'::jsonb)
      from (
        select p.created_at, p.id, jsonb_build_object(
                 'id', p.id,
                 'kind', p.kind,
                 'amount_sen', p.amount_sen,
                 'expected_sen', p.expected_sen,
                 'currency', p.currency,
                 -- "messages refused" is about the setup, not about one order
                 'order_id', case when p.kind <> 'webhook_refused' then p.order_id end,
                 'order_no', case when p.kind <> 'webhook_refused' then o.order_no end,
                 'pickup_name', case when p.kind <> 'webhook_refused' then o.pickup_name end,
                 'gateway_ref', p.gateway_ref,
                 'created_at', p.created_at
               ) as j
          from private.payment_issues p
          left join public.orders o on o.id = p.order_id
         where p.resolved_at is null
         order by p.created_at desc, p.id desc
         limit 50
      ) x
  );
end;
$$;

-- Closing an issue twice is fine (a second tap or another screen did it already).
create function public.resolve_payment_issue(p_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_owner();
  update private.payment_issues set resolved_at = coalesce(resolved_at, now()) where id = p_id;
  if not found then
    perform private.order_error('invalid_transition', 'resolve_issue');
  end if;
end;
$$;

-- ---- show what already happened before this migration ----------------------------------------
insert into private.payment_issues (kind, provider, payment_key, gateway_ref, amount_sen,
                                    expected_sen, currency, order_id, created_at)
select case when e.outcome <> 'already_paid' then e.outcome
            when o.status = 'cancelled' then 'paid_after_cancel'
            else 'paid_twice' end,
       e.provider, coalesce(e.payment_id, 'ref:' || e.gateway_ref, e.event_id), e.gateway_ref,
       e.amount_sen, o.total_sen, upper(e.currency), e.order_id, e.received_at
  from public.payment_events e
  left join public.orders o on o.id = e.order_id
 where e.event_type = 'payment.paid'
   and (e.outcome in ('amount_mismatch', 'currency_mismatch')
        or (e.outcome = 'unknown_order'
            and coalesce(e.raw ->> 'reference' ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$', true))
        or (e.outcome = 'already_paid' and e.payment_id <> o.gateway_payment_id))
 order by e.id
on conflict do nothing;

-- ---- grants (explicit; default privileges were revoked) --------------------------------
revoke all on function private.raise_webhook_refused(text, uuid) from public, anon, authenticated;
revoke all on function public.apply_payment_event(text, text, text, text, integer, text, jsonb, text, text, text)
  from public, anon, authenticated;
revoke all on function public.note_refused_webhook(text, text, boolean) from public, anon, authenticated;
revoke all on function public.claim_reconcile_checks(text, uuid) from public, anon, authenticated;
revoke all on function public.list_unpaid_orders() from public, anon;
revoke all on function public.list_payment_issues() from public, anon;
revoke all on function public.resolve_payment_issue(bigint) from public, anon;

grant execute on function public.apply_payment_event(text, text, text, text, integer, text, jsonb, text, text, text)
  to service_role;
grant execute on function public.note_refused_webhook(text, text, boolean) to service_role;
grant execute on function public.claim_reconcile_checks(text, uuid) to service_role;
grant execute on function public.list_unpaid_orders() to authenticated;
grant execute on function public.list_payment_issues() to authenticated;
grant execute on function public.resolve_payment_issue(bigint) to authenticated;
