/**
 * Pure menu helpers for the customer app: option choices per item, option summaries,
 * search, display pricing and cart reconciliation. Prices shown here come from the
 * shared pricing mirror (#lib/shared.ts); the server re-prices every order.
 */
import {
  OrderError,
  priceLines,
  SIZES,
  SUGARS,
  TEMPS,
  type NormalizedOptions,
  type OrderErrorCode,
  type PricingCatalog,
  type PricingItem,
  type PricingOption,
  type Size,
  type Sugar,
  type Temp
} from '#lib/shared.ts';
import type { CartLine } from '#lib/cart/cart.ts';
import { matchesTerm, nameRank, searchTerms } from './search.ts';

export type LineOptions = CartLine['options'];

/** "Quick picks" on the empty basket, favourites first (menu ids). */
export const QUICK_PICKS = ['kopipeng', 'croissant', 'tehtarik', 'currypuff'];

/** Items without any option go straight into the cart from the "+" button. */
export function needsOptions(item: PricingItem): boolean {
  return item.has_temp || item.has_size || item.has_sugar || item.has_extras;
}

/** Explicit defaults, so the cart line shows what the customer gets. */
export function defaultOptions(item: PricingItem): LineOptions {
  const o: LineOptions = {};
  if (item.has_temp) o.temp = 'hot';
  if (item.has_size) o.size = 'regular';
  if (item.has_sugar) o.sugar = 100;
  return o;
}

export interface Choice<T> {
  value: T;
  /** Surcharge in sen (0 = included). */
  price_sen: number;
}

export interface OptionChoices {
  temps: Choice<Temp>[];
  sizes: Choice<Size>[];
  sugars: Choice<Sugar>[];
  extras: Choice<string>[];
}

function active(options: readonly PricingOption[], code: string, kind: PricingOption['kind']) {
  return options.find((o) => o.code === code && o.kind === kind && o.active);
}

/**
 * What the item sheet offers. A surcharged choice is only offered while its
 * option_prices row is active (the server would reject it otherwise).
 */
export function optionChoices(item: PricingItem, options: readonly PricingOption[]): OptionChoices {
  const temps: Choice<Temp>[] = [];
  if (item.has_temp) {
    for (const v of TEMPS) {
      if (v === 'hot') temps.push({ value: v, price_sen: 0 });
      else {
        const p = active(options, 'iced', 'temp');
        if (p) temps.push({ value: v, price_sen: p.price_sen });
      }
    }
  }
  const sizes: Choice<Size>[] = [];
  if (item.has_size) {
    for (const v of SIZES) {
      if (v === 'regular') sizes.push({ value: v, price_sen: 0 });
      else {
        const p = active(options, 'large', 'size');
        if (p) sizes.push({ value: v, price_sen: p.price_sen });
      }
    }
  }
  const sugars: Choice<Sugar>[] = item.has_sugar
    ? SUGARS.map((v) => ({ value: v, price_sen: 0 }))
    : [];
  const extras: Choice<string>[] = item.has_extras
    ? options
        .filter((o) => o.kind === 'extra' && o.active)
        .slice()
        .sort((a, b) => a.sort - b.sort)
        .map((o) => ({ value: o.code, price_sen: o.price_sen }))
    : [];
  return { temps, sizes, sugars, extras };
}

/** Option summary parts, e.g. ["Iced", "Large", "Less sugar", "+ Oat milk"]. */
export function optionParts(
  o: NormalizedOptions | LineOptions,
  label: (kind: 'temp' | 'size' | 'sugar' | 'extra', value: string) => string,
  opts: { showHot?: boolean } = {}
): string[] {
  const parts: string[] = [];
  if (o.temp === 'iced' || (o.temp === 'hot' && opts.showHot !== false)) {
    parts.push(label('temp', o.temp));
  }
  if (o.size === 'large') parts.push(label('size', o.size));
  if (o.sugar !== undefined && o.sugar !== 100) parts.push(label('sugar', String(o.sugar)));
  for (const x of o.extras ?? []) parts.push(`+\u00a0${label('extra', x)}`);
  return parts;
}

/** Case- and accent-insensitive search over name, description and category name. */
export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function matchesQuery(
  item: {
    name: string;
    description: string;
    has_temp?: boolean;
    iced_only?: boolean;
    has_sugar?: boolean;
    i18n?: Record<string, { name?: string; description?: string }> | null;
  },
  query: string,
  categoryName = ''
): boolean {
  const q = normalize(query);
  if (!q) return true;
  // the translations too: 拿铁 finds Latte whatever the screen language
  const other = Object.values(item.i18n ?? {});
  const names = normalize([item.name, ...other.map((v) => v?.name ?? '')].join(' '));
  const rest = other.map((v) => v?.description ?? '').join(' ');
  const all = `${names} ${normalize(`${rest} ${item.description} ${categoryName}`)}`;
  return searchTerms(q).every((term) => matchesTerm(term, item, names, all));
}

/** Where a match belongs in the results (0 = its name is what they typed). */
export function searchRank(
  item: { name: string; i18n?: Record<string, { name?: string }> | null },
  query: string
): number {
  const names = [item.name, ...Object.values(item.i18n ?? {}).map((v) => v?.name ?? '')];
  return nameRank(normalize(query), names.map(normalize).filter(Boolean));
}

/** Display unit price for a cart line, or null if the line can no longer be priced. */
export function unitPrice(catalog: PricingCatalog, line: CartLine): number | null {
  try {
    const [p] = priceLines([{ ...line, qty: 1 }], catalog, { allowSoldOut: true }).lines;
    return p!.unit_price_sen;
  } catch {
    return null;
  }
}

export type LineIssueCode = 'removed' | 'unavailable' | 'sold_out' | 'invalid';

export interface LineIssue {
  index: number;
  item_id: string;
  code: LineIssueCode;
}

function issueFor(code: OrderErrorCode): LineIssueCode {
  if (code === 'unknown_item') return 'removed';
  if (code === 'item_unavailable') return 'unavailable';
  if (code === 'item_sold_out') return 'sold_out';
  return 'invalid';
}

/**
 * Check a saved cart against the latest menu, line by line, with the same rules the
 * server applies. Lines with issues must be fixed (removed/edited) before paying.
 */
export function reconcileCart(lines: readonly CartLine[], catalog: PricingCatalog): LineIssue[] {
  const issues: LineIssue[] = [];
  lines.forEach((line, index) => {
    try {
      priceLines([line], catalog);
    } catch (e) {
      const code = e instanceof OrderError ? issueFor(e.code) : 'invalid';
      issues.push({ index, item_id: line.item_id, code });
    }
  });
  return issues;
}

/** Cart total in sen for display, skipping lines that cannot be priced. */
export function cartTotal(lines: readonly CartLine[], catalog: PricingCatalog): number {
  return lines.reduce((sum, l) => sum + (unitPrice(catalog, l) ?? 0) * l.qty, 0);
}

/** What they would really pay: without the lines that cannot be ordered (sold out, removed). */
export function payableTotal(lines: readonly CartLine[], catalog: PricingCatalog): number {
  const bad = new Set(reconcileCart(lines, catalog).map((i) => i.index));
  return cartTotal(
    lines.filter((_, i) => !bad.has(i)),
    catalog
  );
}
