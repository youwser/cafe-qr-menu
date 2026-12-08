import type { OrderErrorCode } from './validation.ts';

export class BodyTooLargeError extends Error {
  constructor() {
    super('body_too_large');
  }
}

export function json(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  const h = new Headers(headers);
  h.set('content-type', 'application/json; charset=utf-8');
  h.set('cache-control', 'no-store');
  return new Response(JSON.stringify(body), { status, headers: h });
}

/** Read the body as text, refusing anything larger than maxBytes. */
export async function readTextLimited(req: Request, maxBytes: number): Promise<string> {
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) throw new BodyTooLargeError();
  const text = await req.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) throw new BodyTooLargeError();
  return text;
}

/**
 * Best-effort client IP for rate limiting only. It is hashed with a secret salt
 * before it reaches the database; the raw IP is never stored.
 */
export function clientIp(req: Request): string {
  const h = req.headers;
  const direct = h.get('cf-connecting-ip') ?? h.get('x-real-ip');
  if (direct) return direct.trim();
  const fwd = h.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0]!.trim();
  return 'unknown';
}

export function corsHeaders(req: Request, allowedOrigins: readonly string[]): Headers {
  const h = new Headers();
  const origin = req.headers.get('origin');
  if (origin && (allowedOrigins.includes('*') || allowedOrigins.includes(origin))) {
    h.set('access-control-allow-origin', origin);
    h.set('vary', 'Origin');
  }
  h.set('access-control-allow-methods', 'GET, POST, OPTIONS');
  h.set('access-control-allow-headers', 'authorization, x-client-info, apikey, content-type');
  h.set('access-control-max-age', '86400');
  return h;
}

/** HTTP status for a client-facing order error. */
export function orderErrorStatus(code: OrderErrorCode): number {
  switch (code) {
    case 'rate_limited':
      return 429;
    case 'online_paused':
    case 'item_sold_out':
    case 'item_unavailable':
    case 'stale_status':
    case 'invalid_transition':
      return 409;
    default:
      return 400;
  }
}
