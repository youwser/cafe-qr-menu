/**
 * Server side of the customer test plan (C3, C11, C13, E6, E10–E16), through the REAL
 * create-order handler (_shared/handlers/create-order.ts) and the SQL RPCs, against
 * Postgres. The phone side of the same cases is in web/tests/flows/.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { handleCreateOrder } from '../functions/_shared/handlers/create-order.ts';
import { handlePaymentWebhook } from '../functions/_shared/handlers/payment-webhook.ts';
import { MockProvider } from '../functions/_shared/providers/mock.ts';
import { createRpcStore } from '../functions/_shared/store.ts';
import { ORDER_ERROR_CODES } from '../functions/_shared/validation.ts';
import {
  ANON,
  OWNER,
  SERVICE,
  STRANGER,
  asAdmin,
  asRole,
  errorOf,
  closeOpenOrders,
  pgRpcClient,
  resetDb,
  rpc
} from './helpers/db.ts';

const SECRET = 'test-secret-0123456789abcdef0123456789abcdef';
const SITE = 'https://order.example.test';
const quiet = { error: () => {}, warn: () => {} };
const store = createRpcStore(pgRpcClient());
const provider = new MockProvider({ secret: SECRET, siteUrl: SITE });
const config = {
  siteUrl: SITE,
  allowedOrigins: [SITE],
  rateLimitSalt: 'salt-salt-salt-salt',
  webhookUrl: 'https://db.example.test/functions/v1/payment-webhook'
};

type Body = Record<string, unknown>;
const base: Body = {
  lines: [{ item_id: 'croissant', qty: 1 }],
  pickup_name: 'Edge',
  note: null,
  method: 'tng'
};

async function place(
  body: unknown,
  headers: Record<string, string> = { 'x-forwarded-for': '203.0.113.7' },
  cfg = config
) {
  const req = new Request('https://fn.test/create-order', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: SITE, ...headers },
    body: JSON.stringify(body)
  });
  const res = await handleCreateOrder(req, { store, provider, config: cfg, log: quiet });
  return { status: res.status, data: (await res.json()) as Record<string, string | number> };
}

const order = (over: Body = {}) => place({ ...base, ...over });
const orderCount = async () =>
  Number((await asAdmin<{ n: string }>(`select count(*) as n from public.orders`))[0]!.n);

/** Pay an order the way a verified webhook does (apply_payment_event). */
async function payByToken(token: string) {
  const [o] = await asAdmin<{ id: string; gateway_ref: string; total_sen: number }>(
    `select id, gateway_ref, total_sen from public.orders where public_token = $1`,
    [token]
  );
  return rpc<{ outcome: string }>(SERVICE, 'apply_payment_event', {
    p_provider: 'mock',
    p_event_id: `evt_${o!.id}`,
    p_event_type: 'payment.paid',
    p_gateway_ref: o!.gateway_ref,
    p_amount_sen: o!.total_sen,
    p_currency: 'MYR',
    p_raw: {}
  });
}

const status = (token: string) =>
  rpc<{ status: string; order_no: string | null; pickup_name: string } | null>(
    ANON,
    'get_order_status',
    { p_token: token }
  );

async function codeOf(p: Promise<unknown>) {
  const e = await errorOf(p);
  return e?.hint === 'order_error' ? e.message : (e?.message ?? null);
}

beforeEach(resetDb);

describe('customer flows (server side)', () => {
  it('C3 the mixed cart (edited + one line removed) is priced by the server to the total the phone showed', async () => {
    // Latte hot/regular ×2 = 2400, Matcha + oat milk = 1600, Butter Croissant = 800
    const { status: s, data } = await order({
      lines: [
        { item_id: 'latte', qty: 2, options: { temp: 'hot', size: 'regular', sugar: 100 } },
        { item_id: 'matcha', qty: 1, options: { temp: 'hot', extras: ['oat_milk'] } },
        { item_id: 'croissant', qty: 1 }
      ]
    });
    expect(s).toBe(200);
    expect(data.totalSen).toBe(4800);
    const lines = await asAdmin<{ item_id: string; line_total_sen: number }>(
      `select item_id, line_total_sen from public.order_items order by line_no`
    );
    expect(lines.map((l) => [l.item_id, l.line_total_sen])).toEqual([
      ['latte', 2400],
      ['matcha', 1600],
      ['croissant', 800]
    ]);
  });

  it('C11 owner cancels a paid order → the status link shows cancelled, number kept', async () => {
    const { data } = await order({ pickup_name: 'Nadia' });
    await payByToken(String(data.token));
    const [o] = await asAdmin<{ id: string }>(`select id from public.orders`);
    await rpc(OWNER, 'advance_order', { p_order_id: o!.id, p_from: 'received' });
    await rpc(OWNER, 'cancel_order', { p_order_id: o!.id });
    expect(await status(String(data.token))).toMatchObject({
      status: 'cancelled',
      order_no: 'A001',
      pickup_name: 'Nadia'
    });
  });

  it('C13 emoji and Chinese in name and notes: stored exactly; limits count characters, not bytes', async () => {
    const name = '陈小明 ☕️😀';
    const ok = await order({
      pickup_name: name,
      note: '谢谢! 🙏',
      lines: [{ item_id: 'croissant', qty: 1, note: '少冰 🧊' }]
    });
    expect(ok.status).toBe(200);
    expect(await status(String(ok.data.token))).toMatchObject({ pickup_name: name });
    // 30 emoji name / 80 emoji notes are within the limits (4-byte characters)
    const max = await order({
      pickup_name: '😀'.repeat(30),
      note: '😀'.repeat(80),
      lines: [{ item_id: 'croissant', qty: 1, note: '🧊'.repeat(80) }]
    });
    expect(max.status).toBe(200);
    expect((await order({ pickup_name: '😀'.repeat(31) })).data.error).toBe('invalid_name');
    expect((await order({ note: '😀'.repeat(81) })).data.error).toBe('invalid_note');
    // empty / blank / control-character-only names are refused
    for (const n of ['', '   ', '\u0000\u0007']) {
      expect((await order({ pickup_name: n })).data.error, JSON.stringify(n)).toBe('invalid_name');
    }
    // control characters are cleaned, not stored
    const cleaned = await order({ pickup_name: 'Ali\u0000\u0007 Baba' });
    expect(await status(String(cleaned.data.token))).toMatchObject({ pickup_name: 'Ali Baba' });
  });
});

describe('edge cases (server side)', () => {
  it('E6 an order whose reply was lost stays unpaid, unnumbered, off the board, and expires', async () => {
    const lost = await order({ pickup_name: 'Lost' }); // reply never reached the phone
    const retry = await order({ pickup_name: 'Lost' }); // the phone taps Pay again
    await payByToken(String(retry.data.token));
    // the owner sees exactly one order
    const board = await asRole(OWNER, (c) =>
      c.query(`select pickup_name, order_no from public.orders`)
    );
    expect(board.rows).toEqual([{ pickup_name: 'Lost', order_no: 'A001' }]);
    await asAdmin(
      `update public.orders set expires_at = now() - interval '1 second'
                    where public_token = $1`,
      [lost.data.token]
    );
    await asAdmin(`select private.expire_unpaid_orders()`);
    expect(await status(String(lost.data.token))).toMatchObject({
      status: 'expired',
      order_no: null
    });
  });

  it('E10 midnight rollover (Malaysia time): 23:59 and 00:01 orders get A001 on their own day, sales land on the right day', async () => {
    // Fixed clock: number and date each order exactly as apply_payment_event does for "now".
    const payAt = async (ts: string, method: 'tng' | 'cash') => {
      const { data } = await order({ pickup_name: ts });
      const [n] = await asAdmin<{ d: string; no: string }>(
        `select o_business_date as d, o_order_no as no from private.assign_order_no($1::timestamptz)`,
        [ts]
      );
      await asAdmin(
        `update public.orders set status = 'received', paid_at = $2::timestamptz,
                status_updated_at = $2::timestamptz, order_no = $3, business_date = $4,
                payment_method = $5::public.payment_method,
                gateway = case when $5 = 'cash' then null else gateway end,
                gateway_ref = case when $5 = 'cash' then null else gateway_ref end
          where public_token = $1`,
        [data.token, ts, n!.no, n!.d, method]
      );
      return n!.no;
    };
    // 2031-03-10 23:58 / 23:59 MYT = 15:58 / 15:59Z; 00:01 MYT next day = 16:01Z (same UTC day)
    expect(await payAt('2031-03-10T15:58:00Z', 'tng')).toBe('A001');
    expect(await payAt('2031-03-10T15:59:00Z', 'cash')).toBe('A002');
    expect(await payAt('2031-03-10T16:01:00Z', 'tng')).toBe('A001');
    expect(await payAt('2031-03-11T00:30:00Z', 'tng')).toBe('A002'); // 08:30 MYT, same day

    const day1 = await rpc<Record<string, unknown>>(OWNER, 'get_today_stats', {
      p_date: '2031-03-10'
    });
    const day2 = await rpc<Record<string, unknown>>(OWNER, 'get_today_stats', {
      p_date: '2031-03-11'
    });
    expect(day1).toMatchObject({ order_count: 2, gross_sen: 1600, online_sen: 800, cash_sen: 800 });
    expect(day1.by_hour).toEqual([{ hour: 23, orders: 2, sales_sen: 1600 }]);
    expect(day2).toMatchObject({ order_count: 2, gross_sen: 1600 });
    expect(day2.by_hour).toEqual([
      { hour: 0, orders: 1, sales_sen: 800 },
      { hour: 8, orders: 1, sales_sen: 800 }
    ]);
    // the business date for a given instant
    const [d] = await asAdmin<{ a: string; b: string }>(
      `select to_char(private.business_date('2031-03-10T15:59:59Z'), 'YYYY-MM-DD') as a,
              to_char(private.business_date('2031-03-10T16:00:00Z'), 'YYYY-MM-DD') as b`
    );
    expect(d).toEqual({ a: '2031-03-10', b: '2031-03-11' });
  });

  it('E11 after A999 the next paid orders are A1000, A1001 (online and cash share the sequence)', async () => {
    await asAdmin(
      `insert into private.order_counters (business_date, last_no)
       values (private.business_date(now()), 998)`
    );
    const a = await order();
    const b = await order();
    await payByToken(String(a.data.token));
    await payByToken(String(b.data.token));
    const cash = await rpc<{ order_no: string }>(OWNER, 'create_cash_order', {
      p_lines: [{ item_id: 'kopio', qty: 1 }]
    });
    expect((await status(String(a.data.token)))!.order_no).toBe('A999');
    expect((await status(String(b.data.token)))!.order_no).toBe('A1000');
    expect(cash.order_no).toBe('A1001');
    // the owner can still work A1000 like any other order
    const [o] = await asAdmin<{ id: string }>(
      `select id from public.orders where order_no = 'A1000'`
    );
    await rpc(OWNER, 'advance_order', { p_order_id: o!.id, p_from: 'received' });
    expect((await status(String(b.data.token)))!.status).toBe('preparing');
  });

  it('E12 exactly at every limit is accepted (30 lines × 20, 30-char name, 80-char notes)', async () => {
    const lines = Array.from({ length: 30 }, (_, i) => ({
      item_id: 'croissant',
      qty: 20,
      note: i === 0 ? 'n'.repeat(80) : null
    }));
    const r = await order({ lines, pickup_name: 'x'.repeat(30), note: 'o'.repeat(80) });
    expect(r.status).toBe(200);
    expect(r.data.totalSen).toBe(30 * 20 * 800);
  });

  it('E12 one over each limit is refused with a specific code (handler and RPC), nothing stored', async () => {
    const cases: [Body, string][] = [
      [{ lines: Array(31).fill({ item_id: 'croissant', qty: 1 }) }, 'too_many_lines'],
      [{ lines: [{ item_id: 'croissant', qty: 21 }] }, 'invalid_qty'],
      [{ pickup_name: 'x'.repeat(31) }, 'invalid_name'],
      [{ note: 'o'.repeat(81) }, 'invalid_note'],
      [{ lines: [{ item_id: 'croissant', qty: 1, note: 'n'.repeat(81) }] }, 'invalid_note']
    ];
    // One client per case: rejected attempts now count toward the per-IP limit (Q16c),
    // and 31 tampered requests from one IP would end in rate_limited (quality.test.ts).
    for (const [i, [over, code]] of cases.entries()) {
      const r = await place({ ...base, ...over }, { 'x-forwarded-for': `203.0.113.${i + 1}` });
      expect([r.status, r.data.error], code).toEqual([400, code]);
    }
    // the same at the database (if the handler were bypassed)
    const rpcCases: [Body, string][] = [
      [{ p_lines: Array(31).fill({ item_id: 'croissant', qty: 1 }) }, 'too_many_lines'],
      [{ p_lines: [{ item_id: 'croissant', qty: 21 }] }, 'invalid_qty'],
      [{ p_pickup_name: 'x'.repeat(31) }, 'invalid_name'],
      [{ p_note: 'o'.repeat(81) }, 'invalid_note']
    ];
    for (const [over, code] of rpcCases) {
      const p = rpc(SERVICE, 'create_online_order', {
        p_lines: [{ item_id: 'croissant', qty: 1 }],
        p_pickup_name: 'Edge',
        p_note: null,
        p_method: 'tng',
        p_gateway: 'mock',
        p_rate_key: null,
        ...over
      });
      expect(await codeOf(p), code).toBe(code);
    }
    expect(await orderCount()).toBe(0);
    // the line number is reported so the phone can point at the line
    const r = await order({
      lines: [
        { item_id: 'croissant', qty: 1 },
        { item_id: 'croissant', qty: 21 }
      ]
    });
    expect(r.data).toMatchObject({
      error: 'invalid_qty',
      detail: expect.stringMatching(/^line 2/)
    });
  });

  it('E13 empty menu, a whole category sold out, everything sold out: nothing can be ordered online or as cash', async () => {
    // whole category (pastry) sold out
    await asAdmin(`update public.menu_items set sold_out = true where category_id = 'pastry'`);
    expect((await order({ lines: [{ item_id: 'banana', qty: 1 }] })).data.error).toBe(
      'item_sold_out'
    );
    expect((await order({ lines: [{ item_id: 'kopio', qty: 1 }] })).status).toBe(200);
    // everything sold out
    await asAdmin(`update public.menu_items set sold_out = true`);
    expect((await order({ lines: [{ item_id: 'kopio', qty: 1 }] })).data.error).toBe(
      'item_sold_out'
    );
    expect(
      await codeOf(rpc(OWNER, 'create_cash_order', { p_lines: [{ item_id: 'kopio', qty: 1 }] }))
    ).toBe('item_sold_out');
    // empty menu (every item switched off): the customer reads no items, cannot order any
    await asAdmin(`update public.menu_items set active = false, sold_out = false`);
    const visible = await asRole(ANON, (c) => c.query(`select id from public.menu_items`));
    expect(visible.rows).toEqual([]);
    const r = await order({ lines: [{ item_id: 'kopio', qty: 1 }] });
    expect([r.status, r.data.error]).toEqual([409, 'item_unavailable']);
    // a switched-off category hides its items too
    await asAdmin(`update public.menu_items set active = true;
                   update public.categories set active = false where id = 'pastry'`);
    expect((await order({ lines: [{ item_id: 'croissant', qty: 1 }] })).data.error).toBe(
      'item_unavailable'
    );
    expect(await asAdmin(`select id from public.orders where status = 'received'`)).toEqual([]);
  });

  it('E14 tampered requests: price fields, unknown items, invalid options and bad quantities are refused, nothing stored', async () => {
    const line = (l: Body) => ({ lines: [l] });
    const cases: [Body, string][] = [
      // price / total / status fields anywhere
      [{ total_sen: 1 }, 'invalid_cart'],
      [{ total: 1 }, 'invalid_cart'],
      [{ amount_sen: 1 }, 'invalid_cart'],
      [{ status: 'received' }, 'invalid_cart'],
      [{ paid_at: '2026-01-01' }, 'invalid_cart'],
      [line({ item_id: 'latte', qty: 1, unit_price_sen: 1 }), 'invalid_line'],
      [line({ item_id: 'latte', qty: 1, price_sen: 1 }), 'invalid_line'],
      [line({ item_id: 'latte', qty: 1, line_total_sen: 1 }), 'invalid_line'],
      [
        line({ item_id: 'latte', qty: 1, options: { temp: 'iced', price_sen: 0 } }),
        'invalid_option'
      ],
      // unknown items
      [line({ item_id: 'ghost', qty: 1 }), 'unknown_item'],
      [line({ item_id: "latte'; drop table public.orders;--", qty: 1 }), 'unknown_item'],
      [line({ item_id: '', qty: 1 }), 'unknown_item'],
      [line({ item_id: 123, qty: 1 }), 'unknown_item'],
      [{ lines: ['latte'] }, 'invalid_line'],
      // invalid options
      [line({ item_id: 'croissant', qty: 1, options: { temp: 'iced' } }), 'invalid_option'],
      [line({ item_id: 'flatwhite', qty: 1, options: { size: 'large' } }), 'invalid_option'],
      [line({ item_id: 'latte', qty: 1, options: { temp: 'warm' } }), 'invalid_option'],
      [line({ item_id: 'latte', qty: 1, options: { size: 'huge' } }), 'invalid_option'],
      [line({ item_id: 'latte', qty: 1, options: { sugar: 25 } }), 'invalid_option'],
      [line({ item_id: 'latte', qty: 1, options: { sugar: '50' } }), 'invalid_option'],
      [line({ item_id: 'latte', qty: 1, options: { extras: ['gold_flakes'] } }), 'invalid_option'],
      [line({ item_id: 'kopio', qty: 1, options: { extras: ['oat_milk'] } }), 'invalid_option'],
      [
        line({ item_id: 'latte', qty: 1, options: { extras: ['oat_milk', 'oat_milk'] } }),
        'invalid_option'
      ],
      [line({ item_id: 'kopipeng', qty: 1, options: { temp: 'hot' } }), 'invalid_option'],
      // quantities
      [line({ item_id: 'latte', qty: '2' }), 'invalid_qty'],
      [line({ item_id: 'latte', qty: 1.5 }), 'invalid_qty'],
      [line({ item_id: 'latte', qty: -1 }), 'invalid_qty'],
      [line({ item_id: 'latte', qty: 0 }), 'invalid_qty'],
      [line({ item_id: 'latte', qty: null }), 'invalid_qty'],
      // payment method
      [{ method: 'cash' }, 'invalid_method'],
      [{ method: 'free' }, 'invalid_method']
    ];
    // One client per case: rejected attempts now count toward the per-IP limit (Q16c),
    // and 31 tampered requests from one IP would end in rate_limited (quality.test.ts).
    for (const [i, [over, code]] of cases.entries()) {
      const r = await place({ ...base, ...over }, { 'x-forwarded-for': `203.0.113.${i + 1}` });
      expect(r.status, JSON.stringify(over)).toBeGreaterThanOrEqual(400);
      expect(r.status, JSON.stringify(over)).toBeLessThan(500);
      expect(r.data.error, JSON.stringify(over)).toBe(code);
      expect(ORDER_ERROR_CODES).toContain(r.data.error);
    }
    expect(await orderCount()).toBe(0);
  });

  it('E14 an order cannot be marked paid except by a verified webhook', async () => {
    const { data } = await order();
    const [o] = await asAdmin<{ id: string; gateway_ref: string }>(
      `select id, gateway_ref from public.orders`
    );
    const event = {
      p_provider: 'mock',
      p_event_id: 'evt_forged',
      p_event_type: 'payment.paid',
      p_gateway_ref: o!.gateway_ref,
      p_amount_sen: 800,
      p_currency: 'MYR',
      p_raw: {}
    };
    // the customer (anon) or any signed-in non-owner cannot call the payment RPC
    for (const who of [ANON, STRANGER, OWNER]) {
      expect((await errorOf(rpc(who, 'apply_payment_event', event)))?.code).toBe('42501');
    }
    // nor update the order directly
    for (const who of [ANON, STRANGER]) {
      const e = await errorOf(
        asRole(who, (c) =>
          c.query(`update public.orders set status = 'received', paid_at = now() where id = $1`, [
            o!.id
          ])
        )
      );
      expect(e?.code).toBe('42501');
    }
    // an unsigned or wrongly signed webhook is refused
    const body = JSON.stringify({
      id: 'evt_x',
      type: 'payment.paid',
      created: 0,
      data: { ref: o!.gateway_ref, amount_sen: 800, currency: 'MYR' }
    });
    for (const sig of [null, 't=1,v1=deadbeef']) {
      const req = new Request(config.webhookUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(sig ? { 'x-mock-signature': sig } : {})
        },
        body
      });
      const res = await handlePaymentWebhook(req, { store, provider, log: quiet });
      expect(res.status).toBeGreaterThanOrEqual(400);
    }
    expect(await status(String(data.token))).toMatchObject({
      status: 'awaiting_payment',
      order_no: null
    });
  });

  it('E15 guessed status links find nothing; tokens are 192-bit random and never repeat', async () => {
    const { data } = await order({ pickup_name: 'Secret' });
    const real = String(data.token);
    expect(await status(real)).toMatchObject({ pickup_name: 'Secret' });
    const guesses = [
      'f'.repeat(48),
      '0'.repeat(48),
      real.slice(0, 47) + (real.endsWith('0') ? '1' : '0'),
      real.toUpperCase(),
      real.slice(0, 32),
      `${real} `,
      `${real}%`,
      "' or 1=1 --",
      'A001',
      '',
      null
    ];
    for (const g of guesses) expect(await status(g as string), String(g)).toBeNull();
    // 1,000 random guesses in the right format: none hits
    const rand = () =>
      Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) =>
        b.toString(16).padStart(2, '0')
      ).join('');
    const hits = await asRole(ANON, (c) =>
      c.query(
        `select count(*)::int as n from unnest($1::text[]) t where public.get_order_status(t) is not null`,
        [Array.from({ length: 1000 }, rand)]
      )
    );
    expect(hits.rows[0].n).toBe(0);
    // tokens are 48 hex chars (24 random bytes) and unique
    for (let i = 0; i < 20; i++) await order();
    const tokens = await asAdmin<{ public_token: string }>(
      `select public_token from public.orders`
    );
    expect(tokens.every((t) => /^[0-9a-f]{48}$/.test(t.public_token))).toBe(true);
    expect(new Set(tokens.map((t) => t.public_token)).size).toBe(tokens.length);
    // and the customer cannot list orders to find one
    expect((await errorOf(asRole(ANON, (c) => c.query(`select * from public.orders`))))?.code).toBe(
      '42501'
    );
  });

  it('E16 the 31st order in 10 minutes from one IP is refused (429), also when all were paid; other IPs are not affected', async () => {
    const ip = (a: string) => ({ 'x-forwarded-for': a });
    for (let i = 0; i < 30; i++) {
      expect((await place(base, ip('198.51.100.1'))).status).toBe(200);
      await closeOpenOrders();
    }
    const r = await place(base, ip('198.51.100.1'));
    expect([r.status, r.data.error]).toEqual([429, 'rate_limited']);
    // a different customer is unaffected
    expect((await place(base, ip('198.51.100.2'))).status).toBe(200);
    // refused orders were not created
    expect(await orderCount()).toBe(31);
  });

  it('E16 the limit is per hashed IP: salted hash stored, never the IP; spoofed X-Forwarded-For does not help behind Cloudflare', async () => {
    const cf = (spoof: string) => ({
      'cf-connecting-ip': '198.51.100.9',
      'x-forwarded-for': `${spoof}, 198.51.100.9`,
      'x-real-ip': spoof
    });
    // a spammer rotating fake X-Forwarded-For / X-Real-IP values is still one client
    for (let i = 0; i < 30; i++) {
      expect((await place(base, cf(`10.0.0.${i}`))).status).toBe(200);
      await closeOpenOrders();
    }
    expect((await place(base, cf('10.0.1.1'))).data.error).toBe('rate_limited');

    const buckets = await asAdmin<{ bucket: string; hits: number }>(
      `select bucket, hits from private.rate_limits`
    );
    expect(buckets).toHaveLength(1);
    expect(buckets[0]!.bucket).toMatch(/^create_order:[0-9a-f]{32}$/);
    const raw = JSON.stringify(await asAdmin(`select * from private.rate_limits`));
    expect(raw).not.toContain('198.51.100.9');
    const orders = JSON.stringify(await asAdmin(`select * from public.orders`));
    expect(orders).not.toContain('198.51.100.9');
    // the hash is salted: the same IP under another salt is a different bucket
    const other = await place(base, cf('x'), { ...config, rateLimitSalt: 'another-salt-value' });
    expect(other.status).toBe(200);
    // after the 10-minute window the same IP may order again
    await asAdmin(
      `update private.rate_limits set window_start = window_start - interval '10 minutes'`
    );
    expect((await place(base, cf('y'))).status).toBe(200);
  });
});
