import { describe, expect, it } from 'vitest';
import { CHECK_GAP_MS, CHECK_MIN_AGE_MS, createPayCheck, shouldCheck } from './paycheck.ts';

describe('webhook-miss fallback: when the status page asks the server to check', () => {
  const T0 = 1_900_000_000_000;

  it('not before ~20 s after the order, then at most every 15 s', () => {
    expect(CHECK_MIN_AGE_MS).toBe(20_000);
    expect(CHECK_GAP_MS).toBe(15_000);
    expect(shouldCheck(T0 + 19_999, T0, null)).toBe(false);
    expect(shouldCheck(T0 + 20_000, T0, null)).toBe(true);
    expect(shouldCheck(T0 + 30_000, T0, T0 + 20_000)).toBe(false);
    expect(shouldCheck(T0 + 35_000, T0, T0 + 20_000)).toBe(true);
  });

  it('asks once per window, honours the server retry-after, stops when told', async () => {
    let now = T0;
    const asked: number[] = [];
    let reply: { state: string; retryAfterS?: number } = { state: 'pending' };
    const pc = createPayCheck({
      createdAt: T0,
      now: () => now,
      ask: () => {
        asked.push(now);
        return Promise.resolve(reply);
      }
    });
    expect(await pc.maybe()).toBe(false); // too early
    now = T0 + 21_000;
    expect(await pc.maybe()).toBe(false); // pending
    expect(await pc.maybe()).toBe(false); // same window: not asked again
    expect(asked).toEqual([T0 + 21_000]);

    reply = { state: 'wait', retryAfterS: 40 };
    now = T0 + 37_000;
    await pc.maybe();
    now = T0 + 60_000; // < 37 s + 40 s
    await pc.maybe();
    expect(asked).toHaveLength(2);

    reply = { state: 'paid' };
    now = T0 + 80_000;
    expect(await pc.maybe()).toBe(true);

    reply = { state: 'closed' };
    now = T0 + 100_000;
    await pc.maybe();
    now = T0 + 200_000;
    await pc.maybe();
    expect(asked).toHaveLength(4); // closed: never again
  });

  it('a failed request is silent and simply retried in the next window', async () => {
    let now = T0 + 25_000;
    let n = 0;
    const pc = createPayCheck({
      createdAt: T0,
      now: () => now,
      ask: () => {
        n++;
        return Promise.reject(new Error('offline'));
      }
    });
    expect(await pc.maybe()).toBe(false);
    now += CHECK_GAP_MS;
    expect(await pc.maybe()).toBe(false);
    expect(n).toBe(2);
  });
});
