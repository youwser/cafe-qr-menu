/**
 * The customer app talks to the backend only through this interface.
 *
 * Two implementations, chosen at BUILD time by loadCustomerApi() (#lib/customer/api.ts):
 *   - #lib/api/public.ts            plain fetch + anon key (production)
 *   - #lib/demo/customer-demo.ts    in-browser demo data (`--mode demo` builds only)
 */
import type {
  CreateOrderBody,
  CreateOrderResult,
  LiveState,
  Menu,
  MockPaymentInfo,
  OrderStatusView,
  PayCheckResult,
  PayCheckTarget,
  ReturnStatusView
} from '#lib/api/public.ts';

export type {
  CreateOrderBody,
  CreateOrderResult,
  LiveState,
  Menu,
  MenuItem,
  MockPaymentInfo,
  OrderStatusView,
  PayCheckResult,
  PayCheckTarget,
  ReturnStatusView
} from '#lib/api/public.ts';

export interface MockPaymentResult {
  delivered: boolean;
  outcome: string | null;
  returnPath: string;
}

export interface CustomerApi {
  /** True only in demo builds (shows the DEMO label). */
  readonly demo: boolean;
  /** False when the production build has no Supabase URL/key. */
  readonly configured: boolean;
  fetchMenu(): Promise<Menu>;
  /** Sold-out flags and the pause switch only (cheap; polled while the menu is shown). */
  fetchLiveState(): Promise<LiveState>;
  /** Sends ONLY item ids, options, qty and notes. The server prices everything. */
  createOrder(body: CreateOrderBody): Promise<CreateOrderResult>;
  /** null when the token is unknown. */
  getOrderStatus(token: string): Promise<OrderStatusView | null>;
  /** RT-04: status, number and total for a gateway return ref; null when unknown/old. */
  getReturnStatus(ref: string): Promise<ReturnStatusView | null>;
  /** Webhook-miss fallback: ask the server to check the payment at the gateway. */
  checkPayment(target: PayCheckTarget): Promise<PayCheckResult>;
  getMockPayment(ref: string): Promise<MockPaymentInfo>;
  submitMockPayment(ref: string, result: 'paid' | 'failed'): Promise<MockPaymentResult>;
}
