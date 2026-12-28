/**
 * One path for every payment the gateway reports (webhook, customer status check, owner
 * reconcile): apply the event and any further payments in the same message, log what needs
 * attention, and say whether the order is paid now.
 */
import type { PaymentEvent, ProviderName } from '../providers/types.ts';
import type { AppliedPayment, OrderStore } from '../store.ts';

const QUIET = new Set(['applied', 'duplicate', 'already_paid', 'ignored']);

export async function applyPaymentEvents(
  store: OrderStore,
  provider: ProviderName,
  event: PaymentEvent,
  log: Pick<Console, 'warn'>
): Promise<AppliedPayment> {
  const results: AppliedPayment[] = [];
  for (const e of [event, ...(event.others ?? [])]) {
    const r = await store.applyPaymentEvent(provider, e);
    if (!QUIET.has(r.outcome)) log.warn(`payment event ${e.eventId}: ${r.outcome}`);
    results.push(r);
  }
  return { ...results[0]!, orderPaid: results.some((r) => r.orderPaid) };
}
