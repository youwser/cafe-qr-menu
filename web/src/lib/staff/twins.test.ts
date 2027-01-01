import { describe, expect, it } from 'vitest';
import { twinsOf } from './twins.ts';
import type { BoardOrder } from './types.ts';

const T = Date.parse('2027-01-15T04:00:00Z');
const order = (no: string, min: number, over: Partial<BoardOrder> = {}, item: object = {}) =>
  ({
    id: no,
    order_no: no,
    status: 'received',
    pickup_name: 'Mei',
    paid_at: new Date(T + min * 60_000).toISOString(),
    items: [{ item_id: 'latte', name: 'Latte', qty: 1, options: { temp: 'iced' }, ...item }],
    ...over
  }) as BoardOrder;
const twins = (...o: BoardOrder[]) => Object.fromEntries(twinsOf(o));

describe('the same person ordering twice', () => {
  it('points the later order at the earlier one, whatever the list order', () => {
    expect(twins(order('A002', 3), order('A001', 0))).toEqual({ A002: 'A001' });
    expect(twins(order('A001', 0), order('A002', 3, { pickup_name: ' mei ' }))).toEqual({
      A002: 'A001'
    });
    // also when the first is already made
    expect(twins(order('A001', 0, { status: 'collected' }), order('A002', 9))).toEqual({
      A002: 'A001'
    });
  });
  it('stays quiet for different names, items, no name, cancelled or much later', () => {
    const a = order('A001', 0);
    expect(twins(a, order('A002', 3, { pickup_name: 'Siti' }))).toEqual({});
    expect(twins(a, order('A002', 3, {}, { qty: 2 }))).toEqual({});
    expect(twins(a, order('A002', 3, {}, { options: { temp: 'hot' } }))).toEqual({});
    expect(twins(a, order('A002', 31))).toEqual({});
    expect(twins({ ...a, status: 'cancelled' }, order('A002', 3))).toEqual({});
    const anon = { pickup_name: null };
    expect(twins(order('A001', 0, anon), order('A002', 1, anon))).toEqual({});
  });
});
