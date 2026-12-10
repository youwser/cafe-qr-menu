import { describe, expect, it } from 'vitest';
import { attemptId, clearAttempt, newRequestId, ATTEMPT_KEY } from './checkout-id.ts';

const mem = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    m
  };
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('checkout request id (Q9)', () => {
  it('is a random v4 UUID', () => {
    const a = newRequestId();
    expect(a).toMatch(UUID);
    expect(newRequestId()).not.toBe(a);
  });

  it('the same checkout keeps its id across taps and reloads until it succeeds', () => {
    const s = mem();
    const a = attemptId(s, 'sig-1', 1000);
    expect(a).toMatch(UUID);
    expect(attemptId(s, 'sig-1', 5000)).toBe(a);
    expect(s.m.has(ATTEMPT_KEY)).toBe(true); // survives a reload
    clearAttempt(s);
    expect(attemptId(s, 'sig-1', 6000)).not.toBe(a);
  });

  it('a different checkout (cart, name, note or method changed) gets a new id', () => {
    const s = mem();
    const a = attemptId(s, 'sig-1', 1000);
    expect(attemptId(s, 'sig-2', 1000)).not.toBe(a);
  });

  it('an attempt older than the payment window starts fresh', () => {
    const s = mem();
    const a = attemptId(s, 'sig-1', 0);
    expect(attemptId(s, 'sig-1', 16 * 60_000)).not.toBe(a);
  });

  it('works without storage (private mode)', () => {
    expect(attemptId(null, 'sig', 0)).toMatch(UUID);
  });
});
