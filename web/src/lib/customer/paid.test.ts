import { describe, expect, it } from 'vitest';
import { checkoutSignature, type RecentOrder } from './persist.ts';
import { paidRepeat, REPEAT_WINDOW_MS, sameBasketOrders, subtractPaid } from './paid.ts';
import type { CartLine } from '#lib/cart/cart.ts';

const latte: CartLine = { item_id: 'latte', qty: 1, options: { temp: 'iced' }, note: null };
const puff: CartLine = { item_id: 'currypuff', qty: 2, options: {}, note: null };
const cake: CartLine = { item_id: 'basque', qty: 1, options: {}, note: null };

const sig = (lines: CartLine[], name = 'Aiman', method: 'tng' | 'duitnow' = 'tng') =>
  checkoutSignature({ lines, pickup_name: name, note: null, method });

const order = (patch: Partial<RecentOrder> = {}): RecentOrder => ({
  token: 'a'.repeat(48),
  createdAt: 1_000_000,
  expiresAt: new Date(2_000_000).toISOString(),
  redirectUrl: '/pay',
  method: 'tng',
  totalSen: 1700,
  signature: sig([latte, puff]),
  orderNo: 'A013',
  status: 'received',
  ...patch
});

describe('subtractPaid', () => {
  it('empties a basket that is exactly the paid order, in any line order', () => {
    expect(subtractPaid([puff, latte], sig([latte, puff]))).toEqual([]);
  });
  it('keeps what was added after paying', () => {
    expect(subtractPaid([latte, puff, cake], sig([latte, puff]))).toEqual([cake]);
    expect(subtractPaid([latte, { ...puff, qty: 3 }], sig([latte, puff]))).toEqual([
      { ...puff, qty: 1 }
    ]);
  });
  it('never touches a different basket', () => {
    expect(subtractPaid([latte], sig([latte, puff]))).toBeNull();
    expect(subtractPaid([latte, cake], sig([latte, puff]))).toBeNull();
    expect(subtractPaid([{ ...latte, options: { temp: 'hot' } }, puff], sig([latte, puff]))).toBe(
      null
    );
    expect(subtractPaid([], sig([latte]))).toBeNull();
    expect(subtractPaid([latte], 'junk')).toBeNull();
  });
});

describe('same basket', () => {
  it('ignores name and payment method', () => {
    const rec = order({ signature: sig([latte, puff], 'Other', 'duitnow') });
    expect(sameBasketOrders([rec], [latte, puff], 1_100_000)).toEqual([rec]);
    expect(paidRepeat([rec], [latte, puff], 1_100_000)).toEqual(rec);
  });
  it('checks unpaid and expired orders too, not cancelled or old ones', () => {
    for (const status of ['awaiting_payment', 'expired', 'collected'] as const) {
      expect(sameBasketOrders([order({ status })], [latte, puff], 1_100_000)).toHaveLength(1);
    }
    expect(sameBasketOrders([order({ status: 'cancelled' })], [latte, puff], 1_100_000)).toEqual(
      []
    );
    expect(sameBasketOrders([order()], [latte, puff], 1_000_001 + REPEAT_WINDOW_MS)).toEqual([]);
    expect(paidRepeat([order({ status: 'expired' })], [latte, puff], 1_100_000)).toBeNull();
  });
});
