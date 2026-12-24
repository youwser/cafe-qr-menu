/**
 * POST /functions/v1/check-payment   (called by the customer's status page)
 * Body: { token: <48 hex status token> } | { return_ref: <32 hex return ref> }
 * 200 : { state: 'paid' }                    the order is paid (now or before)
 *       { state: 'pending' }                 asked the gateway: not paid (yet)
 *       { state: 'wait', retryAfterS }       too early / asked moments ago
 *       { state: 'closed' }                  nothing more to ask (limit reached, not online, …)
 *       { state: 'unknown' }                 no such order (or a return ref older than 24 h)
 * 400 : { error: 'invalid_request' }   429 : { error: 'rate_limited' }
 * 502 : { error: 'gateway_unavailable' }
 *
 * Webhook-miss fallback. When the gateway's webhook is late or lost, the status page asks
 * this function; it asks the gateway for the payment status (HitPay: GET
 * /v1/payment-requests/{id}) and applies a completed payment through the SAME
 * apply_payment_event RPC as the webhook, with event id `status-check:<gateway ref>`: the
 * database re-checks amount == total and MYR, deduplicates repeats, and a race with the
 * real webhook ends in exactly one paid transition ('already_paid' for the loser).
 * A pending / failed / unknown answer writes nothing.
 *
 * Bounded by claim_payment_status_check: per hashed client IP (60 / 10 min, every call
 * counts), per order (not before 20 s, at most once per 15 s, at most 20 in all), and only
 * for unpaid online orders up to 24 h old. The answer never includes order details.
 */
import { sha256Hex } from '../crypto.ts';
import { BodyTooLargeError, clientIp, corsHeaders, json, readTextLimited } from '../http.ts';
import type { PaymentProvider } from '../providers/types.ts';
import type { OrderStore } from '../store.ts';

export interface CheckPaymentDeps {
  store: OrderStore;
  provider: PaymentProvider;
  config: { allowedOrigins: string[]; rateLimitSalt: string };
  log?: Pick<Console, 'error' | 'warn'>;
}

const MAX_BODY_BYTES = 1024;
const TOKEN = /^[0-9a-f]{48}$/;
const RETURN_REF = /^[0-9a-f]{32}$/;

type Target = { token: string; returnRef: null } | { token: null; returnRef: string };

function parseTarget(body: unknown): Target | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  if (keys.length !== 1) return null;
  const b = body as Record<string, unknown>;
  if (keys[0] === 'token' && typeof b.token === 'string' && TOKEN.test(b.token)) {
    return { token: b.token, returnRef: null };
  }
  if (
    keys[0] === 'return_ref' &&
    typeof b.return_ref === 'string' &&
    RETURN_REF.test(b.return_ref)
  ) {
    return { token: null, returnRef: b.return_ref };
  }
  return null;
}

export async function handleCheckPayment(req: Request, deps: CheckPaymentDeps): Promise<Response> {
  const log = deps.log ?? console;
  const cors = corsHeaders(req, deps.config.allowedOrigins);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);

  let target: Target | null;
  try {
    target = parseTarget(JSON.parse(await readTextLimited(req, MAX_BODY_BYTES)));
  } catch (e) {
    if (e instanceof BodyTooLargeError) return json({ error: 'body_too_large' }, 413, cors);
    target = null;
  }
  if (!target) return json({ error: 'invalid_request' }, 400, cors);

  const rateKey = (await sha256Hex(`${deps.config.rateLimitSalt}|${clientIp(req)}`)).slice(0, 32);

  try {
    const claim = await deps.store.claimStatusCheck({ ...target, rateKey });
    switch (claim.result) {
      case 'rate_limited':
        return json({ error: 'rate_limited' }, 429, cors);
      case 'wait':
        return json({ state: 'wait', retryAfterS: claim.retryAfterS }, 200, cors);
      case 'paid':
      case 'unknown':
      case 'closed':
        return json({ state: claim.result }, 200, cors);
      case 'check':
        break;
    }

    const provider = deps.provider;
    if (claim.gateway !== provider.name || !provider.getPaymentStatus) {
      return json({ state: 'closed' }, 200, cors);
    }

    let event;
    try {
      event = await provider.getPaymentStatus(claim.gatewayRef);
    } catch (e) {
      log.error('check-payment: gateway status failed', e instanceof Error ? e.message : e);
      return json({ error: 'gateway_unavailable' }, 502, cors);
    }
    if (!event || event.type !== 'payment.paid') return json({ state: 'pending' }, 200, cors);
    if (event.gatewayRef !== claim.gatewayRef) {
      log.error('check-payment: gateway answered for another payment');
      return json({ error: 'gateway_unavailable' }, 502, cors);
    }

    const result = await deps.store.applyPaymentEvent(provider.name, event);
    if (result.outcome === 'applied' || result.outcome === 'already_paid') {
      return json({ state: 'paid' }, 200, cors);
    }
    if (result.outcome !== 'duplicate') {
      log.warn(`payment event ${event.eventId}: ${result.outcome}`);
    }
    return json({ state: 'pending' }, 200, cors);
  } catch (e) {
    log.error('check-payment failed', e instanceof Error ? e.message : e);
    return json({ error: 'internal_error' }, 500, cors);
  }
}
