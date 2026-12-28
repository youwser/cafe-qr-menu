import { describe, expect, it } from 'vitest';
import { batchSummary } from './batch.ts';
import type { BoardOrder } from './types.ts';

const order = (status: BoardOrder['status'], items: Partial<BoardOrder['items'][number]>[]) =>
  ({
    status,
    items: items.map((i, n) => ({
      line_no: n + 1,
      item_id: null,
      name: 'X',
      unit_price_sen: 100,
      qty: 1,
      options: {},
      note: null,
      line_total_sen: 100,
      ...i
    }))
  }) as BoardOrder;

describe('"To make" batch summary (Q13)', () => {
  it('adds up New + Preparing by item and key options (served, size), most first', () => {
    const s = batchSummary([
      order('received', [
        { item_id: 'latte', name: 'Latte', qty: 2, options: { temp: 'iced', sugar: 50 } },
        { item_id: 'kopipeng', name: 'Kopi Peng', qty: 1, options: { size: 'regular' } }
      ]),
      order('preparing', [
        {
          item_id: 'latte',
          name: 'Latte',
          qty: 1,
          options: { temp: 'iced', extras: ['oat_milk'] }
        },
        { item_id: 'kopipeng', name: 'Kopi Peng', qty: 1, options: {} },
        { item_id: 'latte', name: 'Latte', qty: 1, options: { temp: 'hot', size: 'large' } }
      ]),
      order('ready', [{ item_id: 'latte', name: 'Latte', qty: 5, options: { temp: 'iced' } }]),
      order('collected', [{ item_id: 'croissant', name: 'Butter Croissant', qty: 9 }])
    ]);
    expect(s.map((l) => [l.label, l.qty])).toEqual([
      ['Iced Latte · Less sugar', 2],
      ['Kopi Peng', 2],
      ['Iced Latte · + Oat milk', 1],
      ['Large Latte', 1]
    ]);
  });

  it('never merges a dairy drink with an oat one; extras order does not matter', () => {
    const line = (qty: number, extras: string[], sugar?: 100 | 50 | 0) => ({
      item_id: 'matcha',
      name: 'Matcha Latte',
      qty,
      options: { temp: 'iced' as const, extras, ...(sugar === undefined ? {} : { sugar }) }
    });
    const s = batchSummary([
      order('received', [
        line(2, [], 100),
        line(1, ['oat_milk', 'vanilla']),
        line(3, ['vanilla', 'oat_milk'], 100),
        line(1, [], 0)
      ])
    ]);
    expect(s.map((l) => [l.label, l.qty])).toEqual([
      ['Iced Matcha Latte · + Oat milk · + Vanilla', 4],
      ['Iced Matcha Latte', 2],
      ['Iced Matcha Latte · No sugar', 1]
    ]);
  });

  it('empty when nothing is waiting', () => {
    expect(batchSummary([order('ready', [{ name: 'Latte' }])])).toEqual([]);
  });
});
