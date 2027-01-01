/**
 * POST /functions/v1/reconcile-payments   (owner's session: Authorization: Bearer <JWT>)
 * Body: {}                   sweep: up to 10 unpaid online orders of the last 24 h, each at
 *                            most every 2 min
 *       { order_id: <uuid> } that order now (at most every 10 s)
 *   or the hourly GitHub check: header x-reconcile-key = RECONCILE_KEY, sweep only
 * 200 : { checked, paid }                     sweep (the hourly check also gets `failed`)
 *       { checked, paid, state }              one order: 'paid' | 'unpaid' | 'mismatch' | 'busy'
 *       checked = the gateway answered; paid = orders that became paid by this call
 * 400 : { error: 'invalid_request' }   401 : { error: 'no_session' }   403 : { error: 'forbidden' }
 * 404 : { error: 'unknown_order' }     502 : { error: 'gateway_unavailable' }  (one order only)
 *
 * The safety net for lost or refused webhooks: the staff board calls the sweep while it is
 * open, and .github/scripts/check-payments.sh calls it when the board is closed. A completed payment goes through apply_payment_event with the same event id as the
 * customer's status check, so a webhook, a customer check and any number of sweeps racing
 * each other end in exactly one paid order. 'mismatch' = money arrived but not the right
 * amount or currency; it is in list_payment_issues().
 */
import { timingSafeEqual } from '../crypto.ts';
import { BodyTooLargeError, corsHeaders, json, readTextLimited } from '../http.ts';
import { checkOwner, type GetUser } from '../owner.ts';
import type { PaymentProvider } from '../providers/types.ts';
import type { OrderStore } from '../store.ts';
import { REQUEST_ID_PATTERN } from '../validation.ts';
import { applyPaymentEvents } from './apply-event.ts';

export interface ReconcileDeps {
  store: OrderStore;
  provider: PaymentProvider;
  getUser: GetUser;
  config: { allowedOrigins: string[]; reconcileKey?: string | undefined };
  log?: Pick<Console, 'error' | 'warn'>;
}

const MAX_BODY_BYTES = 1024;
/** Gateway calls at a time: a sweep of 10 with a 10 s timeout ends within 20 s. */
const PARALLEL = 5;

type CheckResult = 'became_paid' | 'paid' | 'unpaid' | 'mismatch' | 'error';

/** undefined = malformed; null = sweep. */
function parseOrderId(text: string): string | null | undefined {
  if (text.trim() === '') return null;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined;
  const keys = Object.keys(body);
  if (keys.length === 0) return null;
  const id = (body as Record<string, unknown>).order_id;
  if (keys.length !== 1 || typeof id !== 'string' || !REQUEST_ID_PATTERN.test(id)) return undefined;
  return id.toLowerCase();
}

export async function handleReconcilePayments(
  req: Request,
  deps: ReconcileDeps
): Promise<Response> {
  const log = deps.log ?? console;
  const cors = corsHeaders(req, deps.config.allowedOrigins);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);

  const { store, provider } = deps;

  const checkOne = async (gatewayRef: string): Promise<CheckResult> => {
    try {
      const event = await provider.getPaymentStatus!(gatewayRef);
      if (!event || event.type !== 'payment.paid') return 'unpaid';
      if (event.gatewayRef !== gatewayRef) {
        log.error('reconcile-payments: gateway answered for another payment');
        return 'error';
      }
      const r = await applyPaymentEvents(store, provider.name, event, log);
      if (!r.orderPaid) return 'mismatch';
      return r.outcome === 'applied' ? 'became_paid' : 'paid';
    } catch (e) {
      log.error('reconcile-payments: check failed', e instanceof Error ? e.message : e);
      return 'error';
    }
  };

  try {
    // Who is asking comes first: strangers learn nothing and cost no database work.
    const key = req.headers.get('x-reconcile-key');
    const scheduled = key !== null;
    if (scheduled) {
      const expected = deps.config.reconcileKey;
      if (!expected || !timingSafeEqual(key, expected)) {
        return json({ error: 'no_session' }, 401, cors);
      }
    } else {
      const who = await checkOwner(req, deps.getUser);
      if (who === 'no_session') return json({ error: 'no_session' }, 401, cors);
      if (who === 'not_owner') return json({ error: 'forbidden' }, 403, cors);
    }

    let orderId: string | null | undefined;
    try {
      orderId = parseOrderId(await readTextLimited(req, MAX_BODY_BYTES));
    } catch (e) {
      if (e instanceof BodyTooLargeError) return json({ error: 'body_too_large' }, 413, cors);
      throw e;
    }
    if (orderId === undefined || (scheduled && orderId !== null))
      return json({ error: 'invalid_request' }, 400, cors);

    if (!provider.getPaymentStatus) {
      return orderId === null
        ? json({ checked: 0, paid: 0, ...(scheduled ? { failed: 0 } : {}) }, 200, cors)
        : json({ error: 'gateway_unavailable' }, 502, cors);
    }

    const claim = await store.claimReconcile(provider.name, orderId);
    const results: CheckResult[] = [];
    for (let i = 0; i < claim.orders.length; i += PARALLEL) {
      const part = claim.orders.slice(i, i + PARALLEL);
      results.push(...(await Promise.all(part.map((o) => checkOne(o.gatewayRef)))));
    }
    const counts = {
      checked: results.filter((r) => r !== 'error').length,
      paid: results.filter((r) => r === 'became_paid').length
    };
    if (scheduled) {
      // HitPay not answering must alarm, not read as "nothing missed"
      const failed = results.length - counts.checked;
      return json({ ...counts, failed }, 200, cors);
    }
    if (orderId === null) return json(counts, 200, cors);

    switch (claim.result) {
      case 'unknown':
        return json({ error: 'unknown_order' }, 404, cors);
      case 'paid':
      case 'unpaid':
      case 'busy':
        return json({ ...counts, state: claim.result }, 200, cors);
      case 'check': {
        const r = results[0]!;
        if (r === 'error') return json({ error: 'gateway_unavailable' }, 502, cors);
        return json({ ...counts, state: r === 'became_paid' ? 'paid' : r }, 200, cors);
      }
      default: // the order was made with another gateway than the one configured now
        return json({ error: 'gateway_unavailable' }, 502, cors);
    }
  } catch (e) {
    log.error('reconcile-payments failed', e instanceof Error ? e.message : e);
    return json({ error: 'internal_error' }, 500, cors);
  }
}
