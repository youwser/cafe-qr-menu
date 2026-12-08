/**
 * Pure cart operations (no prices stored: prices are always recomputed from the
 * menu with $shared/pricing.ts for display, and by the server for payment).
 */
import type { CartLineInput } from '#lib/shared.ts';
import { LIMITS } from '#lib/shared.ts';

export type CartLine = Required<Pick<CartLineInput, 'item_id' | 'qty'>> & {
  options: NonNullable<CartLineInput['options']>;
  note: string | null;
};

/** Lines with identical item, options and note merge into one. */
export function lineKey(l: Pick<CartLine, 'item_id' | 'options' | 'note'>): string {
  const o = l.options;
  const extras = [...(o.extras ?? [])].sort().join('+');
  return [l.item_id, o.temp ?? '', o.size ?? '', o.sugar ?? '', extras, l.note ?? ''].join('|');
}

export type AddResult =
  { ok: true; cart: CartLine[] } | { ok: false; reason: 'too_many_lines' | 'qty_limit' };

export function addLine(cart: readonly CartLine[], line: CartLine): AddResult {
  const key = lineKey(line);
  const i = cart.findIndex((l) => lineKey(l) === key);
  if (i >= 0) {
    const qty = cart[i]!.qty + line.qty;
    if (qty > LIMITS.maxQty) return { ok: false, reason: 'qty_limit' };
    return { ok: true, cart: cart.map((l, j) => (j === i ? { ...l, qty } : l)) };
  }
  if (cart.length >= LIMITS.maxLines) return { ok: false, reason: 'too_many_lines' };
  if (line.qty < 1 || line.qty > LIMITS.maxQty) return { ok: false, reason: 'qty_limit' };
  return { ok: true, cart: [...cart, line] };
}

/** Change qty by delta; removes the line at 0; clamps at the max. */
export function changeQty(cart: readonly CartLine[], index: number, delta: number): CartLine[] {
  return cart.flatMap((l, i) => {
    if (i !== index) return [l];
    const qty = Math.min(LIMITS.maxQty, l.qty + delta);
    return qty <= 0 ? [] : [{ ...l, qty }];
  });
}

export function itemCount(cart: readonly CartLine[]): number {
  return cart.reduce((n, l) => n + l.qty, 0);
}
