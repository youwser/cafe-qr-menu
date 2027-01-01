/**
 * Webhook-miss fallback, phone side. While an order waits for its payment, the status
 * page asks the server (check-payment) to look the payment up at the gateway, in case
 * the gateway's webhook is late or lost. The server enforces its own limits (not before
 * 20 s, at most once per 15 s, 20 per order, per-IP); this only avoids pointless calls.
 * Errors are silent: the normal 5 s status poll carries on regardless.
 */
export const CHECK_MIN_AGE_MS = 20_000;
export const CHECK_GAP_MS = 15_000;

export interface CheckReply {
  state: string;
  retryAfterS?: number;
}

export function shouldCheck(now: number, createdAt: number, lastAt: number | null): boolean {
  if (now - createdAt < CHECK_MIN_AGE_MS) return false;
  return lastAt === null || now - lastAt >= CHECK_GAP_MS;
}

export function createPayCheck(opts: {
  /** When the order was created (ms); unknown = when the page first saw it unpaid. */
  createdAt: number;
  ask: () => Promise<CheckReply>;
  now?: () => number;
}) {
  const now = opts.now ?? Date.now;
  let lastAt: number | null = null;
  let notBefore = 0;
  let closed = false;
  let busy = false;
  return {
    /** Ask if it is time. True = the server says the order is paid (re-fetch now). */
    async maybe(): Promise<boolean> {
      const t = now();
      if (closed || busy || t < notBefore || !shouldCheck(t, opts.createdAt, lastAt)) {
        return false;
      }
      lastAt = t;
      busy = true;
      try {
        const r = await opts.ask();
        if (r.state === 'paid') return true;
        if (r.state === 'closed' || r.state === 'unknown') closed = true;
        if (r.state === 'wait' && typeof r.retryAfterS === 'number' && r.retryAfterS > 0) {
          notBefore = t + Math.min(r.retryAfterS, 300) * 1000;
        }
        return false;
      } catch {
        return false;
      } finally {
        busy = false;
      }
    }
  };
}
