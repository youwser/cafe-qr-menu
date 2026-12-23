/**
 * HitPay end to end through the REAL handlers and Postgres:
 * create-order -> HitPayProvider.createPayment (fetch mocked: no network) ->
 * signed docs-shaped webhook -> payment-webhook -> apply_payment_event.
 */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { handleCreateOrder } from '../functions/_shared/handlers/create-order.ts';
import { handlePaymentWebhook } from '../functions/_shared/handlers/payment-webhook.ts';
import { HitPayProvider } from '../functions/_shared/providers/hitpay.ts';
import {
  TEST_HITPAY_API_KEY,
  TEST_HITPAY_SALT,
  createPaymentResponse,
  paymentRequestEvent,
  signedHitPayHeaders
} from '../functions/_shared/providers/hitpay.fixtures.ts';
import { createRpcStore } from '../functions/_shared/store.ts';
import { ANON, asAdmin, pgRpcClient, resetDb, rpc } from './helpers/db.ts';

const SITE = 'https://order.example.test';
const WEBHOOK_URL = 'https://db.example.test/functions/v1/payment-webhook';
const quiet = { error: () => {}, warn: () => {} };
const store = createRpcStore(pgRpcClient());
const config = {
  siteUrl: SITE,
  allowedOrigins: [SITE],
  rateLimitSalt: 'salt-salt-salt-salt',
  webhookUrl: WEBHOOK_URL
};

/** Fake HitPay API: records calls, answers like the docs, optional delay/failure. */
function fakeHitPay(opts: { delayMs?: number; failFirst?: number } = {}) {
  const calls: { url: string; body: URLSearchParams }[] = [];
  const fetch = async (url: string, init: RequestInit) => {
    const body = new URLSearchParams(String(init.body));
    calls.push({ url, body });
    if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
    if (calls.length <= (opts.failFirst ?? 0)) return new Response('{}', { status: 503 });
    return new Response(
      JSON.stringify(createPaymentResponse({ id: randomUUID(), amount: body.get('amount')! })),
      { status: 200 }
    );
  };
  const provider = new HitPayProvider({
    apiKey: TEST_HITPAY_API_KEY,
    webhookSalt: TEST_HITPAY_SALT,
    env: 'sandbox',
    fetch
  });
  return { provider, calls };
}

const base = {
  lines: [
    { item_id: 'latte', qty: 2, options: { temp: 'iced' } },
    { item_id: 'kaya', qty: 1 }
  ],
  pickup_name: 'Mei Ling',
  note: null,
  method: 'tng'
};

async function placeOrder(provider: HitPayProvider, body: object = base, ip = '203.0.113.90') {
  const req = new Request('https://fn.test/create-order', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: SITE, 'cf-connecting-ip': ip },
    body: JSON.stringify(body)
  });
  const res = await handleCreateOrder(req, {
    store,
    provider,
    config,
    log: quiet,
    pendingWaitMs: 600
  });
  return { status: res.status, data: (await res.json()) as Record<string, string | number> };
}

async function deliver(
  provider: HitPayProvider,
  body: unknown,
  opts: Parameters<typeof signedHitPayHeaders>[1] & { mutate?: (raw: string) => string } = {}
) {
  const raw = JSON.stringify(body);
  const headers = await signedHitPayHeaders(raw, opts);
  const res = await handlePaymentWebhook(
    new Request(WEBHOOK_URL, { method: 'POST', headers, body: opts.mutate?.(raw) ?? raw }),
    { store, provider, log: quiet }
  );
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

async function orderRow() {
  const [row] = await asAdmin<{
    id: string;
    gateway: string;
    gateway_ref: string;
    status: string;
    total_sen: number;
    paid_at: Date | null;
    order_no: string | null;
  }>(`select id, gateway, gateway_ref, status, total_sen, paid_at, order_no from public.orders`);
  return row!;
}

const sen = (n: number) => `${Math.trunc(n / 100)}.${String(n % 100).padStart(2, '0')}`;

beforeEach(resetDb);

describe('HitPay end to end (local DB, fetch mocked)', () => {
  it('create-order -> createPayment -> signed completed webhook -> order received', async () => {
    const { provider, calls } = fakeHitPay();
    const { status, data } = await placeOrder(provider);
    expect(status).toBe(200);
    expect(String(data.redirectUrl)).toMatch(
      /^https:\/\/securecheckout\.sandbox\.hit-pay\.com\/payment-request\//
    );
    expect(calls).toHaveLength(1);
    const order = await orderRow();
    expect(order).toMatchObject({ gateway: 'hitpay', status: 'awaiting_payment' });
    expect(calls[0]!.body.get('amount')).toBe(sen(order.total_sen));
    expect(calls[0]!.body.get('reference_number')).toBe(order.id);
    expect(calls[0]!.body.get('reference_number')).not.toBe(data.token);
    expect(calls[0]!.body.get('payment_methods[]')).toBe('touch_n_go');

    const event = paymentRequestEvent({
      id: order.gateway_ref,
      amount: sen(order.total_sen),
      referenceNumber: order.id
    });
    const res = await deliver(provider, event);
    expect(res).toEqual({ status: 200, data: { received: true, outcome: 'applied' } });

    const st = await rpc<{ status: string; order_no: string | null }>(ANON, 'get_order_status', {
      p_token: data.token
    });
    expect(st.status).toBe('received');
    expect(st.order_no).toMatch(/^A\d{3}$/);

    // replay of the same delivery: duplicate, no second effect
    expect((await deliver(provider, event)).data.outcome).toBe('duplicate');
    // stored event: allowlisted only, no payer details
    const [ev] = await asAdmin<{ raw: unknown; event_id: string; gateway_status: string }>(
      `select raw, event_id, gateway_status from public.payment_events`
    );
    expect(ev!.gateway_status).toBe('completed');
    expect(ev!.event_id).toMatch(/^payment_request\.completed:/);
    const raw = JSON.stringify(ev!.raw);
    for (const pii of ['Test Payer', 'payer@example.test', '+60120000000']) {
      expect(raw).not.toContain(pii);
    }
  });

  it('tampered body, wrong salt and missing signature are 401 and change nothing', async () => {
    const { provider } = fakeHitPay();
    await placeOrder(provider);
    const order = await orderRow();
    const event = paymentRequestEvent({ id: order.gateway_ref, amount: sen(order.total_sen) });

    const tampered = await deliver(provider, event, {
      mutate: (r) => r.replace('"Test Payer"', '"Someone Else"')
    });
    expect(tampered.status).toBe(401);
    const wrong = await deliver(provider, event, { salt: 'not-the-webhook-salt-0123456789' });
    expect(wrong.status).toBe(401);
    const raw = JSON.stringify(event);
    const noSig = await handlePaymentWebhook(
      new Request(WEBHOOK_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: raw
      }),
      { store, provider, log: quiet }
    );
    expect(noSig.status).toBe(401);

    expect((await orderRow()).status).toBe('awaiting_payment');
    const [{ n }] = (await asAdmin<{ n: string }>(
      `select count(*) as n from public.payment_events`
    )) as [{ n: string }];
    expect(Number(n)).toBe(0);
  });

  it('an amount that differs from total_sen is rejected by the RPC', async () => {
    const { provider } = fakeHitPay();
    await placeOrder(provider);
    const order = await orderRow();
    const res = await deliver(
      provider,
      paymentRequestEvent({ id: order.gateway_ref, amount: sen(order.total_sen - 1) })
    );
    expect(res.data.outcome).toBe('amount_mismatch');
    expect((await orderRow()).paid_at).toBeNull();
  });

  it('a non-MYR payment is rejected by the RPC', async () => {
    const { provider } = fakeHitPay();
    await placeOrder(provider);
    const order = await orderRow();
    const res = await deliver(
      provider,
      paymentRequestEvent({ id: order.gateway_ref, amount: sen(order.total_sen), currency: 'SGD' })
    );
    expect(res.data.outcome).toBe('currency_mismatch');
    expect((await orderRow()).status).toBe('awaiting_payment');
  });

  it('a failed payment request does not mark the order paid; a later success still does', async () => {
    const { provider } = fakeHitPay();
    await placeOrder(provider);
    const order = await orderRow();
    const failed = await deliver(
      provider,
      paymentRequestEvent({
        id: order.gateway_ref,
        amount: sen(order.total_sen),
        status: 'failed',
        paymentId: randomUUID()
      }),
      { type: 'failed' }
    );
    expect(failed.data.outcome).toBe('ignored');
    expect((await orderRow()).paid_at).toBeNull();

    const ok = await deliver(
      provider,
      paymentRequestEvent({ id: order.gateway_ref, amount: sen(order.total_sen) })
    );
    expect(ok.data.outcome).toBe('applied');
  });

  it('a signed body whose header claims completed but body says failed stays unpaid', async () => {
    const { provider } = fakeHitPay();
    await placeOrder(provider);
    const order = await orderRow();
    const res = await deliver(
      provider,
      paymentRequestEvent({
        id: order.gateway_ref,
        amount: sen(order.total_sen),
        status: 'failed'
      }),
      { type: 'completed' }
    );
    expect(res.data.outcome).toBe('ignored');
    expect((await orderRow()).paid_at).toBeNull();
  });

  it('a webhook for a payment request we never created is unknown_order', async () => {
    const { provider } = fakeHitPay();
    const res = await deliver(provider, paymentRequestEvent({ id: randomUUID() }));
    expect(res.data.outcome).toBe('unknown_order');
  });
});

describe('SR-01 still holds with HitPay', () => {
  const RID = '7c1d2e3f-4a5b-4c6d-8e7f-90a1b2c3d4e5';

  it('20 concurrent copies of one checkout: one order, ONE HitPay payment request', async () => {
    const { provider, calls } = fakeHitPay({ delayMs: 150 });
    const results = await Promise.all(
      Array.from({ length: 20 }, () => placeOrder(provider, { ...base, request_id: RID }))
    );
    expect(calls).toHaveLength(1);
    const ok = results.filter((r) => r.status === 200);
    expect(ok.length).toBeGreaterThan(0);
    for (const r of results) expect([200, 409]).toContain(r.status);
    expect(new Set(ok.map((r) => r.data.redirectUrl)).size).toBe(1);
    const [{ n }] = (await asAdmin<{ n: string }>(`select count(*) as n from public.orders`)) as [
      { n: string }
    ];
    expect(Number(n)).toBe(1);
  });

  it('a failed HitPay call frees the claim: the retry creates exactly one new request', async () => {
    const { provider, calls } = fakeHitPay({ failFirst: 1 });
    const first = await placeOrder(provider, { ...base, request_id: RID });
    expect(first).toMatchObject({ status: 502, data: { error: 'payment_unavailable' } });
    const retry = await placeOrder(provider, { ...base, request_id: RID });
    expect(retry.status).toBe(200);
    expect(calls).toHaveLength(2);
    const again = await placeOrder(provider, { ...base, request_id: RID });
    expect(again.data.redirectUrl).toBe(retry.data.redirectUrl);
    expect(calls).toHaveLength(2);
  });
});
