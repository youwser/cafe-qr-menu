/**
 * Input limits and text normalisation shared by web/ and Edge Functions.
 * The database enforces the same limits (see private.price_lines / create_online_order);
 * these copies exist so the UI can show errors before submitting.
 */
export const LIMITS = {
  maxLines: 30,
  maxQty: 20,
  maxPickupName: 30,
  maxNote: 80,
  maxExtrasPerLine: 10,
  /** Unpaid online orders expire after this many minutes. */
  paymentWindowMinutes: 15
} as const;

export const ORDER_ERROR_CODES = [
  'invalid_cart',
  'empty_cart',
  'too_many_lines',
  'invalid_line',
  'invalid_qty',
  'unknown_item',
  'item_unavailable',
  'item_sold_out',
  'invalid_option',
  'invalid_note',
  'invalid_name',
  'invalid_method',
  'invalid_gateway',
  'online_paused',
  'shop_closed',
  'rate_limited',
  'busy',
  'invalid_transition',
  'stale_status',
  'order_expired',
  'invalid_menu_item',
  'invalid_settings'
] as const;

export type OrderErrorCode = (typeof ORDER_ERROR_CODES)[number];

export function isOrderErrorCode(value: unknown): value is OrderErrorCode {
  return typeof value === 'string' && (ORDER_ERROR_CODES as readonly string[]).includes(value);
}

/** A client-facing validation/business error. `code` is safe to show; `detail` is a hint. */
export class OrderError extends Error {
  readonly code: OrderErrorCode;
  readonly detail: string | undefined;
  constructor(code: OrderErrorCode, detail?: string) {
    super(code);
    this.name = 'OrderError';
    this.code = code;
    this.detail = detail || undefined;
  }
}

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
/**
 * Invisible / direction-override characters (security review SEC-04): zero-width
 * space, LRM/RLM, bidi embeddings/overrides/isolates, word joiner + invisible
 * operators, BOM; plus fillers that look blank (soft hyphen, Hangul fillers, blank
 * braille). ZWJ/ZWNJ (U+200C/U+200D) are kept for emoji and Indic scripts.
 */
const INVISIBLE_CHARS =
  /[\u00AD\u115F\u1160\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u2800\u3164\uFEFF\uFFA0]/g;
/** Nothing here can be seen: spaces of any width, joiners, variation selectors, tags. */
const BLANK_ONLY =
  /^(?:[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]|\u200C|\u200D|[\uFE00-\uFE0F]|[\u{E0000}-\u{E01EF}])*$/u;

/**
 * Mirror of SQL private.clean_text(): control chars and line/paragraph separators ->
 * space, invisible/bidi-control chars removed, collapse runs of spaces, trim spaces;
 * nothing visible left -> null. Keep the two in sync (parity: supabase/tests/security.test.ts).
 */
export function cleanText(input: unknown): string | null {
  if (input === null || input === undefined) return null;
  if (typeof input !== 'string') return null;
  const out = input
    .replace(CONTROL_CHARS, ' ')
    .replace(INVISIBLE_CHARS, '')
    .replace(/ {2,}/g, ' ')
    .replace(/^ +| +$/g, '');
  return BLANK_ONLY.test(out) ? null : out;
}

/** Length in Unicode code points (same as Postgres char_length). */
export function charLength(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}

/**
 * First `max` characters (code points) of `s`. Inputs use this instead of the native
 * `maxlength`, which counts UTF-16 units and would stop an emoji note at half the limit.
 */
export function truncateChars(s: string, max: number): string {
  if (s.length <= max) return s; // fast path: never more code points than UTF-16 units
  let out = '';
  let n = 0;
  for (const ch of s) {
    if (n++ === max) break;
    out += ch;
  }
  return out;
}

export type OnlinePaymentMethod = 'tng' | 'duitnow';
export const ONLINE_PAYMENT_METHODS: readonly OnlinePaymentMethod[] = ['tng', 'duitnow'];

export interface CreateOrderRequest {
  lines: unknown[];
  pickup_name: string;
  note: string | null;
  method: OnlinePaymentMethod;
  /** Client-generated id of this checkout attempt: a retry returns the same order. */
  request_id: string | null;
  /** Cloudflare Turnstile token (RT-02); required only when the server enables it. */
  turnstile_token: string | null;
}

/** RFC 4122 UUID (any version), lower or upper case, with hyphens. */
export const REQUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Validates the create-order request envelope. Line contents (items, options, qty)
 * are validated and priced by the database; the client never sends prices.
 */
export function parseCreateOrderRequest(body: unknown): CreateOrderRequest {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new OrderError('invalid_cart');
  }
  const b = body as Record<string, unknown>;
  const allowed = new Set([
    'lines',
    'pickup_name',
    'note',
    'method',
    'request_id',
    'turnstile_token'
  ]);
  for (const key of Object.keys(b)) {
    // Reject unexpected fields such as "total" or "price": prices are never accepted.
    if (!allowed.has(key)) throw new OrderError('invalid_cart', `unexpected field ${key}`);
  }
  if (!Array.isArray(b.lines)) throw new OrderError('invalid_cart');
  if (b.lines.length === 0) throw new OrderError('empty_cart');
  if (b.lines.length > LIMITS.maxLines) throw new OrderError('too_many_lines');
  // Postgres text/jsonb cannot hold U+0000: reject it here as a validation error
  // instead of letting the database fail with a 500 (security review SEC-08).
  for (const [i, line] of b.lines.entries()) {
    const note = (line as { note?: unknown } | null)?.note;
    if (typeof note === 'string' && note.includes('\u0000')) {
      throw new OrderError('invalid_note', `line ${i + 1}`);
    }
  }
  if (JSON.stringify(b.lines).includes('\\u0000')) throw new OrderError('invalid_line');

  const name = cleanText(b.pickup_name);
  if (
    typeof b.pickup_name !== 'string' ||
    name === null ||
    charLength(name) > LIMITS.maxPickupName
  ) {
    throw new OrderError('invalid_name');
  }
  if (b.note !== undefined && b.note !== null && typeof b.note !== 'string') {
    throw new OrderError('invalid_note');
  }
  const note = cleanText(b.note);
  if (note !== null && charLength(note) > LIMITS.maxNote) throw new OrderError('invalid_note');

  if (!ONLINE_PAYMENT_METHODS.includes(b.method as OnlinePaymentMethod)) {
    throw new OrderError('invalid_method');
  }
  let requestId: string | null = null;
  if (b.request_id !== undefined && b.request_id !== null) {
    if (typeof b.request_id !== 'string' || !REQUEST_ID_PATTERN.test(b.request_id)) {
      throw new OrderError('invalid_cart', 'request_id');
    }
    requestId = b.request_id.toLowerCase();
  }
  // RT-02: the Cloudflare Turnstile token (verified by the handler when enabled).
  let turnstileToken: string | null = null;
  if (b.turnstile_token !== undefined && b.turnstile_token !== null) {
    if (typeof b.turnstile_token !== 'string' || b.turnstile_token.length > 2048) {
      throw new OrderError('invalid_cart', 'turnstile_token');
    }
    turnstileToken = b.turnstile_token;
  }
  return {
    lines: b.lines,
    pickup_name: name,
    note,
    method: b.method as OnlinePaymentMethod,
    request_id: requestId,
    turnstile_token: turnstileToken
  };
}
