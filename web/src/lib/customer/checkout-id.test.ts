import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attemptId, clearAttempt, newRequestId, oneAtATime, ATTEMPT_KEY } from './checkout-id.ts';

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

/** The one part of the browser's Web Locks used here (Node has none). */
function fakeLocks() {
  let last: Promise<unknown> = Promise.resolve();
  return {
    request(_name: string, o: { signal: AbortSignal }, run: () => Promise<void>) {
      const turn = last;
      const mine = new Promise<void>((resolve, reject) => {
        o.signal.addEventListener('abort', () => reject(new Error('AbortError')));
        void turn.then(() => {
          if (!o.signal.aborted) run().then(resolve, reject);
        });
      });
      last = mine.catch(() => {});
      return mine;
    }
  };
}

describe('oneAtATime', () => {
  beforeEach(() => vi.stubGlobal('navigator', { locks: fakeLocks() }));
  afterEach(() => vi.unstubAllGlobals());

  const later = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

  it('the second checkout starts when the first has ended, and errors come through', async () => {
    const log: string[] = [];
    const go = (n: string) => async () => {
      log.push(`${n} in`);
      await later(20);
      log.push(`${n} out`);
    };
    await Promise.all([oneAtATime(go('a')), oneAtATime(go('b'))]);
    expect(log).toEqual(['a in', 'a out', 'b in', 'b out']);
    await expect(oneAtATime(() => Promise.reject(new Error('x')))).rejects.toThrow('x');
  });

  it('does not wait for ever for a tab that is frozen', async () => {
    let free = () => {};
    const frozen = oneAtATime(() => new Promise<void>((r) => (free = r)));
    let ran = 0;
    await oneAtATime(async () => void ran++, 30);
    expect(ran).toBe(1);
    free();
    await frozen;
  });
});
