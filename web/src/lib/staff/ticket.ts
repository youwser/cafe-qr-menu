/**
 * Manual cash order ("ticket") helpers. Lines reuse the customer cart model
 * (#lib/cart/cart.ts): item id + options + qty + note, never prices. Totals shown on
 * the iPad come from the shared pricing mirror; the server prices the real order.
 */
import type { CartLine } from '#lib/cart/cart.ts';
import {
  OrderError,
  priceLines,
  type CartLineInput,
  type PricingCatalog,
  type PricingItem,
  type Size,
  type Sugar,
  type Temp
} from '#lib/shared.ts';

export interface OptionSelection {
  temp: Temp;
  size: Size;
  sugar: Sugar;
  extras: string[];
}

type Flags = Pick<PricingItem, 'has_temp' | 'has_size' | 'has_sugar' | 'has_extras'>;

/** True if tapping the item should open the options panel. */
export function hasChoices(item: Flags): boolean {
  return item.has_temp || item.has_size || item.has_sugar || item.has_extras;
}

export function defaultSelection(): OptionSelection {
  return { temp: 'hot', size: 'regular', sugar: 100, extras: [] };
}

/**
 * Options to SEND for an item: only the groups the item supports (the server rejects
 * options an item does not allow). Extras sorted for stable line merging.
 */
export function optionsFor(
  item: Flags,
  sel: OptionSelection
): NonNullable<CartLineInput['options']> {
  const o: NonNullable<CartLineInput['options']> = {};
  if (item.has_temp) o.temp = sel.temp;
  if (item.has_size) o.size = sel.size;
  if (item.has_sugar) o.sugar = sel.sugar;
  if (item.has_extras && sel.extras.length) o.extras = [...sel.extras].sort();
  return o;
}

export function toWireLines(lines: readonly CartLine[]): CartLineInput[] {
  return lines.map((l) => {
    const out: CartLineInput = { item_id: l.item_id, qty: l.qty };
    if (Object.keys(l.options).length) out.options = l.options;
    if (l.note) out.note = l.note;
    return out;
  });
}

export interface TicketQuote {
  totalSen: number;
  lineTotals: number[];
  error: OrderError | null;
}

/** Display-only quote. Sold-out lines are reported as an error (the server rejects them). */
export function quoteTicket(lines: readonly CartLine[], catalog: PricingCatalog): TicketQuote {
  if (lines.length === 0) return { totalSen: 0, lineTotals: [], error: null };
  try {
    const priced = priceLines(toWireLines(lines), catalog);
    return {
      totalSen: priced.total_sen,
      lineTotals: priced.lines.map((l) => l.line_total_sen),
      error: null
    };
  } catch (e) {
    const error = e instanceof OrderError ? e : new OrderError('invalid_cart');
    try {
      const priced = priceLines(toWireLines(lines), catalog, { allowSoldOut: true });
      return {
        totalSen: priced.total_sen,
        lineTotals: priced.lines.map((l) => l.line_total_sen),
        error
      };
    } catch {
      return { totalSen: 0, lineTotals: lines.map(() => 0), error };
    }
  }
}

export interface CashRequest {
  id: string;
  ticket: string;
}

/**
 * The id sent with a cash order. The same ticket tried again (a lost reply) keeps it, so
 * only one order is made; a changed ticket takes a new one (the server refuses a reused id).
 */
export function requestFor(
  last: CashRequest | null,
  input: { lines: unknown; pickupName: string | null; note: string | null }
): CashRequest {
  const ticket = JSON.stringify([input.lines, input.pickupName, input.note]);
  return last?.ticket === ticket ? last : { id: crypto.randomUUID(), ticket };
}
