/**
 * POST /functions/v1/create-order
 * Body: { lines: [{item_id, qty, options?, note?}], pickup_name, note?, method: 'tng'|'duitnow',
 *         request_id?: <uuid per checkout attempt>,
 *         turnstile_token?: <Cloudflare Turnstile token; required when TURNSTILE_SECRET is set> }
 * 200 : { token, returnRef, redirectUrl, totalSen, expiresAt }
 *       returnRef: opaque reference in the gateway return URL SITE_URL/r/<returnRef>
 *       (RT-04). The status token itself never goes to the gateway.
 * 4xx : { error: <OrderErrorCode>, detail? }
 * 409 : { error: 'payment_pending' } + Retry-After: a copy of this checkout (same
 *       request_id) is creating the payment; retry with the same id (SR-01)
 *
 * Flow: validate envelope -> DB validates + prices from DB + inserts awaiting_payment
 * order (rate-limited) -> provider.createPayment -> store gateway ref -> redirect.
 * The client never sends prices; any "price"/"total" field is rejected.
 */
import { sha256Hex } from '../crypto.ts';
import {
  BodyTooLargeError,
  clientIp,
  corsHeaders,
  json,
  orderErrorStatus,
  readTextLimited
} from '../http.ts';
import type { PaymentProvider } from '../providers/types.ts';
import type { OrderStore } from '../store.ts';
import { verifyTurnstile, type FetchLike } from '../turnstile.ts';
import { OrderError, parseCreateOrderRequest, type OrderErrorCode } from '../validation.ts';

export interface CreateOrderDeps {
  store: OrderStore;
  provider: PaymentProvider;
  config: {
    siteUrl: string;
    allowedOrigins: string[];
    rateLimitSalt: string;
    webhookUrl: string;
    /** RT-02: set = every request needs a valid Cloudflare Turnstile token. */
    turnstileSecret?: string | undefined;
  };
  /** Used for the Turnstile check (injected in tests; never a real call there). */
  fetch?: FetchLike;
  log?: Pick<Console, 'error' | 'warn'>;
  /** Tests: how long a repeat waits for a payment another copy is creating (SR-01). */
  pendingWaitMs?: number;
}

const MAX_BODY_BYTES = 16 * 1024;
/** Seconds a repeat waits while another copy of the checkout creates the payment. */
export const PAYMENT_PENDING_RETRY_S = 2;
/** How long a repeat waits in-request for the other copy's payment page. */
const PENDING_WAIT_MS = 3_000;
const PENDING_POLL_MS = 250;

const SHOP_STATE_ERRORS: ReadonlySet<OrderErrorCode> = new Set([
  'online_paused',
  'shop_closed',
  'busy',
  'item_sold_out',
  'item_unavailable',
  'order_expired',
  'rate_limited'
]);

export async function handleCreateOrder(req: Request, deps: CreateOrderDeps): Promise<Response> {
  const log = deps.log ?? console;
  const cors = corsHeaders(req, deps.config.allowedOrigins);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);

  const rateKey = (await sha256Hex(`${deps.config.rateLimitSalt}|${clientIp(req)}`)).slice(0, 32);

  /**
   * An INVALID request counts toward its own per-client budget (SEC-01, Q16c), recorded in
   * its own transaction; over it, further invalid requests get 429. Valid orders have a
   * separate budget, so one person's junk never blocks the neighbours on a shared address.
   */
  const rejected = async (res: Response): Promise<Response> => {
    let allowed = true;
    try {
      allowed = await deps.store.noteRejectedAttempt(rateKey);
    } catch (e) {
      log.error('noteRejectedAttempt failed', e instanceof Error ? e.message : e);
    }
    return allowed ? res : json({ error: 'rate_limited' }, 429, cors);
  };

  let body: unknown;
  try {
    body = JSON.parse(await readTextLimited(req, MAX_BODY_BYTES));
  } catch (e) {
    if (e instanceof BodyTooLargeError) {
      return rejected(json({ error: 'body_too_large' }, 413, cors));
    }
    return rejected(json({ error: 'invalid_json' }, 400, cors));
  }

  try {
    const input = parseCreateOrderRequest(body);

    // RT-02: robot check before any database work. Fails closed when enabled.
    if (deps.config.turnstileSecret) {
      const check = await verifyTurnstile(
        input.turnstile_token,
        deps.config.turnstileSecret,
        deps.fetch
      );
      if (check === 'invalid') return rejected(json({ error: 'captcha_failed' }, 403, cors));
      if (check === 'unavailable') {
        log.error('create-order: Turnstile siteverify unavailable');
        return json({ error: 'captcha_unavailable' }, 503, cors);
      }
    }

    // A retry with the same request id gets the same order (Q9); if its payment page
    // already exists, the phone is simply sent there again.
    const createOnce = (key: string | null) =>
      deps.store.createOnlineOrder({
        lines: input.lines,
        pickupName: input.pickup_name,
        note: input.note,
        method: input.method,
        gateway: deps.provider.name,
        rateKey: key,
        requestId: input.request_id
      });
    let order = await createOnce(rateKey);

    // SR-01: another copy of this checkout is creating the payment right now (exactly one
    // caller talks to the gateway). Wait a little for its payment page. These looks are
    // part of this one request, which already counted toward the rate limit once.
    const waitUntil = Date.now() + (deps.pendingWaitMs ?? PENDING_WAIT_MS);
    while (!order.paymentUrl && order.payment === 'pending' && Date.now() < waitUntil) {
      await new Promise((r) => setTimeout(r, PENDING_POLL_MS));
      order = await createOnce(null);
    }

    let redirectUrl = order.paymentUrl;
    if (!redirectUrl && order.payment === 'pending') {
      // Still being prepared: the phone retries with the same request id.
      const h = new Headers(cors);
      h.set('retry-after', String(PAYMENT_PENDING_RETRY_S));
      return json({ error: 'payment_pending', retryAfterS: PAYMENT_PENDING_RETRY_S }, 409, h);
    }
    if (!redirectUrl && order.payment === 'create') {
      let payment;
      try {
        payment = await deps.provider.createPayment({
          orderId: order.orderId,
          amountSen: order.totalSen,
          currency: 'MYR',
          method: input.method,
          description: 'Takeaway order',
          returnUrl: `${deps.config.siteUrl}/r/${order.returnRef}`,
          webhookUrl: deps.config.webhookUrl,
          expiresAt: new Date(order.expiresAt)
        });
      } catch (e) {
        // Order stays awaiting_payment and expires on its own (or a retry pays it). Free
        // the claim so that retry can create the payment straight away.
        log.error('createPayment failed', e instanceof Error ? e.message : e);
        if (order.paymentClaim) {
          await deps.store
            .releasePaymentClaim(order.orderId, order.paymentClaim)
            .catch((err: unknown) =>
              log.error('releasePaymentClaim failed', err instanceof Error ? err.message : err)
            );
        }
        return json({ error: 'payment_unavailable' }, 502, cors);
      }
      // Normally nobody else can attach (we hold the claim); after a stale takeover the
      // first attach wins and everyone uses that one.
      const attached = await deps.store.attachPaymentRef(
        order.orderId,
        payment.gatewayRef,
        payment.redirectUrl
      );
      redirectUrl =
        attached.paymentUrl ??
        (attached.gatewayRef === payment.gatewayRef ? payment.redirectUrl : null);
    }
    if (!redirectUrl) {
      log.error('create-order: payment page unknown for a retried order');
      return json({ error: 'payment_unavailable' }, 502, cors);
    }

    return json(
      {
        token: order.publicToken,
        returnRef: order.returnRef,
        redirectUrl,
        totalSen: order.totalSen,
        expiresAt: order.expiresAt
      },
      200,
      cors
    );
  } catch (e) {
    if (e instanceof OrderError) {
      const res = json(
        e.detail ? { error: e.code, detail: e.detail } : { error: e.code },
        orderErrorStatus(e.code),
        cors
      );
      // "Closed", "busy", "sold out" … are the shop's state, not a bad request: honest
      // customers get the true answer however often they ask.
      return SHOP_STATE_ERRORS.has(e.code) ? res : rejected(res);
    }
    log.error('create-order failed', e instanceof Error ? e.message : e);
    return json({ error: 'internal_error' }, 500, cors);
  }
}
