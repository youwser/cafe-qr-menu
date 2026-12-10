import { describe, expect, it } from 'vitest';
import { firstVisit } from './hints.ts';

function memory(): Pick<Storage, 'getItem' | 'setItem'> {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
}

describe('firstVisit', () => {
  it('is true the first time only, per hint', () => {
    const s = memory();
    expect(firstVisit('menu', s)).toBe(true);
    expect(firstVisit('menu', s)).toBe(false);
    expect(firstVisit('cart', s)).toBe(true);
    expect(firstVisit('cart', s)).toBe(false);
  });

  it('shows the hint when storage is missing or throws (private mode, blocked)', () => {
    expect(firstVisit('menu', null)).toBe(true);
    const throwing = {
      getItem: () => {
        throw new DOMException('blocked', 'SecurityError');
      },
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      }
    };
    expect(firstVisit('menu', throwing)).toBe(true);
  });

  it('remembers even when only writing fails later', () => {
    const s = memory();
    firstVisit('menu', s);
    const readOnly = {
      getItem: s.getItem,
      setItem: () => {
        throw new Error('full');
      }
    };
    expect(firstVisit('menu', readOnly)).toBe(false);
  });
});
