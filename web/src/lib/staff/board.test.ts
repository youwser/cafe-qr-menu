import { describe, expect, it } from 'vitest';
import type { OrderStatus } from '#lib/status.ts';
import { BOARD_TABS, ordersForTab } from './store.svelte.ts';
import type { BoardOrder } from './types.ts';

const TODAY = '2026-12-18';
function order(no: string, status: OrderStatus, paidMin: number): BoardOrder {
  const at = new Date(Date.UTC(2026, 11, 18, 4, 0, 0) + paidMin * 60_000).toISOString();
  return {
    id: no,
    order_no: no,
    business_date: TODAY,
    status,
    payment_method: 'tng',
    total_sen: 1000,
    pickup_name: no,
    note: null,
    created_at: at,
    paid_at: at,
    status_updated_at: at,
    cash_pending: false,
    items: []
  };
}

describe('"All open" tab (rush): one list, no tab switching', () => {
  const orders = [
    order('A003', 'preparing', 3),
    order('A001', 'ready', 1),
    order('A005', 'collected', 0),
    order('A002', 'received', 2),
    order('A004', 'cancelled', 4),
    order('A006', 'received', 6)
  ];

  it('is one of the board tabs', () => {
    expect(BOARD_TABS).toContain('open');
  });

  it('holds every order still to be made or handed over, oldest first', () => {
    expect(ordersForTab(orders, 'open', TODAY).map((o) => o.order_no)).toEqual([
      'A001',
      'A002',
      'A003',
      'A006'
    ]);
  });

  it('leaves the other tabs as they were', () => {
    expect(ordersForTab(orders, 'new', TODAY).map((o) => o.order_no)).toEqual(['A002', 'A006']);
    expect(ordersForTab(orders, 'ready', TODAY).map((o) => o.order_no)).toEqual(['A001']);
  });
});
