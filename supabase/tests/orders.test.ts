/**
 * Order creation rules (service-role RPC used by the create-order Edge Function),
 * order numbering per business day, expiry, and owner actions.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  LATTE_LINE,
  OWNER,
  SERVICE,
  asAdmin,
  errorOf,
  resetDb,
  rpc,
  closeOpenOrders
} from './helpers/db.ts';

beforeEach(resetDb);

type Created = { order_id: string; public_token: string; total_sen: number; expires_at: string };

function create(over: Partial<Record<string, unknown>> = {}) {
  return rpc<Created>(SERVICE, 'create_online_order', {
    p_lines: [LATTE_LINE],
    p_pickup_name: 'Jason',
    p_note: null,
    p_method: 'duitnow',
    p_gateway: 'mock',
    p_rate_key: null,
    ...over
  });
}

async function codeOf(p: Promise<unknown>) {
  const e = await errorOf(p);
  return e?.hint === 'order_error' ? e.message : (e?.message ?? null);
}

async function pay(order: Created, eventId = `evt_${order.order_id}`) {
  const ref = `mock_${order.order_id.replace(/-/g, '')}`;
  await asAdmin(`update public.orders set gateway_ref = $2 where id = $1 and gateway_ref is null`, [
    order.order_id,
    ref
  ]);
  return rpc<{ outcome: string }>(SERVICE, 'apply_payment_event', {
    p_provider: 'mock',
    p_event_id: eventId,
    p_event_type: 'payment.paid',
    p_gateway_ref: ref,
    p_amount_sen: order.total_sen,
    p_currency: 'MYR',
    p_raw: {}
  });
}

describe('create_online_order', () => {
  it('prices from the DB and creates an unnumbered awaiting_payment order that expires in 15 min', async () => {
    const o = await create({
      p_lines: [
        {
          item_id: 'latte',
          qty: 2,
          options: { temp: 'iced', extras: ['vanilla'] },
          note: '  less   ice '
        },
        { item_id: 'croissant', qty: 1 }
      ],
      p_note: 'Pack separately'
    });
    expect(o.total_sen).toBe(2 * (1200 + 100 + 150) + 800);
    const [row] = await asAdmin<Record<string, unknown>>(
      `select status, order_no, paid_at, note, pickup_name, payment_method,
              round(extract(epoch from (expires_at - created_at)))::int as window_s
         from public.orders where id = $1`,
      [o.order_id]
    );
    expect(row).toEqual({
      status: 'awaiting_payment',
      order_no: null,
      paid_at: null,
      note: 'Pack separately',
      pickup_name: 'Jason',
      payment_method: 'duitnow',
      window_s: 900
    });
    const items = await asAdmin(
      `select line_no, name, unit_price_sen, qty, options, note, line_total_sen
                                   from public.order_items where order_id = $1 order by line_no`,
      [o.order_id]
    );
    expect(items).toEqual([
      {
        line_no: 1,
        name: 'Latte',
        unit_price_sen: 1450,
        qty: 2,
        options: { temp: 'iced', size: 'regular', sugar: 100, extras: ['vanilla'] },
        note: 'less ice',
        line_total_sen: 2900
      },
      {
        line_no: 2,
        name: 'Butter Croissant',
        unit_price_sen: 800,
        qty: 1,
        options: {},
        note: null,
        line_total_sen: 800
      }
    ]);
    expect(o.public_token).toMatch(/^[0-9a-f]{48}$/);
  });

  it('enforces input limits', async () => {
    expect(await codeOf(create({ p_lines: [{ item_id: 'latte', qty: 21 }] }))).toBe('invalid_qty');
    expect(await codeOf(create({ p_lines: [{ item_id: 'latte', qty: 0 }] }))).toBe('invalid_qty');
    expect(await codeOf(create({ p_lines: Array(31).fill({ item_id: 'latte', qty: 1 }) }))).toBe(
      'too_many_lines'
    );
    expect(await codeOf(create({ p_lines: [] }))).toBe('empty_cart');
    expect(await codeOf(create({ p_pickup_name: 'x'.repeat(31) }))).toBe('invalid_name');
    expect(await codeOf(create({ p_pickup_name: '   ' }))).toBe('invalid_name');
    expect(await codeOf(create({ p_note: 'n'.repeat(81) }))).toBe('invalid_note');
    expect(await codeOf(create({ p_lines: [{ ...LATTE_LINE, note: 'n'.repeat(81) }] }))).toBe(
      'invalid_note'
    );
    expect(await codeOf(create({ p_method: 'cash' }))).toBe('invalid_method');
    // 30 lines x 20 is fine
    await expect(
      create({ p_lines: Array(30).fill({ item_id: 'croissant', qty: 20 }) })
    ).resolves.toMatchObject({
      total_sen: 30 * 20 * 800
    });
  });

  it('rejects client-supplied prices (unknown line keys)', async () => {
    expect(
      await codeOf(create({ p_lines: [{ item_id: 'latte', qty: 1, unit_price_sen: 1 }] }))
    ).toBe('invalid_line');
  });

  it('rejects sold-out items and orders while online ordering is paused', async () => {
    expect(await codeOf(create({ p_lines: [{ item_id: 'almond', qty: 1 }] }))).toBe(
      'item_sold_out'
    );
    await rpc(OWNER, 'set_online_paused', { p_paused: true });
    expect(await codeOf(create())).toBe('online_paused');
  });

  it('rate-limits per client key (30 per 10 minutes) without affecting other clients', async () => {
    for (let i = 0; i < 30; i++) {
      await create({ p_rate_key: 'ip-hash-a' });
      await closeOpenOrders();
    }
    expect(await codeOf(create({ p_rate_key: 'ip-hash-a' }))).toBe('rate_limited');
    expect(await codeOf(create({ p_rate_key: 'ip-hash-a' }))).toBe('rate_limited');
    await expect(create({ p_rate_key: 'ip-hash-b' })).resolves.toBeTruthy();
  });

  it('stores no personal data columns beyond pickup name', async () => {
    const cols = await asAdmin<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name in ('orders', 'order_items')
          and column_name ~ '(^|_)(phone|mobile|email|address|ip|nric|ic)(_|$)'`
    );
    expect(cols).toEqual([]);
  });
});

describe('order numbers', () => {
  it('are assigned only on payment, so unpaid/expired orders do not consume numbers', async () => {
    const a = await create();
    const b = await create(); // never paid
    const c = await create();
    await asAdmin(
      `update public.orders set expires_at = now() - interval '1 minute' where id = $1`,
      [b.order_id]
    );
    expect(await asAdmin(`select private.expire_unpaid_orders() as n`)).toEqual([{ n: 1 }]);

    await pay(c);
    await pay(a);
    const rows = await asAdmin<{ id: string; order_no: string | null; status: string }>(
      `select id, order_no, status from public.orders`
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(c.order_id)).toMatchObject({ order_no: 'A001', status: 'received' });
    expect(byId.get(a.order_id)).toMatchObject({ order_no: 'A002', status: 'received' });
    expect(byId.get(b.order_id)).toMatchObject({ order_no: null, status: 'expired' });
  });

  it('cash orders get a number at creation, sharing the daily sequence', async () => {
    const online = await create();
    await pay(online);
    const cash = await rpc<{ order_no: string; total_sen: number }>(OWNER, 'create_cash_order', {
      p_lines: [{ item_id: 'kopio', qty: 2 }],
      p_pickup_name: null,
      p_note: null
    });
    expect(cash).toMatchObject({ order_no: 'A002', total_sen: 1000 });
    const [row] =
      await asAdmin(`select status, payment_method, pickup_name, paid_at is not null as paid, gateway
                                   from public.orders where order_no = 'A002'`);
    expect(row).toEqual({
      status: 'received',
      payment_method: 'cash',
      pickup_name: 'Walk-in',
      paid: true,
      gateway: null
    });
  });

  it('reset per business day in Asia/Kuala_Lumpur, not UTC', async () => {
    const take = async (ts: string) =>
      (
        await asAdmin<{ d: string; n: string }>(
          `select to_char(o_business_date, 'YYYY-MM-DD') as d, o_order_no as n from private.assign_order_no($1::timestamptz)`,
          [ts]
        )
      )[0];
    // 2030-01-01 23:58 MYT == 15:58Z
    expect(await take('2030-01-01T15:58:00Z')).toEqual({ d: '2030-01-01', n: 'A001' });
    expect(await take('2030-01-01T15:59:00Z')).toEqual({ d: '2030-01-01', n: 'A002' });
    // 00:01 MYT next day == 16:01Z same UTC day -> new business day, resets
    expect(await take('2030-01-01T16:01:00Z')).toEqual({ d: '2030-01-02', n: 'A001' });
    // UTC midnight is NOT a boundary (08:00 MYT)
    expect(await take('2030-01-02T00:00:00Z')).toEqual({ d: '2030-01-02', n: 'A002' });
  });

  it('keep working past 999 orders in a day', async () => {
    await asAdmin(`insert into private.order_counters values ('2030-02-01', 998)`);
    const nos = [];
    for (let i = 0; i < 3; i++) {
      const [r] = await asAdmin<{ n: string }>(
        `select o_order_no as n from private.assign_order_no('2030-02-01T04:00:00Z')`
      );
      nos.push(r!.n);
    }
    expect(nos).toEqual(['A999', 'A1000', 'A1001']);
  });

  it('are not consumed when the surrounding transaction fails', async () => {
    const err = await errorOf(
      rpc(OWNER, 'create_cash_order', { p_lines: [{ item_id: 'almond', qty: 1 }] })
    );
    expect(err?.message).toBe('item_sold_out');
    const cash = await rpc<{ order_no: string }>(OWNER, 'create_cash_order', {
      p_lines: [{ item_id: 'kopio', qty: 1 }]
    });
    expect(cash.order_no).toBe('A001');
  });
});

describe('owner actions', () => {
  async function paidOrder() {
    const o = await create();
    await pay(o);
    return o;
  }

  it('advance_order walks received -> preparing -> ready -> collected', async () => {
    const o = await paidOrder();
    expect(await rpc(OWNER, 'advance_order', { p_order_id: o.order_id, p_from: 'received' })).toBe(
      'preparing'
    );
    expect(await rpc(OWNER, 'advance_order', { p_order_id: o.order_id, p_from: 'preparing' })).toBe(
      'ready'
    );
    expect(await rpc(OWNER, 'advance_order', { p_order_id: o.order_id, p_from: 'ready' })).toBe(
      'collected'
    );
    expect(
      await codeOf(rpc(OWNER, 'advance_order', { p_order_id: o.order_id, p_from: 'collected' }))
    ).toBe('invalid_transition');
  });

  it('advance_order rejects stale/double taps and unpaid orders', async () => {
    const o = await paidOrder();
    await rpc(OWNER, 'advance_order', { p_order_id: o.order_id, p_from: 'received' });
    expect(
      await codeOf(rpc(OWNER, 'advance_order', { p_order_id: o.order_id, p_from: 'received' }))
    ).toBe('stale_status');

    const unpaid = await create();
    expect(
      await codeOf(
        rpc(OWNER, 'advance_order', { p_order_id: unpaid.order_id, p_from: 'awaiting_payment' })
      )
    ).toBe('invalid_transition');
    expect(
      await codeOf(rpc(OWNER, 'advance_order', { p_order_id: unpaid.order_id, p_from: 'received' }))
    ).toBe('stale_status');
  });

  it('cancel_order cancels paid orders and flags a refund whenever money was received', async () => {
    const o = await paidOrder();
    expect(await rpc(OWNER, 'cancel_order', { p_order_id: o.order_id })).toEqual({
      status: 'cancelled',
      refund_required: true,
      total_sen: 1500
    });
    expect(await codeOf(rpc(OWNER, 'cancel_order', { p_order_id: o.order_id }))).toBe(
      'invalid_transition'
    );

    const unpaid = await create();
    expect(await codeOf(rpc(OWNER, 'cancel_order', { p_order_id: unpaid.order_id }))).toBe(
      'invalid_transition'
    );

    const cash = await rpc<{ order_id: string }>(OWNER, 'create_cash_order', {
      p_lines: [{ item_id: 'kopio', qty: 1 }]
    });
    expect(await rpc(OWNER, 'cancel_order', { p_order_id: cash.order_id })).toMatchObject({
      refund_required: true // the cash was handed over
    });
    const unpaidCash = await rpc<{ order_id: string }>(OWNER, 'create_cash_order', {
      p_lines: [{ item_id: 'kopio', qty: 1 }],
      p_cash_received: false
    });
    expect(await rpc(OWNER, 'cancel_order', { p_order_id: unpaidCash.order_id })).toMatchObject({
      refund_required: false
    });
  });

  it('create_cash_order works while online ordering is paused but rejects sold-out items', async () => {
    await rpc(OWNER, 'set_online_paused', { p_paused: true });
    await expect(
      rpc(OWNER, 'create_cash_order', { p_lines: [{ item_id: 'kopio', qty: 1 }] })
    ).resolves.toMatchObject({
      order_no: 'A001'
    });
    expect(
      await codeOf(rpc(OWNER, 'create_cash_order', { p_lines: [{ item_id: 'almond', qty: 1 }] }))
    ).toBe('item_sold_out');
  });

  it('get_today_stats sums paid orders, excludes cancelled and unpaid', async () => {
    const a = await paidOrder(); // 1500 duitnow
    await paidOrder(); // 1500 duitnow
    await create(); // unpaid, ignored
    await rpc(OWNER, 'create_cash_order', { p_lines: [{ item_id: 'kopio', qty: 2 }] }); // 1000 cash
    await rpc(OWNER, 'cancel_order', { p_order_id: a.order_id });

    const s = await rpc<Record<string, unknown>>(OWNER, 'get_today_stats', {});
    expect(s).toMatchObject({
      order_count: 2,
      gross_sen: 2500,
      online_sen: 1500,
      duitnow_sen: 1500,
      tng_sen: 0,
      cash_sen: 1000,
      avg_sen: 1250,
      cancelled_count: 1,
      cancelled_sen: 1500
    });
    expect(s.top_items).toEqual([
      { name: 'Kopi-O', qty: 2 },
      { name: 'Latte', qty: 1 }
    ]);
    expect((s.by_hour as unknown[]).length).toBeGreaterThan(0);
  });
});
