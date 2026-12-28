/**
 * POST /functions/v1/payment-webhook   (called by the payment gateway, not browsers)
 *
 * 1. provider.verifyWebhook(rawBody, headers)  -> 401 if the signature is not valid
 * 2. provider.parseEvent(rawBody)               -> 400 if malformed
 * 3. apply_payment_event RPC: inserts into payment_events (unique per provider+event id,
 *    so duplicates are no-ops), checks amount == total_sen and currency, marks the order
 *    received and assigns the order number — all in one DB transaction.
 * Returns 200 for every processed/duplicate/rejected-by-rule event so the gateway stops
 * retrying; 500 only on infrastructure errors (gateway retries; idempotency makes that safe).
 *
 * A refused webhook (401, or 400 for a signed one we cannot read) is logged without its
 * content, and noted with note_refused_webhook: if messages about our own orders are being
 * refused (wrong HITPAY_WEBHOOK_SALT), the owner gets one alarm. Junk writes nothing.
 */
import { BodyTooLargeError, json, readTextLimited } from '../http.ts';
import type { PaymentEvent, PaymentProvider } from '../providers/types.ts';
import type { OrderStore } from '../store.ts';
import { applyPaymentEvents } from './apply-event.ts';

export interface WebhookDeps {
  store: OrderStore;
  provider: PaymentProvider;
  log?: Pick<Console, 'error' | 'warn'>;
}

const MAX_BODY_BYTES = 64 * 1024;

export async function handlePaymentWebhook(req: Request, deps: WebhookDeps): Promise<Response> {
  const log = deps.log ?? console;
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  let raw: string;
  try {
    raw = await readTextLimited(req, MAX_BODY_BYTES);
  } catch (e) {
    if (e instanceof BodyTooLargeError) return json({ error: 'body_too_large' }, 413);
    return json({ error: 'invalid_body' }, 400);
  }

  let verified = false;
  try {
    verified = await deps.provider.verifyWebhook(raw, req.headers);
  } catch (e) {
    log.error('verifyWebhook threw', e instanceof Error ? e.message : e);
  }
  const { provider, store } = deps;
  /** Never changes the answer to the gateway: a failure here is only logged. */
  const noteRefused = async (reason: string, signed: boolean) => {
    let ours: boolean | null = null;
    try {
      ours = await store.noteRefusedWebhook(
        provider.name,
        provider.claimedGatewayRef?.(raw) ?? null,
        signed
      );
    } catch (e) {
      log.error('noteRefusedWebhook failed', e instanceof Error ? e.message : e);
    }
    const line = `payment-webhook refused: ${reason} (${provider.name}, names one of our orders: ${ours ?? 'unknown'})`;
    if (ours) log.error(line);
    else log.warn(line);
  };
  if (!verified) {
    await noteRefused('invalid_signature', false);
    return json({ error: 'invalid_signature' }, 401);
  }

  let event: PaymentEvent;
  try {
    event = provider.parseEvent(raw, req.headers);
  } catch {
    await noteRefused('signed but unreadable', true);
    return json({ error: 'invalid_event' }, 400);
  }

  try {
    const result = await applyPaymentEvents(store, provider.name, event, log);
    return json({ received: true, outcome: result.outcome });
  } catch (e) {
    log.error('apply_payment_event failed', e instanceof Error ? e.message : e);
    return json({ error: 'internal_error' }, 500);
  }
}
