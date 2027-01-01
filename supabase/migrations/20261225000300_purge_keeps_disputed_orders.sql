-- =============================================================================
-- Security review 3, S3-04: retention must not delete the evidence of a payment dispute.
--
-- purge_expired_orders() deleted every order 7 days after it expired, including one for
-- which the gateway DID report money that we could not accept (amount_mismatch,
-- currency_mismatch): payment_events.order_id then became NULL and the items and total
-- were gone while the customer's refund claim was still open.
-- Now an expired order with a 'payment.paid' event stays (anonymise_finished_orders still
-- removes its name and notes after the retention period). Same name, so the cron job and
-- the grants are unchanged.
-- =============================================================================
create or replace function private.purge_expired_orders()
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from public.orders o
   where o.status = 'expired' and o.expires_at < now() - interval '7 days'
     and not exists (
       select 1 from public.payment_events e
        where e.order_id = o.id and e.event_type = 'payment.paid');
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function private.purge_expired_orders() from public, anon, authenticated;
