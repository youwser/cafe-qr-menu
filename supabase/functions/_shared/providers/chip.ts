/**
 * ChipProvider — STUB. Not implemented. Do not enable until implemented + tested.
 *
 * TODO when CHIP (chip-in.asia) is chosen — confirm every detail against CHIP's
 * current API docs before coding:
 *  - createPayment: create a Purchase (amount in sen, currency MYR, success/failure
 *    redirect = returnUrl, success_callback = webhookUrl). CHIP's Purchase API may
 *    require a client email: use a business-owned placeholder address, NOT customer
 *    data (we store no personal data beyond pickup name).
 *  - verifyWebhook: CHIP signs callbacks with an asymmetric signature (X-Signature)
 *    verified with CHIP's public key. Verify over the raw body; reject on failure.
 *  - parseEvent: map purchase id -> gatewayRef, event id -> eventId, paid status ->
 *    'payment.paid', amount -> amountSen (integer sen).
 *  - Add fixture-based tests like supabase/tests/webhook.test.ts.
 */
import {
  NotImplementedError,
  type CreatePaymentInput,
  type CreatePaymentResult,
  type PaymentEvent,
  type PaymentProvider
} from './types.ts';

export interface ChipConfig {
  apiKey?: string;
  brandId?: string;
  webhookPublicKey?: string;
}

export class ChipProvider implements PaymentProvider {
  readonly name = 'chip' as const;
  constructor(_config: ChipConfig) {}

  createPayment(_input: CreatePaymentInput): Promise<CreatePaymentResult> {
    return Promise.reject(new NotImplementedError('ChipProvider.createPayment'));
  }
  verifyWebhook(_rawBody: string, _headers: Headers): Promise<boolean> {
    return Promise.reject(new NotImplementedError('ChipProvider.verifyWebhook'));
  }
  parseEvent(_rawBody: string, _headers: Headers): PaymentEvent {
    throw new NotImplementedError('ChipProvider.parseEvent');
  }
}
