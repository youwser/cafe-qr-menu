/**
 * Staff app RPCs: unpaid walk-up cash orders + mark_cash_paid (and its undo,
 * undo_mark_cash_paid), the board's undo (undo_advance_order), and outstanding cash in get_today_stats.
 * Each RPC is exercised as anon, as an authenticated non-owner and as the owner.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ANON,
  LATTE_LINE,
  OWNER,
  SERVICE,
  STRANGER,
  asAdmin,
  errorOf,
  resetDb,
  rpc
} from './helpers/db.ts';

beforeEach(resetDb);

type Cash = { order_id: string; order_no: string; total_sen: number; cash_pending: boolean };

const cash = (over: Record<string, unknown> = {}) =>
  rpc<Cash>(OWNER, 'create_cash_order', {
    p_lines: [{ item_id: 'kopio', qty: 2 }],
    p_pickup_name: null,
    p_note: null,
    ...over
  });

async function codeOf(p: Promise<unknown>) {
  const e = await errorOf(p);
  return e?.hint === 'order_error' ? e.message : (e?.message ?? null);
}

async function row(id: string) {
  const [r] = await asAdmin<{ status: string; cash_pending: boolean; paid: boolean }>(
    `select status, cash_pending, paid_at is not null as paid from public.orders where id = $1`,
    [id]
  );
  return r;
}

async function paidOnlineOrder() {
  const o = await rpc<{ order_id: string; total_sen: number }>(SERVICE, 'create_online_order', {
    p_lines: [LATTE_LINE],
    p_pickup_name: 'Aisyah',
    p_note: null,
    p_method: 'tng',
    p_gateway: 'mock',
    p_rate_key: null
  });
  const ref = `mock_${o.order_id.replace(/-/g, '')}`;
  await rpc(SERVICE, 'attach_payment_ref', { p_order_id: o.order_id, p_gateway_ref: ref });
  await rpc(SERVICE, 'apply_payment_event', {
    p_provider: 'mock',
    p_event_id: `evt_${ref}`,
    p_event_type: 'payment.paid',
    p_gateway_ref: ref,
    p_amount_sen: o.total_sen,
    p_currency: 'MYR',
    p_raw: {}
  });
  return o;
}

describe('create_cash_order with p_cash_received', () => {
  it('defaults to cash received (paid badge), as before', async () => {
    const o = await cash();
    expect(o).toMatchObject({ order_no: 'A001', total_sen: 1000, cash_pending: false });
    expect(await row(o.order_id)).toEqual({ status: 'received', cash_pending: false, paid: true });
  });

  it('cash not received yet: numbered, on the board (received), flagged cash_pending', async () => {
    const o = await cash({ p_cash_received: false });
    expect(o).toMatchObject({ order_no: 'A001', cash_pending: true });
    expect(await row(o.order_id)).toEqual({ status: 'received', cash_pending: true, paid: true });
    // counted in today's stats as outstanding cash
    const seen = await rpc<Record<string, number>>(OWNER, 'get_today_stats', {});
    expect(seen).toMatchObject({ order_count: 1, cash_pending_count: 1, cash_pending_sen: 1000 });
  });

  it('prices with options on the server and ignores nothing: options are validated', async () => {
    const o = await cash({
      p_lines: [
        {
          item_id: 'latte',
          qty: 2,
          options: { temp: 'iced', size: 'large', extras: ['oat_milk'] }
        },
        { item_id: 'croissant', qty: 1 }
      ],
      p_pickup_name: '  Ahmad ',
      p_note: 'At the window',
      p_cash_received: false
    });
    expect(o.total_sen).toBe(2 * (1200 + 100 + 200 + 200) + 800);
    expect(
      await codeOf(cash({ p_lines: [{ item_id: 'croissant', qty: 1, options: { temp: 'iced' } }] }))
    ).toBe('invalid_option');
    expect(await codeOf(cash({ p_lines: [{ item_id: 'latte', qty: 1, unit_price_sen: 1 }] }))).toBe(
      'invalid_line'
    );
  });

  it('works while online ordering is paused, still rejects sold-out items', async () => {
    await rpc(OWNER, 'set_online_paused', { p_paused: true });
    await expect(cash()).resolves.toMatchObject({ order_no: 'A001' });
    expect(await codeOf(cash({ p_lines: [{ item_id: 'almond', qty: 1 }] }))).toBe('item_sold_out');
  });

  it('is owner-only', async () => {
    const args = { p_lines: [{ item_id: 'kopio', qty: 1 }], p_cash_received: false };
    expect((await errorOf(rpc(ANON, 'create_cash_order', args)))?.code).toBe('42501');
    expect(await errorOf(rpc(STRANGER, 'create_cash_order', args))).toMatchObject({
      code: '42501',
      message: 'forbidden'
    });
  });

  it('the old 3-argument signature no longer exists (one unambiguous function)', async () => {
    const rows = await asAdmin<{ n: number }>(
      `select count(*)::int as n from pg_proc where proname = 'create_cash_order'`
    );
    expect(rows).toEqual([{ n: 1 }]);
  });
});

describe('mark_cash_paid', () => {
  it('clears cash_pending once, in any non-cancelled status', async () => {
    const o = await cash({ p_cash_received: false });
    await rpc(OWNER, 'advance_order', { p_order_id: o.order_id, p_from: 'received' });
    await rpc(OWNER, 'mark_cash_paid', { p_order_id: o.order_id });
    expect(await row(o.order_id)).toMatchObject({ status: 'preparing', cash_pending: false });
    expect(await codeOf(rpc(OWNER, 'mark_cash_paid', { p_order_id: o.order_id }))).toBe(
      'invalid_transition'
    );
  });

  it('also works after the order was collected', async () => {
    const o = await cash({ p_cash_received: false });
    for (const from of ['received', 'preparing', 'ready'])
      await rpc(OWNER, 'advance_order', { p_order_id: o.order_id, p_from: from });
    await rpc(OWNER, 'mark_cash_paid', { p_order_id: o.order_id });
    expect(await row(o.order_id)).toMatchObject({ status: 'collected', cash_pending: false });
  });

  it('refuses online orders, paid cash orders, cancelled orders and unknown ids', async () => {
    const online = await paidOnlineOrder();
    const paidCash = await cash();
    const cancelled = await cash({ p_cash_received: false });
    await rpc(OWNER, 'cancel_order', { p_order_id: cancelled.order_id });
    for (const id of [
      online.order_id,
      paidCash.order_id,
      cancelled.order_id,
      '00000000-0000-4000-8000-00000000ffff'
    ]) {
      expect(await codeOf(rpc(OWNER, 'mark_cash_paid', { p_order_id: id })), id).toBe(
        'invalid_transition'
      );
    }
  });

  it('is owner-only (anon: no privilege; non-owner: forbidden) and changes nothing', async () => {
    const o = await cash({ p_cash_received: false });
    expect((await errorOf(rpc(ANON, 'mark_cash_paid', { p_order_id: o.order_id })))?.code).toBe(
      '42501'
    );
    expect(
      await errorOf(rpc(STRANGER, 'mark_cash_paid', { p_order_id: o.order_id }))
    ).toMatchObject({ code: '42501', message: 'forbidden' });
    expect(await row(o.order_id)).toMatchObject({ cash_pending: true });
  });

  it('a cash_pending flag can never be set on an online order', async () => {
    const online = await paidOnlineOrder();
    const err = await errorOf(
      asAdmin(`update public.orders set cash_pending = true where id = $1`, [online.order_id])
    );
    expect(err?.message).toMatch(/orders_cash_pending_only_cash/);
  });
});

describe('undo_advance_order', () => {
  it('moves back exactly one step (preparing->received, ready->preparing, collected->ready)', async () => {
    const o = await paidOnlineOrder();
    const id = o.order_id;
    await rpc(OWNER, 'advance_order', { p_order_id: id, p_from: 'received' });
    expect(await rpc(OWNER, 'undo_advance_order', { p_order_id: id, p_from: 'preparing' })).toBe(
      'received'
    );
    for (const from of ['received', 'preparing', 'ready'])
      await rpc(OWNER, 'advance_order', { p_order_id: id, p_from: from });
    expect(await rpc(OWNER, 'undo_advance_order', { p_order_id: id, p_from: 'collected' })).toBe(
      'ready'
    );
    expect(await rpc(OWNER, 'undo_advance_order', { p_order_id: id, p_from: 'ready' })).toBe(
      'preparing'
    );
  });

  it('rejects stale undos, invalid steps, cancelled orders and expired windows', async () => {
    const o = await paidOnlineOrder();
    const id = o.order_id;
    // nothing to undo from received / cancelled / awaiting_payment
    for (const from of ['received', 'cancelled', 'awaiting_payment', 'expired']) {
      expect(await codeOf(rpc(OWNER, 'undo_advance_order', { p_order_id: id, p_from: from }))).toBe(
        'invalid_transition'
      );
    }
    // stale: status is not what the board thinks
    expect(
      await codeOf(rpc(OWNER, 'undo_advance_order', { p_order_id: id, p_from: 'preparing' }))
    ).toBe('stale_status');
    await rpc(OWNER, 'advance_order', { p_order_id: id, p_from: 'received' });
    // window passed
    await asAdmin(
      `update public.orders set status_updated_at = now() - interval '61 seconds' where id = $1`,
      [id]
    );
    expect(
      await codeOf(rpc(OWNER, 'undo_advance_order', { p_order_id: id, p_from: 'preparing' }))
    ).toBe('stale_status');
    // cancelled orders cannot be resurrected
    const c = await cash();
    await rpc(OWNER, 'advance_order', { p_order_id: c.order_id, p_from: 'received' });
    await rpc(OWNER, 'cancel_order', { p_order_id: c.order_id });
    expect(
      await codeOf(
        rpc(OWNER, 'undo_advance_order', { p_order_id: c.order_id, p_from: 'preparing' })
      )
    ).toBe('stale_status');
  });

  it('never touches unpaid (awaiting_payment) orders', async () => {
    const o = await rpc<{ order_id: string }>(SERVICE, 'create_online_order', {
      p_lines: [LATTE_LINE],
      p_pickup_name: 'x',
      p_note: null,
      p_method: 'duitnow',
      p_gateway: 'mock',
      p_rate_key: null
    });
    expect(
      await codeOf(
        rpc(OWNER, 'undo_advance_order', { p_order_id: o.order_id, p_from: 'preparing' })
      )
    ).toBe('stale_status');
  });

  it('is owner-only', async () => {
    const o = await paidOnlineOrder();
    await rpc(OWNER, 'advance_order', { p_order_id: o.order_id, p_from: 'received' });
    const args = { p_order_id: o.order_id, p_from: 'preparing' };
    expect((await errorOf(rpc(ANON, 'undo_advance_order', args)))?.code).toBe('42501');
    expect(await errorOf(rpc(STRANGER, 'undo_advance_order', args))).toMatchObject({
      code: '42501',
      message: 'forbidden'
    });
    expect(await row(o.order_id)).toMatchObject({ status: 'preparing' });
  });
});

describe('undo_mark_cash_paid', () => {
  it('puts a just-marked cash order back to not paid, once', async () => {
    const o = await cash({ p_cash_received: false });
    await rpc(OWNER, 'mark_cash_paid', { p_order_id: o.order_id });
    expect(await row(o.order_id)).toMatchObject({ cash_pending: false });
    await rpc(OWNER, 'undo_mark_cash_paid', { p_order_id: o.order_id });
    expect(await row(o.order_id)).toEqual({ status: 'received', cash_pending: true, paid: true });
    expect(await codeOf(rpc(OWNER, 'undo_mark_cash_paid', { p_order_id: o.order_id }))).toBe(
      'stale_status'
    );
    // and it can be marked paid again afterwards
    await rpc(OWNER, 'mark_cash_paid', { p_order_id: o.order_id });
    expect(await row(o.order_id)).toMatchObject({ cash_pending: false });
    const s = await rpc<Record<string, number>>(OWNER, 'get_today_stats', {});
    expect(s).toMatchObject({ cash_pending_count: 0, cash_pending_sen: 0 });
  });

  it('only within 60 s of mark_cash_paid (same window as undo_advance_order)', async () => {
    const o = await cash({ p_cash_received: false });
    await rpc(OWNER, 'mark_cash_paid', { p_order_id: o.order_id });
    await asAdmin(
      `update public.orders set cash_paid_at = now() - interval '61 seconds' where id = $1`,
      [o.order_id]
    );
    expect(await codeOf(rpc(OWNER, 'undo_mark_cash_paid', { p_order_id: o.order_id }))).toBe(
      'stale_status'
    );
    expect(await row(o.order_id)).toMatchObject({ cash_pending: false });
  });

  it('refuses cash paid at creation, online orders, cancelled orders and unknown ids', async () => {
    const online = await paidOnlineOrder();
    const paidCash = await cash();
    const cancelled = await cash({ p_cash_received: false });
    await rpc(OWNER, 'mark_cash_paid', { p_order_id: cancelled.order_id });
    await rpc(OWNER, 'cancel_order', { p_order_id: cancelled.order_id });
    for (const id of [
      online.order_id,
      paidCash.order_id,
      cancelled.order_id,
      '00000000-0000-4000-8000-00000000ffff'
    ]) {
      expect(await codeOf(rpc(OWNER, 'undo_mark_cash_paid', { p_order_id: id })), id).toBe(
        'stale_status'
      );
    }
    expect(await row(paidCash.order_id)).toMatchObject({ cash_pending: false });
    expect(await row(cancelled.order_id)).toMatchObject({
      status: 'cancelled',
      cash_pending: false
    });
  });

  it('is owner-only (anon: no privilege; non-owner: forbidden) and changes nothing', async () => {
    const o = await cash({ p_cash_received: false });
    await rpc(OWNER, 'mark_cash_paid', { p_order_id: o.order_id });
    const args = { p_order_id: o.order_id };
    expect((await errorOf(rpc(ANON, 'undo_mark_cash_paid', args)))?.code).toBe('42501');
    expect(await errorOf(rpc(STRANGER, 'undo_mark_cash_paid', args))).toMatchObject({
      code: '42501',
      message: 'forbidden'
    });
    expect(await row(o.order_id)).toMatchObject({ cash_pending: false });
  });

  it('cash_paid_at can never be set on an online order or an unpaid cash order', async () => {
    const online = await paidOnlineOrder();
    const unpaid = await cash({ p_cash_received: false });
    for (const id of [online.order_id, unpaid.order_id]) {
      const err = await errorOf(
        asAdmin(`update public.orders set cash_paid_at = now() where id = $1`, [id])
      );
      expect(err?.message, id).toMatch(/orders_cash_paid_at_only_cash/);
    }
  });
});

describe('get_today_stats outstanding cash', () => {
  it('counts unpaid cash separately; cancelled and paid-later orders drop out', async () => {
    const a = await cash({ p_cash_received: false }); // 1000 pending
    const b = await cash({ p_cash_received: false, p_lines: [{ item_id: 'croissant', qty: 1 }] });
    await cash(); // 1000 paid
    await paidOnlineOrder(); // 1500 tng
    await rpc(OWNER, 'mark_cash_paid', { p_order_id: a.order_id });
    await rpc(OWNER, 'cancel_order', { p_order_id: b.order_id });
    const s = await rpc<Record<string, number>>(OWNER, 'get_today_stats', {});
    expect(s).toMatchObject({
      order_count: 3,
      gross_sen: 3500,
      cash_sen: 2000,
      online_sen: 1500,
      cash_pending_count: 0,
      cash_pending_sen: 0,
      cancelled_count: 1,
      cancelled_sen: 800
    });
  });
});
