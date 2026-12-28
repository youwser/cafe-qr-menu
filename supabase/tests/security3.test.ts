/**
 * Security review 3 (docs: review/security-3). Money and evidence rules of the HitPay
 * path, through the REAL handlers and Postgres. No network: HitPay is an injected fake.
 */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { handleCheckPayment } from '../functions/_shared/handlers/check-payment.ts';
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
import { OWNER, asAdmin, pgRpcClient, resetDb, rpc } from './helpers/db.ts';

const SITE = 'https://order.example.test';
const quiet = { error: () => {}, warn: () => {} };
const store = createRpcStore(pgRpcClient());
const config = {
  siteUrl: SITE,
  allowedOrigins: [SITE],
  rateLimitSalt: 'salt-salt-salt-salt',
  webhookUrl: 'https://db.example.test/functions/v1/payment-webhook'
};

type Event = ReturnType<typeof paymentRequestEvent>;

/** HitPay as a map of payment requests: POST creates, GET answers what the test stored. */
function fakeHitPay() {
  const requests = new Map<string, unknown>();
  const provider = new HitPayProvider({
    apiKey: TEST_HITPAY_API_KEY,
    webhookSalt: TEST_HITPAY_SALT,
    env: 'sandbox',
    fetch: async (url, init) => {
      if (init.method === 'GET') {
        const body = requests.get(url.split('/').at(-1)!);
        return new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 404 });
      }
      const amount = new URLSearchParams(String(init.body)).get('amount')!;
      return new Response(JSON.stringify(createPaymentResponse({ id: randomUUID(), amount })));
    }
  });
  return { provider, requests };
}

async function placeOrder(provider: HitPayProvider, item = 'croissant') {
  const res = await handleCreateOrder(
    new Request('https://fn.test/create-order', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.20' },
      body: JSON.stringify({
        lines: [{ item_id: item, qty: 1 }],
        pickup_name: 'Sec Three',
        method: 'tng',
        request_id: randomUUID()
      })
    }),
    { store, provider, config, log: quiet }
  );
  expect(res.status).toBe(200);
  const { token } = (await res.json()) as { token: string };
  const [o] = await asAdmin<{ id: string; gateway_ref: string; total_sen: number }>(
    `update public.orders set created_at = now() - interval '60 seconds'
      where public_token = $1 returning id, gateway_ref, total_sen`,
    [token]
  );
  const amount = `${Math.trunc(o!.total_sen / 100)}.${String(o!.total_sen % 100).padStart(2, '0')}`;
  return { token, id: o!.id, ref: o!.gateway_ref, amount };
}

async function check(provider: HitPayProvider, token: string) {
  const res = await handleCheckPayment(
    new Request('https://fn.test/check-payment', {
      method: 'POST',
      headers: { 'cf-connecting-ip': '198.51.100.8' },
      body: JSON.stringify({ token })
    }),
    { store, provider, config, log: quiet }
  );
  return (await res.json()) as Record<string, unknown>;
}

async function deliver(provider: HitPayProvider, body: unknown, type = 'completed') {
  const raw = JSON.stringify(body);
  const res = await handlePaymentWebhook(
    new Request('https://fn.test/payment-webhook', {
      method: 'POST',
      headers: await signedHitPayHeaders(raw, { type }),
      body: raw
    }),
    { store, provider, log: quiet }
  );
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

const statusOf = async (id: string) =>
  (
    await asAdmin<{ status: string; order_no: string | null }>(
      'select status, order_no from public.orders where id = $1',
      [id]
    )
  )[0];

const refunded = (e: Event, amount: string): Event => {
  e.payments[0]!.refunded_amount = amount;
  return e;
};

beforeEach(resetDb);

describe('S3-01 a refunded payment never marks an order paid', () => {
  for (const kind of ['full', 'partial'] as const) {
    it(`status check: completed + ${kind} refund stays unpaid`, async () => {
      const { provider, requests } = fakeHitPay();
      const o = await placeOrder(provider);
      const body = paymentRequestEvent({ id: o.ref, amount: o.amount });
      requests.set(o.ref, refunded(body, kind === 'full' ? o.amount : '0.50'));
      expect((await check(provider, o.token)).state).toBe('pending');
      expect((await statusOf(o.id))!.status).toBe('awaiting_payment');
    });
  }

  it('webhook: a completed delivery that arrives after the refund stays unpaid', async () => {
    const { provider } = fakeHitPay();
    const o = await placeOrder(provider);
    const body = refunded(paymentRequestEvent({ id: o.ref, amount: o.amount }), o.amount);
    expect((await deliver(provider, body)).data.outcome).toBe('ignored');
    expect((await statusOf(o.id))!.status).toBe('awaiting_payment');
  });
});

describe('S3-02 the webhook needs a succeeded payment, like the status check', () => {
  for (const paymentStatus of ['pending', 'failed', 'refunded']) {
    it(`completed request whose only payment is ${paymentStatus}: refused`, async () => {
      const { provider } = fakeHitPay();
      const o = await placeOrder(provider);
      const body = paymentRequestEvent({ id: o.ref, amount: o.amount, paymentStatus });
      expect((await deliver(provider, body)).status).toBe(400);
      expect((await statusOf(o.id))!.status).toBe('awaiting_payment');
    });
  }
});

describe('S3-03 an ignored delivery never uses up the id of the paying one', () => {
  it('completed body under another event header first, then the real completed event', async () => {
    const { provider } = fakeHitPay();
    const o = await placeOrder(provider);
    const body = paymentRequestEvent({ id: o.ref, amount: o.amount });
    expect((await deliver(provider, body, 'updated')).data.outcome).toBe('ignored');
    expect((await deliver(provider, body)).data.outcome).toBe('applied');
    expect((await deliver(provider, body)).data.outcome).toBe('duplicate');
  });
});

describe('S3-04 retention keeps an expired order that money arrived for', () => {
  it('a mismatched paid event keeps the order past 7 days; plain unpaid orders still go', async () => {
    const { provider } = fakeHitPay();
    const disputed = await placeOrder(provider);
    const plain = await placeOrder(provider);
    const body = paymentRequestEvent({ id: disputed.ref, amount: '0.01' });
    expect((await deliver(provider, body)).data.outcome).toBe('amount_mismatch');
    const failed = paymentRequestEvent({ id: plain.ref, amount: plain.amount, status: 'failed' });
    expect((await deliver(provider, failed, 'failed')).data.outcome).toBe('ignored');
    await asAdmin(
      `update public.orders set status = 'expired', expires_at = now() - interval '8 days'`
    );
    await asAdmin('select private.purge_expired_orders()');
    expect(await statusOf(disputed.id)).toBeDefined();
    expect(await statusOf(plain.id)).toBeUndefined();
  });
});

describe('S3-09 the loser of a status-check claim gets the real state', () => {
  it('asked again within 15 s: wait says how long is really left', async () => {
    const { provider } = fakeHitPay();
    const o = await placeOrder(provider);
    expect((await check(provider, o.token)).state).toBe('pending');
    const again = await check(provider, o.token);
    expect(again.state).toBe('wait');
    expect(again.retryAfterS).toBeGreaterThan(5);
  });
});

describe('held up (regression)', () => {
  it('a genuine cheap payment cannot pay a dearer order, whatever reference_number says', async () => {
    const { provider } = fakeHitPay();
    const cheap = await placeOrder(provider);
    const dear = await placeOrder(provider, 'latte');
    expect(cheap.amount).not.toBe(dear.amount);
    const body = paymentRequestEvent({
      id: cheap.ref,
      amount: cheap.amount,
      referenceNumber: dear.id
    });
    expect((await deliver(provider, body)).data.outcome).toBe('applied');
    expect((await statusOf(dear.id))!.status).toBe('awaiting_payment');
    const swapped = paymentRequestEvent({
      id: dear.ref,
      amount: cheap.amount,
      paymentId: randomUUID()
    });
    expect((await deliver(provider, swapped)).data.outcome).toBe('amount_mismatch');
  });

  it('a second payment on one request, and a webhook after cancel, never change the order', async () => {
    const { provider, requests } = fakeHitPay();
    const o = await placeOrder(provider);
    const first = paymentRequestEvent({ id: o.ref, amount: o.amount });
    requests.set(o.ref, first);
    expect((await check(provider, o.token)).state).toBe('paid');
    const before = await statusOf(o.id);
    const second = paymentRequestEvent({ id: o.ref, amount: o.amount, paymentId: randomUUID() });
    expect((await deliver(provider, second)).data.outcome).toBe('paid_twice');
    expect(await statusOf(o.id)).toEqual(before);
    await rpc(OWNER, 'cancel_order', { p_order_id: o.id });
    expect((await deliver(provider, first)).data.outcome).toBe('already_paid');
    expect((await check(provider, o.token)).state).toBe('paid');
    expect(await statusOf(o.id)).toEqual({ status: 'cancelled', order_no: before!.order_no });
  });

  it('stale takeover: the loser of two created payments is never shown, and paying it is unknown_order', async () => {
    const made: { id: string; url: string }[] = [];
    let slow: (() => void) | undefined;
    const provider = new HitPayProvider({
      apiKey: TEST_HITPAY_API_KEY,
      webhookSalt: TEST_HITPAY_SALT,
      env: 'sandbox',
      fetch: async (_url, init) => {
        const amount = new URLSearchParams(String(init.body)).get('amount')!;
        const r = createPaymentResponse({ id: randomUUID(), amount });
        made.push(r);
        if (made.length === 1) await new Promise<void>((done) => (slow = done));
        return new Response(JSON.stringify(r));
      }
    });
    const body = JSON.stringify({
      lines: [{ item_id: 'croissant', qty: 1 }],
      pickup_name: 'Sec Three',
      method: 'tng',
      request_id: randomUUID()
    });
    const post = async () => {
      const res = await handleCreateOrder(
        new Request('https://fn.test/create-order', { method: 'POST', body }),
        { store, provider, config, log: quiet }
      );
      return (await res.json()) as { redirectUrl: string };
    };
    const first = post();
    while (!slow) await new Promise((r) => setTimeout(r, 10));
    await asAdmin(`update public.orders set payment_started_at = now() - interval '31 seconds'`);
    const second = await post();
    slow();
    expect((await first).redirectUrl).toBe(second.redirectUrl);
    expect(second.redirectUrl).toBe(made[1]!.url);
    const orphan = paymentRequestEvent({ id: made[0]!.id, amount: '8.00' });
    expect((await deliver(provider, orphan)).data.outcome).toBe('unknown_order');
    const paid = paymentRequestEvent({ id: made[1]!.id, amount: '8.00', paymentId: randomUUID() });
    expect((await deliver(provider, paid)).data.outcome).toBe('applied');
  });
});
