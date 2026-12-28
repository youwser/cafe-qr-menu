/**
 * Security hardening (Dec 24), server side:
 *   SR-01  one payment per order: the payment creation is claimed atomically, repeats of a
 *          request id count toward the per-IP limit, and no payment is created for an order
 *          that can no longer be paid.
 *   RT-02  Cloudflare Turnstile on create-order, behind TURNSTILE_SECRET.
 *   PRIV   payment_events keep only what accounting needs: no payer name/email/phone.
 * Through the SQL RPCs and the REAL create-order handler, against Postgres.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { handleCreateOrder } from '../functions/_shared/handlers/create-order.ts';
import { handlePaymentWebhook } from '../functions/_shared/handlers/payment-webhook.ts';
import {
  MOCK_SIGNATURE_HEADER,
  MockProvider,
  signMockPayload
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
const quiet = { error: () => {}, warn: () => {} };
const store = createRpcStore(pgRpcClient());
const mock = new MockProvider({ secret: SECRET, siteUrl: SITE });
const config = {
  siteUrl: SITE,
  allowedOrigins: [SITE],
  rateLimitSalt: 'salt-salt-salt-salt',
  webhookUrl: 'https://db.example.test/functions/v1/payment-webhook'
};
const RID = '7c1d2e3f-4a5b-4c6d-8e7f-90a1b2c3d4e5';

type Body = Record<string, unknown>;
const base: Body = {
  lines: [{ item_id: 'croissant', qty: 1 }],
  pickup_name: 'Hardening',
  note: null,
  method: 'tng'
};

/** A gateway that counts createPayment calls and can be slowed down or made to fail. */
function countingGateway(opts: { delayMs?: number; failFirst?: number } = {}) {
  const calls: CreatePaymentInput[] = [];
  const provider: PaymentProvider = {
    name: 'mock',
    async createPayment(input) {
      calls.push(input);
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      if (calls.length <= (opts.failFirst ?? 0)) throw new Error('gateway down');
      return mock.createPayment(input);
    },
    verifyWebhook: (r, h) => mock.verifyWebhook(r, h),
    parseEvent: (r) => mock.parseEvent(r)
  };
  return { provider, calls };
}

async function post(body: unknown, provider: PaymentProvider, ip = '203.0.113.80') {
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
  return {
    status: res.status,
    retryAfter: res.headers.get('retry-after'),
    data: (await res.json()) as Record<string, string | number>
  };
}

const count = async (where = 'true') =>
  Number(
    (await asAdmin<{ n: string }>(`select count(*) as n from public.orders where ${where}`))[0]!.n
  );

const rateHits = async () =>
  Number(
    (
      await asAdmin<{ n: string | null }>(
        `select sum(hits) as n from private.rate_limits where bucket like 'create_order:%'`
      )
    )[0]!.n ?? 0
  );

async function codeOf(p: Promise<unknown>) {
  const e = await errorOf(p);
  return e?.hint === 'order_error' ? e.message : (e?.message ?? null);
}

beforeEach(resetDb);

// -------------------------------------------------------------------------------------
describe('SR-01 one gateway payment per order', () => {
  it('20 concurrent copies of one checkout: one order, ONE createPayment, one gateway payment', async () => {
    const gw = countingGateway({ delayMs: 150 });
    const body = { ...base, request_id: RID };
    const replies = await Promise.all(Array.from({ length: 20 }, () => post(body, gw.provider)));

    expect(gw.calls).toHaveLength(1);
    expect(await count()).toBe(1);
    expect(await count('gateway_ref is not null')).toBe(1);
    // everyone either got the payment page or was told to retry in a moment
    for (const r of replies) {
      if (r.status === 200) continue;
      expect(r.status).toBe(409);
      expect(r.data.error).toBe('payment_pending');
      expect(Number(r.retryAfter)).toBeGreaterThan(0);
    }
    const ok = replies.filter((r) => r.status === 200);
    expect(ok.length).toBeGreaterThanOrEqual(1);
    expect(new Set(ok.map((r) => r.data.redirectUrl)).size).toBe(1);

    // a retry afterwards gets the same payment page without calling the gateway again
    const again = await post(body, gw.provider);
    expect(again.status).toBe(200);
    expect(again.data.redirectUrl).toBe(ok[0]!.data.redirectUrl);
    expect(gw.calls).toHaveLength(1);
  });

  it('20 concurrent retries of an order whose first payment failed: ONE new createPayment', async () => {
    const gw = countingGateway({ failFirst: 1, delayMs: 100 });
    const body = { ...base, request_id: RID };
    expect((await post(body, gw.provider)).status).toBe(502);
    expect(gw.calls).toHaveLength(1);

    const replies = await Promise.all(Array.from({ length: 20 }, () => post(body, gw.provider)));
    expect(gw.calls).toHaveLength(2);
    expect(await count('gateway_ref is not null')).toBe(1);
    expect(replies.every((r) => r.status === 200 || r.data.error === 'payment_pending')).toBe(true);
  });

  it('repeats of a request id are limited per checkout (30 per 10 min), apart from new orders', async () => {
    const gw = countingGateway();
    const body = { ...base, request_id: RID };
    expect((await post(body, gw.provider)).status).toBe(200);
    for (let i = 0; i < 30; i++) expect((await post(body, gw.provider)).status).toBe(200);
    expect(await rateHits()).toBe(1); // the new-order budget: one order, not 31 tries
    const over = await post(body, gw.provider);
    expect(over.status).toBe(429);
    expect(over.data.error).toBe('rate_limited');
    // changing address does not help: the limit belongs to the checkout
    expect((await post(body, gw.provider, '198.51.100.20')).status).toBe(429);
    expect(gw.calls).toHaveLength(1);
    // a neighbour on the same address orders normally
    const neighbour = { ...body, request_id: '11111111-2222-4333-8444-555555555555' };
    expect((await post(neighbour, gw.provider)).status).toBe(200);
  });

  it('no payment is created for an order that expired before the retry', async () => {
    const gw = countingGateway({ failFirst: 1 });
    const body = { ...base, request_id: RID };
    expect((await post(body, gw.provider)).status).toBe(502);
    await asAdmin(`update public.orders set expires_at = now() - interval '1 second'`);
    const r = await post(body, gw.provider);
    expect(r.status).toBe(409);
    expect(r.data.error).toBe('order_expired');
    expect(gw.calls).toHaveLength(1);
    // also once the expiry job has run
    await asAdmin(`update public.orders set status = 'expired'`);
    expect((await post(body, gw.provider)).data.error).toBe('order_expired');
    expect(gw.calls).toHaveLength(1);
  });

  it('no payment is created for a cancelled order', async () => {
    const gw = countingGateway({ failFirst: 1 });
    const body = { ...base, request_id: RID };
    expect((await post(body, gw.provider)).status).toBe(502);
    // (a cancelled order always has paid_at: the schema only cancels accepted orders)
    await asAdmin(
      `update public.orders set status = 'cancelled', paid_at = now(), order_no = 'A900', business_date = current_date`
    );
    const r = await post(body, gw.provider);
    expect(r.data.error).toBe('order_expired');
    expect(gw.calls).toHaveLength(1);
  });

  it('a stale claim (caller died mid-gateway call, > 30 s) can be taken over', async () => {
    const gw = countingGateway();
    const body = { ...base, request_id: RID };
    // first caller claimed and then vanished: order row without payment, claim 31 s old
    await rpc(SERVICE, 'create_online_order', {
      p_lines: base.lines,
      p_pickup_name: base.pickup_name,
      p_note: null,
      p_method: 'tng',
      p_gateway: 'mock',
      p_rate_key: null,
      p_request_id: RID
    });
    const waiting = await post(body, gw.provider);
    expect(waiting.status).toBe(409);
    expect(waiting.data).toMatchObject({ error: 'payment_pending', retryAfterS: 2 });
    expect(waiting.retryAfter).toBe('2');
    expect(gw.calls).toHaveLength(0);
    await asAdmin(`update public.orders set payment_started_at = now() - interval '31 seconds'`);
    const r = await post(body, gw.provider);
    expect(r.status).toBe(200);
    expect(gw.calls).toHaveLength(1);
  });

  it('SQL: a fresh order is claimed by its creator; a repeat is told to wait', async () => {
    const args = {
      p_lines: base.lines,
      p_pickup_name: base.pickup_name,
      p_note: null,
      p_method: 'tng',
      p_gateway: 'mock',
      p_rate_key: null,
      p_request_id: RID
    };
    const a = await rpc<{ payment: string; payment_claim: string | null }>(
      SERVICE,
      'create_online_order',
      args
    );
    expect(a.payment).toBe('create');
    expect(a.payment_claim).toBeTruthy();
    const b = await rpc<{ payment: string; payment_claim: string | null }>(
      SERVICE,
      'create_online_order',
      args
    );
    expect(b.payment).toBe('pending');
    expect(b.payment_claim).toBeNull();
  });

  it('release_payment_claim: only the matching claim is released; service role only', async () => {
    const a = await rpc<{ order_id: string; payment_claim: string }>(
      SERVICE,
      'create_online_order',
      {
        p_lines: base.lines,
        p_pickup_name: base.pickup_name,
        p_note: null,
        p_method: 'tng',
        p_gateway: 'mock',
        p_rate_key: null,
        p_request_id: RID
      }
    );
    const args = { p_order_id: a.order_id, p_claim: a.payment_claim };
    for (const who of [ANON, STRANGER, OWNER]) {
      expect(await codeOf(rpc(who, 'release_payment_claim', args))).toMatch(/permission denied/);
    }
    expect(
      await rpc(SERVICE, 'release_payment_claim', {
        p_order_id: a.order_id,
        p_claim: '2020-01-01T00:00:00Z'
      })
    ).toBe(false);
    expect(await count('payment_started_at is not null')).toBe(1);
    expect(await rpc(SERVICE, 'release_payment_claim', args)).toBe(true);
    expect(await count('payment_started_at is null')).toBe(1);
  });
});

// -------------------------------------------------------------------------------------
describe('RT-02 Turnstile on create-order (behind TURNSTILE_SECRET)', () => {
  const TS_SECRET = 'ts-secret-for-tests-0123456789';

  function siteverify(reply: (token: string) => unknown | Promise<never>) {
    const seen: string[] = [];
    const fetchFn = async (_url: string, init?: RequestInit) => {
      const token = new URLSearchParams(String(init?.body)).get('response') ?? '';
      seen.push(token);
      return new Response(JSON.stringify(await reply(token)), { status: 200 });
    };
    return { fetchFn, seen };
  }

  async function postTs(
    body: Body,
    fetchFn: (u: string, i?: RequestInit) => Promise<Response>,
    secret: string | null = TS_SECRET
  ) {
    const req = new Request('https://fn.test/create-order', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: SITE,
        'cf-connecting-ip': '192.0.2.5'
      },
      body: JSON.stringify(body)
    });
    const res = await handleCreateOrder(req, {
      store,
      provider: mock,
      config: { ...config, turnstileSecret: secret ?? undefined },
      fetch: fetchFn,
      log: quiet
    });
    return { status: res.status, data: (await res.json()) as Record<string, string | number> };
  }

  const valid = siteverify((t) => ({ success: t === 'good-token', action: 'checkout' }));

  it('on: a valid token places the order', async () => {
    const r = await postTs({ ...base, turnstile_token: 'good-token' }, valid.fetchFn);
    expect(r.status).toBe(200);
    expect(await count()).toBe(1);
  });

  it('on: a missing token is refused (fail closed), counted, and nothing is stored', async () => {
    const f = siteverify(() => ({ success: true }));
    const r = await postTs({ ...base }, f.fetchFn);
    expect(r.status).toBe(403);
    expect(r.data.error).toBe('captcha_failed');
    expect(f.seen).toHaveLength(0);
    expect(await count()).toBe(0);
    expect(await rateHits()).toBe(0); // not from the budget for real orders
    expect(await asAdmin(`select hits from private.rate_limits`)).toEqual([{ hits: 1 }]);
  });

  it('on: an invalid or reused token is refused', async () => {
    const r = await postTs({ ...base, turnstile_token: 'forged' }, valid.fetchFn);
    expect(r.status).toBe(403);
    expect(r.data.error).toBe('captcha_failed');
    expect(await count()).toBe(0);
  });

  it('on: Cloudflare unreachable → 503 captcha_unavailable, no order', async () => {
    const down = () => Promise.reject(new Error('down'));
    const r = await postTs({ ...base, turnstile_token: 'good-token' }, down);
    expect(r.status).toBe(503);
    expect(r.data.error).toBe('captcha_unavailable');
    expect(await count()).toBe(0);
  });

  it('on: the token is checked before any database work (a flood costs no orders)', async () => {
    await asAdmin(`update public.settings set online_paused = true`);
    const r = await postTs({ ...base, turnstile_token: 'forged' }, valid.fetchFn);
    expect(r.data.error).toBe('captcha_failed');
  });

  it('off (no secret): no token needed and Cloudflare is never called', async () => {
    const f = siteverify(() => ({ success: false }));
    const r = await postTs({ ...base }, f.fetchFn, null);
    expect(r.status).toBe(200);
    expect(f.seen).toHaveLength(0);
  });

  it('a token field that is not a short string is a bad request', async () => {
    const r = await postTs({ ...base, turnstile_token: 42 }, valid.fetchFn, null);
    expect(r.status).toBe(400);
    expect(r.data.error).toBe('invalid_cart');
  });
});

// -------------------------------------------------------------------------------------
describe('PRIV payment_events store no payer details', () => {
  const PII = ['Tan Ah Kow', 'payer@example.test', '+60123456789', '6012 345 6789', '4111'];

  /** A gateway-shaped webhook that carries payer details in several places. */
  function piiEvent(ref: string, amount: number) {
    return {
      id: 'evt_pii_1',
      type: 'payment.paid',
      created: Math.floor(Date.now() / 1000),
      customer_name: 'Tan Ah Kow',
      email: 'payer@example.test',
      data: {
        ref,
        amount_sen: amount,
        currency: 'MYR',
        status: 'paid',
        payer_email: 'payer@example.test',
        phone: '+60123456789',
        client: { full_name: 'Tan Ah Kow', email: 'payer@example.test', phone: '6012 345 6789' },
        card: { last4: '4111', brand: 'visa' },
        bank_account_name: 'Tan Ah Kow'
      }
    };
  }

  async function storedEvents() {
    return asAdmin<Record<string, unknown>>(`select * from public.payment_events`);
  }

  it('webhook through the real handler: only the allowlisted fields are persisted', async () => {
    const gw = countingGateway();
    const placed = await post(base, gw.provider);
    expect(placed.status).toBe(200);
    const [o] = await asAdmin<{ gateway_ref: string; total_sen: number }>(
      `select gateway_ref, total_sen from public.orders`
    );
    const raw = JSON.stringify(piiEvent(o!.gateway_ref, o!.total_sen));
    const req = new Request('https://fn.test/payment-webhook', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [MOCK_SIGNATURE_HEADER]: await signMockPayload(SECRET, raw, Math.floor(Date.now() / 1000))
      },
      body: raw
    });
    const res = await handlePaymentWebhook(req, { store, provider: mock, log: quiet });
    expect(res.status).toBe(200);

    const [ev] = await storedEvents();
    expect(ev).toMatchObject({
      provider: 'mock',
      event_id: 'evt_pii_1',
      event_type: 'payment.paid',
      gateway_ref: o!.gateway_ref,
      amount_sen: o!.total_sen,
      currency: 'MYR',
      gateway_status: 'paid',
      outcome: 'applied'
    });
    const everything = JSON.stringify(ev);
    for (const v of PII) expect(everything, v).not.toContain(v);
    expect(ev!.raw).toEqual({
      id: 'evt_pii_1',
      type: 'payment.paid',
      created: expect.any(Number),
      data: { ref: o!.gateway_ref, amount_sen: o!.total_sen, currency: 'MYR', status: 'paid' }
    });
  });

  it('SQL: apply_payment_event redacts a raw payload by itself (defence in depth)', async () => {
    await rpc(SERVICE, 'apply_payment_event', {
      p_provider: 'mock',
      p_event_id: 'evt_direct',
      p_event_type: 'payment.other',
      p_gateway_ref: 'mock_unknown',
      p_amount_sen: 100,
      p_currency: 'MYR',
      p_raw: piiEvent('mock_unknown', 100)
    });
    const [ev] = await storedEvents();
    for (const v of PII) expect(JSON.stringify(ev), v).not.toContain(v);
    expect((ev!.raw as { data: Record<string, unknown> }).data).toEqual({
      ref: 'mock_unknown',
      amount_sen: 100,
      currency: 'MYR',
      status: 'paid'
    });
  });

  it('SQL: the redactor keeps allowlisted scalars only, at most two levels deep', async () => {
    const [r] = await asAdmin<{ r: unknown }>(
      `select private.redact_payment_payload($1::jsonb) as r`,
      [
        JSON.stringify({
          id: 'x',
          status: 'paid',
          name: 'n',
          data: { id: 'y', data: { id: 'too deep' }, amount: 5, list: [1, 2], payer: { id: 'p' } },
          amount: { nested: true }
        })
      ]
    );
    expect(r!.r).toEqual({ id: 'x', status: 'paid', data: { id: 'y', amount: 5 } });
  });

  it('payment_events is still unreadable by anon, other users and the owner', async () => {
    for (const who of [ANON, STRANGER, OWNER]) {
      expect(
        await codeOf(
          (async () => {
            const { asRole } = await import('./helpers/db.ts');
            return asRole(who, (c) => c.query('select gateway_status from public.payment_events'));
          })()
        )
      ).toMatch(/permission denied/);
    }
  });
});

// -------------------------------------------------------------------------------------
describe('RETENTION orders lose pickup name and notes after N days (default 90)', () => {
  /** A cash order (paid, numbered) moved to `status`, created `ageDays` ago. */
  async function oldOrder(name: string, status: string, ageDays: number) {
    const r = await rpc<{ order_id: string }>(OWNER, 'create_cash_order', {
      p_lines: [{ item_id: 'croissant', qty: 2, note: `for ${name}` }],
      p_pickup_name: name,
      p_note: `${name} at table 3`
    });
    await asAdmin(
      `update public.orders
          set status = $2::public.order_status,
              created_at = now() - make_interval(days => $3),
              status_updated_at = now() - make_interval(days => $3),
              cancelled_at = case when $2 = 'cancelled' then now() end
        where id = $1`,
      [r.order_id, status, ageDays]
    );
    return r.order_id;
  }
  /** An unpaid online order that expired `ageDays` ago. */
  async function oldExpired(name: string, ageDays: number) {
    const r = await rpc<{ order_id: string }>(SERVICE, 'create_online_order', {
      p_lines: [{ item_id: 'croissant', qty: 1, note: 'warm it' }],
      p_pickup_name: name,
      p_note: 'online note',
      p_method: 'tng',
      p_gateway: 'mock',
      p_rate_key: null
    });
    await asAdmin(
      `update public.orders set status = 'expired', created_at = now() - make_interval(days => $2),
              expires_at = now() - make_interval(days => $2) where id = $1`,
      [r.order_id, ageDays]
    );
    return r.order_id;
  }
  const row = async (id: string) =>
    (
      await asAdmin<Record<string, unknown>>(
        `select o.pickup_name, o.note, o.status, o.total_sen, o.paid_at, o.created_at, o.order_no,
                (select array_agg(i.note) from public.order_items i where i.order_id = o.id) as item_notes,
                (select sum(i.line_total_sen) from public.order_items i where i.order_id = o.id) as lines_sen
           from public.orders o where o.id = $1`,
        [id]
      )
    )[0]!;
  const run = async () =>
    Number((await asAdmin<{ n: number }>(`select private.anonymise_finished_orders() as n`))[0]!.n);

  it('the period is a public setting, 90 days by default, sane bounds, not writable by API roles', async () => {
    const { asRole } = await import('./helpers/db.ts');
    const read = await asRole(ANON, (c) =>
      c.query(`select personal_data_retention_days as d from public.settings`)
    );
    expect(read.rows[0].d).toBe(90);
    for (const bad of [0, 6, 4000]) {
      expect(
        await codeOf(asAdmin(`update public.settings set personal_data_retention_days = $1`, [bad]))
      ).toMatch(/check constraint/);
    }
    for (const who of [ANON, STRANGER, OWNER]) {
      expect(
        await codeOf(
          asRole(who, (c) => c.query(`update public.settings set personal_data_retention_days = 7`))
        )
      ).toMatch(/permission denied/);
    }
  });

  it('every order older than 90 days is anonymised, also one never closed (M3); amounts, status, times kept', async () => {
    const collected = await oldOrder('Collected Old', 'collected', 91);
    const cancelled = await oldOrder('Cancelled Old', 'cancelled', 120);
    const expired = await oldExpired('Expired Old', 95);
    const recent = await oldOrder('Collected Recent', 'collected', 89);
    const open = await oldOrder('Still Preparing', 'preparing', 200);
    const before = await row(collected);

    expect(await run()).toBe(4);

    for (const id of [collected, cancelled, expired, open]) {
      const r = await row(id);
      expect(r.pickup_name, id).toBeNull();
      expect(r.note, id).toBeNull();
      expect(r.item_notes, id).toEqual([null]);
    }
    const after = await row(collected);
    expect(after).toMatchObject({
      status: 'collected',
      total_sen: before.total_sen,
      order_no: before.order_no,
      lines_sen: before.lines_sen
    });
    expect(after.paid_at).toEqual(before.paid_at);
    expect(after.created_at).toEqual(before.created_at);
    expect((await row(open)).status).toBe('preparing');
    // newer orders keep their name
    expect((await row(recent)).pickup_name).toBe('Collected Recent');
    // a second run has nothing left to do
    expect(await run()).toBe(0);
  });

  it('the period follows the setting', async () => {
    const id = await oldOrder('Thirty One', 'collected', 31);
    expect(await run()).toBe(0);
    await asAdmin(`update public.settings set personal_data_retention_days = 30`);
    expect(await run()).toBe(1);
    expect((await row(id)).pickup_name).toBeNull();
  });

  it('a name can only be missing after retention removed it (schema check)', async () => {
    const id = await oldOrder('Open', 'ready', 1);
    expect(
      await codeOf(asAdmin(`update public.orders set pickup_name = null where id = $1`, [id]))
    ).toMatch(/check constraint/);
  });

  it('API roles cannot run the job; the status link and owner reads still work afterwards', async () => {
    const id = await oldOrder('Gone', 'collected', 100);
    await run();
    for (const who of [ANON, STRANGER, OWNER]) {
      const { asRole } = await import('./helpers/db.ts');
      expect(
        await codeOf(asRole(who, (c) => c.query(`select private.anonymise_finished_orders()`)))
      ).toMatch(/permission denied/);
    }
    const [o] = await asAdmin<{ public_token: string }>(
      `select public_token from public.orders where id = $1`,
      [id]
    );
    const st = await rpc<{ status: string; pickup_name: string }>(ANON, 'get_order_status', {
      p_token: o!.public_token
    });
    expect(st).toMatchObject({ status: 'collected', pickup_name: '' });
    const { asRole } = await import('./helpers/db.ts');
    const owner = await asRole(OWNER, (c) =>
      c.query(`select pickup_name, total_sen from public.orders where id = $1`, [id])
    );
    expect(owner.rows[0]).toMatchObject({ pickup_name: null, total_sen: 1600 });
  });

  it('the migration schedules the job daily with pg_cron (when available)', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const dir = resolve(import.meta.dirname, '../migrations');
    const sql = readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .map((f) => readFileSync(resolve(dir, f), 'utf8'))
      .join('\n');
    expect(sql).toMatch(
      /cron\.schedule\('anonymise-finished-orders', '[^']+', 'select private\.anonymise_finished_orders\(\)'\)/
    );
  });
});
