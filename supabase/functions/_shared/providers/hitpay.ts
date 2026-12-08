/**
 * HitPayProvider — STUB. Not implemented. Do not enable until implemented + tested.
 *
 * TODO when HitPay is chosen — confirm every detail against HitPay's current docs:
 *  - createPayment: create a Payment Request (amount, currency MYR, payment methods
 *    for Touch 'n Go / FPX, redirect_url = returnUrl, webhook = webhookUrl).
 *    Note HitPay amounts may be decimal strings: convert from integer sen exactly
 *    (formatSen without symbol), never via floating point.
 *  - verifyWebhook: HMAC-SHA256 signature with the HitPay salt (secret) over the
 *    payload as specified by HitPay; constant-time compare; reject on failure.
 *  - parseEvent: map payment request id -> gatewayRef, and convert amount to sen.
 *  - Add fixture-based tests like supabase/tests/webhook.test.ts.
 */
import {
  NotImplementedError,
  type CreatePaymentInput,
  type CreatePaymentResult,
  type PaymentEvent,
  type PaymentProvider
} from './types.ts';

export interface HitPayConfig {
  apiKey?: string;
  salt?: string;
}

export class HitPayProvider implements PaymentProvider {
  readonly name = 'hitpay' as const;
  constructor(_config: HitPayConfig) {}

  createPayment(_input: CreatePaymentInput): Promise<CreatePaymentResult> {
    return Promise.reject(new NotImplementedError('HitPayProvider.createPayment'));
  }
  verifyWebhook(_rawBody: string, _headers: Headers): Promise<boolean> {
    return Promise.reject(new NotImplementedError('HitPayProvider.verifyWebhook'));
  }
  parseEvent(_rawBody: string, _headers: Headers): PaymentEvent {
    throw new NotImplementedError('HitPayProvider.parseEvent');
  }
}
