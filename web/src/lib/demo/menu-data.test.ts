import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEMO_CATEGORIES,
  DEMO_CATEGORY_NAMES,
  DEMO_FEATURED,
  DEMO_ITEMS,
  DEMO_NAMES_ZH,
  DEMO_OPTIONS
} from './menu-data.ts';

const seed = readFileSync(resolve(import.meta.dirname, '../../../../supabase/seed.sql'), 'utf8');

describe('demo menu data', () => {
  it('matches supabase/seed.sql (ids, prices and option flags)', () => {
    const rows = [
      ...seed.matchAll(
        /\('(\w+)', '(\w+)', '[^']+', '[^']*', '[^']*'::jsonb, (\d+), (true|false), (true|false), (true|false), (true|false), (true|false), '\w+', (true|false), \d+, (?:true|false)\)/g
      )
    ].map((m) => m.slice(1).join('|'));
    const demo = DEMO_ITEMS.map((i) =>
      [
        i.id,
        i.category_id,
        i.price_sen,
        i.has_temp,
        i.iced_only,
        i.has_size,
        i.has_sugar,
        i.has_extras,
        i.sold_out
      ].join('|')
    );
    expect(rows).toHaveLength(41);
    expect(demo).toEqual(rows);
    const opts = [
      ...seed.matchAll(/\('(\w+)',\s+'(temp|size|extra)',\s+'[^']+',\s+(\d+), \d+\)/g)
    ].map((m) => m.slice(1).join('|'));
    expect(DEMO_OPTIONS.map((o) => `${o.code}|${o.kind}|${o.price_sen}`)).toEqual(opts);
    expect(DEMO_CATEGORIES.map((c) => c.id)).toEqual([
      'coffee',
      'noncoffee',
      'tea',
      'special',
      'pastry',
      'addon'
    ]);
  });

  it('carries the same translated names as seed.sql', () => {
    for (const i of DEMO_ITEMS) {
      expect(seed).toContain(`'{"zh": {"name": "${DEMO_NAMES_ZH[i.id]}"}}'::jsonb`);
    }
    for (const c of DEMO_CATEGORIES) {
      const n = DEMO_CATEGORY_NAMES[c.id]!;
      expect(seed).toContain(`'${c.name}', '{"zh": "${n.zh}", "ms": "${n.ms}"}'::jsonb`);
    }
  });

  it('features the same items as seed.sql (the "Popular" row)', () => {
    // the last value of each menu_items row: featured (the seed's picks for a fresh menu)
    const seeded = [...seed.matchAll(/^ {2}\('(\w+)', '\w+', .*, \d+, (true|false)\),?$/gm)]
      .filter((m) => m[2] === 'true')
      .map((m) => m[1])
      .sort();
    expect([...DEMO_FEATURED].sort()).toEqual(seeded);
    expect(seeded).toHaveLength(5);
    expect(
      DEMO_ITEMS.filter((i) => i.featured)
        .map((i) => i.id)
        .sort()
    ).toEqual(seeded);
  });
});
