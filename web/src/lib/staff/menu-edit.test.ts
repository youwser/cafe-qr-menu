import { describe, expect, it } from 'vitest';
import { parsePriceInput, priceInputValue, unusualPrice } from './menu-edit.ts';

describe('typed prices become integer sen by string parsing', () => {
  it.each([
    ['12.50', 1250],
    ['12.5', 1250],
    ['12', 1200],
    [' RM 12.50 ', 1250],
    ['rm4', 400],
    ['0.10', 10],
    ['1.15', 115],
    ['16.10', 1610],
    ['19.99', 1999]
  ])('%s -> %i', (text, sen) => expect(parsePriceInput(text)).toBe(sen));

  it.each(['', '  ', '12,50', '12.505', '-1', '1e3', 'abc', '12.', '.5', '1 2', '1,200.00'])(
    'refuses %j',
    (text) => expect(parsePriceInput(text)).toBeNull()
  );

  it('writes sen back as the text she would type', () => {
    expect(priceInputValue(1250)).toBe('12.50');
    expect(priceInputValue(5)).toBe('0.05');
    expect(priceInputValue(123450)).toBe('1234.50');
  });
});

describe('unusual price changes are confirmed', () => {
  it('asks about a big jump, a big drop, a very high or very low new price', () => {
    expect(unusualPrice(1200, 12000)).toBe(true); // typed one zero too many
    expect(unusualPrice(1200, 120)).toBe(true);
    expect(unusualPrice(1200, 600)).toBe(true);
    expect(unusualPrice(5000, 6200)).toBe(true); // RM 12 more
    expect(unusualPrice(null, 50)).toBe(true);
    expect(unusualPrice(null, 6000)).toBe(true);
    expect(unusualPrice(1200, 0)).toBe(true);
  });
  it('lets an ordinary change through', () => {
    expect(unusualPrice(1200, 1200)).toBe(false);
    expect(unusualPrice(1200, 1300)).toBe(false);
    expect(unusualPrice(null, 900)).toBe(false);
  });
  it('a free extra may stay free', () => {
    expect(unusualPrice(0, 0)).toBe(false);
  });
});
