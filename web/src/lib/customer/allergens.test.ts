import { describe, expect, it } from 'vitest';
import { DEMO_ITEMS } from '#lib/demo/menu-data.ts';
import { en } from '#lib/i18n/en.ts';
import { ms } from '#lib/i18n/ms.ts';
import { zh } from '#lib/i18n/zh.ts';
import { translateAllergens, withExtras } from './allergens.ts';

const using = (dict: Record<string, string>) => (word: string, typed: string) =>
  dict[`allergen.${word}`] ?? typed;

describe('allergens in the customer’s language', () => {
  it('translates the words it knows', () => {
    expect(translateAllergens('Wheat, milk', using(ms))).toBe('gandum, susu');
    expect(translateAllergens('Wheat, milk', using(zh))).toBe('小麦, 奶类');
  });
  it('never drops or changes a word it does not know', () => {
    expect(translateAllergens('Milk, may contain lupin', using(zh))).toBe(
      '奶类, may contain lupin'
    );
    expect(translateAllergens('Milk (placeholder)', using(ms))).toBe('Milk (placeholder)');
  });
  it('translates "Oats (gluten)" word by word', () => {
    expect(translateAllergens('Oats (gluten)', using(zh))).toBe('燕麦 (麸质)');
  });
  it('adds the chosen extras, each word once', () => {
    expect(withExtras('Milk', ['Oats (gluten)', 'milk', null])).toBe('Milk, Oats (gluten)');
    expect(withExtras(null, [undefined])).toBe('');
  });
  it('knows every allergen on the demo menu', () => {
    for (const i of DEMO_ITEMS)
      for (const w of (i.allergens ?? '').split(/[,()]/).map((s) => s.trim().toLowerCase()))
        if (w) expect(en, w).toHaveProperty([`allergen.${w}`]);
  });
});

describe('an expired checkout', () => {
  // a late payment on the old order is still accepted, so the app cannot promise "not
  // charged" here, and paying again could charge the customer twice
  it('does not promise “not charged”, and says what to do if money was taken', () => {
    expect(en['checkout.expired']).not.toMatch(/not charged|not been charged/i);
    expect(en['checkout.expired']).toMatch(/don’t pay again/);
    expect(ms['checkout.expired']).toMatch(/jangan bayar lagi/);
    expect(zh['checkout.expired']).toMatch(/不要再付款/);
  });
});
