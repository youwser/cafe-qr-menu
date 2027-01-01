/**
 * End-to-end payment flow through the REAL Edge Function handler code
 * (create-order -> mock-gateway -> payment-webhook) backed by Postgres via the same
 * RPC store the deployed functions use. Only Deno.serve and supabase-js are swapped out.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { handleCreateOrder } from '../functions/_shared/handlers/create-order.ts';
import { handleMockGateway } from '../functions/_shared/handlers/mock-gateway.ts';
import { handlePaymentWebhook } from '../functions/_shared/handlers/payment-webhook.ts';
import {
  MockProvider,
  MOCK_SIGNATURE_HEADER,
  signMockPayload
} from '../functions/_shared/providers/mock.ts';
import { createRpcStore } from '../functions/_shared/store.ts';
import { ANON, OWNER, asAdmin, pgRpcClient, resetDb, rpc, closeOpenOrders } from './helpers/db.ts';

const SECRET = 'test-secret-0123456789abcdef0123456789abcdef';
const SITE = 'https://order.example.test';
const WEBHOOK_URL = 'https://db.example.test/functions/v1/payment-webhook';
const quietLog = { error: () => {}, warn: () => {} };

const store = createRpcStore(pgRpcClient());
const provider = new MockProvider({ secret: SECRET, siteUrl: SITE });
const config = {
  siteUrl: SITE,
  allowedOrigins: [SITE],
  rateLimitSalt: 'salt-salt-salt-salt',
  webhookUrl: WEBHOOK_URL
};

const webhook = (req: Request) => handlePaymentWebhook(req, { store, provider, log: quietLog });

function createReq(body: unknown, ip = '203.0.113.7') {
  return new Request('https://fn.test/create-order', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: SITE,
      // production: Cloudflare sets cf-connecting-ip (http.ts clientIp)
      'cf-connecting-ip': ip,
      'x-forwarded-for': `${ip}, 10.0.0.1`
    },
    body: JSON.stringify(body)
  });
}

const goodBody = {
  lines: [
    { item_id: 'latte', qty: 2, options: { temp: 'iced' } },
    { item_id: 'kaya', qty: 1 }
  ],
  pickup_name: 'Mei Ling',
  note: 'Less ice',
  method: 'tng'
};

async function placeOrder(body: unknown = goodBody) {
  const res = await handleCreateOrder(createReq(body), { store, provider, config, log: quietLog });
  return { res, data: (await res.json()) as Record<string, string | number> };
}

function refFrom(redirectUrl: string): string {
  return new URL(redirectUrl).pathname.split('/').pop()!;
}

async function signedEvent(event: object, opts: { secret?: string; ts?: number } = {}) {
  const body = JSON.stringify(event);
  const ts = opts.ts ?? Math.floor(Date.now() / 1000);
  const sig = await signMockPayload(opts.secret ?? SECRET, body, ts);
  return new Request(WEBHOOK_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [MOCK_SIGNATURE_HEADER]: sig },
    body
  });
}

function paidEvent(ref: string, amount: number, id = `evt_${ref}`) {
  return {
    id,
    type: 'payment.paid',
    created: 0,
    data: { ref, amount_sen: amount, currency: 'MYR' }
  };
}

const status = (token: string) =>
  rpc<{ status: string; order_no: string | null }>(ANON, 'get_order_status', { p_token: token });
const eventCount = async () =>
  Number((await asAdmin<{ n: string }>(`select count(*) as n from public.payment_events`))[0]!.n);

beforeEach(resetDb);

describe('create-order handler', () => {
  it('creates an order priced by the DB and returns token + mock redirect', async () => {
    const { res, data } = await placeOrder();
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe(SITE);
    expect(data.totalSen).toBe(2 * 1300 + 600);
    expect(String(data.token)).toMatch(/^[0-9a-f]{48}$/);
    expect(String(data.redirectUrl)).toMatch(
      new RegExp(`^${SITE}/pay/mock/mock_[0-9a-f]{32}\\?return=%2Fr%2F${data.returnRef}$`)
    );
    expect(String(data.redirectUrl)).not.toContain(String(data.token)); // RT-04
    const [row] = await asAdmin(`select gateway, gateway_ref, status from public.orders`);
    expect(row).toMatchObject({
      gateway: 'mock',
      gateway_ref: refFrom(String(data.redirectUrl)),
      status: 'awaiting_payment'
    });
  });

  it('rejects client prices, bad input and maps DB errors to 4xx codes', async () => {
    const cases: [unknown, number, string][] = [
      [{ ...goodBody, total_sen: 1 }, 400, 'invalid_cart'],
      [
        { ...goodBody, lines: [{ item_id: 'latte', qty: 1, unit_price_sen: 1 }] },
        400,
        'invalid_line'
      ],
      [{ ...goodBody, method: 'cash' }, 400, 'invalid_method'],
      [{ ...goodBody, pickup_name: '' }, 400, 'invalid_name'],
      [{ ...goodBody, lines: [{ item_id: 'almond', qty: 1 }] }, 409, 'item_sold_out'],
      [{ ...goodBody, lines: [{ item_id: 'latte', qty: 99 }] }, 400, 'invalid_qty']
    ];
    for (const [body, code, error] of cases) {
      const { res, data } = await placeOrder(body);
      expect([res.status, data.error], JSON.stringify(body)).toEqual([code, error]);
    }
    expect(await asAdmin(`select id from public.orders`)).toEqual([]);
  });

  it('returns 409 online_paused when the owner pauses online orders', async () => {
    await rpc(OWNER, 'set_online_paused', { p_paused: true });
    const { res, data } = await placeOrder();
    expect([res.status, data.error]).toEqual([409, 'online_paused']);
  });

  it('rate-limits by hashed client IP (raw IP never stored)', async () => {
    for (let i = 0; i < 30; i++) {
      expect((await placeOrder()).res.status).toBe(200);
      await closeOpenOrders();
    }
    const { res, data } = await placeOrder();
    expect([res.status, data.error]).toEqual([429, 'rate_limited']);
    const buckets = await asAdmin<{ bucket: string }>(`select bucket from private.rate_limits`);
    expect(buckets).toHaveLength(1);
    expect(buckets[0]!.bucket).toMatch(/^create_order:[0-9a-f]{32}$/);
    expect(JSON.stringify(buckets)).not.toContain('203.0.113.7');
  });

  it('rejects oversized and non-JSON bodies', async () => {
    const big = new Request('https://fn.test', { method: 'POST', body: 'x'.repeat(20_000) });
    expect((await handleCreateOrder(big, { store, provider, config, log: quietLog })).status).toBe(
      413
    );
    const bad = new Request('https://fn.test', { method: 'POST', body: '{nope' });
    expect((await handleCreateOrder(bad, { store, provider, config, log: quietLog })).status).toBe(
      400
    );
  });
});

describe('payment-webhook handler', () => {
  it('marks the order received and assigns A001 on a verified paid event', async () => {
    const { data } = await placeOrder();
    const ref = refFrom(String(data.redirectUrl));
    const res = await webhook(await signedEvent(paidEvent(ref, Number(data.totalSen))));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ outcome: 'applied' });
    expect(await status(String(data.token))).toMatchObject({
      status: 'received',
      order_no: 'A001'
    });
  });

  it('is idempotent: replaying the same event never double-processes', async () => {
    const { data } = await placeOrder();
    const ref = refFrom(String(data.redirectUrl));
    const evt = paidEvent(ref, Number(data.totalSen));
    const outcomes = [];
    for (let i = 0; i < 3; i++)
      outcomes.push(
        ((await (await webhook(await signedEvent(evt))).json()) as { outcome: string }).outcome
      );
    expect(outcomes).toEqual(['applied', 'duplicate', 'duplicate']);
    expect(await eventCount()).toBe(1);

    // A different event id for the same payment is recorded but does not re-number.
    const again = await webhook(
      await signedEvent(paidEvent(ref, Number(data.totalSen), 'evt_other'))
    );
    expect(await again.json()).toMatchObject({ outcome: 'already_paid' });
    expect(await status(String(data.token))).toMatchObject({ order_no: 'A001' });
    const [counter] = await asAdmin<{ last_no: number }>(
      `select last_no from private.order_counters`
    );
    expect(counter?.last_no).toBe(1);
  });

  it('handles concurrent duplicate deliveries safely', async () => {
    const { data } = await placeOrder();
    const ref = refFrom(String(data.redirectUrl));
    const evt = paidEvent(ref, Number(data.totalSen));
    const results = await Promise.all(
      Array.from(
        { length: 4 },
        async () =>
          ((await (await webhook(await signedEvent(evt))).json()) as { outcome: string }).outcome
      )
    );
    expect(results.sort()).toEqual(['applied', 'duplicate', 'duplicate', 'duplicate']);
    expect(await eventCount()).toBe(1);
  });

  it('rejects bad signatures, wrong secrets and stale timestamps without recording anything', async () => {
    const { data } = await placeOrder();
    const ref = refFrom(String(data.redirectUrl));
    const evt = paidEvent(ref, Number(data.totalSen));

    expect((await webhook(await signedEvent(evt, { secret: 'x'.repeat(40) }))).status).toBe(401);
    expect(
      (await webhook(await signedEvent(evt, { ts: Math.floor(Date.now() / 1000) - 3600 }))).status
    ).toBe(401);

    const tampered = await signedEvent(evt);
    const body = (await tampered.text()).replace(String(data.totalSen), '1');
    const forged = new Request(WEBHOOK_URL, { method: 'POST', headers: tampered.headers, body });
    expect((await webhook(forged)).status).toBe(401);

    const unsigned = new Request(WEBHOOK_URL, { method: 'POST', body: JSON.stringify(evt) });
    expect((await webhook(unsigned)).status).toBe(401);

    expect(await eventCount()).toBe(0);
    expect(await status(String(data.token))).toMatchObject({
      status: 'awaiting_payment',
      order_no: null
    });
  });

  it('does not mark paid when the amount or currency does not match total_sen', async () => {
    const { data } = await placeOrder();
    const ref = refFrom(String(data.redirectUrl));
    const low = await webhook(
      await signedEvent(paidEvent(ref, Number(data.totalSen) - 1, 'evt_low'))
    );
    expect(await low.json()).toMatchObject({ outcome: 'amount_mismatch' });
    const usd = {
      ...paidEvent(ref, Number(data.totalSen), 'evt_usd'),
      data: { ref, amount_sen: Number(data.totalSen), currency: 'USD' }
    };
    expect(await (await webhook(await signedEvent(usd))).json()).toMatchObject({
      outcome: 'currency_mismatch'
    });
    expect(await status(String(data.token))).toMatchObject({
      status: 'awaiting_payment',
      order_no: null
    });
    expect(await eventCount()).toBe(2);
  });

  it('ignores failed payments and unknown refs', async () => {
    const { data } = await placeOrder();
    const ref = refFrom(String(data.redirectUrl));
    const failed = { ...paidEvent(ref, Number(data.totalSen), 'evt_f'), type: 'payment.failed' };
    expect(await (await webhook(await signedEvent(failed))).json()).toMatchObject({
      outcome: 'ignored'
    });
    const unknown = paidEvent(`mock_${'0'.repeat(32)}`, 100, 'evt_u');
    expect(await (await webhook(await signedEvent(unknown))).json()).toMatchObject({
      outcome: 'unknown_order'
    });
    expect(await status(String(data.token))).toMatchObject({ status: 'awaiting_payment' });
  });

  it('accepts a payment that arrives after expiry (real money) and numbers it then', async () => {
    const first = await placeOrder();
    await asAdmin(`update public.orders set expires_at = now() - interval '1 minute'`);
    await asAdmin(`select private.expire_unpaid_orders()`);
    expect(await status(String(first.data.token))).toMatchObject({ status: 'expired' });

    const ref = refFrom(String(first.data.redirectUrl));
    await webhook(await signedEvent(paidEvent(ref, Number(first.data.totalSen))));
    expect(await status(String(first.data.token))).toMatchObject({
      status: 'received',
      order_no: 'A001'
    });
  });
});

describe('mock-gateway handler', () => {
  const gwConfig = {
    appEnv: 'development' as const,
    allowMockPayments: true,
    mockWebhookSecret: SECRET,
    webhookUrl: WEBHOOK_URL,
    allowedOrigins: [SITE]
  };
  // Deliver straight into the webhook handler instead of over HTTP.
  const deliver = (url: string, init: RequestInit) => webhook(new Request(url, init));

  it('GET shows the amount; POST paid signs + delivers a webhook that marks the order paid', async () => {
    const { data } = await placeOrder();
    const ref = refFrom(String(data.redirectUrl));

    const info = await handleMockGateway(new Request(`https://fn.test/mock-gateway?ref=${ref}`), {
      store,
      config: gwConfig,
      deliver
    });
    expect(await info.json()).toEqual({
      amountSen: data.totalSen,
      status: 'awaiting_payment',
      businessName: 'Kopi Kinari (placeholder)',
      returnPath: `/r/${data.returnRef}`
    });
    expect(String(data.returnRef)).toMatch(/^[0-9a-f]{32}$/);

    const pay = await handleMockGateway(
      new Request('https://fn.test/mock-gateway', {
        method: 'POST',
        body: JSON.stringify({ ref, result: 'paid' })
      }),
      { store, config: gwConfig, deliver }
    );
    expect(await pay.json()).toEqual({
      delivered: true,
      outcome: 'applied',
      returnPath: `/r/${data.returnRef}`
    });
    expect(await status(String(data.token))).toMatchObject({
      status: 'received',
      order_no: 'A001'
    });
  });

  it('is disabled (404) unless ALLOW_MOCK_PAYMENTS is on', async () => {
    const res = await handleMockGateway(new Request('https://fn.test/mock-gateway?ref=x'), {
      store,
      config: { ...gwConfig, allowMockPayments: false },
      deliver
    });
    expect(res.status).toBe(404);
  });

  it('is disabled (404) when APP_ENV=production, even with ALLOW_MOCK_PAYMENTS on', async () => {
    const { data } = await placeOrder();
    const ref = refFrom(String(data.redirectUrl));
    const prod = { ...gwConfig, appEnv: 'production' as const };
    const get = await handleMockGateway(new Request(`https://fn.test/mock-gateway?ref=${ref}`), {
      store,
      config: prod,
      deliver
    });
    expect(get.status).toBe(404);
    const post = await handleMockGateway(
      new Request('https://fn.test/mock-gateway', {
        method: 'POST',
        body: JSON.stringify({ ref, result: 'paid' })
      }),
      { store, config: prod, deliver }
    );
    expect(post.status).toBe(404);
    expect(await status(String(data.token))).toMatchObject({ status: 'awaiting_payment' });
  });

  it('rejects malformed refs', async () => {
    const res = await handleMockGateway(
      new Request("https://fn.test/mock-gateway?ref=mock_' or 1=1"),
      { store, config: gwConfig, deliver }
    );
    expect(res.status).toBe(400);
  });
});
