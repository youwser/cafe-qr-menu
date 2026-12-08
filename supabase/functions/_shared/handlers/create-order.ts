/**
 * POST /functions/v1/create-order
 * Body: { lines: [{item_id, qty, options?, note?}], pickup_name, note?, method: 'tng'|'fpx' }
 * 200 : { token, redirectUrl, totalSen, expiresAt }
 * 4xx : { error: <OrderErrorCode>, detail? }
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
import { OrderError, parseCreateOrderRequest } from '../validation.ts';

export interface CreateOrderDeps {
  store: OrderStore;
  provider: PaymentProvider;
  config: {
    siteUrl: string;
    allowedOrigins: string[];
    rateLimitSalt: string;
    webhookUrl: string;
  };
  log?: Pick<Console, 'error' | 'warn'>;
}

const MAX_BODY_BYTES = 16 * 1024;

export async function handleCreateOrder(req: Request, deps: CreateOrderDeps): Promise<Response> {
  const log = deps.log ?? console;
  const cors = corsHeaders(req, deps.config.allowedOrigins);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);

  let body: unknown;
  try {
    body = JSON.parse(await readTextLimited(req, MAX_BODY_BYTES));
  } catch (e) {
    if (e instanceof BodyTooLargeError) return json({ error: 'body_too_large' }, 413, cors);
    return json({ error: 'invalid_json' }, 400, cors);
  }

  try {
    const input = parseCreateOrderRequest(body);
    const rateKey = (await sha256Hex(`${deps.config.rateLimitSalt}|${clientIp(req)}`)).slice(0, 32);

    const order = await deps.store.createOnlineOrder({
      lines: input.lines,
      pickupName: input.pickup_name,
      note: input.note,
      method: input.method,
      gateway: deps.provider.name,
      rateKey
    });

    let payment;
    try {
      payment = await deps.provider.createPayment({
        orderId: order.orderId,
        amountSen: order.totalSen,
        currency: 'MYR',
        method: input.method,
        description: 'Takeaway order',
        returnUrl: `${deps.config.siteUrl}/order/${order.publicToken}`,
        webhookUrl: deps.config.webhookUrl,
        expiresAt: new Date(order.expiresAt)
      });
    } catch (e) {
      // Order stays awaiting_payment and expires on its own.
      log.error('createPayment failed', e instanceof Error ? e.message : e);
      return json({ error: 'payment_unavailable' }, 502, cors);
    }

    await deps.store.attachPaymentRef(order.orderId, payment.gatewayRef);

    return json(
      {
        token: order.publicToken,
        redirectUrl: payment.redirectUrl,
        totalSen: order.totalSen,
        expiresAt: order.expiresAt
      },
      200,
      cors
    );
  } catch (e) {
    if (e instanceof OrderError) {
      return json(
        e.detail ? { error: e.code, detail: e.detail } : { error: e.code },
        orderErrorStatus(e.code),
        cors
      );
    }
    log.error('create-order failed', e instanceof Error ? e.message : e);
    return json({ error: 'internal_error' }, 500, cors);
  }
}
