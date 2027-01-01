import { describe, expect, it } from 'vitest';
import { DEMO_CATEGORIES, DEMO_ITEMS, DEMO_OPTIONS } from '#lib/demo/menu-data.ts';
import { buildCatalog } from '#lib/shared.ts';
import {
  cartTotal,
  payableTotal,
  defaultOptions,
  matchesQuery,
  needsOptions,
  optionChoices,
  optionParts,
  reconcileCart,
  unitPrice
} from './menu.ts';

const items = DEMO_ITEMS.map((i) => ({ ...i }));
const cat = () => buildCatalog(items, DEMO_OPTIONS, DEMO_CATEGORIES);
const byId = (id: string) => items.find((i) => i.id === id)!;

describe('customer menu helpers', () => {
  it('quick add only for items without options; explicit defaults', () => {
    expect(needsOptions(byId('croissant'))).toBe(false);
    expect(needsOptions(byId('latte'))).toBe(true);
    expect(defaultOptions(byId('latte'))).toEqual({ temp: 'hot', size: 'regular', sugar: 100 });
    expect(defaultOptions(byId('kopipeng'))).toEqual({ size: 'regular', sugar: 100 });
  });

  it('every option group has a default, so a one-tap Add (Popular row) is a valid line', () => {
    for (const i of items) {
      const o = defaultOptions(i);
      const c = optionChoices(i, DEMO_OPTIONS);
      // a group the item offers always gets the first (no surcharge) choice
      if (c.temps.length) expect(o.temp, i.id).toBe(c.temps[0]!.value);
      if (c.sizes.length) expect(o.size, i.id).toBe(c.sizes[0]!.value);
      if (c.sugars.length) expect(o.sugar, i.id).toBe(100);
      expect(o.extras, i.id).toBeUndefined(); // extras: none by default
      expect(unitPrice(cat(), { item_id: i.id, qty: 1, options: o, note: null }), i.id).toBe(
        i.price_sen
      );
    }
  });

  it('choices come from option_prices and hide inactive surcharges', () => {
    const c = optionChoices(byId('latte'), DEMO_OPTIONS);
    expect(c.temps).toEqual([
      { value: 'hot', price_sen: 0 },
      { value: 'iced', price_sen: 100 }
    ]);
    expect(c.extras.map((e) => e.value)).toEqual(['extra_shot', 'oat_milk', 'vanilla', 'hazelnut']);
    const noIced = DEMO_OPTIONS.map((o) => (o.code === 'iced' ? { ...o, active: false } : o));
    expect(optionChoices(byId('latte'), noIced).temps.map((x) => x.value)).toEqual(['hot']);
    expect(optionChoices(byId('croissant'), DEMO_OPTIONS)).toEqual({
      temps: [],
      sizes: [],
      sugars: [],
      extras: []
    });
  });

  it('prices like the server mirror', () => {
    const line = {
      item_id: 'latte',
      qty: 2,
      options: { temp: 'iced' as const, size: 'large' as const, extras: ['oat_milk'] },
      note: null
    };
    expect(unitPrice(cat(), line)).toBe(1700);
    expect(cartTotal([line, { item_id: 'kaya', qty: 1, options: {}, note: null }], cat())).toBe(
      3400 + 600
    );
  });

  it('the total to pay leaves out what cannot be ordered', () => {
    const kaya = { item_id: 'kaya', qty: 1, options: {}, note: null };
    const latte = { item_id: 'latte', qty: 1, options: {}, note: null };
    const c = cat();
    const all = cartTotal([latte, kaya], c);
    expect(payableTotal([latte, kaya], c)).toBe(all);
    const items = new Map(c.items);
    items.set('kaya', { ...items.get('kaya')!, sold_out: true });
    const soldOut = { ...c, items };
    expect(payableTotal([latte, kaya], soldOut)).toBe(all - 600);
    expect(payableTotal([latte, { ...kaya, item_id: 'gone' }], c)).toBe(all - 600);
  });

  it('reconciles a saved cart against the latest menu', () => {
    const lines = [
      { item_id: 'latte', qty: 1, options: {}, note: null },
      { item_id: 'almond', qty: 1, options: {}, note: null },
      { item_id: 'gone', qty: 1, options: {}, note: null },
      { item_id: 'croissant', qty: 1, options: { temp: 'iced' as const }, note: null }
    ];
    expect(reconcileCart(lines, cat())).toEqual([
      { index: 1, item_id: 'almond', code: 'sold_out' },
      { index: 2, item_id: 'gone', code: 'removed' },
      { index: 3, item_id: 'croissant', code: 'invalid' }
    ]);
  });

  it('search: words, accents and category names', () => {
    const latte = byId('latte');
    expect(matchesQuery(latte, 'SILKY milk')).toBe(true);
    expect(matchesQuery(latte, 'lâtte')).toBe(true);
    expect(matchesQuery(latte, 'coffee', 'Coffee')).toBe(true);
    expect(matchesQuery(latte, 'matcha')).toBe(false);
    expect(matchesQuery(latte, '  ')).toBe(true);
  });

  it('option summary', () => {
    const label = (k: string, v: string) => `${k}:${v}`;
    expect(
      optionParts({ temp: 'iced', size: 'large', sugar: 50, extras: ['vanilla'] }, label)
    ).toEqual(['temp:iced', 'size:large', 'sugar:50', '+ extra:vanilla']);
    expect(optionParts({ temp: 'hot', size: 'regular', sugar: 100 }, label)).toEqual(['temp:hot']);
  });
});
