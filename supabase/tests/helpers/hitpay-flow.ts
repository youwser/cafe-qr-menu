/** A pretend HitPay plus the real handlers, for payment tests against Postgres. No network. */
import { randomUUID } from 'node:crypto';
import { handleCheckPayment } from '../../functions/_shared/handlers/check-payment.ts';
import { handleCreateOrder } from '../../functions/_shared/handlers/create-order.ts';
import { handlePaymentWebhook } from '../../functions/_shared/handlers/payment-webhook.ts';
import { handleReconcilePayments } from '../../functions/_shared/handlers/reconcile-payments.ts';
import type { AuthUser, GetUser } from '../../functions/_shared/owner.ts';
import {
  TEST_HITPAY_API_KEY,
  TEST_HITPAY_SALT,
  createPaymentResponse,
  paymentRequestEvent,
  signedHitPayHeaders,
  type PaymentRequestEventOptions
} from '../../functions/_shared/providers/hitpay.fixtures.ts';
import { HitPayProvider } from '../../functions/_shared/providers/hitpay.ts';
import { createRpcStore, type OrderStore } from '../../functions/_shared/store.ts';
import { OWNER, asAdmin, pgRpcClient, rpc } from './db.ts';

const SITE = 'https://order.example.test';
export const store = createRpcStore(pgRpcClient());
const config = {
  siteUrl: SITE,
  allowedOrigins: [SITE],
  rateLimitSalt: 'salt-salt-salt-salt',
  webhookUrl: 'https://db.example.test/functions/v1/payment-webhook'
};

/** Log lines written by the handlers (to prove nothing secret is in them). */
export const logged: string[] = [];
const log = {
  error: (...a: unknown[]) => void logged.push(a.join(' ')),
  warn: (...a: unknown[]) => void logged.push(a.join(' '))
};

export type RequestBody = ReturnType<typeof paymentRequestEvent>;

export class FakeHitPay {
  /** What the gateway knows, by payment request id. Missing: still pending. */
  readonly requests = new Map<string, RequestBody>();
  readonly lookups: string[] = [];
  down = false;
  readonly provider = new HitPayProvider({
    apiKey: TEST_HITPAY_API_KEY,
    webhookSalt: TEST_HITPAY_SALT,
    env: 'sandbox',
    fetch: async (url, init) => {
      if (init.method === 'POST') {
        const amount = new URLSearchParams(String(init.body)).get('amount')!;
        return Response.json(createPaymentResponse({ id: randomUUID(), amount }));
      }
      const id = url.split('/').at(-1)!;
      this.lookups.push(id);
      if (this.down) return new Response('{}', { status: 503 });
      const body = this.requests.get(id) ?? { ...paymentRequestEvent({ id }), status: 'pending' };
      return Response.json(body);
    }
  });
}

export interface Placed {
  id: string;
  token: string;
  ref: string;
  /** "8.00" */
  amount: string;
  totalSen: number;
}

/** A croissant (RM 8.00), old enough to be checked. */
export async function place(
  gw: FakeHitPay,
  ip = '203.0.113.5',
  name = 'Mei Ling'
): Promise<Placed> {
  const res = await handleCreateOrder(
    new Request('https://fn.test/create-order', {
      method: 'POST',
      headers: { 'cf-connecting-ip': ip },
      body: JSON.stringify({
        lines: [{ item_id: 'croissant', qty: 1 }],
        pickup_name: name,
        method: 'tng',
        request_id: randomUUID()
      })
    }),
    { store, provider: gw.provider, config, log }
  );
  const data = (await res.json()) as { token: string };
  if (res.status !== 200) throw new Error(`place: ${res.status} ${JSON.stringify(data)}`);
  const [o] = await asAdmin<{ id: string; gateway_ref: string; total_sen: number }>(
    `update public.orders set created_at = now() - interval '30 seconds'
      where public_token = $1 returning id, gateway_ref, total_sen`,
    [data.token]
  );
  return {
    id: o!.id,
    token: data.token,
    ref: o!.gateway_ref,
    amount: '8.00',
    totalSen: o!.total_sen
  };
}

/** What HitPay says about a completed payment of this order. */
export function paidBody(o: Placed, opts: PaymentRequestEventOptions = {}): RequestBody {
  return paymentRequestEvent({
    id: o.ref,
    amount: o.amount,
    paymentId: randomUUID(),
    referenceNumber: o.id,
    ...opts
  });
}

export async function deliver(
  gw: FakeHitPay,
  body: unknown,
  opts: { salt?: string; type?: string; store?: OrderStore; headers?: Headers } = {}
) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  const res = await handlePaymentWebhook(
    new Request(config.webhookUrl, {
      method: 'POST',
      headers: opts.headers ?? (await signedHitPayHeaders(raw, opts)),
      body: raw
    }),
    { store: opts.store ?? store, provider: gw.provider, log }
  );
  return { status: res.status, ...((await res.json()) as { outcome?: string; error?: string }) };
}

export async function customerCheck(gw: FakeHitPay, o: Placed, ip = '203.0.113.5') {
  const res = await handleCheckPayment(
    new Request('https://fn.test/check-payment', {
      method: 'POST',
      headers: { 'cf-connecting-ip': ip },
      body: JSON.stringify({ token: o.token })
    }),
    { store, provider: gw.provider, config, log }
  );
  return ((await res.json()) as { state?: string }).state;
}

/** Tokens the pretend Supabase Auth accepts. */
export const getUser: GetUser = (token) =>
  Promise.resolve(
    token === 'owner-token'
      ? { app_metadata: { role: 'owner' } }
      : token === 'stranger-token'
        ? ({ app_metadata: {}, user_metadata: { role: 'owner' } } as AuthUser)
        : null
  );

export interface ReconcileReply {
  checked?: number;
  paid?: number;
  state?: string;
  error?: string;
}

export async function reconcile(
  gw: FakeHitPay,
  body: unknown = {},
  opts: {
    token?: string | null;
    store?: OrderStore;
    getUser?: GetUser;
    /** The hourly check: sent as x-reconcile-key; `expected` is the function's secret. */
    key?: { sent: string; expected?: string };
  } = {}
) {
  const token = opts.token === undefined ? 'owner-token' : opts.token;
  const res = await handleReconcilePayments(
    new Request('https://fn.test/reconcile-payments', {
      method: 'POST',
      headers: opts.key
        ? { 'x-reconcile-key': opts.key.sent }
        : token === null
          ? {}
          : { authorization: `Bearer ${token}` },
      body: typeof body === 'string' ? body : JSON.stringify(body)
    }),
    {
      store: opts.store ?? store,
      provider: gw.provider,
      getUser: opts.getUser ?? getUser,
      config: { ...config, reconcileKey: opts.key?.expected },
      log
    }
  );
  return { status: res.status, ...((await res.json()) as ReconcileReply) };
}

export interface Issue {
  id: number;
  kind: string;
  amount_sen: number | null;
  expected_sen: number | null;
  currency: string | null;
  order_id: string | null;
  order_no: string | null;
  pickup_name: string | null;
  gateway_ref: string | null;
  created_at: string;
}
export const issues = () => rpc<Issue[]>(OWNER, 'list_payment_issues');
export const kinds = async () => (await issues()).map((i) => i.kind);
