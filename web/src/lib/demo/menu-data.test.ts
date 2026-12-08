import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEMO_CATEGORIES, DEMO_ITEMS, DEMO_OPTIONS } from './menu-data.ts';

const seed = readFileSync(resolve(import.meta.dirname, '../../../../supabase/seed.sql'), 'utf8');

describe('demo menu data', () => {
  it('matches supabase/seed.sql (ids, prices and option flags)', () => {
    const rows = [
      ...seed.matchAll(
        /\('(\w+)', '(\w+)', '[^']+', '[^']*', '[^']*'::jsonb, (\d+), (true|false), (true|false), (true|false), (true|false), (true|false), '\w+', (true|false), \d+\)/g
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
});
