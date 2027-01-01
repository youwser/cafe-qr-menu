/**
 * What the customer's phone remembers (localStorage, best effort: private mode or a
 * full disk simply means nothing is remembered):
 *   - the cart draft (lines, pickup name, barista note, payment method), so a refresh
 *     or a trip to the payment page does not lose it;
 *   - recent order tokens, for the "Your order A012 · Preparing" pill and to resume
 *     an unpaid payment. Tokens never leave this device except to get_order_status.
 */
import { LIMITS, SIZES, SUGARS, TEMPS, type OnlinePaymentMethod } from '#lib/shared.ts';
import type { CartLine } from '#lib/cart/cart.ts';
import type { OrderStatus } from '#lib/status.ts';

export type KV = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function browserStorage(): KV | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function readJson(store: KV | null, key: string): unknown {
  try {
    const raw = store?.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

export function writeJson(store: KV | null, key: string, value: unknown): void {
  try {
    if (value === null) store?.removeItem(key);
    else store?.setItem(key, JSON.stringify(value));
  } catch {
    /* quota exceeded / private mode: keep going in memory */
  }
}

// ---- cart draft --------------------------------------------------------------
export const CART_KEY = 'kopi-cart-v1';
/** A forgotten cart from yesterday is more confusing than helpful. */
export const CART_TTL_MS = 12 * 60 * 60_000;

/** Away longer than this: the basket is from an earlier visit, so ask before using it. */
export const VISIT_GAP_MS = 60 * 60_000;
const LATE_NIGHT_MS = 3 * 60 * 60_000;

/** Same calendar day on this phone (or just before midnight): still today's business. */
export function isToday(then: number, now: number): boolean {
  return (
    new Date(then).toDateString() === new Date(now).toDateString() ||
    (now >= then && now - then < LATE_NIGHT_MS)
  );
}

export interface CartDraft {
  v: 1;
  lines: CartLine[];
  pickupName: string;
  note: string;
  method: OnlinePaymentMethod;
  savedAt: number;
  /** When an earlier visit left these items; null once the customer kept or built them. */
  old: number | null;
}

export function emptyDraft(now: number): CartDraft {
  return { v: 1, lines: [], pickupName: '', note: '', method: 'tng', savedAt: now, old: null };
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Keep only well-formed lines (the menu reconciliation handles the rest). */
export function parseLine(v: unknown): CartLine | null {
  if (!isObj(v) || typeof v.item_id !== 'string' || !v.item_id) return null;
  const qty = v.qty;
  if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1 || qty > LIMITS.maxQty) {
    return null;
  }
  const o = isObj(v.options) ? v.options : {};
  const options: CartLine['options'] = {};
  if (TEMPS.includes(o.temp as never)) options.temp = o.temp as CartLine['options']['temp'];
  if (SIZES.includes(o.size as never)) options.size = o.size as CartLine['options']['size'];
  if (SUGARS.includes(o.sugar as never)) options.sugar = o.sugar as CartLine['options']['sugar'];
  if (Array.isArray(o.extras) && o.extras.every((x) => typeof x === 'string')) {
    options.extras = (o.extras as string[]).slice(0, LIMITS.maxExtrasPerLine);
  }
  const note = typeof v.note === 'string' && v.note ? v.note.slice(0, 200) : null;
  return { item_id: v.item_id, qty, options, note };
}

export function parseDraft(raw: unknown, now: number): CartDraft {
  if (!isObj(raw) || raw.v !== 1 || typeof raw.savedAt !== 'number') return emptyDraft(now);
  const pickupName = typeof raw.pickupName === 'string' ? raw.pickupName.slice(0, 60) : '';
  const method = raw.method === 'duitnow' ? 'duitnow' : 'tng';
  // A forgotten cart goes, but who you are and how you pay stay: a regular should not
  // retype their name every morning.
  if (now - raw.savedAt > CART_TTL_MS || !isToday(raw.savedAt, now))
    return { ...emptyDraft(now), pickupName, method };
  const lines = (Array.isArray(raw.lines) ? raw.lines : [])
    .map(parseLine)
    .filter((l): l is CartLine => l !== null)
    .slice(0, LIMITS.maxLines);
  // asked once per visit: the question stays until answered, also after a refresh
  const asked = typeof raw.old === 'number' ? raw.old : null;
  const left = now - raw.savedAt > VISIT_GAP_MS ? raw.savedAt : null;
  return {
    v: 1,
    lines,
    pickupName,
    note: typeof raw.note === 'string' ? raw.note.slice(0, 160) : '',
    method,
    savedAt: raw.savedAt,
    old: lines.length ? (asked ?? left) : null
  };
}

// ---- recent orders -----------------------------------------------------------
export const ORDERS_KEY = 'kopi-orders-v1';
const ORDERS_MAX = 5;
const ORDERS_TTL_MS = 24 * 60 * 60_000;

export interface RecentOrder {
  token: string;
  createdAt: number;
  /** When the unpaid order stops accepting payment (ISO). */
  expiresAt: string;
  /** Where to continue paying (the gateway page). Stays on this device. */
  redirectUrl: string;
  /** RT-04: the opaque ref in the gateway's return link (/r/<returnRef>) for this order. */
  returnRef?: string;
  method: OnlinePaymentMethod;
  totalSen: number;
  /** Fingerprint of what was ordered, to reuse an unpaid order instead of a new one. */
  signature: string;
  orderNo: string | null;
  status: OrderStatus;
  /**
   * Set once a paid order has been compared with the basket (never twice, so a basket
   * built afterwards is left alone). 'removed': items were taken out and the menu / cart
   * still have to say so.
   */
  basket?: 'settled' | 'removed';
}

const TOKEN = /^[0-9a-f]{48}$/;
const RETURN_REF = /^[0-9a-f]{32}$/;

export function parseRecentOrders(raw: unknown, now: number): RecentOrder[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (r): r is RecentOrder =>
        isObj(r) &&
        typeof r.token === 'string' &&
        TOKEN.test(r.token) &&
        typeof r.createdAt === 'number' &&
        now - r.createdAt < ORDERS_TTL_MS &&
        typeof r.status === 'string'
    )
    .map((r) => {
      if (r.returnRef === undefined || RETURN_REF.test(String(r.returnRef))) return r;
      const copy = { ...r };
      delete copy.returnRef;
      return copy;
    })
    .slice(0, ORDERS_MAX);
}

/** Newest first, at most 5, deduplicated by token. */
export function upsertRecent(list: readonly RecentOrder[], rec: RecentOrder): RecentOrder[] {
  return [rec, ...list.filter((r) => r.token !== rec.token)].slice(0, ORDERS_MAX);
}

export function patchRecent(
  list: readonly RecentOrder[],
  token: string,
  patch: Partial<Pick<RecentOrder, 'orderNo' | 'status' | 'basket'>>
): RecentOrder[] {
  return list.map((r) => (r.token === token ? { ...r, ...patch } : r));
}

const PILL_STATUSES: readonly OrderStatus[] = ['received', 'preparing', 'ready'];

/** Orders to show on the menu: today's paid ones that are not finished, newest first. */
export function pillOrders(list: readonly RecentOrder[], now = Date.now()): RecentOrder[] {
  return list.filter(
    (r) => r.orderNo && PILL_STATUSES.includes(r.status) && isToday(r.createdAt, now)
  );
}

export const pillOrder = (list: readonly RecentOrder[], now?: number): RecentOrder | null =>
  pillOrders(list, now)[0] ?? null;

/** Stable fingerprint of a checkout (lines + name + note + method). */
export function checkoutSignature(body: {
  lines: readonly CartLine[];
  pickup_name: string;
  note: string | null;
  method: OnlinePaymentMethod;
}): string {
  const lines = body.lines.map((l) => [
    l.item_id,
    l.qty,
    l.options.temp ?? '',
    l.options.size ?? '',
    l.options.sugar ?? '',
    [...(l.options.extras ?? [])].sort().join('+'),
    l.note ?? ''
  ]);
  return JSON.stringify([lines, body.pickup_name, body.note ?? '', body.method]);
}

/**
 * An earlier unpaid order for the exact same checkout that can still be paid
 * (at least a minute left). Reusing it avoids duplicate orders after a back-button
 * return from the gateway or a retry after a dropped connection.
 */
export function reusableOrder(
  list: readonly RecentOrder[],
  signature: string,
  now: number
): RecentOrder | null {
  return (
    list.find(
      (r) =>
        r.signature === signature &&
        r.status === 'awaiting_payment' &&
        Date.parse(r.expiresAt) - now > 60_000
    ) ?? null
  );
}
