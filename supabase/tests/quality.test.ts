/**
 * Quality pass (feat/quality-pass), server side:
 *   Q7   business info columns on settings (nullable, public read, validated)
 *   Q9   idempotent checkout: a request id dedupes create-order retries
 *   Q16  SEC-01 order flooding: (a) retention of expired unpaid orders, (b) a global cap
 *        on simultaneous awaiting_payment orders, (c) rejected attempts count toward the
 *        per-IP limit.
 * Through the SQL RPCs and the REAL create-order handler, against Postgres.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { handleCreateOrder } from '../functions/_shared/handlers/create-order.ts';
import { MockProvider } from '../functions/_shared/providers/mock.ts';
import type { PaymentProvider } from '../functions/_shared/providers/types.ts';
import { createRpcStore } from '../functions/_shared/store.ts';
import {
  ANON,
  LATTE_LINE,
  SERVICE,
  asAdmin,
  errorOf,
  pgRpcClient,
  resetDb,
  rpc,
  closeOpenOrders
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

type Body = Record<string, unknown>;
const base: Body = {
  lines: [{ item_id: 'croissant', qty: 1 }],
  pickup_name: 'Quality',
  note: null,
  method: 'tng'
};

async function post(
  body: unknown,
  ip = '203.0.113.50',
  provider: PaymentProvider = mock,
  raw = false
) {
  const req = new Request('https://fn.test/create-order', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: SITE, 'cf-connecting-ip': ip },
    body: raw ? String(body) : JSON.stringify(body)
  });
  const res = await handleCreateOrder(req, { store, provider, config, log: quiet });
  return { status: res.status, data: (await res.json()) as Record<string, string | number> };
}

const count = async (where = 'true') =>
  Number(
    (await asAdmin<{ n: string }>(`select count(*) as n from public.orders where ${where}`))[0]!.n
  );

async function codeOf(p: Promise<unknown>) {
  const e = await errorOf(p);
  return e?.hint === 'order_error' ? e.message : (e?.message ?? null);
}

function create(over: Body = {}) {
  return rpc<{ order_id: string; public_token: string; total_sen: number; expires_at: string }>(
    SERVICE,
    'create_online_order',
    {
      p_lines: [LATTE_LINE],
      p_pickup_name: 'Jason',
      p_note: null,
      p_method: 'duitnow',
      p_gateway: 'mock',
      p_rate_key: null,
      ...over
    }
  );
}

/** Fill the shop with n awaiting_payment orders that have not expired yet. */
async function awaiting(n: number, expiresIn = '10 minutes') {
  await asAdmin(
    `insert into public.orders (payment_method, gateway, total_sen, pickup_name, expires_at)
     select 'tng', 'mock', 800, 'Flood', now() + $1::interval from generate_series(1, $2::int)`,
    [expiresIn, n]
  );
}

beforeEach(resetDb);

// -------------------------------------------------------------------------------------
describe('Q7 business info on settings', () => {
  const COLS = ['halal_status', 'opening_hours', 'location', 'location_url', 'contact_phone'];

  it('the new columns exist, are NULL in the seed and readable by anon', async () => {
    const rows = await rpcSelect();
    expect(Object.keys(rows)).toEqual(expect.arrayContaining(COLS));
    for (const c of COLS) expect(rows[c], c).toBeNull();
  });

  it('values are validated: https map link, phone digits, short text', async () => {
    const bad = [
      `update public.settings set location_url = 'http://maps.example.test/x'`,
      `update public.settings set location_url = 'javascript:alert(1)'`,
      `update public.settings set contact_phone = 'call me'`,
      `update public.settings set halal_status = repeat('x', 121)`,
      `update public.settings set opening_hours = repeat('x', 241)`,
      `update public.settings set location = ''`
    ];
    for (const sql of bad) expect(await errorOf(asAdmin(sql)), sql).not.toBeNull();
    await asAdmin(`update public.settings set
      halal_status = 'No pork, no lard. Not halal-certified.',
      opening_hours = 'Tue–Sun 7:30 am – 2 pm',
      location = 'Jalan Kinari, outside Block C',
      location_url = 'https://maps.example.test/?q=kinari',
      contact_phone = '+60 12-345 6789'`);
    expect(await rpcSelect()).toMatchObject({ contact_phone: '+60 12-345 6789' });
  });

  async function rpcSelect(): Promise<Record<string, unknown>> {
    const { asRole } = await import('./helpers/db.ts');
    return asRole(ANON, async (c) => {
      const r = await c.query(
        `select halal_status, opening_hours, location, location_url, contact_phone from public.settings`
      );
      return r.rows[0] as Record<string, unknown>;
    });
  }
});

// -------------------------------------------------------------------------------------
describe('Q9 idempotent checkout (request id)', () => {
  const RID = '3f2b8c1e-6a4d-4f7e-9b0a-1c2d3e4f5a6b';

  it('SQL: the same request id twice returns the same order, never a second one', async () => {
    const a = await create({ p_request_id: RID });
    const b = await create({ p_request_id: RID });
    expect(b.order_id).toBe(a.order_id);
    expect(b.public_token).toBe(a.public_token);
    expect(await count()).toBe(1);
    await create({ p_request_id: 'a3f2b8c1-6a4d-4f7e-9b0a-1c2d3e4f5a6b' });
    expect(await count()).toBe(2);
  });

  it('SQL: a request id reused for a different checkout is refused', async () => {
    await create({ p_request_id: RID });
    expect(await codeOf(create({ p_request_id: RID, p_pickup_name: 'Someone else' }))).toBe(
      'invalid_cart'
    );
    expect(await count()).toBe(1);
  });

  it('handler: a lost reply + retry returns the same token and payment page, one order', async () => {
    const body = { ...base, request_id: RID };
    const first = await post(body);
    expect(first.status).toBe(200);
    const retry = await post(body, '198.51.100.9'); // the phone switched from Wi-Fi to 4G
    expect(retry.status).toBe(200);
    expect(retry.data.token).toBe(first.data.token);
    expect(retry.data.redirectUrl).toBe(first.data.redirectUrl);
    expect(await count()).toBe(1);
  });

  it('handler: two copies arriving at the same time still make one order', async () => {
    const body = { ...base, request_id: RID };
    const [a, b] = await Promise.all([post(body), post(body)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.data.token).toBe(b.data.token);
    expect(a.data.redirectUrl).toBe(b.data.redirectUrl);
    expect(await count()).toBe(1);
  });

  it('handler: if the gateway failed the first time, the retry creates the payment', async () => {
    let calls = 0;
    const flaky: PaymentProvider = {
      name: 'mock',
      createPayment: (i) =>
        ++calls === 1 ? Promise.reject(new Error('down')) : mock.createPayment(i),
      verifyWebhook: (r, h) => mock.verifyWebhook(r, h),
      parseEvent: (r) => mock.parseEvent(r)
    };
    const body = { ...base, request_id: RID };
    expect((await post(body, undefined, flaky)).status).toBe(502);
    const retry = await post(body, undefined, flaky);
    expect(retry.status).toBe(200);
    expect(String(retry.data.redirectUrl)).toMatch(/\/pay\/mock\/mock_[0-9a-f]{32}/);
    expect(await count()).toBe(1);
    expect(await count('gateway_ref is not null')).toBe(1);
  });

  it('handler: a malformed request id is rejected before anything is stored', async () => {
    for (const request_id of ['nope', 42, '3f2b8c1e6a4d4f7e9b0a1c2d3e4f5a6b', '']) {
      const r = await post({ ...base, request_id });
      expect(r.status, String(request_id)).toBe(400);
      expect(r.data.error).toBe('invalid_cart');
    }
    expect(await count()).toBe(0);
  });
});

// -------------------------------------------------------------------------------------
describe('Q16 SEC-01 order flooding', () => {
  it('(a) expired unpaid orders and their items are deleted after 7 days; others are kept', async () => {
    const old = await create({ p_pickup_name: 'Old' });
    const recent = await create({ p_pickup_name: 'Recent' });
    const open = await create({ p_pickup_name: 'Open' });
    await asAdmin(
      `update public.orders set status = 'expired', expires_at = now() - interval '8 days',
              created_at = now() - interval '8 days' where id = $1`,
      [old.order_id]
    );
    await asAdmin(
      `update public.orders set status = 'expired', expires_at = now() - interval '6 days',
              created_at = now() - interval '6 days' where id = $1`,
      [recent.order_id]
    );
    // a late webhook row for the old order: kept as the audit trail, order link cleared
    await asAdmin(
      `insert into public.payment_events (provider, event_id, event_type, order_id, raw)
       values ('mock', 'evt_old', 'payment.failed', $1, '{}')`,
      [old.order_id]
    );
    const purged = await asAdmin<{ n: number }>(`select private.purge_expired_orders() as n`);
    expect(purged[0]!.n).toBe(1);
    const left = await asAdmin<{ id: string }>(`select id from public.orders order by created_at`);
    expect(left.map((r) => r.id).sort()).toEqual([recent.order_id, open.order_id].sort());
    expect(
      await asAdmin(`select 1 from public.order_items where order_id = $1`, [old.order_id])
    ).toHaveLength(0);
    expect(
      await asAdmin(`select order_id from public.payment_events where event_id = 'evt_old'`)
    ).toEqual([{ order_id: null }]);
  });

  it('(a) the purge is scheduled daily with pg_cron (where pg_cron exists)', () => {
    const dir = resolve(import.meta.dirname, '../migrations');
    const sql = readdirSync(dir)
      .map((f) => readFileSync(resolve(dir, f), 'utf8'))
      .join('\n');
    expect(sql).toMatch(
      /cron\.schedule\(\s*'purge-expired-orders',\s*'[^']+',\s*'select private\.purge_expired_orders\(\)'/
    );
  });

  it('(b) at 200 simultaneous unpaid orders, new online orders get "busy"', async () => {
    await awaiting(199);
    await awaiting(5, '-1 minute'); // already past expiry: do not count
    await create(); // the 200th
    expect(await codeOf(create())).toBe('busy');
    const r = await post(base);
    expect(r.status).toBe(503);
    expect(r.data.error).toBe('busy');
    // one of them is paid / expires -> room again
    await asAdmin(
      `update public.orders set status = 'expired' where id = (
         select id from public.orders where pickup_name = 'Flood' and expires_at > now() limit 1)`
    );
    await expect(create()).resolves.toBeTruthy();
  });

  it('(b) the cap does not stop the owner taking cash orders', async () => {
    await awaiting(200);
    const { OWNER } = await import('./helpers/db.ts');
    await expect(
      rpc(OWNER, 'create_cash_order', { p_lines: [{ item_id: 'kopio', qty: 1 }] })
    ).resolves.toBeTruthy();
  });

  it('(c) invalid requests have their own budget (60 per 10 min) and never use up real orders', async () => {
    const ip = '203.0.113.77';
    for (let i = 0; i < 30; i++) expect((await post('{not json', ip, mock, true)).status).toBe(400);
    for (let i = 0; i < 30; i++) {
      expect((await post({ ...base, pickup_name: '   ' }, ip)).status).toBe(400);
    }
    // over it: further bad requests only get 429 (no free probing) ...
    const bad = await post({ ...base, pickup_name: '' }, ip);
    expect([bad.status, bad.data.error]).toEqual([429, 'rate_limited']);
    // ... while a neighbour behind the same address still orders
    expect((await post(base, ip)).status).toBe(200);
    expect(await count()).toBe(1);
  });

  it('(c) sold out / paused / busy are true answers, not bad requests: never counted', async () => {
    const ip = '203.0.113.79';
    const soldOut = { ...base, lines: [{ item_id: 'almond', qty: 1 }] };
    for (let i = 0; i < 65; i++) {
      const r = await post(soldOut, ip);
      expect([r.status, r.data.error]).toEqual([409, 'item_sold_out']);
    }
    expect(await asAdmin(`select 1 from private.rate_limits`)).toHaveLength(0);
  });

  it('(c) a successful order still counts once (not twice)', async () => {
    const ip = '203.0.113.78';
    for (let i = 0; i < 30; i++) {
      expect((await post(base, ip)).status, `order ${i + 1}`).toBe(200);
      await closeOpenOrders();
    }
    expect((await post(base, ip)).status).toBe(429);
  });

  it('(c) the attempt counter RPC is service-role only', async () => {
    const { STRANGER } = await import('./helpers/db.ts');
    for (const who of [ANON, STRANGER]) {
      const e = await errorOf(rpc(who, 'note_rejected_order_attempt', { p_rate_key: 'x' }));
      expect(e?.code).toBe('42501');
    }
    expect(await rpc(SERVICE, 'note_rejected_order_attempt', { p_rate_key: 'x' })).toBe(true);
  });
});
