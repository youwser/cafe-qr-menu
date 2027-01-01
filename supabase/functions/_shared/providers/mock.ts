/**
 * MockProvider — development/testing gateway. NO real money moves.
 *
 * Webhook signature: header `x-mock-signature: t=<unix seconds>,v1=<hex>` where
 * v1 = HMAC-SHA256(MOCK_WEBHOOK_SECRET, `${t}.${rawBody}`). Requests older/newer than
 * the tolerance window are rejected to limit replay.
 *
 * Only enabled when ALLOW_MOCK_PAYMENTS=true (see config.ts). Never enable it in
 * production: anyone could then mark orders paid via the mock-gateway function.
 * Defence in depth: the constructor itself refuses to run when APP_ENV=production,
 * so even a misconfigured or hand-wired deployment cannot load it.
 */
import type { AppEnv } from '../config.ts';
import { hmacSha256Hex, randomHex, timingSafeEqual } from '../crypto.ts';
import { redactPayload } from './redact.ts';
import {
  parseJsonOrNull,
  statusCheckEventId,
  type CreatePaymentInput,
  type CreatePaymentResult,
  type PaymentEvent,
  type PaymentEventType,
  type PaymentProvider
} from './types.ts';

export const MOCK_SIGNATURE_HEADER = 'x-mock-signature';
export const MOCK_REF_PATTERN = /^mock_[0-9a-f]{32}$/;

export interface MockEventBody {
  id: string;
  type: PaymentEventType;
  created: number;
  data: { ref: string; amount_sen: number; currency: string; payment_id?: string };
}

export async function signMockPayload(
  secret: string,
  rawBody: string,
  timestampSec: number
): Promise<string> {
  const sig = await hmacSha256Hex(secret, `${timestampSec}.${rawBody}`);
  return `t=${timestampSec},v1=${sig}`;
}

/** What the (pretend) gateway knows about a payment, for getPaymentStatus(). */
export interface MockStatus {
  status: 'paid' | 'pending' | 'failed';
  amountSen: number;
  currency: string;
  paymentId?: string;
}

export interface MockProviderOptions {
  secret: string;
  siteUrl: string;
  toleranceSeconds?: number;
  now?: () => number;
  /** Deployment marker; 'production' makes the constructor throw. */
  appEnv?: AppEnv;
  /**
   * Webhook-miss fallback (demo/tests): what the pretend gateway says about a payment.
   * The dev mock keeps no payment records of its own, so without this every payment
   * reads as pending (only the mock webhook pays).
   */
  statusLookup?: (gatewayRef: string) => Promise<MockStatus | null>;
}

export class MockPaymentsForbiddenError extends Error {
  constructor() {
    super('The mock payment provider cannot be loaded when APP_ENV=production');
    this.name = 'MockPaymentsForbiddenError';
  }
}

export class MockProvider implements PaymentProvider {
  readonly name = 'mock' as const;
  readonly #secret: string;
  readonly #siteUrl: string;
  readonly #tolerance: number;
  readonly #now: () => number;
  readonly #statusLookup: MockProviderOptions['statusLookup'];

  constructor(opts: MockProviderOptions) {
    if (opts.appEnv === 'production') throw new MockPaymentsForbiddenError();
    if (!opts.secret || opts.secret.length < 32) {
      throw new Error('MOCK_WEBHOOK_SECRET must be at least 32 characters');
    }
    this.#secret = opts.secret;
    this.#siteUrl = opts.siteUrl.replace(/\/+$/, '');
    this.#tolerance = opts.toleranceSeconds ?? 300;
    this.#now = opts.now ?? (() => Date.now());
    this.#statusLookup = opts.statusLookup;
  }

  async getPaymentStatus(gatewayRef: string): Promise<PaymentEvent | null> {
    if (!MOCK_REF_PATTERN.test(gatewayRef)) throw new Error('invalid mock ref');
    const found: MockStatus | null = this.#statusLookup
      ? await this.#statusLookup(gatewayRef)
      : { status: 'pending', amountSen: 0, currency: 'MYR' };
    if (!found) return null;
    const type: PaymentEventType =
      found.status === 'paid'
        ? 'payment.paid'
        : found.status === 'failed'
          ? 'payment.failed'
          : 'payment.other';
    return {
      eventId: statusCheckEventId(gatewayRef),
      type,
      gatewayRef,
      amountSen: found.amountSen,
      currency: found.currency,
      status: found.status,
      paymentId: found.paymentId ?? null,
      raw: redactPayload({ ref: gatewayRef, status: found.status, event: 'status_check' })
    };
  }

  createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    const gatewayRef = `mock_${randomHex(16)}`;
    const returnPath = new URL(input.returnUrl).pathname;
    const redirectUrl = `${this.#siteUrl}/pay/mock/${gatewayRef}?return=${encodeURIComponent(returnPath)}`;
    return Promise.resolve({ gatewayRef, redirectUrl });
  }

  async verifyWebhook(rawBody: string, headers: Headers): Promise<boolean> {
    const header = headers.get(MOCK_SIGNATURE_HEADER);
    if (!header) return false;
    const parts = new Map(
      header.split(',').map((p) => {
        const i = p.indexOf('=');
        return [p.slice(0, i).trim(), p.slice(i + 1).trim()] as const;
      })
    );
    const t = Number(parts.get('t'));
    const v1 = parts.get('v1') ?? '';
    if (!Number.isInteger(t) || !/^[0-9a-f]{64}$/.test(v1)) return false;
    const nowSec = Math.floor(this.#now() / 1000);
    if (Math.abs(nowSec - t) > this.#tolerance) return false;
    const expected = await hmacSha256Hex(this.#secret, `${t}.${rawBody}`);
    return timingSafeEqual(expected, v1);
  }

  parseEvent(rawBody: string): PaymentEvent {
    const body = JSON.parse(rawBody) as Partial<MockEventBody>;
    const d = body.data;
    if (
      typeof body.id !== 'string' ||
      body.id.length === 0 ||
      body.id.length > 200 ||
      typeof body.type !== 'string' ||
      !d ||
      typeof d.ref !== 'string' ||
      !Number.isSafeInteger(d.amount_sen) ||
      typeof d.currency !== 'string'
    ) {
      throw new Error('invalid mock event');
    }
    const type: PaymentEventType =
      body.type === 'payment.paid' || body.type === 'payment.failed' ? body.type : 'payment.other';
    const given = (d as { status?: unknown }).status;
    const status =
      typeof given === 'string' && given.length <= 40
        ? given
        : type === 'payment.paid'
          ? 'paid'
          : type === 'payment.failed'
            ? 'failed'
            : null;
    return {
      eventId: body.id,
      type,
      gatewayRef: d.ref,
      amountSen: d.amount_sen,
      currency: d.currency,
      status,
      paymentId: paymentIdOrNull(d.payment_id),
      raw: redactPayload(body)
    };
  }

  claimedGatewayRef(rawBody: string): string | null {
    const ref = (parseJsonOrNull(rawBody) as Partial<MockEventBody> | null)?.data?.ref;
    return typeof ref === 'string' && MOCK_REF_PATTERN.test(ref) ? ref : null;
  }
}

function paymentIdOrNull(v: unknown): string | null {
  return typeof v === 'string' && v.length >= 1 && v.length <= 128 ? v : null;
}
