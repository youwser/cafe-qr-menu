/**
 * Cloudflare Turnstile server-side check for create-order (red team RT-02).
 *
 * Off unless the Edge Function env has TURNSTILE_SECRET. When on, every create-order
 * request must carry a fresh widget token (`turnstile_token`), verified here at
 * Cloudflare's siteverify endpoint. Fails closed: a missing, reused, rejected or
 * unverifiable token never creates an order.
 *
 * Privacy: only the secret and the token are sent (no client IP, no order data).
 * `fetch` is injected so tests use a fake and never call Cloudflare.
 */
export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
/** data-action set by the web widget; a token minted for another action is refused. */
export const TURNSTILE_ACTION = 'checkout';
/** Turnstile tokens are at most 2048 characters. */
export const TURNSTILE_TOKEN_MAX = 2048;

/** siteverify error codes that say nothing about the customer. */
const SERVER_SIDE_ERRORS = new Set([
  'missing-input-secret',
  'invalid-input-secret',
  'internal-error'
]);

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
export type TurnstileResult = 'ok' | 'invalid' | 'unavailable';

export async function verifyTurnstile(
  token: string | null | undefined,
  secret: string,
  fetchFn: FetchLike = (u, i) => fetch(u, i),
  opts: { timeoutMs?: number } = {}
): Promise<TurnstileResult> {
  if (typeof token !== 'string' || token.length === 0 || token.length > TURNSTILE_TOKEN_MAX) {
    return 'invalid';
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 5_000);
  try {
    const res = await fetchFn(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: token }).toString(),
      signal: ctrl.signal
    });
    if (!res.ok) return 'unavailable';
    const data = (await res.json()) as {
      success?: unknown;
      action?: unknown;
      'error-codes'?: unknown;
    };
    if (data.success !== true) {
      // Our secret is wrong or Cloudflare had a problem: not the customer's fault.
      const codes = Array.isArray(data['error-codes']) ? data['error-codes'] : [];
      return codes.some((c) => SERVER_SIDE_ERRORS.has(String(c))) ? 'unavailable' : 'invalid';
    }
    // Test keys report no action; real widgets report the one we set.
    if (typeof data.action === 'string' && data.action !== '' && data.action !== TURNSTILE_ACTION) {
      return 'invalid';
    }
    return 'ok';
  } catch {
    return 'unavailable';
  } finally {
    clearTimeout(timer);
  }
}
