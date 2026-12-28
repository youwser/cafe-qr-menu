import { expect, it } from 'vitest';
import { DEMO_ITEMS } from '#lib/demo/menu-data.ts';
import { QUICK_PICKS } from './menu.ts';

it('every quick pick is a real menu id', () => {
  const ids = new Set(DEMO_ITEMS.map((i) => i.id));
  expect(QUICK_PICKS.filter((id) => !ids.has(id))).toEqual([]);
});
