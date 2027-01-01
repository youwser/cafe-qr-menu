import { describe, expect, it } from 'vitest';
import { pillOrders, type RecentOrder } from './persist.ts';

const rec = (token: string, status: RecentOrder['status'], orderNo: string | null) =>
  ({ token, status, orderNo, createdAt: Date.now() }) as RecentOrder;

describe('unfinished orders in the menu', () => {
  it('lists every order being made or ready, newest first', () => {
    const list = [
      rec('c', 'ready', 'A014'),
      rec('x', 'collected', 'A012'),
      rec('u', 'awaiting_payment', null),
      rec('a', 'preparing', 'A013')
    ];
    expect(pillOrders(list).map((r) => r.token)).toEqual(['c', 'a']);
  });
});
