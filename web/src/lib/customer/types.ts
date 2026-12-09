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
  Menu,
  MockPaymentInfo,
  OrderStatusView
} from '#lib/api/public.ts';

export type {
  CreateOrderBody,
  CreateOrderResult,
  Menu,
  MenuItem,
  MockPaymentInfo,
  OrderStatusView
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
  /** Sends ONLY item ids, options, qty and notes. The server prices everything. */
  createOrder(body: CreateOrderBody): Promise<CreateOrderResult>;
  /** null when the token is unknown. */
  getOrderStatus(token: string): Promise<OrderStatusView | null>;
  getMockPayment(ref: string): Promise<MockPaymentInfo>;
  submitMockPayment(ref: string, result: 'paid' | 'failed'): Promise<MockPaymentResult>;
}
