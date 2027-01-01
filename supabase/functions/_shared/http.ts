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

/**
 * Read the body as text, refusing anything larger than maxBytes. The limit is enforced
 * while streaming, so a chunked body without content-length is never fully buffered
 * (security review SEC-06).
 */
export async function readTextLimited(req: Request, maxBytes: number): Promise<string> {
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) throw new BodyTooLargeError();
  if (!req.body) return '';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new BodyTooLargeError();
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    buf.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(buf);
}

/**
 * Best-effort client IP for rate limiting only. It is hashed with a secret salt
 * before it reaches the database; the raw IP is never stored.
 *
 * Only headers the client cannot choose are used (security review SEC-02):
 *  1. cf-connecting-ip: Supabase sits behind Cloudflare, which overwrites it;
 *  2. otherwise the LAST x-forwarded-for hop (appended by the nearest proxy). The
 *     left-most entries and x-real-ip are whatever the client sent, so they are ignored.
 * Verify after deploying that cf-connecting-ip is present (see the review checklist).
 * An IPv6 client is its /64: one line gets 2^64 addresses, so a full address is no limit.
 */
export function clientIp(req: Request): string {
  const h = req.headers;
  const cf = h.get('cf-connecting-ip')?.trim();
  if (cf) return ipBucket(cf);
  const hops = (h.get('x-forwarded-for') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return ipBucket(hops.at(-1) ?? 'unknown');
}

/** IPv4 (also ::ffff:a.b.c.d) as is; IPv6 as its /64 network (security review 3, S3-05). */
function ipBucket(ip: string): string {
  if (!ip.includes(':')) return ip;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1]!;
  const [head = '', tail] = ip.split('::');
  const groups = head.split(':').filter(Boolean);
  if (tail !== undefined) {
    const end = tail.split(':').filter(Boolean);
    while (groups.length + end.length < 8) groups.push('0');
    groups.push(...end);
  }
  const net = groups.slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, ''));
  return `${net.join(':')}::/64`;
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
    case 'busy':
      return 503;
    case 'online_paused':
    case 'shop_closed':
    case 'item_sold_out':
    case 'item_unavailable':
    case 'stale_status':
    case 'invalid_transition':
    case 'order_expired':
      return 409;
    default:
      return 400;
  }
}
