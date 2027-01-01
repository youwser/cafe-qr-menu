/** reconcile-payments: the owner's safety net for lost webhooks. */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { asAdmin, OWNER, resetDb, rpc } from './helpers/db.ts';
import {
  FakeHitPay,
  deliver,
  issues,
  paidBody,
  place,
  reconcile,
  store
} from './helpers/hitpay-flow.ts';

let gw: FakeHitPay;
beforeEach(async () => {
  await resetDb();
  gw = new FakeHitPay();
});

const statusOf = async (id: string) =>
  (await asAdmin<{ status: string }>(`select status from public.orders where id = $1`, [id]))[0]!
    .status;
/** `n` unpaid orders inserted directly, `ageMin` minutes old. */
const unpaid = (n: number, ageMin: number) =>
  asAdmin<{ id: string; gateway_ref: string }>(
    `insert into public.orders (payment_method, gateway, gateway_ref, total_sen, pickup_name,
                                created_at, expires_at)
     select 'tng', 'hitpay', gen_random_uuid()::text, 800, 'P' || g,
            now() - make_interval(mins => $2), now() - make_interval(mins => $2) + interval '15 min'
       from generate_series(1, $1) g returning id, gateway_ref`,
    [n, ageMin]
  );

describe('who may call it', () => {
  it('no token / a refused token: 401; a signed-in non-owner: 403; nothing is asked', async () => {
    const o = await place(gw);
    for (const token of [null, '', 'expired', 'a b']) {
      expect(await reconcile(gw, {}, { token })).toEqual({ status: 401, error: 'no_session' });
    }
    // role in user_metadata (which users can write) does not count
    expect(await reconcile(gw, { order_id: o.id }, { token: 'stranger-token' })).toEqual({
      status: 403,
      error: 'forbidden'
    });
    expect(gw.lookups).toEqual([]);
    // Auth itself failing is an error, never a yes
    const down = () => Promise.reject(new Error('auth down'));
    expect((await reconcile(gw, {}, { getUser: down })).status).toBe(500);
    expect(gw.lookups).toEqual([]);
  });

  it('bad bodies: 400 and nothing is asked', async () => {
    await place(gw);
    for (const body of ['nope', '[]', 'null', { order_id: 'x' }, { order_id: null }, { a: 1 }]) {
      expect(await reconcile(gw, body), JSON.stringify(body)).toEqual({
        status: 400,
        error: 'invalid_request'
      });
    }
    expect((await reconcile(gw, { order_id: 'x'.repeat(2000) })).status).toBe(413);
    expect(gw.lookups).toEqual([]);
  });
});

describe('the hourly check (x-reconcile-key)', () => {
  const KEY = 'k'.repeat(40);

  it('rescues a paid order while the staff board is closed', async () => {
    const o = await place(gw);
    gw.requests.set(o.ref, paidBody(o));
    const key = { sent: KEY, expected: KEY };
    expect(await reconcile(gw, {}, { key })).toEqual({
      status: 200,
      checked: 1,
      paid: 1,
      failed: 0
    });
    expect(await statusOf(o.id)).toBe('received');
    expect(await reconcile(gw, {}, { key })).toMatchObject({ checked: 0, paid: 0, failed: 0 });
  });

  it('a wrong key, or no key set on the server: 401 and nothing is asked', async () => {
    await place(gw);
    for (const key of [
      { sent: 'x'.repeat(40), expected: KEY },
      { sent: '', expected: KEY },
      { sent: KEY },
      { sent: '' }
    ]) {
      expect(await reconcile(gw, {}, { key })).toEqual({ status: 401, error: 'no_session' });
    }
    expect(gw.lookups).toEqual([]);
  });

  it('can only sweep, never ask about one order', async () => {
    const o = await place(gw);
    const r = await reconcile(gw, { order_id: o.id }, { key: { sent: KEY, expected: KEY } });
    expect(r).toEqual({ status: 400, error: 'invalid_request' });
  });
});

describe('sweep', () => {
  it('finds a paid order whose webhook never came, also after it expired', async () => {
    const paid = await place(gw);
    const late = await place(gw);
    const open = await place(gw);
    gw.requests.set(paid.ref, paidBody(paid));
    gw.requests.set(late.ref, paidBody(late));
    await asAdmin(`update public.orders set expires_at = now() - interval '1 hour' where id = $1`, [
      late.id
    ]);
    await asAdmin(`select private.expire_unpaid_orders()`);
    expect(await reconcile(gw)).toEqual({ status: 200, checked: 3, paid: 2 });
    expect([await statusOf(paid.id), await statusOf(late.id), await statusOf(open.id)]).toEqual([
      'received',
      'received',
      'awaiting_payment'
    ]);
    // an empty body is a sweep too; each order at most every 2 minutes
    expect(await reconcile(gw, '')).toEqual({ status: 200, checked: 0, paid: 0 });
    await asAdmin(`update public.orders set status_checked_at = now() - interval '121 seconds'`);
    expect(await reconcile(gw)).toMatchObject({ checked: 1, paid: 0 });
  });

  it('at most 10 a time, all get their turn; not younger than 20 s, not older than 24 h', async () => {
    await unpaid(23, 30);
    await unpaid(3, 24 * 60 + 1);
    await unpaid(2, 0);
    for (const n of [10, 10, 3, 0]) expect((await reconcile(gw)).checked).toBe(n);
    expect(new Set(gw.lookups).size).toBe(23);
  });

  it('an order with a refused webhook is asked about first', async () => {
    await unpaid(30, 10);
    const o = await place(gw);
    await asAdmin(
      `update public.orders set created_at = now() - interval '3 hours' where id = $1`,
      [o.id]
    );
    gw.requests.set(o.ref, paidBody(o));
    await deliver(gw, paidBody(o), { salt: 'wrong-wrong-wrong-wrong' });
    expect(await reconcile(gw)).toMatchObject({ checked: 10, paid: 1 });
    expect(await statusOf(o.id)).toBe('received');
  });

  it('two iPads sweeping at once never ask twice about one order', async () => {
    await unpaid(20, 30);
    const r = await Promise.all([reconcile(gw), reconcile(gw), reconcile(gw), reconcile(gw)]);
    expect(gw.lookups).toHaveLength(new Set(gw.lookups).size);
    expect(r.reduce((n, x) => n + Number(x.checked), 0)).toBe(gw.lookups.length);
  });

  it("does not use up the customer's own checks", async () => {
    await place(gw);
    await reconcile(gw);
    expect(await asAdmin(`select status_check_count from public.orders`)).toEqual([
      { status_check_count: 0 }
    ]);
  });

  it('a gateway that is down: 200, checked 0, tried again after 2 minutes', async () => {
    const o = await place(gw);
    gw.down = true;
    expect(await reconcile(gw)).toEqual({ status: 200, checked: 0, paid: 0 });
    gw.down = false;
    gw.requests.set(o.ref, paidBody(o));
    await asAdmin(`update public.orders set status_checked_at = now() - interval '3 minutes'`);
    expect(await reconcile(gw)).toMatchObject({ paid: 1 });
  });

  it('racing webhooks (10 rounds x 4 orders): every order paid once, numbers without gaps', async () => {
    for (let round = 0; round < 10; round++) {
      await resetDb();
      const orders = await Promise.all([1, 2, 3, 4].map((i) => place(gw, `203.0.113.${i}`)));
      const bodies = orders.map((o) => paidBody(o));
      orders.forEach((o, i) => gw.requests.set(o.ref, bodies[i]!));
      await Promise.all([
        reconcile(gw),
        ...bodies.map((b) => deliver(gw, b)),
        reconcile(gw),
        ...bodies.map((b) => deliver(gw, b))
      ]);
      const rows = await asAdmin<{ order_no: string }>(
        `select order_no from public.orders where status = 'received' order by order_no`
      );
      expect(rows.map((r) => r.order_no)).toEqual(['A001', 'A002', 'A003', 'A004']);
      const applied = await asAdmin(
        `select 1 from public.payment_events where outcome = 'applied'`
      );
      expect(applied).toHaveLength(4);
      expect(await issues()).toEqual([]);
    }
  });
});

describe('one order now', () => {
  it('unpaid, then busy within 10 s, then paid; already paid needs no question', async () => {
    const o = await place(gw);
    expect(await reconcile(gw, { order_id: o.id })).toEqual({
      status: 200,
      checked: 1,
      paid: 0,
      state: 'unpaid'
    });
    gw.requests.set(o.ref, paidBody(o));
    expect(await reconcile(gw, { order_id: o.id })).toMatchObject({ checked: 0, state: 'busy' });
    await asAdmin(`update public.orders set status_checked_at = now() - interval '11 seconds'`);
    expect(await reconcile(gw, { order_id: o.id.toUpperCase() })).toEqual({
      status: 200,
      checked: 1,
      paid: 1,
      state: 'paid'
    });
    expect(await reconcile(gw, { order_id: o.id })).toMatchObject({ checked: 0, state: 'paid' });
    expect(gw.lookups).toHaveLength(2);
  });

  it('unknown order 404; gateway down 502; no payment page yet: unpaid; other gateway: 502', async () => {
    expect(await reconcile(gw, { order_id: randomUUID() })).toEqual({
      status: 404,
      error: 'unknown_order'
    });
    const o = await place(gw);
    gw.down = true;
    expect(await reconcile(gw, { order_id: o.id })).toEqual({
      status: 502,
      error: 'gateway_unavailable'
    });
    await asAdmin(`update public.orders set gateway = 'mock', status_checked_at = null`);
    expect((await reconcile(gw, { order_id: o.id })).status).toBe(502);
    await asAdmin(`update public.orders set gateway_ref = null`);
    expect(await reconcile(gw, { order_id: o.id })).toMatchObject({ state: 'unpaid' });
  });

  it('a database failure is a 500 with no details', async () => {
    const o = await place(gw);
    const broken = { ...store, claimReconcile: () => Promise.reject(new Error('relation x')) };
    expect(await reconcile(gw, { order_id: o.id }, { store: broken })).toEqual({
      status: 500,
      error: 'internal_error'
    });
  });
});

describe('list_unpaid_orders', () => {
  it('last 24 h, newest first, with items and last check; never paid, cash or old orders', async () => {
    const paid = await place(gw);
    await deliver(gw, paidBody(paid));
    await rpc(OWNER, 'create_cash_order', { p_lines: [{ item_id: 'latte', qty: 1 }] });
    await unpaid(1, 24 * 60 + 5);
    const a = await place(gw, undefined, 'Ali');
    const b = await place(gw, undefined, 'Bala');
    await asAdmin(
      `update public.orders set created_at = now() - interval '1 hour',
              expires_at = now() - interval '45 min' where id = $1`,
      [a.id]
    );
    await reconcile(gw, { order_id: b.id });
    expect(await rpc(OWNER, 'list_unpaid_orders')).toEqual([
      {
        order_id: b.id,
        pickup_name: 'Bala',
        total_sen: 800,
        payment_method: 'tng',
        status: 'awaiting_payment',
        created_at: expect.any(String),
        items: [{ name: 'Butter Croissant', qty: 1 }],
        last_checked_at: expect.any(String)
      },
      expect.objectContaining({ order_id: a.id, status: 'expired', last_checked_at: null })
    ]);
    await unpaid(60, 5);
    expect(await rpc<unknown[]>(OWNER, 'list_unpaid_orders')).toHaveLength(50);
  });
});
