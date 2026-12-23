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
  | 'unknown_order'
  | 'ignored'
  | 'amount_mismatch'
  | 'currency_mismatch'
  | 'invalid_state';

export interface GatewayOrder {
  orderId: string;
  publicToken: string;
  totalSen: number;
  status: string;
  businessName: string;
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
  applyPaymentEvent(
    provider: ProviderName,
    event: PaymentEvent
  ): Promise<{ outcome: PaymentOutcome; orderId?: string }>;
  getOrderByGatewayRef(gateway: ProviderName, gatewayRef: string): Promise<GatewayOrder | null>;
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
      const r = await call<{ outcome: PaymentOutcome; order_id?: string }>(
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
          p_raw: event.raw ?? {}
        }
      );
      return r.order_id ? { outcome: r.outcome, orderId: r.order_id } : { outcome: r.outcome };
    },

    async getOrderByGatewayRef(gateway, gatewayRef) {
      const r = await call<{
        order_id: string;
        public_token: string;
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
        publicToken: r.public_token,
        totalSen: r.total_sen,
        status: r.status,
        businessName: r.business_name
      };
    }
  };
}
