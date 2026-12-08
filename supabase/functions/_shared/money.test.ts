import { describe, expect, it } from 'vitest';
import { formatSen, parseRinggitToSen } from './money.ts';

describe('formatSen', () => {
  it.each([
    [0, 'RM 0.00'],
    [5, 'RM 0.05'],
    [650, 'RM 6.50'],
    [1850, 'RM 18.50'],
    [123456789, 'RM 1,234,567.89'],
    [-500, '-RM 5.00']
  ])('%i -> %s', (sen, out) => expect(formatSen(sen)).toBe(out));

  it('can omit the symbol and refuses non-integers', () => {
    expect(formatSen(1250, { symbol: false })).toBe('12.50');
    expect(() => formatSen(12.5)).toThrow();
  });
});

describe('parseRinggitToSen', () => {
  it.each([
    ['12', 1200],
    ['12.5', 1250],
    ['0.05', 5],
    [' 6.50 ', 650]
  ])('%s -> %i', (s, sen) => expect(parseRinggitToSen(s)).toBe(sen));
  it.each(['', '1.234', '-1', '1e3', 'abc'])('rejects %j', (s) =>
    expect(() => parseRinggitToSen(s)).toThrow()
  );
});
