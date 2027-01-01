/** Opening hours for online orders, the per-client limit on unpaid orders, hash clean-up. */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { handleCreateOrder } from '../functions/_shared/handlers/create-order.ts';
import { ANON, asAdmin, asRole, errorOf, OWNER, resetDb, rpc, SERVICE } from './helpers/db.ts';
import { deliver, FakeHitPay, paidBody, place, store } from './helpers/hitpay-flow.ts';

beforeEach(resetDb);

const CLOSED = { 1: null, 2: null, 3: null, 4: null, 5: null, 6: null, 7: null };
const setHours = (h: object | null) =>
  asAdmin(`update public.settings set online_hours = $1`, [h && JSON.stringify(h)]);
const isOpen = async (at: string) =>
  (await asAdmin<{ o: boolean }>(`select private.shop_is_open($1) as o`, [at]))[0]!.o;

const create = (key: string | null, extra: object = {}) =>
  rpc<{ order_id: string; total_sen: number }>(SERVICE, 'create_online_order', {
    p_lines: [{ item_id: 'croissant', qty: 1 }],
    p_pickup_name: 'Ali',
    p_note: null,
    p_method: 'tng',
    p_gateway: 'mock',
    p_rate_key: key,
    p_request_id: null,
    ...extra
  });
const codeOf = async (p: Promise<unknown>) => (await errorOf(p))?.message ?? null;

describe('online_hours', () => {
  it('shop time, weekday 1 = Monday, open minute included, close minute not', async () => {
    // Mon 28 Dec 2026, Malaysia (UTC+8)
    await setHours({ ...CLOSED, 1: { open: '08:00', close: '14:00' } });
    expect(await isOpen('2026-12-28 07:59:59+08')).toBe(false);
    expect(await isOpen('2026-12-28 08:00:00+08')).toBe(true);
    expect(await isOpen('2026-12-28 13:59:59+08')).toBe(true);
    expect(await isOpen('2026-12-28 14:00:00+08')).toBe(false);
    expect(await isOpen('2026-12-29 09:00:00+08')).toBe(false); // Tuesday
    expect(await isOpen('2026-12-28 01:00:00Z')).toBe(true); // 09:00 in Malaysia
    await setHours({ ...CLOSED, 7: { open: '00:00', close: '01:00' } });
    expect(await isOpen('2026-12-26 16:30:00Z')).toBe(true); // Sunday 00:30 in Malaysia
    await setHours(null);
    expect(await isOpen('2026-12-28 03:00:00+08')).toBe(true); // no schedule
  });

  it('closed: a new order is refused with 409 shop_closed; a retry and a payment still work', async () => {
    const gw = new FakeHitPay();
    const o = await place(gw);
    const id = randomUUID();
    await create('k', { p_request_id: id });
    await setHours(CLOSED);
    expect(await codeOf(create('k'))).toBe('shop_closed');
    expect(await codeOf(create('k', { p_request_id: id }))).toBeNull();
    expect((await deliver(gw, paidBody(o))).outcome).toBe('applied');
    await expect(place(gw)).rejects.toThrow('409 {"error":"shop_closed"}');
    // the owner's window is not affected
    await expect(
      rpc(OWNER, 'create_cash_order', { p_lines: [{ item_id: 'latte', qty: 1 }] })
    ).resolves.toBeTruthy();
  });

  it('anon reads it; the column refuses anything malformed', async () => {
    await setHours(CLOSED);
    const r = await asRole(ANON, (c) => c.query('select online_hours from public.settings'));
    expect(r.rows[0]).toEqual({ online_hours: CLOSED });
    const day = (d: unknown) => ({ ...CLOSED, 1: d });
    for (const bad of [
      {},
      [],
      { 1: null },
      { ...CLOSED, 8: null },
      day({ open: '8:00', close: '14:00' }),
      day({ open: '08:00', close: '24:00' }),
      day({ open: '08:00', close: '08:00' }),
      day({ open: '14:00', close: '08:00' }),
      day({ open: '08:00' }),
      day({ open: '08:00', close: '14:00', note: 'x' }),
      day({ open: 800, close: 1400 }),
      day('08:00'),
      day(false)
    ]) {
      expect((await errorOf(setHours(bad)))?.code, JSON.stringify(bad)).toBe('23514');
    }
  });
});

describe('at most 20 unpaid online orders per client (one café Wi-Fi is one client)', () => {
  it('the 21st is refused, neighbours elsewhere are not; paying or expiring makes room', async () => {
    const mine = [];
    for (let i = 0; i < 20; i++) mine.push(await create('a'));
    const e = await errorOf(create('a'));
    expect(e).toMatchObject({ message: 'rate_limited', hint: 'order_error' });
    expect(await codeOf(create('b'))).toBeNull();

    await rpc(SERVICE, 'attach_payment_ref', {
      p_order_id: mine[0]!.order_id,
      p_gateway_ref: 'r1'
    });
    await rpc(SERVICE, 'apply_payment_event', {
      p_provider: 'mock',
      p_event_id: 'e1',
      p_event_type: 'payment.paid',
      p_gateway_ref: 'r1',
      p_amount_sen: mine[0]!.total_sen,
      p_currency: 'MYR',
      p_raw: {}
    });
    expect(await codeOf(create('a'))).toBeNull();
    expect(await codeOf(create('a'))).toBe('rate_limited');
    await asAdmin(`update public.orders set expires_at = now() where id = $1`, [mine[1]!.order_id]);
    expect(await codeOf(create('a'))).toBeNull();
  });

  it('one person retrying one checkout is one order, however often and however parallel', async () => {
    const id = randomUUID();
    for (let i = 0; i < 19; i++) await create('a'); // 19 others open
    const r = await Promise.all(
      Array.from({ length: 12 }, () => create('a', { p_request_id: id }))
    );
    expect(new Set(r.map((x) => x.order_id)).size).toBe(1);
    // the limit is reached, and the retry still gets its order
    expect(await codeOf(create('a'))).toBe('rate_limited');
    expect(await codeOf(create('a', { p_request_id: id }))).toBeNull();
    expect(await asAdmin(`select 1 from private.order_clients`)).toHaveLength(20);
  });

  it('30 different orders at the same moment: exactly 20 get through', async () => {
    const r = await Promise.all(Array.from({ length: 30 }, () => codeOf(create('a'))));
    expect(r.filter((x) => x === null)).toHaveLength(20);
    expect(r.filter((x) => x === 'rate_limited')).toHaveLength(10);
    expect(await asAdmin(`select 1 from public.orders`)).toHaveLength(20);
  });

  it('through the handler: 429, only a hash is stored, and never on the order', async () => {
    const gw = new FakeHitPay();
    for (let i = 0; i < 20; i++) await place(gw, '203.0.113.9');
    await expect(place(gw, '203.0.113.9')).rejects.toThrow('429');
    const res = await handleCreateOrder(
      new Request('https://fn.test', {
        method: 'POST',
        headers: { 'cf-connecting-ip': '203.0.113.9' },
        body: JSON.stringify({
          lines: [{ item_id: 'croissant', qty: 1 }],
          pickup_name: 'Neighbour',
          method: 'tng'
        })
      }),
      {
        store,
        provider: gw.provider,
        config: {
          siteUrl: 'https://x.test',
          allowedOrigins: [],
          rateLimitSalt: 'salt-salt-salt-salt',
          webhookUrl: 'https://x.test'
        },
        log: { error: () => {}, warn: () => {} }
      }
    );
    expect(await res.json()).toEqual({ error: 'rate_limited', detail: 'open_orders' });
    const [c] = await asAdmin<{ client_key: string }>(
      `select client_key from private.order_clients`
    );
    expect(c!.client_key).toMatch(/^[0-9a-f]{32}$/);
    const orders = JSON.stringify(await asAdmin(`select * from public.orders`));
    expect(orders).not.toContain(c!.client_key);
    expect(orders).not.toContain('203.0.113.9');
  });
});

describe('hashed addresses are deleted within a day', () => {
  it('cleanup_rate_limits removes old counters and old order_clients, keeps recent ones', async () => {
    await create('old');
    await asAdmin(`update private.rate_limits set window_start = now() - interval '25 hours'`);
    await asAdmin(`update private.order_clients set created_at = now() - interval '25 hours'`);
    await create('new');
    await asAdmin(`select private.cleanup_rate_limits()`);
    expect(await asAdmin(`select client_key from private.order_clients`)).toEqual([
      { client_key: 'new' }
    ]);
    const left = await asAdmin<{ bucket: string }>(`select bucket from private.rate_limits`);
    expect(left).toEqual([{ bucket: 'create_order:new' }]);
    // the orders themselves stay
    expect(await asAdmin(`select 1 from public.orders`)).toHaveLength(2);
  });
});
