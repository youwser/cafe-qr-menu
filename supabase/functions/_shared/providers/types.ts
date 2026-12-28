/**
 * Payment provider abstraction. The real gateway (CHIP or HitPay — undecided) is
 * implemented behind this interface; only MockProvider is functional today.
 *
 * Security contract for implementations:
 *  - verifyWebhook() MUST cryptographically verify the request using a secret /
 *    public key held only in Edge Function env. Return false on ANY doubt.
 *  - parseEvent() is only called after verifyWebhook() returned true.
 *  - amountSen is integer sen. The database re-checks it against orders.total_sen.
 */
import type { OnlinePaymentMethod } from '../validation.ts';
import type { RedactedPayload } from './redact.ts';

export type ProviderName = 'mock' | 'chip' | 'hitpay';

export interface CreatePaymentInput {
  orderId: string;
  amountSen: number;
  currency: 'MYR';
  method: OnlinePaymentMethod;
  /** Shown on the gateway page / bank statement. No customer personal data. */
  description: string;
  /**
   * Absolute URL the customer returns to: SITE_URL/r/<return_ref> (RT-04). Never the
   * status token: this URL goes to a third party.
   */
  returnUrl: string;
  /** Absolute URL of our payment-webhook function. */
  webhookUrl: string;
  expiresAt: Date;
}

export interface CreatePaymentResult {
  /** Provider's payment/purchase id; stored in orders.gateway_ref. */
  gatewayRef: string;
  /** Where to send the customer to pay. */
  redirectUrl: string;
}

export type PaymentEventType = 'payment.paid' | 'payment.failed' | 'payment.other';

export interface PaymentEvent {
  /** Provider's unique event id (idempotency key together with provider name). */
  eventId: string;
  type: PaymentEventType;
  gatewayRef: string;
  amountSen: number | null;
  currency: string | null;
  /** The gateway's own status word (e.g. 'paid'), stored as payment_events.gateway_status. */
  status: string | null;
  /**
   * Stored in payment_events.raw: ONLY redactPayload() output (./redact.ts allowlist).
   * Never the whole webhook: it may carry payer name, email, phone or bank details.
   */
  raw: RedactedPayload;
  /**
   * The gateway's id of the payment itself. A webhook and a status check of one payment
   * have different event ids but the same paymentId; the database uses it to tell a
   * repeat from a second payment. null: not given (then a second payment is not provable).
   */
  paymentId: string | null;
  /**
   * The gateway's own numbers contradict each other (payment vs payment request). Such a
   * payment is recorded and shown to the owner, never accepted.
   */
  conflict?: 'amount' | 'currency' | undefined;
  /** Further completed payments reported in the same message, each a full event. */
  others?: PaymentEvent[];
}

export interface PaymentProvider {
  readonly name: ProviderName;
  createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult>;
  verifyWebhook(rawBody: string, headers: Headers): Promise<boolean>;
  parseEvent(rawBody: string, headers: Headers): PaymentEvent;
  /**
   * The gateway ref an UNVERIFIED webhook body claims to be about, or null. Only used to
   * notice that messages about our own orders are being refused; never to pay an order.
   */
  claimedGatewayRef?(rawBody: string): string | null;
  /**
   * Webhook-miss fallback: ask the gateway for the current status of `gatewayRef`.
   * Returns null when the gateway does not know the payment. A completed payment comes
   * back as type 'payment.paid' with eventId statusCheckEventId(gatewayRef), so the
   * caller can apply it through apply_payment_event like a webhook (the DB re-checks
   * amount and currency). Throws on transport / parse doubt. Optional: providers
   * without it are simply never checked.
   */
  getPaymentStatus?(gatewayRef: string): Promise<PaymentEvent | null>;
}

/** Idempotency key of a status-check result (one per gateway payment). */
export function statusCheckEventId(gatewayRef: string): string {
  return `status-check:${gatewayRef}`;
}

/** For claimedGatewayRef(): JSON.parse without throwing. */
export function parseJsonOrNull(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export class NotImplementedError extends Error {
  constructor(what: string) {
    super(`${what} is not implemented yet`);
    this.name = 'NotImplementedError';
  }
}
