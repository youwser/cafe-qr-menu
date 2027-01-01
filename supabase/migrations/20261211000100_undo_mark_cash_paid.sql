-- =============================================================================
-- Undo for "Mark paid" (board toast, same 60 s server window as undo_advance_order).
--
--   * orders.cash_paid_at: when the owner confirmed the cash with mark_cash_paid().
--     Only ever set on cash orders; cleared again by an undo.
--   * mark_cash_paid(order_id): unchanged contract, now also stamps cash_paid_at.
--   * undo_mark_cash_paid(order_id): puts the order back to "not paid" (cash_pending),
--     only if it was marked paid less than 60 s ago and nobody cancelled it since.
-- All RPCs: SECURITY DEFINER, empty search_path, owner check, explicit grants.
-- =============================================================================

alter table public.orders
  add column cash_paid_at timestamptz;
alter table public.orders
  add constraint orders_cash_paid_at_only_cash
  check (cash_paid_at is null or (payment_method = 'cash' and not cash_pending));
comment on column public.orders.cash_paid_at is
  'When mark_cash_paid() confirmed the cash of a walk-up order (null: paid at creation, '
  'still unpaid, or undone). Used for the 60 s undo window.';

-- -----------------------------------------------------------------------------
-- Same behaviour as before; also records when the cash was confirmed.
-- -----------------------------------------------------------------------------
create or replace function public.mark_cash_paid(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_owner();
  update public.orders
     set cash_pending = false,
         cash_paid_at = now()
   where id = p_order_id
     and payment_method = 'cash'
     and cash_pending
     and status <> 'cancelled';
  if not found then
    perform private.order_error('invalid_transition', 'mark_paid');
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Undo the last mark_cash_paid on this order (the toast's Undo).
-- -----------------------------------------------------------------------------
create function public.undo_mark_cash_paid(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_window constant interval := interval '60 seconds';
begin
  perform private.require_owner();
  update public.orders
     set cash_pending = true,
         cash_paid_at = null
   where id = p_order_id
     and payment_method = 'cash'
     and not cash_pending
     and status <> 'cancelled'
     and cash_paid_at > now() - c_window;
  if not found then
    perform private.order_error('stale_status', 'undo_mark_paid');
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Grants (default privileges were revoked: nothing is reachable unless granted)
-- -----------------------------------------------------------------------------
revoke all on function public.mark_cash_paid(uuid) from public, anon;
revoke all on function public.undo_mark_cash_paid(uuid) from public, anon;

grant execute on function public.mark_cash_paid(uuid) to authenticated;
grant execute on function public.undo_mark_cash_paid(uuid) to authenticated;
