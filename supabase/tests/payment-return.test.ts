/**
 * RT-04  The gateway return URL carries an opaque, single-purpose `return_ref`, never the
 *        192-bit status token. Anyone holding a return ref learns only status, order number
 *        (once paid) and total, for 24 h, rate-limited per order.
 * WMF    Webhook-miss fallback: `check-payment` asks the gateway for the payment status and
 *        applies a completed payment through the SAME apply_payment_event path, with the
 *        idempotent event id `status-check:<gateway ref>`. Bounded per order and per IP.
 * Through the REAL handlers (create-order, payment-webhook, check-payment, mock-gateway)
 * and the SQL RPCs, against Postgres. No network: gateway calls are injected fakes.
 */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { handleCheckPayment } from '../functions/_shared/handlers/check-payment.ts';
import { handleCreateOrder } from '../functions/_shared/handlers/create-order.ts';
import { handleMockGateway } from '../functions/_shared/handlers/mock-gateway.ts';
import { handlePaymentWebhook } from '../functions/_shared/handlers/payment-webhook.ts';
import { HitPayProvider } from '../functions/_shared/providers/hitpay.ts';
import {
  TEST_HITPAY_API_KEY,
  TEST_HITPAY_SALT,
  createPaymentResponse,
  paymentRequestEvent,
  signedHitPayHeaders
} from '../functions/_shared/providers/hitpay.fixtures.ts';
import {
  MOCK_SIGNATURE_HEADER,
  MockProvider,
  signMockPayload,
  type MockStatus
} from '../functions/_shared/providers/mock.ts';
import type { CreatePaymentInput, PaymentProvider } from '../functions/_shared/providers/types.ts';
import { createRpcStore } from '../functions/_shared/store.ts';
import {
  ANON,
  OWNER,
  SERVICE,
  STRANGER,
  asAdmin,
  errorOf,
  pgRpcClient,
  resetDb,
  rpc
} from './helpers/db.ts';

const SECRET = 'test-secret-0123456789abcdef0123456789abcdef';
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
const base = {
  lines: [{ item_id: 'croissant', qty: 1 }],
  pickup_name: 'Siti Return',
  note: null,
  method: 'tng'
};

/** The mock gateway, with a switchable "what the gateway says" for status checks. */
function mockGateway() {
  const statuses = new Map<string, MockStatus>();
  const created: CreatePaymentInput[] = [];
  const lookups: string[] = [];
  const inner = new MockProvider({
    secret: SECRET,
    siteUrl: SITE,
    statusLookup: (ref) => {
      lookups.push(ref);
      return Promise.resolve(statuses.get(ref) ?? null);
    }
  });
  const provider: PaymentProvider = {
    name: 'mock',
    createPayment: (input) => {
      created.push(input);
      return inner.createPayment(input);
    },
    verifyWebhook: (r, h) => inner.verifyWebhook(r, h),
    parseEvent: (r) => inner.parseEvent(r),
    getPaymentStatus: (ref) => inner.getPaymentStatus(ref)
  };
  return { provider, statuses, created, lookups };
}

async function createOrder(provider: PaymentProvider, ip = '203.0.113.10') {
  const res = await handleCreateOrder(
    new Request('https://fn.test/create-order', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: SITE, 'cf-connecting-ip': ip },
      body: JSON.stringify({ ...base, request_id: randomUUID() })
    }),
    { store, provider, config, log: quiet }
  );
  expect(res.status).toBe(200);
  const data = (await res.json()) as {
    token: string;
    returnRef: string;
    redirectUrl: string;
    totalSen: number;
  };
  const [row] = await asAdmin<{ id: string; gateway_ref: string; total_sen: number }>(
    'select id, gateway_ref, total_sen from public.orders where public_token = $1',
    [data.token]
  );
  return { ...data, orderId: row!.id, gatewayRef: row!.gateway_ref };
}

async function check(
  provider: PaymentProvider,
  target: Record<string, unknown>,
  ip = '198.51.100.7'
) {
  const res = await handleCheckPayment(
    new Request('https://fn.test/check-payment', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: SITE, 'cf-connecting-ip': ip },
      body: JSON.stringify(target)
    }),
    { store, provider, config, log: quiet }
  );
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

/** Make the order look `secs` old (the status check waits ~20 s after creation). */
const age = (orderId: string, secs: number) =>
  asAdmin(`update public.orders set created_at = now() - make_interval(secs => $2) where id = $1`, [
    orderId,
    secs
  ]);

/** Pretend `secs` have passed since the last status check. */
const rewindCheck = (orderId: string, secs = 16) =>
  asAdmin(
    `update public.orders set status_checked_at = now() - make_interval(secs => $2) where id = $1`,
    [orderId, secs]
  );

const orderRow = async (orderId: string) =>
  (
    await asAdmin<{ status: string; order_no: string | null; paid_at: Date | null }>(
      'select status, order_no, paid_at from public.orders where id = $1',
      [orderId]
    )
  )[0]!;

const events = (orderId: string) =>
  asAdmin<{ event_id: string; outcome: string }>(
    'select event_id, outcome from public.payment_events where order_id = $1 order by id',
    [orderId]
  );

async function mockWebhook(provider: PaymentProvider, ref: string, amountSen: number) {
  const body = JSON.stringify({
    id: `evt_${randomUUID().replace(/-/g, '')}`,
    type: 'payment.paid',
    created: Math.floor(Date.now() / 1000),
    data: { ref, amount_sen: amountSen, currency: 'MYR' }
  });
  const sig = await signMockPayload(SECRET, body, Math.floor(Date.now() / 1000));
  const res = await handlePaymentWebhook(
    new Request(WEBHOOK_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [MOCK_SIGNATURE_HEADER]: sig },
      body
    }),
    { store, provider, log: quiet }
  );
  return (await res.json()) as { outcome?: string };
}

beforeEach(resetDb);

// =====================================================================================
describe('RT-04 the gateway never sees the status token', () => {
  it('mock: returnUrl is SITE/r/<return_ref>; the token is nowhere in the createPayment input', async () => {
    const gw = mockGateway();
    const o = await createOrder(gw.provider);
    expect(o.returnRef).toMatch(/^[0-9a-f]{32}$/);
    expect(o.returnRef).not.toBe(o.token);
    expect(gw.created).toHaveLength(1);
    expect(gw.created[0]!.returnUrl).toBe(`${SITE}/r/${o.returnRef}`);
    expect(JSON.stringify(gw.created[0])).not.toContain(o.token);
    expect(o.redirectUrl).not.toContain(o.token);
    expect(decodeURIComponent(o.redirectUrl)).toContain(`/r/${o.returnRef}`);
  });

  it('HitPay: no part of the outgoing request (url, headers, body) contains the token', async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const hitpay = new HitPayProvider({
      apiKey: TEST_HITPAY_API_KEY,
      webhookSalt: TEST_HITPAY_SALT,
      env: 'sandbox',
      fetch: (url, init) => {
        sent.push({ url, init });
        const amount = new URLSearchParams(String(init.body)).get('amount')!;
        return Promise.resolve(
          new Response(JSON.stringify(createPaymentResponse({ id: randomUUID(), amount })), {
            status: 200
          })
        );
      }
    });
    const o = await createOrder(hitpay);
    expect(sent).toHaveLength(1);
    const { url, init } = sent[0]!;
    const everything = [url, String(init.body), JSON.stringify(init.headers)].join('\n');
    expect(everything).not.toContain(o.token);
    expect(new URLSearchParams(String(init.body)).get('redirect_url')).toBe(
      `${SITE}/r/${o.returnRef}`
    );
  });

  it('a retried checkout returns the same return ref', async () => {
    const gw = mockGateway();
    const body = { ...base, request_id: randomUUID() };
    const post = async () =>
      (await (
        await handleCreateOrder(
          new Request('https://fn.test/create-order', {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: SITE },
            body: JSON.stringify(body)
          }),
          { store, provider: gw.provider, config, log: quiet }
        )
      ).json()) as { token: string; returnRef: string };
    const a = await post();
    const b = await post();
    expect(b).toMatchObject({ token: a.token, returnRef: a.returnRef });
  });

  it('every order gets its own random return ref (column default, unique)', async () => {
    const gw = mockGateway();
    const a = await createOrder(gw.provider);
    const b = await createOrder(gw.provider);
    expect(a.returnRef).not.toBe(b.returnRef);
    const [col] = await asAdmin<{ is_nullable: string }>(
      `select is_nullable from information_schema.columns
        where table_schema = 'public' and table_name = 'orders' and column_name = 'return_ref'`
    );
    expect(col!.is_nullable).toBe('NO');
  });

  it('mock gateway hands back /r/<return_ref>, never the token', async () => {
    const gw = mockGateway();
    const o = await createOrder(gw.provider);
    const res = await handleMockGateway(
      new Request(`https://fn.test/mock-gateway?ref=${o.gatewayRef}`),
      {
        store,
        config: {
          appEnv: 'development',
          allowMockPayments: true,
          mockWebhookSecret: SECRET,
          webhookUrl: WEBHOOK_URL,
          allowedOrigins: [SITE]
        }
      }
    );
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ returnPath: `/r/${o.returnRef}` });
    expect(text).not.toContain(o.token);
  });
});

// =====================================================================================
describe('RT-04 get_order_status_by_return_ref (anon)', () => {
  const byRef = (ref: unknown, who = ANON) =>
    rpc<Record<string, unknown> | null>(who, 'get_order_status_by_return_ref', { p_ref: ref });

  it('anon gets ONLY status, order number (once paid) and total; never the token or the name', async () => {
    const gw = mockGateway();
    const o = await createOrder(gw.provider);
    const before = await byRef(o.returnRef);
    expect(before).toEqual({ status: 'awaiting_payment', order_no: null, total_sen: o.totalSen });

    expect((await mockWebhook(gw.provider, o.gatewayRef, o.totalSen)).outcome).toBe('applied');
    const after = await byRef(o.returnRef);
    expect(after).toEqual({ status: 'received', order_no: 'A001', total_sen: o.totalSen });

    const text = JSON.stringify([before, after]);
    expect(text).not.toContain(o.token);
    expect(text).not.toContain('Siti');
    expect(Object.keys(after!).sort()).toEqual(['order_no', 'status', 'total_sen']);
  });

  it('an unpaid order past its payment window reads as expired', async () => {
    const gw = mockGateway();
    const o = await createOrder(gw.provider);
    await asAdmin(
      `update public.orders set expires_at = now() - interval '1 minute' where id = $1`,
      [o.orderId]
    );
    expect(await byRef(o.returnRef)).toMatchObject({ status: 'expired', order_no: null });
  });

  it('unknown, malformed and expired (> 24 h) refs all get the same generic answer (null)', async () => {
    const gw = mockGateway();
    const o = await createOrder(gw.provider);
    for (const ref of [
      '0'.repeat(32),
      'f'.repeat(32),
      o.token, // the status token is not a return ref
      o.returnRef.toUpperCase(),
      `${o.returnRef} `,
      "' or 1=1 --",
      '',
      null
    ]) {
      expect(await byRef(ref)).toBeNull();
    }
    await age(o.orderId, 24 * 3600 + 5);
    expect(await byRef(o.returnRef)).toBeNull();
  });

  it('is rate-limited per order (a leaked return link cannot be polled forever)', async () => {
    const gw = mockGateway();
    const o = await createOrder(gw.provider);
    const limit = 150;
    for (let i = 0; i < limit; i++) await byRef(o.returnRef);
    const e = await errorOf(byRef(o.returnRef));
    expect(e).toMatchObject({ message: 'rate_limited', hint: 'order_error' });
    // misses write nothing (no bucket per guessed ref)
    const before = await asAdmin<{ n: string }>('select count(*) as n from private.rate_limits');
    for (let i = 0; i < 5; i++) await byRef(randomUUID().replace(/-/g, ''));
    const after = await asAdmin<{ n: string }>('select count(*) as n from private.rate_limits');
    expect(after[0]!.n).toBe(before[0]!.n);
  });

  it('grants: anon + authenticated may execute it; the status-check claim is service role only', async () => {
    const gw = mockGateway();
    const o = await createOrder(gw.provider);
    expect(await byRef(o.returnRef, STRANGER)).toMatchObject({ status: 'awaiting_payment' });
    expect(await byRef(o.returnRef, OWNER)).toMatchObject({ status: 'awaiting_payment' });
    for (const who of [ANON, STRANGER, OWNER]) {
      const e = await errorOf(
        rpc(who, 'claim_payment_status_check', {
          p_token: o.token,
          p_return_ref: null,
          p_rate_key: 'x'
        })
      );
      expect(e?.code).toBe('42501');
    }
    expect(
      await rpc(SERVICE, 'claim_payment_status_check', {
        p_token: o.token,
        p_return_ref: null,
        p_rate_key: null
      })
    ).toMatchObject({ result: 'wait' }); // younger than 20 s
  });
});

// =====================================================================================
describe('webhook-miss fallback (check-payment)', () => {
  it('a missed webhook is recovered by the status check (token or return ref)', async () => {
    const gw = mockGateway();
    const o = await createOrder(gw.provider);
    await age(o.orderId, 30);
    gw.statuses.set(o.gatewayRef, { status: 'paid', amountSen: o.totalSen, currency: 'MYR' });

    const r = await check(gw.provider, { token: o.token });
    expect(r).toEqual({ status: 200, data: { state: 'paid' } });
    expect(await orderRow(o.orderId)).toMatchObject({ status: 'received', order_no: 'A001' });
    expect(await events(o.orderId)).toEqual([
      { event_id: `status-check:${o.gatewayRef}`, outcome: 'applied' }
    ]);

    // the same through a return ref (other browser) on a second order
    const o2 = await createOrder(gw.provider);
    await age(o2.orderId, 30);
    gw.statuses.set(o2.gatewayRef, { status: 'paid', amountSen: o2.totalSen, currency: 'MYR' });
    expect((await check(gw.provider, { return_ref: o2.returnRef })).data).toEqual({
      state: 'paid'
    });
    expect(await orderRow(o2.orderId)).toMatchObject({ status: 'received', order_no: 'A002' });
  });

  it('the late real webhook after a recovery is a no-op (already_paid): one paid transition', async () => {
    const gw = mockGateway();
    const o = await createOrder(gw.provider);
    await age(o.orderId, 30);
    gw.statuses.set(o.gatewayRef, { status: 'paid', amountSen: o.totalSen, currency: 'MYR' });
    await check(gw.provider, { token: o.token });
    expect((await mockWebhook(gw.provider, o.gatewayRef, o.totalSen)).outcome).toBe('already_paid');
    const [n] = await asAdmin<{ n: string }>(
      `select count(*) as n from public.orders where order_no is not null`
    );
    expect(n!.n).toBe('1');
  });

  it('webhook and status check racing: exactly one paid transition, one order number', async () => {
    for (let round = 0; round < 5; round++) {
      await resetDb();
      const gw = mockGateway();
      const o = await createOrder(gw.provider);
      await age(o.orderId, 30);
      gw.statuses.set(o.gatewayRef, { status: 'paid', amountSen: o.totalSen, currency: 'MYR' });
      const [w, c] = await Promise.all([
        mockWebhook(gw.provider, o.gatewayRef, o.totalSen),
        check(gw.provider, { token: o.token })
      ]);
      expect(c.data.state).toBe('paid');
      const ev = await events(o.orderId);
      expect(ev.filter((e) => e.outcome === 'applied')).toHaveLength(1);
      expect([w.outcome, ...ev.map((e) => e.outcome)]).toContain('applied');
      expect(await orderRow(o.orderId)).toMatchObject({ status: 'received', order_no: 'A001' });
      const [cnt] = await asAdmin<{ n: string }>(
        `select last_no::text as n from private.order_counters`
      );
      expect(cnt!.n).toBe('1');
    }
  });

  it('HitPay: GET status completed recovers the order; the token never leaves', async () => {
    const urls: string[] = [];
    let prId = '';
    let amount = '';
    const hitpay = new HitPayProvider({
      apiKey: TEST_HITPAY_API_KEY,
      webhookSalt: TEST_HITPAY_SALT,
      env: 'sandbox',
      fetch: (url, init) => {
        urls.push(`${init.method ?? 'GET'} ${url} ${String(init.body ?? '')}`);
        if (init.method === 'POST') {
          prId = randomUUID();
          amount = new URLSearchParams(String(init.body)).get('amount')!;
          return Promise.resolve(
            new Response(JSON.stringify(createPaymentResponse({ id: prId, amount })))
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify(paymentRequestEvent({ id: prId, amount })))
        );
      }
    });
    const o = await createOrder(hitpay);
    await age(o.orderId, 30);
    expect((await check(hitpay, { token: o.token })).data).toEqual({ state: 'paid' });
    expect(urls[1]).toBe(`GET https://api.sandbox.hit-pay.com/v1/payment-requests/${prId} `);
    expect(urls.join('\n')).not.toContain(o.token);
    expect(await events(o.orderId)).toEqual([
      { event_id: `status-check:${prId}`, outcome: 'applied' }
    ]);
    // HitPay's own webhook arriving later: already paid, nothing changes
    const raw = JSON.stringify(paymentRequestEvent({ id: prId, amount }));
    const res = await handlePaymentWebhook(
      new Request(WEBHOOK_URL, {
        method: 'POST',
        headers: await signedHitPayHeaders(raw),
        body: raw
      }),
      { store, provider: hitpay, log: quiet }
    );
    expect(await res.json()).toMatchObject({ outcome: 'already_paid' });
  });

  it('a wrong amount or currency is rejected (order stays unpaid)', async () => {
    const gw = mockGateway();
    const a = await createOrder(gw.provider);
    const b = await createOrder(gw.provider);
    await age(a.orderId, 30);
    await age(b.orderId, 30);
    gw.statuses.set(a.gatewayRef, { status: 'paid', amountSen: a.totalSen - 1, currency: 'MYR' });
    gw.statuses.set(b.gatewayRef, { status: 'paid', amountSen: b.totalSen, currency: 'SGD' });
    expect((await check(gw.provider, { token: a.token })).data).toEqual({ state: 'pending' });
    expect((await check(gw.provider, { token: b.token })).data).toEqual({ state: 'pending' });
    expect(await orderRow(a.orderId)).toMatchObject({ status: 'awaiting_payment', paid_at: null });
    expect(await orderRow(b.orderId)).toMatchObject({ status: 'awaiting_payment', paid_at: null });
    expect(await events(a.orderId)).toEqual([
      { event_id: `status-check:${a.gatewayRef}`, outcome: 'amount_mismatch' }
    ]);
    expect(await events(b.orderId)).toEqual([
      { event_id: `status-check:${b.gatewayRef}`, outcome: 'currency_mismatch' }
    ]);
  });

  it('a pending, failed or unknown status does nothing (no event, order unchanged)', async () => {
    const gw = mockGateway();
    const o = await createOrder(gw.provider);
    await age(o.orderId, 30);
    for (const s of [
      null,
      { status: 'pending', amountSen: o.totalSen, currency: 'MYR' },
      { status: 'failed', amountSen: o.totalSen, currency: 'MYR' }
    ] as (MockStatus | null)[]) {
      if (s) gw.statuses.set(o.gatewayRef, s);
      else gw.statuses.delete(o.gatewayRef);
      expect((await check(gw.provider, { token: o.token })).data).toEqual({ state: 'pending' });
      await rewindCheck(o.orderId);
    }
    expect(gw.lookups).toHaveLength(3);
    expect(await orderRow(o.orderId)).toMatchObject({ status: 'awaiting_payment', paid_at: null });
    const [n] = await asAdmin<{ n: string }>('select count(*) as n from public.payment_events');
    expect(n!.n).toBe('0');
  });

  it('a gateway error answers 502 and changes nothing', async () => {
    const gw = mockGateway();
    const broken: PaymentProvider = {
      ...gw.provider,
      getPaymentStatus: () => Promise.reject(new Error('gateway down'))
    };
    const o = await createOrder(gw.provider);
    await age(o.orderId, 30);
    const r = await check(broken, { token: o.token });
    expect(r.status).toBe(502);
    expect(r.data).toEqual({ error: 'gateway_unavailable' });
    expect(await orderRow(o.orderId)).toMatchObject({ status: 'awaiting_payment' });
  });

  it('rate limits: not before 20 s, 10 checks 15 s apart, then 45 s apart, at most 30 per order', async () => {
    const gw = mockGateway();
    const o = await createOrder(gw.provider);

    // too early: the webhook normally lands within seconds
    expect((await check(gw.provider, { token: o.token })).data).toMatchObject({ state: 'wait' });
    expect(gw.lookups).toHaveLength(0);

    await age(o.orderId, 30);
    expect((await check(gw.provider, { token: o.token })).data).toEqual({ state: 'pending' });
    const soon = await check(gw.provider, { token: o.token });
    expect(soon.data).toMatchObject({ state: 'wait' });
    expect(Number(soon.data.retryAfterS)).toBeGreaterThan(0);
    expect(Number(soon.data.retryAfterS)).toBeLessThanOrEqual(15);
    expect(gw.lookups).toHaveLength(1);

    for (let i = 2; i <= 30; i++) {
      await rewindCheck(o.orderId);
      if (i > 10) {
        // 16 s is no longer enough: the last 20 checks cover the rest of the 15 minutes
        expect((await check(gw.provider, { token: o.token })).data).toMatchObject({
          state: 'wait'
        });
        await rewindCheck(o.orderId, 46);
      }
      expect((await check(gw.provider, { token: o.token }, `198.51.100.${i}`)).data).toEqual({
        state: 'pending'
      });
    }
    expect(gw.lookups).toHaveLength(30);
    await rewindCheck(o.orderId, 46);
    expect((await check(gw.provider, { token: o.token })).data).toEqual({ state: 'closed' });
    expect(gw.lookups).toHaveLength(30);
  });

  it('calls are limited per ORDER (60 per 10 min): neighbours on one address do not share it', async () => {
    const gw = mockGateway();
    const ip = '192.0.2.99';
    const orders = [];
    for (let i = 0; i < 5; i++) orders.push(await createOrder(gw.provider));
    // five phones behind one address, 40 looks each: 200 calls, all answered
    for (let i = 0; i < 40; i++) {
      for (const o of orders) {
        expect((await check(gw.provider, { token: o.token }, ip)).status).toBe(200);
      }
    }
    // one of them overdoes it: only that order is refused, from any address
    const greedy = orders[0]!;
    for (let i = 0; i < 20; i++) await check(gw.provider, { token: greedy.token }, ip);
    expect(await check(gw.provider, { token: greedy.token }, ip)).toEqual({
      status: 429,
      data: { error: 'rate_limited' }
    });
    expect((await check(gw.provider, { token: greedy.token }, '192.0.2.100')).status).toBe(429);
    expect((await check(gw.provider, { token: orders[1]!.token }, ip)).status).toBe(200);
  });

  it('unknown tokens are limited per address (no free probing) without hurting real orders', async () => {
    const gw = mockGateway();
    const ip = '192.0.2.98';
    const o = await createOrder(gw.provider);
    const guess = () =>
      check(gw.provider, { token: randomUUID().replace(/-/g, '').padEnd(48, '0') }, ip);
    for (let i = 0; i < 60; i++) expect((await guess()).data).toEqual({ state: 'unknown' });
    expect((await guess()).status).toBe(429);
    expect((await check(gw.provider, { token: o.token }, ip)).status).toBe(200);
    // guesses leave one counter, not one row each
    const rows = await asAdmin(
      `select 1 from private.rate_limits where bucket like 'status_miss:%'`
    );
    expect(rows).toHaveLength(1);
  });

  it('unknown / malformed targets get a generic answer, without asking the gateway', async () => {
    const gw = mockGateway();
    const o = await createOrder(gw.provider);
    await age(o.orderId, 30);
    expect((await check(gw.provider, { token: '0'.repeat(48) })).data).toEqual({
      state: 'unknown'
    });
    expect((await check(gw.provider, { return_ref: '0'.repeat(32) })).data).toEqual({
      state: 'unknown'
    });
    for (const bad of [
      {},
      { token: 'x' },
      { return_ref: o.token },
      { token: o.token, return_ref: o.returnRef },
      { token: o.token, extra: 1 },
      []
    ]) {
      expect((await check(gw.provider, bad as Record<string, unknown>)).status).toBe(400);
    }
    // a return ref older than 24 h no longer works
    await age(o.orderId, 24 * 3600 + 5);
    expect((await check(gw.provider, { return_ref: o.returnRef })).data).toEqual({
      state: 'unknown'
    });
    expect(gw.lookups).toHaveLength(0);
  });

  it('a paid, cancelled or cash order is never sent to the gateway', async () => {
    const gw = mockGateway();
    const o = await createOrder(gw.provider);
    await age(o.orderId, 30);
    await mockWebhook(gw.provider, o.gatewayRef, o.totalSen);
    expect((await check(gw.provider, { token: o.token })).data).toEqual({ state: 'paid' });
    await rpc(OWNER, 'cancel_order', { p_order_id: o.orderId });
    expect((await check(gw.provider, { token: o.token })).data).toEqual({ state: 'paid' });
    const cash = await rpc<{ public_token: string }>(OWNER, 'create_cash_order', {
      p_lines: [{ item_id: 'croissant', qty: 1 }],
      p_pickup_name: 'Cash',
      p_note: null,
      p_cash_received: true
    });
    expect((await check(gw.provider, { token: cash.public_token })).data).toEqual({
      state: 'paid'
    });
    expect(gw.lookups).toHaveLength(0);
  });

  it('SR-01 unchanged: a status check never touches the payment-creation claim', async () => {
    const gw = mockGateway();
    const o = await createOrder(gw.provider);
    await age(o.orderId, 30);
    const [before] = await asAdmin<{ payment_started_at: Date }>(
      'select payment_started_at from public.orders where id = $1',
      [o.orderId]
    );
    await check(gw.provider, { token: o.token });
    const [after] = await asAdmin<{ payment_started_at: Date }>(
      'select payment_started_at from public.orders where id = $1',
      [o.orderId]
    );
    expect(after!.payment_started_at).toEqual(before!.payment_started_at);
    expect(gw.created).toHaveLength(1);
  });
});
