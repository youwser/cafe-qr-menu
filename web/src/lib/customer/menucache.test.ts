import { describe, expect, it } from 'vitest';
import type { Menu } from '#lib/api/public.ts';
import {
  MENU_CACHE_KEY,
  MENU_CACHE_MAX_AGE_MS,
  readMenuCache,
  writeMenuCache
} from './menucache.ts';
import type { KV } from './persist.ts';

const NOW = 1_900_000_000_000;

function mem(): KV & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k)
  };
}

const MENU: Menu = {
  categories: [{ id: 'coffee', name: 'Coffee', name_i18n: {}, sort: 10, active: true }],
  items: [
    {
      id: 'latte',
      category_id: 'coffee',
      name: 'Latte',
      description: '',
      i18n: {},
      icon: 'latte',
      image_url: null,
      sort: 10,
      price_sen: 1200,
      has_temp: true,
      iced_only: false,
      has_size: true,
      has_sugar: true,
      has_extras: false,
      sold_out: false,
      active: true,
      featured: true
    }
  ],
  options: [],
  settings: { business_name: 'Kopi', online_paused: false, timezone: 'Asia/Kuala_Lumpur' }
};

describe('menu cache (stale-while-revalidate)', () => {
  it('round-trips under a versioned key', () => {
    const s = mem();
    writeMenuCache(s, MENU, NOW);
    expect([...s.data.keys()]).toEqual([MENU_CACHE_KEY]);
    expect(MENU_CACHE_KEY).toMatch(/-v\d+$/);
    expect(readMenuCache(s, NOW + 1000)).toEqual(MENU);
  });

  it('nothing on a first visit, without storage, or when storage throws', () => {
    expect(readMenuCache(mem(), NOW)).toBeNull();
    expect(readMenuCache(null, NOW)).toBeNull();
    const broken: KV = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {}
    };
    expect(readMenuCache(broken, NOW)).toBeNull();
    expect(() => writeMenuCache(broken, MENU, NOW)).not.toThrow();
  });

  it('at most a day old; a copy "from the future" is ignored', () => {
    const s = mem();
    writeMenuCache(s, MENU, NOW);
    expect(readMenuCache(s, NOW + MENU_CACHE_MAX_AGE_MS)).not.toBeNull();
    expect(readMenuCache(s, NOW + MENU_CACHE_MAX_AGE_MS + 1)).toBeNull();
    expect(readMenuCache(s, NOW - 5 * 60_000)).toBeNull();
  });

  it('ignores another version and malformed copies', () => {
    const s = mem();
    const put = (v: unknown) => s.setItem(MENU_CACHE_KEY, JSON.stringify(v));
    put({ v: 2, at: NOW, menu: MENU });
    expect(readMenuCache(s, NOW)).toBeNull();
    put({ v: 1, at: NOW, menu: { ...MENU, items: 'x' } });
    expect(readMenuCache(s, NOW)).toBeNull();
    put({ v: 1, at: NOW, menu: { ...MENU, items: [{ id: 'latte', price_sen: '12.00' }] } });
    expect(readMenuCache(s, NOW)).toBeNull();
    put({ v: 1, at: 'yesterday', menu: MENU });
    expect(readMenuCache(s, NOW)).toBeNull();
    s.setItem(MENU_CACHE_KEY, '{not json');
    expect(readMenuCache(s, NOW)).toBeNull();
  });
});
