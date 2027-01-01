import { describe, expect, it } from 'vitest';
import { matchesQuery, searchRank } from './menu.ts';
import { searchTerms } from './search.ts';
import { DEMO_DESCRIPTIONS, DEMO_ITEMS, DEMO_NAMES_ZH } from '#lib/demo/menu-data.ts';

const category: Record<string, string> = {
  coffee: 'Coffee',
  noncoffee: 'Non-coffee',
  tea: 'Tea',
  special: 'Specials',
  pastry: 'Pastry & Snacks',
  addon: 'Add-ons'
};

const found = (q: string) =>
  DEMO_ITEMS.filter((i) =>
    matchesQuery(
      {
        ...i,
        i18n: {
          zh: { name: DEMO_NAMES_ZH[i.id], description: DEMO_DESCRIPTIONS[i.id]?.zh },
          ms: { description: DEMO_DESCRIPTIONS[i.id]?.ms }
        }
      },
      q,
      category[i.category_id]
    )
  ).map((i) => i.id);

describe('menu search: the words customers type', () => {
  it.each(['ice latte', 'iced latte', 'latte ice', 'Latte Ais', 'latte sejuk', '冰拿铁', '拿铁冰'])(
    '%s finds the latte, and only drinks that can be iced',
    (q) => {
      const ids = found(q);
      expect(ids).toContain('latte');
      expect(ids).not.toContain('croissant');
    }
  );

  it.each(['teh ais', 'ais teh', 'iced tea', 'teh peng', '冰茶'])('%s finds iced teas', (q) => {
    const ids = found(q);
    expect(ids).toContain('tehtarik');
    // "tea" must not be found inside "steamed milk"
    expect(ids).not.toContain('latte');
    expect(ids).not.toContain('choc');
  });

  it.each(['kopi ais', 'kopi peng', 'iced coffee', '冰咖啡', '咖啡冰'])(
    '%s finds iced coffee',
    (q) => {
      const ids = found(q);
      expect(ids).toContain('kopipeng');
      expect(ids).not.toContain('tehtarik');
    }
  );

  it('hot leaves out the iced-only drinks', () => {
    expect(found('hot latte')).toContain('latte');
    expect(found('热拿铁')).toContain('latte');
    expect(found('kopi panas')).not.toContain('kopipeng');
  });

  it('keeps plain searches as they were', () => {
    expect(found('拉茶')).toEqual(['tehtarik']);
    expect(found('croiss')).toContain('croissant');
    expect(found('cold brew')).toEqual(expect.arrayContaining(['coldbrew', 'coconutcb']));
    expect(found('zzz')).toEqual([]);
  });

  /** Matches in the order the menu page shows them inside one list. */
  const ranked = (q: string) => {
    const rank = (id: string) => {
      const item = DEMO_ITEMS.find((i) => i.id === id)!;
      return searchRank({ ...item, i18n: { zh: { name: DEMO_NAMES_ZH[id] } } }, q);
    };
    return found(q).sort((a, b) => rank(a) - rank(b));
  };
  it.each([
    ['kopi o', 'kopio'],
    ['Kopi-O', 'kopio'],
    ['latte', 'latte'],
    ['拿铁', 'latte'],
    ['mocha', 'mocha']
  ])('%s puts %s first', (q, id) => {
    expect(ranked(q)[0]).toBe(id);
  });

  it('one letter does not match everything', () => {
    expect(found('kopi o')).not.toContain('espresso');
  });

  it.each(['kosong', 'kopi kosong', '无糖'])('%s finds drinks that can go without sugar', (q) => {
    expect(found(q)).toContain('kopio');
    expect(found(q)).not.toContain('croissant');
  });

  it('splits Chinese hot and iced off the drink', () => {
    expect(searchTerms('冰拿铁').map((t) => t.word)).toEqual(['冰', '拿铁']);
  });
});
