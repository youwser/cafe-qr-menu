/**
 * Two orders that look like one person ordering twice: same name, same items and options,
 * within half an hour. The app cannot know, so it only tells the owner to ask. No name
 * (most cash orders) = no warning: two strangers may well want the same kopi.
 */
import type { BoardOrder } from './types.ts';

export const TWIN_WINDOW_MS = 30 * 60_000;

function fingerprint(o: BoardOrder): string | null {
  const name = o.pickup_name?.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!name) return null;
  const lines = o.items.map((l) =>
    JSON.stringify([
      l.item_id ?? l.name,
      l.qty,
      l.options?.temp ?? '',
      l.options?.size ?? '',
      l.options?.sugar ?? '',
      [...(l.options?.extras ?? [])].sort()
    ])
  );
  return JSON.stringify([name, lines.sort()]);
}

/** Later order id -> the number of the earlier one it repeats. */
export function twinsOf(orders: readonly BoardOrder[]): Map<string, string> {
  const last = new Map<string, BoardOrder>();
  const out = new Map<string, string>();
  const live = orders.filter((o) => o.status !== 'cancelled');
  for (const o of [...live].sort((a, b) => Date.parse(a.paid_at) - Date.parse(b.paid_at))) {
    const key = fingerprint(o);
    if (!key) continue;
    const before = last.get(key);
    if (before && Date.parse(o.paid_at) - Date.parse(before.paid_at) <= TWIN_WINDOW_MS) {
      out.set(o.id, before.order_no);
    }
    last.set(key, o);
  }
  return out;
}
