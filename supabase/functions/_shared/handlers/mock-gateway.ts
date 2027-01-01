/**
 * DEV ONLY fake payment gateway used by web/ route /pay/mock/[ref].
 *   GET  ?ref=mock_...                      -> { amountSen, status, businessName, returnPath }
 *                                              (returnPath = /r/<return_ref>, never the token: RT-04)
 *   POST { ref, result: 'paid' | 'failed' } -> signs a mock event with MOCK_WEBHOOK_SECRET and
 *                                              delivers it to payment-webhook (real HTTP call),
 *                                              exactly like a gateway would.
 * Returns 404 unless ALLOW_MOCK_PAYMENTS=true, and always 404 when APP_ENV=production.
 * Never enable in production.
 */
import type { AppEnv } from '../config.ts';
import { randomHex } from '../crypto.ts';
import { corsHeaders, json, readTextLimited } from '../http.ts';
import {
  MOCK_REF_PATTERN,
  MOCK_SIGNATURE_HEADER,
  signMockPayload,
  type MockEventBody
} from '../providers/mock.ts';
import type { OrderStore } from '../store.ts';

export interface MockGatewayDeps {
  store: OrderStore;
  config: {
    appEnv: AppEnv;
    allowMockPayments: boolean;
    mockWebhookSecret: string | undefined;
    webhookUrl: string;
    allowedOrigins: string[];
  };
  /** Delivers the signed webhook (defaults to fetch). Injected in tests. */
  deliver?: (url: string, init: RequestInit) => Promise<Response>;
  now?: () => number;
}

export async function handleMockGateway(req: Request, deps: MockGatewayDeps): Promise<Response> {
  const cors = corsHeaders(req, deps.config.allowedOrigins);
  if (
    deps.config.appEnv === 'production' ||
    !deps.config.allowMockPayments ||
    !deps.config.mockWebhookSecret
  ) {
    return json({ error: 'not_found' }, 404, cors);
  }
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

  if (req.method === 'GET') {
    const ref = new URL(req.url).searchParams.get('ref') ?? '';
    if (!MOCK_REF_PATTERN.test(ref)) return json({ error: 'invalid_ref' }, 400, cors);
    const order = await deps.store.getOrderByGatewayRef('mock', ref);
    if (!order) return json({ error: 'not_found' }, 404, cors);
    return json(
      {
        amountSen: order.totalSen,
        status: order.status,
        businessName: order.businessName,
        returnPath: `/r/${order.returnRef}`
      },
      200,
      cors
    );
  }

  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);

  let input: { ref?: unknown; result?: unknown };
  try {
    input = JSON.parse(await readTextLimited(req, 4096));
  } catch {
    return json({ error: 'invalid_json' }, 400, cors);
  }
  const ref = typeof input.ref === 'string' ? input.ref : '';
  if (!MOCK_REF_PATTERN.test(ref)) return json({ error: 'invalid_ref' }, 400, cors);
  if (input.result !== 'paid' && input.result !== 'failed') {
    return json({ error: 'invalid_result' }, 400, cors);
  }

  const order = await deps.store.getOrderByGatewayRef('mock', ref);
  if (!order) return json({ error: 'not_found' }, 404, cors);

  const nowMs = (deps.now ?? Date.now)();
  const event: MockEventBody = {
    id: `evt_${randomHex(12)}`,
    type: input.result === 'paid' ? 'payment.paid' : 'payment.failed',
    created: Math.floor(nowMs / 1000),
    data: { ref, amount_sen: order.totalSen, currency: 'MYR' }
  };
  const body = JSON.stringify(event);
  const signature = await signMockPayload(
    deps.config.mockWebhookSecret,
    body,
    Math.floor(nowMs / 1000)
  );

  const deliver = deps.deliver ?? ((url: string, init: RequestInit) => fetch(url, init));
  const res = await deliver(deps.config.webhookUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [MOCK_SIGNATURE_HEADER]: signature },
    body
  });
  const delivered = (await res.json().catch(() => ({}))) as { outcome?: string };

  return json(
    {
      delivered: res.ok,
      outcome: delivered.outcome ?? null,
      returnPath: `/r/${order.returnRef}`
    },
    res.ok ? 200 : 502,
    cors
  );
}
