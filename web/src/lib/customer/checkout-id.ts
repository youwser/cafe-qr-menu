/**
 * Request id per checkout attempt (Q9). The phone sends it with create-order; the server
 * returns the SAME order for a repeated id, so a lost reply followed by a second tap on
 * Pay (or a reload and Pay) never creates a second order.
 *
 * The id belongs to one checkout (its signature: lines, name, note, method). It is kept
 * in localStorage until the order is created (reply received), then cleared, so the next
 * checkout gets a new one. An attempt older than the payment window starts fresh.
 */
import { LIMITS } from '#lib/shared.ts';
import { readJson, writeJson, type KV } from './persist.ts';

export const ATTEMPT_KEY = 'kopi-checkout-attempt-v1';
const MAX_AGE_MS = LIMITS.paymentWindowMinutes * 60_000;

interface Attempt {
  signature: string;
  id: string;
  at: number;
}

/** Random RFC 4122 v4 UUID. */
export function newRequestId(): string {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === 'function') return c.randomUUID();
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** The id for this checkout: the pending one if it is the same checkout, else a new one. */
export function attemptId(store: KV | null, signature: string, now: number): string {
  const prev = readJson(store, ATTEMPT_KEY) as Partial<Attempt> | null;
  if (
    prev &&
    prev.signature === signature &&
    typeof prev.id === 'string' &&
    typeof prev.at === 'number' &&
    now - prev.at < MAX_AGE_MS
  ) {
    return prev.id;
  }
  const next: Attempt = { signature, id: newRequestId(), at: now };
  writeJson(store, ATTEMPT_KEY, next);
  return next.id;
}

/** How long a second tab waits for the first (which may be frozen in the background). */
const TURN_MS = 12_000;

/**
 * One checkout at a time on this phone. Pay tapped in two tabs in the same instant: the
 * second waits, then finds the first tab's order and uses it instead of making another.
 * No Web Locks (old browsers) or no turn in time: go ahead; the server still limits it.
 */
export async function oneAtATime(run: () => Promise<void>, waitMs = TURN_MS): Promise<void> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks) return run();
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), waitMs);
  let started = false;
  try {
    await locks.request('kopi-checkout', { signal: giveUp.signal }, () => {
      started = true;
      clearTimeout(timer);
      return run();
    });
  } catch (e) {
    if (started) throw e;
    await run();
  } finally {
    clearTimeout(timer);
  }
}

/** The order was created (reply received): the next checkout starts a new attempt. */
export function clearAttempt(store: KV | null): void {
  writeJson(store, ATTEMPT_KEY, null);
}
