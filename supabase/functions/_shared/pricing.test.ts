import { describe, expect, it } from 'vitest';
import {
  buildCatalog,
  priceLines,
  unitPriceSen,
  type PricingItem,
  type PricingOption
} from './pricing.ts';
import { OrderError } from './validation.ts';

const base = {
  has_temp: false,
  iced_only: false,
  has_size: false,
  has_sugar: false,
  has_extras: false,
  sold_out: false,
  active: true
};
const items: PricingItem[] = [
  {
    ...base,
    id: 'latte',
    category_id: 'coffee',
    name: 'Latte',
    price_sen: 1200,
    has_temp: true,
    has_size: true,
    has_sugar: true,
    has_extras: true
  },
  {
    ...base,
    id: 'kopipeng',
    category_id: 'coffee',
    name: 'Kopi Peng',
    price_sen: 650,
    iced_only: true,
    has_size: true,
    has_sugar: true
  },
  { ...base, id: 'croissant', category_id: 'pastry', name: 'Butter Croissant', price_sen: 800 },
  {
    ...base,
    id: 'almond',
    category_id: 'pastry',
    name: 'Almond Croissant',
    price_sen: 1100,
    sold_out: true
  },
  { ...base, id: 'hidden', category_id: 'pastry', name: 'Hidden', price_sen: 500, active: false },
  { ...base, id: 'special', category_id: 'special', name: 'Special', price_sen: 1500 }
];
const options: PricingOption[] = [
  { code: 'iced', kind: 'temp', price_sen: 100, sort: 10, active: true },
  { code: 'large', kind: 'size', price_sen: 200, sort: 20, active: true },
  { code: 'extra_shot', kind: 'extra', price_sen: 200, sort: 30, active: true },
  { code: 'oat_milk', kind: 'extra', price_sen: 200, sort: 40, active: true },
  { code: 'vanilla', kind: 'extra', price_sen: 150, sort: 50, active: true }
];
const catalog = buildCatalog(items, options, [
  { id: 'coffee', active: true },
  { id: 'pastry', active: true },
  { id: 'special', active: false }
]);

const code = (fn: () => unknown) => {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof OrderError ? e.code : 'non-order-error';
  }
};

describe('priceLines', () => {
  it('prices base + iced + large + extras in integer sen', () => {
    const r = priceLines(
      [
        {
          item_id: 'latte',
          qty: 3,
          options: { temp: 'iced', size: 'large', extras: ['vanilla', 'extra_shot'] }
        }
      ],
      catalog
    );
    expect(r.total_sen).toBe(3 * (1200 + 100 + 200 + 200 + 150));
    expect(r.lines[0]).toEqual({
      line_no: 1,
      item_id: 'latte',
      name: 'Latte',
      unit_price_sen: 1850,
      qty: 3,
      options: { temp: 'iced', size: 'large', sugar: 100, extras: ['extra_shot', 'vanilla'] },
      note: null,
      line_total_sen: 5550
    });
    expect(Number.isInteger(r.total_sen)).toBe(true);
  });

  it('fills defaults for flagged options and adds nothing for iced-only items', () => {
    const r = priceLines(
      [
        { item_id: 'latte', qty: 1 },
        { item_id: 'kopipeng', qty: 2 }
      ],
      catalog
    );
    expect(r.lines.map((l) => l.options)).toEqual([
      { temp: 'hot', size: 'regular', sugar: 100 },
      { size: 'regular', sugar: 100 }
    ]);
    expect(r.total_sen).toBe(1200 + 1300);
  });

  it('cleans notes and treats blank as null', () => {
    const r = priceLines(
      [
        { item_id: 'croissant', qty: 1, note: '  warm   it\tup  ' },
        { item_id: 'croissant', qty: 1, note: '   ' }
      ],
      catalog
    );
    expect(r.lines.map((l) => l.note)).toEqual(['warm it up', null]);
  });

  it.each([
    [[], 'empty_cart'],
    ['nope', 'invalid_cart'],
    [Array(31).fill({ item_id: 'croissant', qty: 1 }), 'too_many_lines'],
    [[{ item_id: 'croissant', qty: 1, price_sen: 1 }], 'invalid_line'],
    [[{ item_id: 'croissant', qty: 0 }], 'invalid_qty'],
    [[{ item_id: 'croissant', qty: 21 }], 'invalid_qty'],
    [[{ item_id: 'croissant', qty: 1.5 }], 'invalid_qty'],
    [[{ item_id: 'croissant', qty: '1' }], 'invalid_qty'],
    [[{ item_id: 'ghost', qty: 1 }], 'unknown_item'],
    [[{ item_id: 'hidden', qty: 1 }], 'item_unavailable'],
    [[{ item_id: 'special', qty: 1 }], 'item_unavailable'],
    [[{ item_id: 'almond', qty: 1 }], 'item_sold_out'],
    [[{ item_id: 'croissant', qty: 1, options: { temp: 'iced' } }], 'invalid_option'],
    [[{ item_id: 'kopipeng', qty: 1, options: { temp: 'iced' } }], 'invalid_option'],
    [[{ item_id: 'latte', qty: 1, options: { sugar: 25 } }], 'invalid_option'],
    [[{ item_id: 'latte', qty: 1, options: { extras: ['vanilla', 'vanilla'] } }], 'invalid_option'],
    [[{ item_id: 'latte', qty: 1, options: { extras: ['gold'] } }], 'invalid_option'],
    [[{ item_id: 'croissant', qty: 1, note: 'x'.repeat(81) }], 'invalid_note'],
    [[{ item_id: 'croissant', qty: 1, note: 5 }], 'invalid_note']
  ])('%j -> %s', (lines, expected) => {
    expect(code(() => priceLines(lines, catalog))).toBe(expected);
  });

  it('allows sold-out items only when asked (for display)', () => {
    expect(
      priceLines([{ item_id: 'almond', qty: 1 }], catalog, { allowSoldOut: true }).total_sen
    ).toBe(1100);
  });

  it('counts note length in code points like Postgres', () => {
    expect(
      code(() => priceLines([{ item_id: 'croissant', qty: 1, note: '😀'.repeat(80) }], catalog))
    ).toBeNull();
    expect(
      code(() => priceLines([{ item_id: 'croissant', qty: 1, note: '😀'.repeat(81) }], catalog))
    ).toBe('invalid_note');
  });

  it('unitPriceSen helper', () => {
    expect(unitPriceSen(catalog, 'latte', { temp: 'iced', extras: ['oat_milk'] })).toBe(1500);
  });
});
