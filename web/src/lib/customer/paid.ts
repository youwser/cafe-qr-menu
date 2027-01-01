/**
 * Paying twice (outside review H1): which basket does a paid order account for?
 * Pure rules; basket.svelte.ts applies them. "Same basket" means the same items, options,
 * quantities and item notes. Name, order note and payment method do not count.
 */
import type { CartLine } from '#lib/cart/cart.ts';
import type { OrderStatus } from '#lib/status.ts';
import { CART_TTL_MS, type RecentOrder } from './persist.ts';

/** Money was taken and the order stands. */
export const PAID_STATUSES: readonly OrderStatus[] = [
  'received',
  'preparing',
  'ready',
  'collected'
];
/** How long an order counts as recent: as long as a saved basket can live. */
export const REPEAT_WINDOW_MS = CART_TTL_MS;

const key = (l: readonly unknown[]) => JSON.stringify(l);
const lineKey = (l: CartLine) =>
  key([
    l.item_id,
    l.options.temp ?? '',
    l.options.size ?? '',
    l.options.sugar ?? '',
    [...(l.options.extras ?? [])].sort().join('+'),
    l.note ?? ''
  ]);

/** Quantity per distinct line. */
function counts(lines: readonly CartLine[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of lines) m.set(lineKey(l), (m.get(lineKey(l)) ?? 0) + l.qty);
  return m;
}

/** The same, read back from a checkoutSignature() (persist.ts). null if unreadable. */
function signatureCounts(signature: string): Map<string, number> | null {
  try {
    const [lines] = JSON.parse(signature) as [[string, number, ...unknown[]][]];
    const m = new Map<string, number>();
    for (const [id, qty, ...rest] of lines) {
      const k = key([id, ...rest]);
      m.set(k, (m.get(k) ?? 0) + qty);
    }
    return m.size ? m : null;
  } catch {
    return null;
  }
}

/** A stable name for a basket's contents (to remember "yes, order it again"). */
export const basketKey = (lines: readonly CartLine[]): string => key([...counts(lines)].sort());

/**
 * The basket with a paid order's items taken out: [] when it was exactly that order, the
 * newly added lines when more was put in afterwards, and null when the basket does not
 * hold the whole order (it is a different one: leave it alone).
 */
export function subtractPaid(lines: readonly CartLine[], signature: string): CartLine[] | null {
  const paid = signatureCounts(signature);
  if (!paid) return null;
  const have = counts(lines);
  for (const [k, qty] of paid) if ((have.get(k) ?? 0) < qty) return null;
  const left: CartLine[] = [];
  for (const l of lines) {
    const k = lineKey(l);
    const take = Math.min(l.qty, paid.get(k) ?? 0);
    paid.set(k, (paid.get(k) ?? 0) - take);
    if (l.qty > take) left.push({ ...l, qty: l.qty - take });
  }
  return left;
}

/** Recent orders for exactly this basket that may have been paid: ask the server first. */
export function sameBasketOrders(
  list: readonly RecentOrder[],
  lines: readonly CartLine[],
  now: number
): RecentOrder[] {
  if (!lines.length) return [];
  const mine = basketKey(lines);
  return list.filter((r) => {
    if (r.status === 'cancelled' || now - r.createdAt > REPEAT_WINDOW_MS) return false;
    const c = signatureCounts(r.signature);
    return !!c && key([...c].sort()) === mine;
  });
}

/** The newest recent PAID order for exactly this basket. */
export function paidRepeat(
  list: readonly RecentOrder[],
  lines: readonly CartLine[],
  now: number
): RecentOrder | null {
  return sameBasketOrders(list, lines, now).find((r) => PAID_STATUSES.includes(r.status)) ?? null;
}
