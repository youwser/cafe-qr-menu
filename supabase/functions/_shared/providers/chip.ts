/**
 * ChipProvider — STUB. Not implemented. Do not enable until implemented + tested.
 *
 * TODO when CHIP (chip-in.asia) is chosen — confirm every detail against CHIP's
 * current API docs before coding:
 *  - createPayment: create a Purchase (amount in sen, currency MYR, success/failure
 *    redirect = returnUrl, success_callback = webhookUrl). CHIP's Purchase API
 *    requires a client email: send chipPurchaseClient() (the business-owned
 *    BUSINESS_EMAIL from config), NEVER customer data. Customers are never asked for
 *    an email and we store no personal data beyond the pickup name.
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
  /** Business-owned address (BUSINESS_EMAIL). Required: CHIP insists on a payer email. */
  businessEmail: string;
  apiKey?: string;
  brandId?: string;
  webhookPublicKey?: string;
}

/**
 * The `client` block for a CHIP Purchase. Only the business-owned email: no pickup
 * name, phone or any other customer data is ever sent to the gateway.
 */
export function chipPurchaseClient(config: Pick<ChipConfig, 'businessEmail'>): { email: string } {
  if (!config.businessEmail) throw new Error('ChipProvider requires BUSINESS_EMAIL');
  return { email: config.businessEmail };
}

export class ChipProvider implements PaymentProvider {
  readonly name = 'chip' as const;
  readonly #config: ChipConfig;
  constructor(config: ChipConfig) {
    chipPurchaseClient(config); // fail fast without a business email
    this.#config = config;
  }

  /** What createPayment will send as the Purchase client (exposed for tests). */
  purchaseClient(): { email: string } {
    return chipPurchaseClient(this.#config);
  }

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
