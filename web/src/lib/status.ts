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

export type PaymentMethod = 'tng' | 'duitnow' | 'cash';
