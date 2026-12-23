/**
 * What of a gateway webhook we keep (privacy): an ALLOWLIST of non-personal keys.
 * Payer name, email, phone, card or bank details are never stored, whatever the
 * gateway sends. Mirror of SQL private.redact_payment_payload() (keep in sync; the
 * database applies it again as defence in depth).
 *
 * Scalars only (string, number, boolean). One container key ('data') may hold one more
 * level of allowlisted scalars. Everything else is dropped.
 */
export const PAYLOAD_KEYS = [
  'id',
  'type',
  'event',
  'event_type',
  'created',
  'created_at',
  'status',
  'ref',
  'reference',
  'amount',
  'amount_sen',
  'currency',
  'payment_id',
  'purchase_id'
] as const;
export const PAYLOAD_CONTAINERS = ['data'] as const;

const KEYS = new Set<string>(PAYLOAD_KEYS);
const CONTAINERS = new Set<string>(PAYLOAD_CONTAINERS);

type Scalar = string | number | boolean;
export type RedactedPayload = { [k: string]: Scalar | RedactedPayload };

const isScalar = (v: unknown): v is Scalar =>
  typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export function redactPayload(input: unknown, depth = 0): RedactedPayload {
  const out: RedactedPayload = {};
  if (!isObject(input)) return out;
  for (const [k, v] of Object.entries(input)) {
    if (KEYS.has(k) && isScalar(v)) out[k] = v;
    else if (depth === 0 && CONTAINERS.has(k) && isObject(v)) out[k] = redactPayload(v, 1);
  }
  return out;
}
