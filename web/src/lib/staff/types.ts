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
  /** Her photo; null = the line drawing. */
  image_url?: string | null;
}

export type StaffOption = PricingOption & { allergens?: string | null };

/** ISO weekday "1".."7" -> times (24h, shop time zone) or null = closed. */
export type OnlineHours = Record<string, { open: string; close: string } | null>;

export interface ShopDetails {
  online_hours: OnlineHours | null;
  opening_hours: string | null;
  location: string | null;
  location_url: string | null;
  contact_phone: string | null;
}

/** save_shop_settings: only the keys sent are changed. */
export type ShopPatch = Partial<ShopDetails & { business_name: string }>;

/** save_menu_item: no id = a new item (the server makes the id). */
export interface MenuItemDraft {
  id?: string;
  category_id: string;
  name: string;
  description: string;
  price_sen: number;
  allergens: string | null;
  active: boolean;
  sort?: number;
  has_temp: boolean;
  iced_only: boolean;
  has_size: boolean;
  has_sugar: boolean;
  has_extras: boolean;
  icon?: string;
  /** From uploadMenuPhoto; null removes it; not sent = unchanged. */
  image_url?: string | null;
}

export interface RefundOwed {
  order_id: string;
  order_no: string;
  business_date: string;
  pickup_name: string | null;
  payment_method: PaymentMethod;
  /** What is still owed (single items may have been given back before). */
  refund_sen: number;
  /** What it is for; null = the whole order was cancelled. */
  items?: { name: string; qty: number }[] | null;
}

export interface UnpaidOrder {
  order_id: string;
  pickup_name: string | null;
  total_sen: number;
  payment_method: PaymentMethod;
  status: 'awaiting_payment' | 'expired';
  created_at: string;
  items: { name: string; qty: number }[];
  last_checked_at: string | null;
}

export type PaymentIssueKind =
  | 'amount_mismatch'
  | 'currency_mismatch'
  | 'paid_twice'
  | 'unknown_order'
  | 'paid_after_cancel'
  | 'webhook_refused';

export interface PaymentIssue {
  /** A number from the server; only ever handed back. */
  id: number | string;
  kind: PaymentIssueKind;
  amount_sen: number | null;
  expected_sen: number | null;
  currency: string | null;
  order_id: string | null;
  order_no: string | null;
  pickup_name: string | null;
  gateway_ref: string | null;
  created_at: string;
}

export interface ReconcileResult {
  checked: number;
  paid: number;
  state?: 'paid' | 'unpaid' | 'mismatch' | 'busy';
}

export interface StaffMenu {
  categories: StaffCategory[];
  items: StaffMenuItem[];
  options: StaffOption[];
  /** Hours and contact details (settings), editable on the Menu screen. */
  shop: ShopDetails;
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
  /** How many of this line were given back. */
  refunded_qty?: number;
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
  /** Money to give back: a cancelled order, or single items (refund_sen = all together). */
  refund_status?: 'owed' | 'done' | null;
  refund_sen?: number | null;
  /** How much of refund_sen she has given back. */
  refund_done_sen?: number;
  items: BoardItem[];
}

export interface DayStats {
  business_date: string;
  order_count: number;
  gross_sen: number;
  online_sen: number;
  cash_sen: number;
  tng_sen: number;
  duitnow_sen: number;
  avg_sen: number;
  cash_pending_count: number;
  cash_pending_sen: number;
  cancelled_count: number;
  cancelled_sen: number;
  /** Cash actually taken (unpaid cash excluded). */
  cash_received_sen: number;
  refunded_sen: number;
  refund_owed_sen: number;
  by_hour: { hour: number; orders: number; sales_sen: number }[];
  top_items: { name: string; qty: number }[];
}

export interface CashOrderInput {
  /** Item ids + options + qty + note only. The server prices everything. */
  lines: CartLineInput[];
  pickupName: string | null;
  note: string | null;
  cashReceived: boolean;
  /** Same id on a retry: the server returns the first order instead of a second one. */
  requestId?: string;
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

  /** `already`: the refunded_qty on her screen (a double tap then changes nothing). */
  refundItem(orderId: string, lineNo: number, qty: number, already: number): Promise<void>;
  /** Sends a small JPEG, returns its public address for saveMenuItem. */
  uploadMenuPhoto(photo: Blob): Promise<string>;
  /** Best effort: a photo no item uses any more. */
  removeMenuPhoto(photoUrl: string): Promise<void>;
  markRefundDone(orderId: string): Promise<void>;
  /** Server allows 60 s. */
  undoMarkRefundDone(orderId: string): Promise<void>;
  listRefundsOwed(): Promise<RefundOwed[]>;
  listUnpaidOrders(): Promise<UnpaidOrder[]>;
  listPaymentIssues(): Promise<PaymentIssue[]>;
  resolvePaymentIssue(id: PaymentIssue['id']): Promise<void>;
  saveMenuItem(item: MenuItemDraft): Promise<string>;
  saveOptionPrice(
    code: string,
    priceSen: number,
    allergens: string | null,
    active: boolean
  ): Promise<void>;
  saveShopSettings(patch: ShopPatch): Promise<void>;
  /** No id: check all recent unpaid online orders. With id: that one, now. */
  reconcilePayments(orderId?: string): Promise<ReconcileResult>;
  requestPasswordReset(email: string, redirectTo: string): Promise<void>;
  /** Tells now and on every change whether this tab came from a password email. */
  onRecovery(cb: (recovering: boolean) => void): () => void;
  updatePassword(password: string): Promise<void>;

  subscribe(h: SubscribeHandlers): () => void;
}

/** order_error codes added for the staff app (not yet in _shared/validation.ts). */
export const STAFF_ORDER_ERRORS = ['shop_closed', 'invalid_menu_item', 'invalid_settings'] as const;

export type StaffErrorCode =
  | OrderErrorCode
  | (typeof STAFF_ORDER_ERRORS)[number]
  | 'auth'
  | 'forbidden'
  | 'network'
  | 'unknown';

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
