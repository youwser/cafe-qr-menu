/**
 * Staff (owner) app data types and the StaffApi interface.
 *
 * Two implementations:
 *   - #lib/api/staff.ts        Supabase (Auth + RPCs + Realtime). The real one.
 *   - #lib/demo/staff-demo.ts  In-memory demo data. Only in `vite build --mode demo`;
 *                              never reachable from a production build (see staff/api.ts).
 * UI code depends on this interface only.
 */
import type {
  CartLineInput,
  NormalizedOptions,
  OrderErrorCode,
  PricingItem,
  PricingOption
} from '#lib/shared.ts';
import type { OrderStatus, PaymentMethod } from '#lib/status.ts';

export interface StaffSession {
  email: string;
  isOwner: boolean;
}

export interface StaffCategory {
  id: string;
  name: string;
  sort: number;
  active: boolean;
}

export interface StaffMenuItem extends PricingItem {
  description: string;
  /** Demo data only: the staff app neither reads nor edits it. */
  allergens?: string | null;
  icon: string;
  sort: number;
  /** In the customer menu's "Popular" row. */
  featured: boolean;
}

export interface StaffMenu {
  categories: StaffCategory[];
  items: StaffMenuItem[];
  options: PricingOption[];
  businessName: string;
  onlinePaused: boolean;
  timezone: string;
}

export interface BoardItem {
  line_no: number;
  item_id: string | null;
  name: string;
  unit_price_sen: number;
  qty: number;
  options: NormalizedOptions;
  note: string | null;
  line_total_sen: number;
}

/** A PAID order as the owner sees it (RLS never returns unpaid online orders). */
export interface BoardOrder {
  id: string;
  order_no: string;
  business_date: string;
  status: OrderStatus;
  payment_method: PaymentMethod;
  total_sen: number;
  /** NULL once retention removed it (finished orders older than the retention period). */
  pickup_name: string | null;
  note: string | null;
  created_at: string;
  paid_at: string;
  status_updated_at: string;
  /** Cash order entered before the cash was handed over. */
  cash_pending: boolean;
  items: BoardItem[];
}

export interface DayStats {
  business_date: string;
  order_count: number;
  gross_sen: number;
  online_sen: number;
  cash_sen: number;
  tng_sen: number;
  fpx_sen: number;
  avg_sen: number;
  cash_pending_count: number;
  cash_pending_sen: number;
  cancelled_count: number;
  cancelled_sen: number;
  by_hour: { hour: number; orders: number; sales_sen: number }[];
  top_items: { name: string; qty: number }[];
}

export interface CashOrderInput {
  /** Item ids + options + qty + note only. The server prices everything. */
  lines: CartLineInput[];
  pickupName: string | null;
  note: string | null;
  cashReceived: boolean;
}

export interface CashOrderResult {
  order_id: string;
  order_no: string;
  total_sen: number;
  cash_pending: boolean;
}

export type ConnectionState = 'connecting' | 'live' | 'offline';

export interface SubscribeHandlers {
  /** Something changed: refetch (never trust event payloads). */
  onChange: () => void;
  onStatus: (s: ConnectionState) => void;
}

export interface StaffApi {
  readonly demo: boolean;
  getSession(): Promise<StaffSession | null>;
  signIn(email: string, password: string): Promise<StaffSession>;
  signOut(): Promise<void>;
  /** Called with null when the session ends or expires. Returns unsubscribe. */
  onAuthChange(cb: (s: StaffSession | null) => void): () => void;

  fetchMenu(): Promise<StaffMenu>;
  /** Open orders (any day) plus today's collected/cancelled orders. */
  fetchBoard(today: string): Promise<BoardOrder[]>;
  /** All paid orders of one business day (CSV export). */
  fetchOrdersForDate(date: string): Promise<BoardOrder[]>;

  advance(orderId: string, from: OrderStatus): Promise<OrderStatus>;
  undoAdvance(orderId: string, current: OrderStatus): Promise<OrderStatus>;
  cancel(orderId: string): Promise<{ refund_required: boolean }>;
  createCashOrder(input: CashOrderInput): Promise<CashOrderResult>;
  markCashPaid(orderId: string): Promise<void>;
  /** Undo markCashPaid (server allows 60 s). Throws stale_status after that. */
  undoMarkCashPaid(orderId: string): Promise<void>;
  setSoldOut(itemId: string, soldOut: boolean): Promise<void>;
  /** Show / hide the item in the customer menu's "Popular" row. */
  setFeatured(itemId: string, featured: boolean): Promise<void>;
  setOnlinePaused(paused: boolean): Promise<void>;
  getStats(date: string | null): Promise<DayStats>;

  subscribe(h: SubscribeHandlers): () => void;
}

export type StaffErrorCode = OrderErrorCode | 'auth' | 'forbidden' | 'network' | 'unknown';

/** Safe-to-show error. Never carries raw database text. */
export class StaffError extends Error {
  constructor(
    readonly code: StaffErrorCode,
    readonly detail?: string
  ) {
    super(code);
    this.name = 'StaffError';
  }
}
