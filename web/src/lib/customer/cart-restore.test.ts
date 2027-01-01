import { describe, expect, it } from 'vitest';
import { CartStore } from './cart.svelte.ts';

function memory() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k)
  };
}

const latte = { item_id: 'latte', qty: 1, options: { temp: 'iced' as const }, note: null };
const croissant = { item_id: 'croissant', qty: 2, options: {}, note: null };
const tea = { item_id: 'tehtarik', qty: 1, options: {}, note: null };

describe('CartStore.restore (Undo after removing a line)', () => {
  it('puts the line back at its old position', () => {
    const c = new CartStore(memory());
    c.add(latte);
    c.add(croissant);
    c.add(tea);
    const removed = c.lines[1]!;
    c.remove(1);
    expect(c.restore(1, removed)).toBe(true);
    expect(c.lines.map((l) => l.item_id)).toEqual(['latte', 'croissant', 'tehtarik']);
    expect(c.lines[1]!.qty).toBe(2);
  });

  it('merges into an identical line added in the meantime', () => {
    const c = new CartStore(memory());
    c.add(latte);
    c.remove(0);
    c.add(latte);
    expect(c.restore(0, latte)).toBe(true);
    expect(c.lines).toHaveLength(1);
    expect(c.lines[0]!.qty).toBe(2);
  });
});
