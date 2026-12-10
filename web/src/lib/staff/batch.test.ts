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
    expect(s).toEqual([
      { key: 'latte|iced|', label: 'Iced Latte', qty: 3 },
      { key: 'kopipeng||', label: 'Kopi Peng', qty: 2 },
      { key: 'latte|hot|large', label: 'Large Latte', qty: 1 }
    ]);
  });

  it('empty when nothing is waiting', () => {
    expect(batchSummary([order('ready', [{ name: 'Latte' }])])).toEqual([]);
  });
});
