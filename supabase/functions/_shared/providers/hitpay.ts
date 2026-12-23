/**
 * HitPayProvider — HitPay (Malaysia) Payment Requests + event webhooks.
 *
 * Sources (HitPay official docs, read 2026-12-24):
 *  [1] https://docs.hitpayapp.com/apis/guide/online-payments
 *      - POST https://api.sandbox.hit-pay.com/v1/payment-requests (sandbox)
 *        POST https://api.hit-pay.com/v1/payment-requests         (live)
 *      - header X-BUSINESS-API-KEY; Content-Type application/x-www-form-urlencoded;
 *        X-Requested-With: XMLHttpRequest (the FAQ says both headers are needed)
 *      - fields: amount, currency (required), payment_methods[], purpose,
 *        reference_number, redirect_url; response: id, url, status, amount, currency
 *      - the `webhook` request parameter is DEPRECATED: register the endpoint in the
 *        dashboard (Developers > Webhook Endpoints) and subscribe to
 *        payment_request.completed. So we never send `webhook`.
 *      - webhook header Hitpay-Signature = HMAC-SHA256 of the RAW JSON body with that
 *        webhook endpoint's own salt (not the API-key salt), hex, constant-time compare
 *      - mark orders paid from the webhook, never from the redirect
 *  [2] https://docs.hitpayapp.com/apis/guide/events
 *      - events payment_request.completed / payment_request.failed; headers
 *        Hitpay-Event-Object + Hitpay-Event-Type; payment_request payload example
 *        (id, amount "1000.00", currency, status, reference_number, payments[{id,
 *        status "succeeded", amount, currency}])
 *      - the API-key salt + body `hmac` field is the OLDER callback scheme; not used here
 *  [3] https://docs.hitpayapp.com/apis/guide/payment-methods-reference
 *      - `touch_n_go` (Touch 'n Go eWallet), `fpx` (FPX Online Banking): online, MYR
 *  [4] https://docs.hitpayapp.com/apis/payment-request/create-request
 *      - allow_repeated_payments (default false), expires_after ("30 mins")
 *  [5] https://docs.hitpayapp.com/apis/guide/sandbox
 *      - sandbox cannot simulate FPX or Touch 'n Go; use `card` there
 *
 * UNVERIFIED (each is a one-line change, marked below):
 *  - that `expires_after` applies to non-repeated payment requests (HITPAY_SEND_EXPIRES_AFTER)
 *  - checkout URL host is *.hit-pay.com (taken from doc examples; CHECKOUT_HOST)
 *  - the payload carries no event id, so we key events on the payment id (or the
 *    payment request id) — see eventIdFor(); HitPay does not document an event id
 *
 * Security: verifyWebhook() fails closed; parseEvent() decides "paid" from the SIGNED
 * body (status 'completed'); the unsigned Hitpay-Event-* headers can only downgrade it.
 * HitPay signatures carry no timestamp: a replayed delivery is a duplicate event id
 * (unique(provider, event_id)) or `already_paid`, never a second payment.
 */
import type { AppEnv } from '../config.ts';
import { hmacSha256Hex, timingSafeEqual } from '../crypto.ts';
import { assertSen, parseDecimalAmountToSen, senToDecimalString } from '../money.ts';
import type { OnlinePaymentMethod } from '../validation.ts';
import { redactPayload } from './redact.ts';
import type {
  CreatePaymentInput,
  CreatePaymentResult,
  PaymentEvent,
  PaymentEventType,
  PaymentProvider
} from './types.ts';

export type HitPayEnv = 'sandbox' | 'live';
export const HITPAY_ENVS: readonly HitPayEnv[] = ['sandbox', 'live'];

/** [1] */
export const HITPAY_API_BASE: Record<HitPayEnv, string> = {
  sandbox: 'https://api.sandbox.hit-pay.com',
  live: 'https://api.hit-pay.com'
};

/** [3] Our methods -> HitPay payment_methods[] codes. */
export const HITPAY_METHOD_CODES: Record<OnlinePaymentMethod, string> = {
  tng: 'touch_n_go',
  fpx: 'fpx'
};

export const HITPAY_SIGNATURE_HEADER = 'hitpay-signature';
export const HITPAY_EVENT_OBJECT_HEADER = 'hitpay-event-object';
export const HITPAY_EVENT_TYPE_HEADER = 'hitpay-event-type';

/** Our own cap on webhook bodies (the handler also caps at 64 KiB). */
export const HITPAY_MAX_WEBHOOK_BYTES = 64 * 1024;
/** Gateway call budget: far below the 30 s SR-01 stale-claim window. */
export const HITPAY_DEFAULT_TIMEOUT_MS = 10_000;
/** UNVERIFIED [4]: set to false to stop sending expires_after. */
export const HITPAY_SEND_EXPIRES_AFTER = true;
/** UNVERIFIED (doc examples: securecheckout[.sandbox].hit-pay.com). */
const CHECKOUT_HOST = /(^|\.)hit-pay\.com$/;

const METHOD_CODE = /^[a-z][a-z0-9_]{0,39}$/;
const GATEWAY_ID = /^[A-Za-z0-9-]{1,128}$/;
const HEADER_WORD = /^[a-z_]{1,40}$/;
const CURRENCY = /^[A-Za-z]{3}$/;

type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

export interface HitPayConfig {
  apiKey: string;
  /** Per-webhook salt from Developers > Webhook Endpoints (HITPAY_WEBHOOK_SALT). */
  webhookSalt: string;
  env: HitPayEnv;
  appEnv?: AppEnv;
  /** Explicit opt-in to run sandbox while APP_ENV=production. */
  allowSandboxInProduction?: boolean;
  /** Sandbox only: payment_methods[] to send instead of TNG/FPX (sandbox can't simulate them). */
  sandboxMethods?: readonly string[];
  /** Injected in tests; never a real call there. */
  fetch?: FetchFn;
  now?: () => number;
  timeoutMs?: number;
}

export class HitPayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HitPayError';
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export class HitPayProvider implements PaymentProvider {
  readonly name = 'hitpay' as const;
  readonly timeoutMs: number;
  readonly #apiKey: string;
  readonly #salt: string;
  readonly #base: string;
  readonly #methods: readonly string[] | null;
  readonly #fetch: FetchFn;
  readonly #now: () => number;

  constructor(config: HitPayConfig) {
    if (!config.apiKey) throw new HitPayError('HitPayProvider requires HITPAY_API_KEY');
    if (!config.webhookSalt) throw new HitPayError('HitPayProvider requires HITPAY_WEBHOOK_SALT');
    if (!HITPAY_ENVS.includes(config.env)) {
      throw new HitPayError('HITPAY_ENV must be sandbox | live');
    }
    if (
      config.env === 'sandbox' &&
      config.appEnv === 'production' &&
      !config.allowSandboxInProduction
    ) {
      throw new HitPayError('HitPay sandbox is refused when APP_ENV=production');
    }
    if (config.sandboxMethods?.length) {
      if (config.env !== 'sandbox') {
        throw new HitPayError('HitPay method override is for the sandbox only');
      }
      if (!config.sandboxMethods.every((m) => METHOD_CODE.test(m))) {
        throw new HitPayError('Invalid HitPay sandbox method code');
      }
    }
    this.#apiKey = config.apiKey;
    this.#salt = config.webhookSalt;
    this.#base = HITPAY_API_BASE[config.env];
    this.#methods = config.sandboxMethods?.length ? [...config.sandboxMethods] : null;
    this.#fetch = config.fetch ?? ((url, init) => fetch(url, init));
    this.#now = config.now ?? (() => Date.now());
    this.timeoutMs = Math.min(config.timeoutMs ?? HITPAY_DEFAULT_TIMEOUT_MS, 20_000);
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    assertSen(input.amountSen);
    if (input.currency !== 'MYR') throw new HitPayError('HitPay payments must be in MYR');
    const amount = senToDecimalString(input.amountSen); // throws for <= 0

    const body = new URLSearchParams();
    body.append('amount', amount);
    body.append('currency', 'MYR');
    for (const m of this.#methods ?? [HITPAY_METHOD_CODES[input.method]]) {
      body.append('payment_methods[]', m);
    }
    // Opaque per-order reference: the internal order id, never the status token.
    body.append('reference_number', input.orderId);
    body.append('redirect_url', input.returnUrl);
    body.append('purpose', input.description);
    body.append('allow_repeated_payments', 'false');
    if (HITPAY_SEND_EXPIRES_AFTER) {
      const mins = Math.max(1, Math.floor((input.expiresAt.getTime() - this.#now()) / 60_000));
      body.append('expires_after', `${mins} mins`);
    }
    // input.webhookUrl is deliberately not sent: the `webhook` parameter is deprecated [1];
    // the URL is registered in the HitPay dashboard instead (docs/hitpay-setup.md).

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await this.#fetch(`${this.#base}/v1/payment-requests`, {
        method: 'POST',
        headers: {
          'X-BUSINESS-API-KEY': this.#apiKey,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Requested-With': 'XMLHttpRequest',
          Accept: 'application/json'
        },
        body: body.toString(),
        signal: controller.signal
      });
    } catch {
      throw new HitPayError(
        controller.signal.aborted
          ? 'HitPay create payment request timed out'
          : 'HitPay create payment request failed (network)'
      );
    } finally {
      clearTimeout(timer);
    }
    // Never echo HitPay's response body (could include our request back).
    if (!res.ok) {
      throw new HitPayError(`HitPay create payment request failed (HTTP ${res.status})`);
    }
    let data: unknown;
    try {
      data = await res.json();
    } catch {
      throw new HitPayError('HitPay create payment request: invalid JSON response');
    }
    if (!isObject(data) || typeof data.id !== 'string' || !GATEWAY_ID.test(data.id)) {
      throw new HitPayError('HitPay create payment request: missing id');
    }
    let url: URL;
    try {
      url = new URL(String(data.url));
    } catch {
      throw new HitPayError('HitPay create payment request: missing checkout url');
    }
    if (url.protocol !== 'https:' || !CHECKOUT_HOST.test(url.hostname)) {
      throw new HitPayError('HitPay create payment request: unexpected checkout url');
    }
    // HitPay echoes amount and currency: they must be what we asked for.
    if (data.amount !== undefined) {
      let echoed: number | null = null;
      try {
        echoed = parseDecimalAmountToSen(data.amount);
      } catch {
        /* treated as mismatch */
      }
      if (echoed !== input.amountSen) {
        throw new HitPayError('HitPay create payment request: amount mismatch');
      }
    }
    if (data.currency !== undefined && String(data.currency).toUpperCase() !== 'MYR') {
      throw new HitPayError('HitPay create payment request: currency mismatch');
    }
    return { gatewayRef: data.id, redirectUrl: url.toString() };
  }

  async verifyWebhook(rawBody: string, headers: Headers): Promise<boolean> {
    if (new TextEncoder().encode(rawBody).byteLength > HITPAY_MAX_WEBHOOK_BYTES) return false;
    const given = headers.get(HITPAY_SIGNATURE_HEADER)?.trim() ?? '';
    if (!/^[0-9a-fA-F]{64}$/.test(given)) return false;
    const expected = await hmacSha256Hex(this.#salt, rawBody);
    return timingSafeEqual(expected, given.toLowerCase());
  }

  parseEvent(rawBody: string, headers: Headers): PaymentEvent {
    const body: unknown = JSON.parse(rawBody);
    if (!isObject(body)) throw new HitPayError('invalid HitPay event');
    const object = headerWord(headers.get(HITPAY_EVENT_OBJECT_HEADER));
    const action = headerWord(headers.get(HITPAY_EVENT_TYPE_HEADER));
    const id = body.id;
    if (typeof id !== 'string' || !GATEWAY_ID.test(id)) {
      throw new HitPayError('invalid HitPay event id');
    }
    const status = typeof body.status === 'string' ? body.status.slice(0, 40) : null;

    if (object !== 'payment_request') {
      // Anything else (charge.*, order.*, …, or no header): recorded, never pays an order.
      const ref = body.payment_request_id;
      return {
        eventId: `${object ?? 'unknown'}.${action ?? 'unknown'}:${id}`,
        type: 'payment.other',
        gatewayRef: typeof ref === 'string' && GATEWAY_ID.test(ref) ? ref : id,
        amountSen: amountOrNull(body.amount),
        currency: currencyOrNull(body.currency),
        status,
        raw: redactPayload({
          id,
          status: status ?? undefined,
          event: `${object ?? 'unknown'}.${action ?? 'unknown'}`
        })
      };
    }

    const payments = Array.isArray(body.payments) ? body.payments.filter(isObject) : [];
    const wanted = status === 'completed' ? 'succeeded' : null;
    const payment =
      (wanted && payments.find((p) => p.status === wanted)) || payments[payments.length - 1];
    if (payment !== undefined && (typeof payment.id !== 'string' || !GATEWAY_ID.test(payment.id))) {
      throw new HitPayError('invalid HitPay payment id');
    }
    const paymentId = payment?.id as string | undefined;

    // Signed body decides; the unsigned header may only downgrade.
    let type: PaymentEventType = 'payment.other';
    if (status === 'completed' && (action === null || action === 'completed')) {
      type = 'payment.paid';
    } else if (status === 'failed') {
      type = 'payment.failed';
    }

    const amountSource = payment?.amount ?? body.amount;
    const currencySource = payment?.currency ?? body.currency;
    let amountSen: number | null;
    let currency: string | null;
    if (type === 'payment.paid') {
      amountSen = parseDecimalAmountToSen(amountSource); // exact or throw
      currency = currencyOrNull(currencySource);
      if (!currency) throw new HitPayError('invalid HitPay currency');
      // The payment and its payment request must agree (both are signed; a mismatch
      // means we do not understand the payload: refuse rather than guess).
      if (payment !== undefined) {
        if (body.amount !== undefined && amountOrNull(body.amount) !== amountSen) {
          throw new HitPayError('HitPay payment / request amount differ');
        }
        if (body.currency !== undefined && currencyOrNull(body.currency) !== currency) {
          throw new HitPayError('HitPay payment / request currency differ');
        }
      }
    } else {
      amountSen = amountOrNull(amountSource);
      currency = currencyOrNull(currencySource);
    }

    return {
      eventId: eventIdFor(status ?? 'unknown', paymentId ?? id),
      type,
      gatewayRef: id,
      amountSen,
      currency,
      status,
      raw: redactPayload({
        id,
        status: status ?? undefined,
        amount: typeof body.amount === 'string' ? body.amount : undefined,
        currency: typeof body.currency === 'string' ? body.currency : undefined,
        reference: typeof body.reference_number === 'string' ? body.reference_number : undefined,
        event: `payment_request.${action ?? 'unknown'}`,
        payment_id: paymentId
      })
    };
  }
}

/**
 * UNVERIFIED: HitPay documents no event id. A payment request (allow_repeated_payments
 * = false) completes once, with one succeeded payment: its id is stable across retried
 * deliveries. Without a payments entry we fall back to the payment request id.
 */
function eventIdFor(status: string, key: string): string {
  return `payment_request.${status.replace(/[^a-z_]/g, '').slice(0, 20) || 'unknown'}:${key}`;
}

function headerWord(v: string | null): string | null {
  const w = v?.trim().toLowerCase() ?? '';
  return HEADER_WORD.test(w) ? w : null;
}

function amountOrNull(v: unknown): number | null {
  try {
    return parseDecimalAmountToSen(v);
  } catch {
    return null;
  }
}

function currencyOrNull(v: unknown): string | null {
  return typeof v === 'string' && CURRENCY.test(v) ? v.toUpperCase() : null;
}
