/** Order status lifecycle (mirrors the public.order_status enum). */
export const ORDER_STATUSES = [
  'awaiting_payment',
  'received',
  'preparing',
  'ready',
  'collected',
  'expired',
  'cancelled'
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** No further changes will happen: stop polling. */
export const TERMINAL_STATUSES: readonly OrderStatus[] = ['collected', 'expired', 'cancelled'];

export function isTerminal(s: OrderStatus): boolean {
  return TERMINAL_STATUSES.includes(s);
}

/** Staff board columns. The board only ever receives PAID orders (RLS). */
export const BOARD_COLUMNS = [
  { key: 'new', status: 'received', label: 'staff.col.new' },
  { key: 'preparing', status: 'preparing', label: 'staff.col.preparing' },
  { key: 'ready', status: 'ready', label: 'staff.col.ready' },
  { key: 'done', status: 'collected', label: 'staff.col.done' }
] as const;

export type PaymentMethod = 'tng' | 'fpx' | 'cash';
