/**
 * TEST-ONLY HitPay fixtures, shaped after the examples in HitPay's official docs:
 *  - payment_request webhook body: https://docs.hitpayapp.com/apis/guide/events
 *    ("Event examples for payment_request") and
 *    https://docs.hitpayapp.com/apis/guide/online-payments ("Sample Webhook Payload")
 *  - Create Payment Request response: https://docs.hitpayapp.com/apis/guide/online-payments
 * Keys, salts, names and ids here are fake. Never import this file from function code.
 */
import { hmacSha256Hex } from '../crypto.ts';

/** Fake per-webhook salt (tests only). */
export const TEST_HITPAY_SALT = 'test-hitpay-webhook-salt-0123456789abcdef';
/** Fake API key (tests only). */
export const TEST_HITPAY_API_KEY = 'test-hitpay-api-key-0123456789abcdef';

export const FIXTURE_PR_ID = 'a03e3915-5ec0-44de-a02b-0af213b62b35';
export const FIXTURE_PAYMENT_ID = 'a03e3915-eae4-4a0f-9357-6d7869f80ea2';

export interface PaymentRequestEventOptions {
  id?: string;
  paymentId?: string | null;
  amount?: string | number;
  currency?: string;
  status?: string;
  paymentStatus?: string;
  referenceNumber?: string;
}

/**
 * A `payment_request.completed` (or `.failed`) webhook body, docs-shaped, including the
 * payer fields HitPay sends (name, email, phone, buyer_*) so redaction can be tested.
 */
export function paymentRequestEvent(o: PaymentRequestEventOptions = {}) {
  const amount = o.amount ?? '12.50';
  const currency = o.currency ?? 'MYR';
  const status = o.status ?? 'completed';
  const paymentId = o.paymentId === undefined ? FIXTURE_PAYMENT_ID : o.paymentId;
  return {
    id: o.id ?? FIXTURE_PR_ID,
    name: 'Test Payer',
    email: 'payer@example.test',
    phone: '+60120000000',
    amount,
    currency,
    is_currency_editable: false,
    status,
    purpose: 'Takeaway order',
    reference_number: o.referenceNumber ?? '00000000-0000-4000-8000-000000000001',
    payment_methods: ['touch_n_go'],
    url: `https://securecheckout.sandbox.hit-pay.com/payment-request/@test-business/${o.id ?? FIXTURE_PR_ID}/checkout`,
    redirect_url: 'https://order.example.test/order/abc',
    webhook: null,
    send_sms: false,
    send_email: false,
    sms_status: 'pending',
    email_status: 'pending',
    allow_repeated_payments: false,
    expiry_date: null,
    address: null,
    line_items: null,
    executor_id: null,
    created_at: '2026-12-18T14:11:01',
    updated_at: '2026-12-18T14:11:13',
    staff_id: null,
    business_location_id: null,
    location: null,
    metadata: {},
    payments:
      paymentId === null
        ? []
        : [
            {
              id: paymentId,
              quantity: 1,
              status: o.paymentStatus ?? (status === 'completed' ? 'succeeded' : 'failed'),
              status_reason_code: null,
              status_reason: '',
              buyer_name: 'Test Payer',
              buyer_phone: '+60120000000',
              buyer_email: 'payer@example.test',
              currency: currency.toLowerCase(),
              amount,
              refunded_amount: '0.00',
              payment_type: 'touch_n_go',
              fees: '0.30',
              fees_currency: currency.toLowerCase(),
              created_at: '2026-12-18T14:11:01',
              updated_at: '2026-12-18T14:11:12'
            }
          ]
  };
}

/** Create Payment Request response, docs-shaped. */
export function createPaymentResponse(o: { id?: string; amount?: string; url?: string } = {}) {
  const id = o.id ?? FIXTURE_PR_ID;
  return {
    id,
    name: null,
    email: null,
    phone: null,
    amount: o.amount ?? '12.50',
    currency: 'MYR',
    status: 'pending',
    purpose: 'Takeaway order',
    reference_number: '00000000-0000-4000-8000-000000000001',
    payment_methods: ['touch_n_go'],
    url:
      o.url ??
      `https://securecheckout.sandbox.hit-pay.com/payment-request/@test-business/${id}/checkout`,
    redirect_url: 'https://order.example.test/order/abc',
    allow_repeated_payments: false,
    expiry_date: null,
    created_at: '2026-12-24T02:18:49',
    updated_at: '2026-12-24T02:18:49'
  };
}

/** Headers HitPay sends with a signed event webhook. */
export async function signedHitPayHeaders(
  rawBody: string,
  opts: { salt?: string; object?: string; type?: string } = {}
): Promise<Headers> {
  return new Headers({
    'content-type': 'application/json',
    'user-agent': 'HitPay v2.0',
    'hitpay-signature': await hmacSha256Hex(opts.salt ?? TEST_HITPAY_SALT, rawBody),
    'hitpay-event-object': opts.object ?? 'payment_request',
    'hitpay-event-type': opts.type ?? 'completed'
  });
}
