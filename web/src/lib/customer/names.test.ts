import { describe, expect, it } from 'vitest';
import { nameIn } from './names.ts';
import { matchesQuery } from './menu.ts';

describe('nameIn (item and category names in the chosen language)', () => {
  const i18n = { zh: { name: '拿铁' } };
  it('uses the stored translation', () => {
    expect(nameIn('zh', 'Latte', i18n)).toBe('拿铁');
    expect(nameIn('zh', 'Coffee', { zh: '咖啡' })).toBe('咖啡');
  });
  it('otherwise keeps the original name', () => {
    expect(nameIn('ms', 'Latte', i18n)).toBe('Latte');
    expect(nameIn('en', 'Latte', i18n)).toBe('Latte');
    expect(nameIn('zh', 'Latte', {})).toBe('Latte');
    expect(nameIn('zh', 'Latte', null)).toBe('Latte');
    expect(nameIn('zh', 'Latte', { zh: { name: '  ' } })).toBe('Latte');
  });
});

describe('search finds an item by either name', () => {
  const item = { name: 'Latte', description: 'Milk.', i18n: { zh: { name: '拿铁' } } };
  it('translated and original', () => {
    expect(matchesQuery(item, '拿铁')).toBe(true);
    expect(matchesQuery(item, 'latte')).toBe(true);
    expect(matchesQuery(item, '摩卡')).toBe(false);
  });
});
