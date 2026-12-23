import { describe, expect, it } from 'vitest';
import {
  formatSen,
  parseDecimalAmountToSen,
  parseRinggitToSen,
  senToDecimalString
} from './money.ts';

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

describe('senToDecimalString (gateway amounts, no float math)', () => {
  it.each([
    [1, '0.01'],
    [10, '0.10'],
    [100, '1.00'],
    [1250, '12.50'],
    [999999, '9999.99'],
    [100000000, '1000000.00']
  ])('%i -> %s', (sen, out) => expect(senToDecimalString(sen)).toBe(out));

  it.each([0, -1, 12.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])('refuses %s', (sen) =>
    expect(() => senToDecimalString(sen)).toThrow()
  );
});

describe('parseDecimalAmountToSen (gateway amounts, exact)', () => {
  it.each<[string | number, number]>([
    ['0.01', 1],
    ['0.10', 10],
    ['1.00', 100],
    ['12.50', 1250],
    ['9999.99', 999999],
    ['12.5', 1250],
    ['12', 1200],
    [12.5, 1250],
    [9999.99, 999999],
    [7, 700]
  ])('%j -> %i', (v, sen) => expect(parseDecimalAmountToSen(v)).toBe(sen));

  it.each<unknown>([
    '1.234',
    '0.001',
    '-1.00',
    '1e3',
    '1,000.00',
    ' 1.00',
    '',
    '.5',
    '1.',
    '0x10',
    '1234567890.00',
    1.234,
    -1,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    1e21,
    null,
    undefined,
    {},
    true
  ])('rejects %j', (v) => expect(() => parseDecimalAmountToSen(v)).toThrow());
});
