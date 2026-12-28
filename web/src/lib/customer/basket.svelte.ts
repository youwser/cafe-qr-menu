/**
 * The basket and the orders already placed from it (outside review H1, paying twice).
 * Every page that can learn an order was paid ends here: menu, cart, status page, another
 * tab, app start. settleBasket() takes the paid items out of the basket, once per order.
 */
import { STATUS_POLL_MS } from '#lib/config.ts';
import { loadCustomerApi } from './api.ts';
import { cart } from './cart.svelte.ts';
import { PAID_STATUSES, REPEAT_WINDOW_MS, sameBasketOrders, subtractPaid } from './paid.ts';
import { createPayCheck } from './paycheck.ts';
import type { RecentOrder } from './persist.ts';
import { recentOrders } from './recent.svelte.ts';
import type { CustomerApi, OrderStatusView } from './types.ts';

/** A status check that takes longer than this counts as no connection. */
const CHECK_TIMEOUT_MS = 8_000;
/** While the menu or cart is open, keep asking about a young unpaid order this long. */
const WATCH_MS = 30 * 60_000;

/**
 * @param shown the order the customer is looking at right now (no notice is needed when
 *   that order empties the basket: the page itself says what happened).
 * @returns the orders whose items were taken out by this call.
 */
export function settleBasket(shown?: string): RecentOrder[] {
  recentOrders.reload();
  cart.sync();
  const taken: RecentOrder[] = [];
  for (const rec of [...recentOrders.list].reverse()) {
    if (rec.basket || !PAID_STATUSES.includes(rec.status)) continue;
    const left = subtractPaid(cart.lines, rec.signature);
    if (!left) {
      recentOrders.mark(rec.token, 'settled');
      continue;
    }
    cart.lines = left;
    if (!left.length) cart.note = '';
    cart.flush();
    recentOrders.mark(rec.token, rec.token === shown && !left.length ? 'settled' : 'removed');
    taken.push(rec);
  }
  return taken;
}

export function withTimeout<T>(p: Promise<T>, ms = CHECK_TIMEOUT_MS): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(resolve, reject).finally(() => clearTimeout(t));
  });
}

const unpaid = (r: RecentOrder) => r.status === 'awaiting_payment' || r.status === 'expired';
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- never read by the UI
const gatewayChecks = new Map<string, ReturnType<typeof createPayCheck>>();

/** The webhook may be late or lost: have the server ask the gateway (rate-limited). */
async function askGateway(api: CustomerApi, rec: RecentOrder): Promise<boolean> {
  let check = gatewayChecks.get(rec.token);
  if (!check) {
    check = createPayCheck({
      createdAt: rec.createdAt,
      ask: () => withTimeout(api.checkPayment({ token: rec.token }))
    });
    gatewayChecks.set(rec.token, check);
  }
  return check.maybe();
}

/**
 * The server's word on one order, saved on the phone. Throws when it cannot be had (the
 * caller must then not assume it is unpaid). null: the server does not know the order.
 */
export async function checkOrder(
  api: CustomerApi,
  rec: RecentOrder,
  gateway: boolean
): Promise<OrderStatusView | null> {
  let st = await withTimeout(api.getOrderStatus(rec.token));
  if (gateway && st && (st.status === 'awaiting_payment' || st.status === 'expired')) {
    if (await askGateway(api, rec)) st = (await withTimeout(api.getOrderStatus(rec.token))) ?? st;
  }
  if (st) recentOrders.update(rec.token, { orderNo: st.order_no, status: st.status });
  return st;
}

/**
 * Ask about every order that can still change (unpaid, expired but maybe paid late, or
 * being made), then settle the basket. Failures keep the last known status.
 */
export async function refreshOrders(): Promise<RecentOrder[]> {
  recentOrders.reload();
  cart.sync();
  const now = Date.now();
  const open = recentOrders.list.filter(
    (r) =>
      r.status !== 'collected' && r.status !== 'cancelled' && now - r.createdAt < REPEAT_WINDOW_MS
  );
  if (open.length) {
    const api = await loadCustomerApi();
    const mine = sameBasketOrders(open, cart.lines, now).map((r) => r.token);
    await Promise.all(
      open.map((r) => checkOrder(api, r, mine.includes(r.token)).catch(() => null))
    );
  }
  return settleBasket();
}

/**
 * While a page with the basket is open: if an unpaid order's items are still in it, keep
 * asking (the payment may be confirmed any moment). Returns the cleanup for onMount.
 */
export function watchUnpaid(): () => void {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy || document.visibilityState !== 'visible') return;
    const waiting = recentOrders.list.some(
      (r) =>
        unpaid(r) &&
        Date.now() - r.createdAt < WATCH_MS &&
        subtractPaid(cart.lines, r.signature) !== null
    );
    if (!waiting) return;
    busy = true;
    try {
      await refreshOrders();
    } finally {
      busy = false;
    }
  }, STATUS_POLL_MS);
  return () => clearInterval(timer);
}
