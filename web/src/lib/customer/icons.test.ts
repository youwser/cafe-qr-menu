import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEMO_ITEMS } from '#lib/demo/menu-data.ts';
import { ICONS, iconName } from './icons.ts';

const SEED = readFileSync(resolve(import.meta.dirname, '../../../../supabase/seed.sql'), 'utf8');
/** icon per item id from the seed's menu_items rows */
const seedIcons = new Map(
  [
    ...SEED.matchAll(
      /\('([a-z0-9_]+)', '[a-z]+', '.*?, (?:true|false), '([a-z0-9_]+)', (?:true|false), \d+, (?:true|false)\)/g
    )
  ].map((m) => [m[1]!, m[2]!])
);

describe('item line drawings (Q1)', () => {
  it('cover every kind of item on the menu', () => {
    for (const name of [
      'shot',
      'latte',
      'glass',
      'pot',
      'teacup',
      'kopi',
      'leaf',
      'choc',
      'sparkle',
      'croissant',
      'toast',
      'loaf',
      'puff',
      'cake',
      'cookie',
      'egg',
      'bottle',
      'cup',
      'lemon'
    ]) {
      expect(ICONS[name], name).toBeTruthy();
    }
    expect(new Set(Object.values(ICONS)).size).toBe(Object.keys(ICONS).length);
  });

  it('the seed and the demo menu only use drawings that exist, and the same ones', () => {
    expect(seedIcons.size).toBe(41);
    for (const [id, icon] of seedIcons) expect(ICONS[icon], `${id}: ${icon}`).toBeTruthy();
    for (const i of DEMO_ITEMS) expect(i.icon, i.id).toBe(seedIcons.get(i.id));
  });

  it('unknown names fall back to the cup', () => {
    expect(iconName('nope')).toBe('cup');
    expect(iconName('latte')).toBe('latte');
  });
});
