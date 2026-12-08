import { describe, expect, it } from 'vitest';
import { addLine, changeQty, itemCount, type CartLine } from './cart';

const latte = (qty = 1, extras: string[] = []): CartLine => ({
  item_id: 'latte',
  qty,
  options: { temp: 'iced', extras },
  note: null
});

describe('cart', () => {
  it('merges identical lines regardless of extras order', () => {
    let r = addLine([], latte(1, ['vanilla', 'oat_milk']));
    if (!r.ok) throw new Error();
    r = addLine(r.cart, latte(2, ['oat_milk', 'vanilla']));
    expect(r.ok && r.cart).toEqual([latte(3, ['vanilla', 'oat_milk'])]);
  });

  it('enforces qty and line limits', () => {
    const r = addLine([latte(19)], latte(2));
    expect(r).toEqual({ ok: false, reason: 'qty_limit' });
    const full = Array.from({ length: 30 }, (_, i) => ({ ...latte(), note: `n${i}` }));
    expect(addLine(full, latte())).toEqual({ ok: false, reason: 'too_many_lines' });
  });

  it('changeQty removes at zero and clamps at 20', () => {
    expect(changeQty([latte(1)], 0, -1)).toEqual([]);
    expect(changeQty([latte(19)], 0, 5)[0]!.qty).toBe(20);
    expect(itemCount([latte(2), latte(3, ['vanilla'])])).toBe(5);
  });
});
