/** Refund tracking, cancelling a collected order, and the end-of-day figures. */
import { beforeEach, describe, expect, it } from 'vitest';
import { ANON, asAdmin, errorOf, OWNER, resetDb, rpc, STRANGER } from './helpers/db.ts';
import { deliver, FakeHitPay, paidBody, place } from './helpers/hitpay-flow.ts';

beforeEach(resetDb);

const codeOf = async (p: Promise<unknown>) => (await errorOf(p))?.message ?? null;
const cancel = (id: string) =>
  rpc<{ status: string; total_sen: number; refund_required: boolean }>(OWNER, 'cancel_order', {
    p_order_id: id
  });
const done = (id: string) => rpc(OWNER, 'mark_refund_done', { p_order_id: id });
const undo = (id: string) => rpc(OWNER, 'undo_mark_refund_done', { p_order_id: id });
const owed = () => rpc<Record<string, unknown>[]>(OWNER, 'list_refunds_owed');
const stats = () => rpc<Record<string, number>>(OWNER, 'get_today_stats');

async function cash(received = true, item = 'kopio') {
  const r = await rpc<{ order_id: string }>(OWNER, 'create_cash_order', {
    p_lines: [{ item_id: item, qty: 1 }],
    p_pickup_name: 'Cash Lim',
    p_cash_received: received
  });
  return r.order_id;
}
async function online() {
  const gw = new FakeHitPay();
  const o = await place(gw);
  await deliver(gw, paidBody(o));
  return o.id;
}
const refund = async (id: string) =>
  (
    await asAdmin(`select status, refund_status, refund_sen from public.orders where id = $1`, [id])
  )[0];

describe('cancel_order and refunds', () => {
  it('money received (online, or cash handed over) is owed; unpaid cash is not', async () => {
    const [a, b, c] = [await online(), await cash(true), await cash(false)];
    expect(await cancel(a)).toEqual({ status: 'cancelled', total_sen: 800, refund_required: true });
    expect(await cancel(b)).toEqual({ status: 'cancelled', total_sen: 500, refund_required: true });
    expect(await cancel(c)).toEqual({
      status: 'cancelled',
      total_sen: 500,
      refund_required: false
    });
    expect(await refund(a)).toEqual({
      status: 'cancelled',
      refund_status: 'owed',
      refund_sen: 800
    });
    expect(await refund(c)).toEqual({ status: 'cancelled', refund_status: null, refund_sen: null });
    expect(await owed()).toEqual([
      {
        order_id: a,
        order_no: 'A001',
        business_date: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
        pickup_name: 'Mei Ling',
        payment_method: 'tng',
        refund_sen: 800,
        items: null
      },
      expect.objectContaining({ order_id: b, payment_method: 'cash', refund_sen: 500 })
    ]);
  });

  it('a collected order: today and yesterday yes, the day before no', async () => {
    for (const [days, ok] of [
      [0, true],
      [1, true],
      [2, false]
    ] as const) {
      const id = await cash();
      await asAdmin(
        `update public.orders set status = 'collected',
                business_date = private.business_date(now()) - $2::int, order_no = 'Z00' || $2
          where id = $1`,
        [id, days]
      );
      expect(await codeOf(cancel(id)), `${days} days`).toBe(ok ? null : 'invalid_transition');
    }
    // an OPEN order may be cancelled whatever its age
    const old = await cash();
    await asAdmin(
      `update public.orders set business_date = business_date - 9, order_no = 'Z09' where id = $1`,
      [old]
    );
    expect(await codeOf(cancel(old))).toBeNull();
  });

  it('two cancels at once: one wins, one refund', async () => {
    const id = await online();
    const r = await Promise.all([codeOf(cancel(id)), codeOf(cancel(id)), codeOf(cancel(id))]);
    expect(r.filter((x) => x === null)).toHaveLength(1);
    expect(await owed()).toHaveLength(1);
  });

  it('done, undo within 60 s, not after; wrong order states are refused', async () => {
    const id = await online();
    expect(await codeOf(done(id))).toBe('invalid_transition'); // not cancelled
    await cancel(id);
    expect(await codeOf(undo(id))).toBe('stale_status'); // not done yet
    await done(id);
    expect(await owed()).toEqual([]);
    expect(await codeOf(done(id))).toBe('invalid_transition');
    await undo(id);
    expect(await owed()).toHaveLength(1);
    await done(id);
    await asAdmin(`update public.orders set refund_done_at = now() - interval '61 seconds'`);
    expect(await codeOf(undo(id))).toBe('stale_status');
    expect(await refund(id)).toMatchObject({ refund_status: 'done' });
  });

  it('the table refuses impossible refunds', async () => {
    const id = await online();
    for (const set of [
      `refund_done_sen = 1`, // given back, but nothing to give back
      `refund_status = 'owed', refund_sen = 500, refund_done_sen = 500`, // that is done
      `refund_status = 'done', refund_sen = 500, refund_done_at = now()`, // done, but 0 given
      `status = 'cancelled', refund_status = 'owed'`, // no amount
      `status = 'cancelled', refund_status = 'owed', refund_sen = 801`, // more than was paid
      `status = 'cancelled', refund_status = 'done', refund_sen = 800` // when?
    ]) {
      const e = await errorOf(asAdmin(`update public.orders set ${set} where id = $1`, [id]));
      expect(e?.code, set).toBe('23514');
    }
  });
});

describe('refund_order_item: one item back, the rest of the order stays', () => {
  const giveBack = (id: string, line: number, qty: number, already: number, who = OWNER) =>
    rpc<{ status: string; refund_sen: number; owed_sen: number }>(who, 'refund_order_item', {
      p_order_id: id,
      p_line_no: line,
      p_qty: qty,
      p_already: already
    });
  /** 3 kopio (500 each) + 1 croissant (800) = 2300, cash in hand */
  async function big(received = true) {
    const r = await rpc<{ order_id: string }>(OWNER, 'create_cash_order', {
      p_lines: [
        { item_id: 'kopio', qty: 3 },
        { item_id: 'croissant', qty: 1 }
      ],
      p_cash_received: received
    });
    return r.order_id;
  }

  it('owes that amount, keeps the order, and the figures count what she keeps', async () => {
    const id = await big();
    expect(await giveBack(id, 1, 2, 0)).toEqual({
      status: 'received',
      refund_sen: 1000,
      owed_sen: 1000
    });
    expect(await owed()).toEqual([
      expect.objectContaining({
        order_id: id,
        refund_sen: 1000,
        items: [{ name: expect.stringContaining('Kopi'), qty: 2 }]
      })
    ]);
    expect(await stats()).toMatchObject({
      order_count: 1,
      gross_sen: 1300,
      refund_owed_sen: 1000
    });
    // the order goes on as usual
    await rpc(OWNER, 'advance_order', { p_order_id: id, p_from: 'received' });
    expect(await refund(id)).toMatchObject({ status: 'preparing', refund_status: 'owed' });
  });

  it('a double tap or a second iPad gives back once', async () => {
    const id = await big();
    const r = await Promise.all([1, 2, 3].map(() => codeOf(giveBack(id, 1, 1, 0))));
    expect(r.filter((x) => x === null)).toHaveLength(1);
    expect(r.filter((x) => x === 'stale_status')).toHaveLength(2);
    expect(await refund(id)).toMatchObject({ refund_sen: 500 });
  });

  it('never more than was bought; no such line; nonsense amounts', async () => {
    const id = await big();
    for (const [line, qty] of [
      [1, 4],
      [1, 0],
      [1, -1],
      [2, 2],
      [9, 1]
    ] as const) {
      expect(await codeOf(giveBack(id, line, qty, 0)), `${line}/${qty}`).toBe('invalid_qty');
    }
    expect(await refund(id)).toMatchObject({ refund_status: null, refund_sen: null });
  });

  it('the last item cancels the order; then there is nothing left to give back', async () => {
    const id = await big();
    await giveBack(id, 1, 3, 0);
    expect(await giveBack(id, 2, 1, 0)).toMatchObject({ status: 'cancelled', owed_sen: 2300 });
    expect(await codeOf(cancel(id))).toBe('invalid_transition');
    expect(await codeOf(giveBack(id, 1, 1, 3))).toBe('invalid_transition');
    expect(await owed()).toEqual([expect.objectContaining({ refund_sen: 2300, items: null })]);
  });

  it('one item given back, then another, then the whole order: only the rest is owed', async () => {
    const id = await big();
    await giveBack(id, 1, 1, 0);
    await done(id);
    expect(await owed()).toEqual([]);
    expect(await giveBack(id, 2, 1, 0)).toMatchObject({ owed_sen: 800 });
    expect(await owed()).toEqual([expect.objectContaining({ refund_sen: 800 })]);
    await done(id);
    await undo(id); // only the 800 is owed again, not the first 500
    expect(await owed()).toEqual([expect.objectContaining({ refund_sen: 800 })]);
    await done(id);
    await cancel(id);
    expect(await owed()).toEqual([expect.objectContaining({ refund_sen: 1000 })]);
    await done(id);
    expect(await refund(id)).toEqual({
      status: 'cancelled',
      refund_status: 'done',
      refund_sen: 2300
    });
  });

  it('not before the cash is received, and not for an old order', async () => {
    expect(await codeOf(giveBack(await big(false), 1, 1, 0))).toBe('invalid_transition');
    const old = await big();
    await asAdmin(
      `update public.orders set status = 'collected', business_date = business_date - 2 where id = $1`,
      [old]
    );
    expect(await codeOf(giveBack(old, 1, 1, 0))).toBe('invalid_transition');
  });

  it('only the owner', async () => {
    const id = await big();
    expect((await errorOf(giveBack(id, 1, 1, 0, ANON)))?.code).toBe('42501');
    expect((await errorOf(giveBack(id, 1, 1, 0, STRANGER)))?.code).toBe('42501');
    expect(await refund(id)).toMatchObject({ refund_sen: null });
  });
});

describe('get_today_stats', () => {
  it('cash in hand, refunds done and refunds owed; sales exclude cancelled as before', async () => {
    await online(); // 800
    await cash(true); // 500 in the box
    await cash(false); // 500 not received
    const back = await cash(true, 'croissant'); // 800, refunded
    const still = await online(); // 800, owed
    const neverPaid = await cash(false);
    for (const id of [back, still, neverPaid]) await cancel(id);
    await done(back);
    expect(await stats()).toMatchObject({
      order_count: 3,
      gross_sen: 1800,
      online_sen: 800,
      cash_sen: 1000,
      cash_pending_sen: 500,
      cash_received_sen: 500,
      cancelled_count: 3,
      cancelled_sen: 2100,
      refunded_sen: 800,
      refund_owed_sen: 800
    });
  });

  it('all new figures are 0 on an empty day', async () => {
    expect(await stats()).toMatchObject({
      cash_received_sen: 0,
      refunded_sen: 0,
      refund_owed_sen: 0
    });
  });
});
