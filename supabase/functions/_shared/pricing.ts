/**
 * Cart pricing — TypeScript mirror of SQL private.price_lines().
 *
 * The DATABASE is authoritative: orders are always priced by private.price_lines()
 * from DB rows. This module lets the UI show identical prices and errors before
 * submitting. supabase/tests/pricing-parity.test.ts runs thousands of random carts
 * through both and fails on any difference. Change both together.
 *
 * All amounts are integer sen.
 */
import { LIMITS, OrderError, charLength, cleanText } from './validation.ts';

export type Temp = 'hot' | 'iced';
export type Size = 'regular' | 'large';
export type Sugar = 100 | 50 | 0;

export const TEMPS: readonly Temp[] = ['hot', 'iced'];
export const SIZES: readonly Size[] = ['regular', 'large'];
export const SUGARS: readonly Sugar[] = [100, 50, 0];

/** What the client sends per line. Never contains prices. */
export interface CartLineInput {
  item_id: string;
  qty: number;
  options?: {
    temp?: Temp;
    size?: Size;
    sugar?: Sugar;
    extras?: string[];
  };
  note?: string | null;
}

/** Normalised options as stored in order_items.options. */
export interface NormalizedOptions {
  temp?: Temp;
  size?: Size;
  sugar?: Sugar;
  extras?: string[];
}

/** The menu_items columns pricing needs (matches the DB row shape). */
export interface PricingItem {
  id: string;
  category_id: string;
  name: string;
  price_sen: number;
  has_temp: boolean;
  iced_only: boolean;
  has_size: boolean;
  has_sugar: boolean;
  has_extras: boolean;
  sold_out: boolean;
  active: boolean;
}

/** option_prices row. */
export interface PricingOption {
  code: string;
  kind: 'temp' | 'size' | 'extra';
  price_sen: number;
  sort: number;
  active: boolean;
}

export interface PricingCatalog {
  items: ReadonlyMap<string, PricingItem>;
  options: readonly PricingOption[];
  activeCategoryIds: ReadonlySet<string>;
}

export interface PricedLine {
  line_no: number;
  item_id: string;
  name: string;
  unit_price_sen: number;
  qty: number;
  options: NormalizedOptions;
  note: string | null;
  line_total_sen: number;
}

export interface PricedCart {
  lines: PricedLine[];
  total_sen: number;
}

export function buildCatalog(
  items: readonly PricingItem[],
  options: readonly PricingOption[],
  categories: readonly { id: string; active: boolean }[]
): PricingCatalog {
  return {
    items: new Map(items.map((i) => [i.id, i])),
    options,
    activeCategoryIds: new Set(categories.filter((c) => c.active).map((c) => c.id))
  };
}

const LINE_KEYS = new Set(['item_id', 'qty', 'options', 'note']);
const OPTION_KEYS = new Set(['temp', 'size', 'sugar', 'extras']);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Round-trip through JSON so we judge exactly what the server would receive. */
function toWire(input: unknown): unknown {
  try {
    const s = JSON.stringify(input);
    return s === undefined ? undefined : JSON.parse(s);
  } catch {
    throw new OrderError('invalid_cart');
  }
}

function optionPrice(catalog: PricingCatalog, code: string, kind: PricingOption['kind']) {
  return catalog.options.find((o) => o.code === code && o.kind === kind && o.active);
}

/** Price one line's options; throws OrderError('invalid_option') like the SQL. */
function priceOptions(
  item: PricingItem,
  rawOpts: unknown,
  ctx: string,
  catalog: PricingCatalog
): { unit: number; options: NormalizedOptions } {
  const opts = rawOpts === undefined || rawOpts === null ? {} : rawOpts;
  if (!isPlainObject(opts) || Object.keys(opts).some((k) => !OPTION_KEYS.has(k))) {
    throw new OrderError('invalid_option', ctx);
  }
  const norm: NormalizedOptions = {};
  let unit = item.price_sen;

  // temperature
  let temp: Temp | null = null;
  if ('temp' in opts) {
    if (!item.has_temp || typeof opts.temp !== 'string' || !TEMPS.includes(opts.temp as Temp)) {
      throw new OrderError('invalid_option', `${ctx}: temp`);
    }
    temp = opts.temp as Temp;
  } else if (item.has_temp) {
    temp = 'hot';
  }
  if (temp !== null) norm.temp = temp;
  if (temp === 'iced') {
    const p = optionPrice(catalog, 'iced', 'temp');
    if (!p) throw new OrderError('invalid_option', `${ctx}: temp`);
    unit += p.price_sen;
  }

  // size
  let size: Size | null = null;
  if ('size' in opts) {
    if (!item.has_size || typeof opts.size !== 'string' || !SIZES.includes(opts.size as Size)) {
      throw new OrderError('invalid_option', `${ctx}: size`);
    }
    size = opts.size as Size;
  } else if (item.has_size) {
    size = 'regular';
  }
  if (size !== null) norm.size = size;
  if (size === 'large') {
    const p = optionPrice(catalog, 'large', 'size');
    if (!p) throw new OrderError('invalid_option', `${ctx}: size`);
    unit += p.price_sen;
  }

  // sugar
  let sugar: Sugar | null = null;
  if ('sugar' in opts) {
    if (
      !item.has_sugar ||
      typeof opts.sugar !== 'number' ||
      !SUGARS.includes(opts.sugar as Sugar)
    ) {
      throw new OrderError('invalid_option', `${ctx}: sugar`);
    }
    sugar = opts.sugar as Sugar;
  } else if (item.has_sugar) {
    sugar = 100;
  }
  if (sugar !== null) norm.sugar = sugar;

  // extras
  if ('extras' in opts) {
    const extras = opts.extras;
    if (
      !item.has_extras ||
      !Array.isArray(extras) ||
      extras.length > LIMITS.maxExtrasPerLine ||
      extras.some((x) => typeof x !== 'string')
    ) {
      throw new OrderError('invalid_option', `${ctx}: extras`);
    }
    const codes = extras as string[];
    if (codes.length > 0) {
      const found = codes.map((c) => optionPrice(catalog, c, 'extra'));
      if (new Set(codes).size !== codes.length || found.some((f) => !f)) {
        throw new OrderError('invalid_option', `${ctx}: extras`);
      }
      const rows = (found as PricingOption[])
        .slice()
        .sort((a, b) => a.sort - b.sort || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
      unit += rows.reduce((sum, r) => sum + r.price_sen, 0);
      norm.extras = rows.map((r) => r.code);
    }
  }

  return { unit, options: norm };
}

/**
 * Validate and price a cart. Throws OrderError with the same code the database
 * would raise for the same input.
 */
export function priceLines(
  input: unknown,
  catalog: PricingCatalog,
  opts: { allowSoldOut?: boolean } = {}
): PricedCart {
  const lines = toWire(input);
  if (!Array.isArray(lines)) throw new OrderError('invalid_cart');
  if (lines.length === 0) throw new OrderError('empty_cart');
  if (lines.length > LIMITS.maxLines) throw new OrderError('too_many_lines');

  const out: PricedLine[] = [];
  let total = 0;

  lines.forEach((line: unknown, i: number) => {
    const lineNo = i + 1;
    const ctx = `line ${lineNo}`;

    if (!isPlainObject(line) || Object.keys(line).some((k) => !LINE_KEYS.has(k))) {
      throw new OrderError('invalid_line', ctx);
    }

    const qty = line.qty;
    if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1 || qty > LIMITS.maxQty) {
      throw new OrderError('invalid_qty', ctx);
    }

    if (typeof line.item_id !== 'string') throw new OrderError('unknown_item', ctx);
    const item = catalog.items.get(line.item_id);
    if (!item) throw new OrderError('unknown_item', ctx);
    if (!item.active || !catalog.activeCategoryIds.has(item.category_id)) {
      throw new OrderError('item_unavailable', item.id);
    }
    if (item.sold_out && !opts.allowSoldOut) throw new OrderError('item_sold_out', item.id);

    const { unit, options } = priceOptions(item, line.options, ctx, catalog);

    if ('note' in line && line.note !== null && typeof line.note !== 'string') {
      throw new OrderError('invalid_note', ctx);
    }
    const note = cleanText(line.note);
    if (note !== null && charLength(note) > LIMITS.maxNote)
      throw new OrderError('invalid_note', ctx);

    out.push({
      line_no: lineNo,
      item_id: item.id,
      name: item.name,
      unit_price_sen: unit,
      qty,
      options,
      note,
      line_total_sen: unit * qty
    });
    total += unit * qty;
  });

  return { lines: out, total_sen: total };
}

/** Unit price for one item + options (for the item sheet). Throws like priceLines. */
export function unitPriceSen(
  catalog: PricingCatalog,
  itemId: string,
  options: CartLineInput['options'] = {}
): number {
  const [line] = priceLines([{ item_id: itemId, qty: 1, options }], catalog, {
    allowSoldOut: true
  }).lines;
  return line!.unit_price_sen;
}
