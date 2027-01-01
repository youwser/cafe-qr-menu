/**
 * Data access for Edge Functions, expressed only as calls to our service-role RPCs.
 * `RpcClient` is the tiny subset of supabase-js we use, so tests can run the exact
 * same code against a plain Postgres connection.
 */
import type { PaymentEvent, ProviderName } from './providers/types.ts';
import { OrderError, isOrderErrorCode, type OnlinePaymentMethod } from './validation.ts';

export interface RpcError {
  message: string;
  details?: string | null;
  hint?: string | null;
  code?: string;
}

export interface RpcClient {
  rpc(
    fn: string,
    args?: Record<string, unknown>
  ): PromiseLike<{ data: unknown; error: RpcError | null }>;
}

export interface CreatedOrder {
  orderId: string;
  publicToken: string;
  /** RT-04: opaque reference for the gateway return URL (/r/<returnRef>). */
  returnRef: string;
  totalSen: number;
  expiresAt: string;
  /** Set when this is a retry of a checkout whose payment was already created. */
  gatewayRef: string | null;
  paymentUrl: string | null;
  /**
   * SR-01. 'create': this caller holds the claim (`paymentClaim`) and calls the gateway;
   * 'ready': the payment exists; 'pending': another caller is creating it right now.
   */
  payment: 'create' | 'ready' | 'pending';
  paymentClaim: string | null;
}

export interface AttachedPayment {
  gatewayRef: string;
  paymentUrl: string | null;
}

export type PaymentOutcome =
  | 'applied'
  | 'duplicate'
  | 'already_paid'
  | 'paid_twice'
  | 'paid_after_cancel'
  | 'unknown_order'
  | 'ignored'
  | 'amount_mismatch'
  | 'currency_mismatch'
  | 'invalid_state';

export interface GatewayOrder {
  orderId: string;
  /** RT-04: the mock gateway sends the phone back to /r/<returnRef>, never the token. */
  returnRef: string;
  totalSen: number;
  status: string;
  businessName: string;
}

/** Webhook-miss fallback: may check-payment ask the gateway now? (claim_payment_status_check) */
export type StatusCheckClaim =
  | { result: 'check'; gateway: ProviderName; gatewayRef: string }
  | { result: 'wait'; retryAfterS: number }
  | { result: 'paid' | 'unknown' | 'closed' | 'rate_limited' };

/** Which unpaid orders reconcile-payments may ask the gateway about now. */
export interface ReconcileClaim {
  result: 'check' | 'none' | 'paid' | 'unpaid' | 'busy' | 'unknown' | 'unsupported';
  orders: { orderId: string; gatewayRef: string }[];
}

export interface AppliedPayment {
  outcome: PaymentOutcome;
  orderId?: string;
  /** The order this payment names is paid now (by this event or before). */
  orderPaid: boolean;
}

export interface OrderStore {
  createOnlineOrder(input: {
    lines: unknown[];
    pickupName: string;
    note: string | null;
    method: OnlinePaymentMethod;
    gateway: ProviderName;
    rateKey: string | null;
    /** Client id of the checkout attempt: the same id returns the same order. */
    requestId?: string | null;
  }): Promise<CreatedOrder>;
  /**
   * Store the gateway reference and payment page. Idempotent: if the order already has
   * one (a concurrent copy of the same checkout won), that one is returned.
   */
  attachPaymentRef(
    orderId: string,
    gatewayRef: string,
    paymentUrl?: string | null
  ): Promise<AttachedPayment>;
  /** Give up a payment claim after a failed gateway call (SR-01). True = released. */
  releasePaymentClaim(orderId: string, claim: string): Promise<boolean>;
  /** Count a rejected create-order attempt for this client. False = over the limit. */
  noteRejectedAttempt(rateKey: string | null): Promise<boolean>;
  applyPaymentEvent(provider: ProviderName, event: PaymentEvent): Promise<AppliedPayment>;
  /**
   * A webhook was refused. signed=false: bad signature, gatewayRef is an untrusted hint.
   * signed=true: genuine but unreadable. True = it names one of our orders.
   */
  noteRefusedWebhook(
    provider: ProviderName,
    gatewayRef: string | null,
    signed: boolean
  ): Promise<boolean>;
  /** Claim the sweep (orderId null) or one order. */
  claimReconcile(gateway: ProviderName, orderId: string | null): Promise<ReconcileClaim>;
  getOrderByGatewayRef(gateway: ProviderName, gatewayRef: string): Promise<GatewayOrder | null>;
  /** Exactly one of token / returnRef. Counts toward the client's limit (rateKey). */
  claimStatusCheck(input: {
    token: string | null;
    returnRef: string | null;
    rateKey: string | null;
  }): Promise<StatusCheckClaim>;
}

export class StoreError extends Error {
  constructor(fn: string, code: string | undefined) {
    super(`rpc ${fn} failed${code ? ` (${code})` : ''}`);
    this.name = 'StoreError';
  }
}

async function call<T>(client: RpcClient, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await client.rpc(fn, args);
  if (error) {
    if (error.hint === 'order_error' && isOrderErrorCode(error.message)) {
      throw new OrderError(error.message, error.details ?? undefined);
    }
    // Do not leak DB error text to clients; callers log + return a generic 500.
    throw new StoreError(fn, error.code);
  }
  return data as T;
}

export function createRpcStore(client: RpcClient): OrderStore {
  return {
    async createOnlineOrder(input) {
      const r = await call<{
        order_id: string;
        public_token: string;
        return_ref: string;
        total_sen: number;
        expires_at: string;
        gateway_ref?: string | null;
        payment_url?: string | null;
        payment?: 'create' | 'ready' | 'pending';
        payment_claim?: string | null;
      }>(client, 'create_online_order', {
        p_lines: input.lines,
        p_pickup_name: input.pickupName,
        p_note: input.note,
        p_method: input.method,
        p_gateway: input.gateway,
        p_rate_key: input.rateKey,
        p_request_id: input.requestId ?? null
      });
      return {
        orderId: r.order_id,
        publicToken: r.public_token,
        returnRef: r.return_ref,
        totalSen: r.total_sen,
        expiresAt: r.expires_at,
        gatewayRef: r.gateway_ref ?? null,
        paymentUrl: r.payment_url ?? null,
        payment: r.payment ?? (r.gateway_ref ? 'ready' : 'create'),
        paymentClaim: r.payment_claim ?? null
      };
    },

    async releasePaymentClaim(orderId, claim) {
      return (
        (await call<boolean>(client, 'release_payment_claim', {
          p_order_id: orderId,
          p_claim: claim
        })) === true
      );
    },

    async attachPaymentRef(orderId, gatewayRef, paymentUrl = null) {
      const r = await call<{ gateway_ref: string; payment_url: string | null }>(
        client,
        'attach_payment_ref',
        { p_order_id: orderId, p_gateway_ref: gatewayRef, p_payment_url: paymentUrl }
      );
      return { gatewayRef: r.gateway_ref, paymentUrl: r.payment_url ?? null };
    },

    async noteRejectedAttempt(rateKey) {
      if (rateKey === null) return true;
      return (
        (await call<boolean>(client, 'note_rejected_order_attempt', {
          p_rate_key: rateKey
        })) !== false
      );
    },

    async applyPaymentEvent(provider, event) {
      const r = await call<{ outcome: PaymentOutcome; order_id?: string; order_paid?: boolean }>(
        client,
        'apply_payment_event',
        {
          p_provider: provider,
          p_event_id: event.eventId,
          p_event_type: event.type,
          p_gateway_ref: event.gatewayRef,
          p_amount_sen: event.amountSen,
          p_currency: event.currency,
          p_status: event.status,
          p_raw: event.raw ?? {},
          p_payment_id: event.paymentId,
          p_conflict: event.conflict ?? null
        }
      );
      const orderPaid = r.order_paid === true;
      return r.order_id
        ? { outcome: r.outcome, orderId: r.order_id, orderPaid }
        : { outcome: r.outcome, orderPaid };
    },

    async noteRefusedWebhook(provider, gatewayRef, signed) {
      return (
        (await call<boolean>(client, 'note_refused_webhook', {
          p_provider: provider,
          p_gateway_ref: gatewayRef,
          p_signed: signed
        })) === true
      );
    },

    async claimReconcile(gateway, orderId) {
      const r = await call<{
        result: ReconcileClaim['result'];
        orders: { order_id: string; gateway_ref: string }[];
      }>(client, 'claim_reconcile_checks', { p_gateway: gateway, p_order_id: orderId });
      return {
        result: r.result,
        orders: r.orders.map((o) => ({ orderId: o.order_id, gatewayRef: o.gateway_ref }))
      };
    },

    async getOrderByGatewayRef(gateway, gatewayRef) {
      const r = await call<{
        order_id: string;
        return_ref: string;
        total_sen: number;
        status: string;
        business_name: string;
      } | null>(client, 'get_order_by_gateway_ref', {
        p_gateway: gateway,
        p_gateway_ref: gatewayRef
      });
      if (!r) return null;
      return {
        orderId: r.order_id,
        returnRef: r.return_ref,
        totalSen: r.total_sen,
        status: r.status,
        businessName: r.business_name
      };
    },

    async claimStatusCheck(input) {
      const r = await call<{
        result: string;
        gateway?: string;
        gateway_ref?: string;
        retry_after_s?: number;
      }>(client, 'claim_payment_status_check', {
        p_token: input.token,
        p_return_ref: input.returnRef,
        p_rate_key: input.rateKey
      });
      switch (r?.result) {
        case 'check':
          if (
            (r.gateway === 'mock' || r.gateway === 'chip' || r.gateway === 'hitpay') &&
            typeof r.gateway_ref === 'string'
          ) {
            return { result: 'check', gateway: r.gateway, gatewayRef: r.gateway_ref };
          }
          throw new StoreError('claim_payment_status_check', 'bad_result');
        case 'wait':
          return { result: 'wait', retryAfterS: Math.max(1, Math.ceil(r.retry_after_s ?? 15)) };
        case 'paid':
        case 'unknown':
        case 'closed':
        case 'rate_limited':
          return { result: r.result };
        default:
          throw new StoreError('claim_payment_status_check', 'bad_result');
      }
    }
  };
}
