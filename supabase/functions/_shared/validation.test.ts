import { describe, expect, it } from 'vitest';
import {
  OrderError,
  charLength,
  cleanText,
  parseCreateOrderRequest,
  truncateChars
} from './validation.ts';

describe('cleanText', () => {
  it.each([
    [null, null],
    [undefined, null],
    [42, null],
    ['', null],
    ['   ', null],
    ['  Ali  ', 'Ali'],
    ['a\t\tb\nc', 'a b c'],
    ['a\u0085b', 'a b'],
    ['Ah  Meng', 'Ah Meng'],
    // SEC-04: bidi overrides / zero-width removed, line separators -> space
    ['Ali\u202Ex', 'Alix'],
    ['\u200B\u2066\u2069', null],
    ['a\u2028b', 'a b'],
    ['\uFEFF Ali \u200F', 'Ali'],
    [' nbsp ', ' nbsp ']
  ])('%j -> %j', (input, out) => expect(cleanText(input)).toBe(out));
});

describe('charLength', () => {
  it('counts code points', () => {
    expect(charLength('abc')).toBe(3);
    expect(charLength('😀😀')).toBe(2);
    expect(charLength('少冰')).toBe(2);
  });
});

describe('truncateChars', () => {
  it('cuts to N characters (code points), never splitting an emoji', () => {
    expect(truncateChars('abcdef', 4)).toBe('abcd');
    expect(truncateChars('abc', 4)).toBe('abc');
    expect(truncateChars('😀'.repeat(50), 80)).toBe('😀'.repeat(50));
    expect(truncateChars('😀'.repeat(81), 80)).toBe('😀'.repeat(80));
    expect(charLength(truncateChars('a😀'.repeat(20), 31))).toBe(31);
    expect(truncateChars('少冰少冰', 3)).toBe('少冰少');
  });
});

describe('parseCreateOrderRequest', () => {
  const good = {
    lines: [{ item_id: 'latte', qty: 1 }],
    pickup_name: '  Siti ',
    note: '',
    method: 'fpx'
  };
  const codeOf = (b: unknown) => {
    try {
      parseCreateOrderRequest(b);
      return null;
    } catch (e) {
      return (e as OrderError).code;
    }
  };

  it('normalises a valid body', () => {
    expect(parseCreateOrderRequest(good)).toEqual({
      lines: good.lines,
      pickup_name: 'Siti',
      note: null,
      method: 'fpx'
    });
  });

  it('rejects prices, bad names, bad notes and cash', () => {
    expect(codeOf({ ...good, total_sen: 1 })).toBe('invalid_cart');
    expect(codeOf({ ...good, pickup_name: 'x'.repeat(31) })).toBe('invalid_name');
    expect(codeOf({ ...good, pickup_name: 123 })).toBe('invalid_name');
    expect(codeOf({ ...good, note: 'n'.repeat(81) })).toBe('invalid_note');
    expect(codeOf({ ...good, method: 'cash' })).toBe('invalid_method');
    expect(codeOf({ ...good, lines: [] })).toBe('empty_cart');
    expect(codeOf({ ...good, lines: Array(31).fill(good.lines[0]) })).toBe('too_many_lines');
    expect(codeOf(null)).toBe('invalid_cart');
    expect(codeOf({ ...good, phone: '0123456789' })).toBe('invalid_cart');
  });
});
