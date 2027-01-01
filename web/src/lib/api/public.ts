/**
 * Customer-side API using plain fetch (no supabase-js) to keep the customer bundle
 * small on mobile data. Uses only the public anon key; RLS limits what it can see.
 */
import { SUPABASE_ANON_KEY, SUPABASE_URL, isConfigured } from '#lib/config.ts';
import type { OrderStatus, PaymentMethod } from '#lib/status.ts';
import type { OnlineHours } from '#lib/customer/hours.ts';
import type { CartLineInput, NormalizedOptions, PricingItem, PricingOption } from '#lib/shared.ts';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail?: string
  ) {
    super(code);
  }
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  return { apikey: SUPABASE_ANON_KEY, authorization: `Bearer ${SUPABASE_ANON_KEY}`, ...extra };
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!isConfigured) throw new ApiError(0, 'not_configured');
  let res: Response;
  try {
    res = await fetch(`${SUPABASE_URL}${path}`, {
      ...init,
      headers: headers({
        'content-type': 'application/json',
        ...(init.headers as Record<string, string>)
      })
    });
  } catch {
    // Offline, DNS, CORS or a dropped mobile connection. The request may or may not
    // have reached the server.
    throw new ApiError(0, 'network');
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const b = (body ?? {}) as { error?: string; detail?: string; message?: string };
    throw new ApiError(res.status, b.error ?? b.message ?? 'http_error', b.detail);
  }
  return body as T;
}

export interface Category {
  id: string;
  name: string;
  name_i18n: Record<string, string>;
  sort: number;
}

export interface MenuItem extends PricingItem {
  description: string;
  i18n: Record<string, { name?: string; description?: string }>;
  icon: string;
  /** Optional https picture; null (or a failed load) shows the icon instead. */
  image_url: string | null;
  sort: number;
  /** "Contains: …" on the item page. NULL or absent: nothing shown. */
  allergens?: string | null;
  /** Shown in the "Recommended" row at the top of the menu (owner's pick). */
  featured?: boolean;
}

export interface Settings {
  business_name: string;
  online_paused: boolean;
  timezone: string;
  /** When online ordering is open (hours.ts). NULL / absent: no schedule. */
  online_hours?: OnlineHours | null;
  /** Business info for the About sheet (Q7). NULL = not shown. */
  halal_status?: string | null;
  /** Without a certificate number nothing about halal is shown. */
  halal_cert_no?: string | null;
  /** Named before the redirect ("via …"). */
  payment_gateway?: string | null;
  opening_hours?: string | null;
  location?: string | null;
  location_url?: string | null;
  contact_phone?: string | null;
}

/** What can change while a customer looks at the menu (polled, small payload). */
export interface LiveState {
  items: { id: string; sold_out: boolean }[];
  online_paused: boolean;
  online_hours?: OnlineHours | null;
}

/** An option surcharge, with what choosing it adds to "Contains". */
export type MenuOption = PricingOption & { allergens?: string | null };

export interface Menu {
  categories: (Category & { active: boolean })[];
  items: MenuItem[];
  options: MenuOption[];
  settings: Settings | null;
}

const ITEM_COLUMNS =
  'id,category_id,name,description,i18n,price_sen,has_temp,iced_only,has_size,has_sugar,has_extras,icon,image_url,sold_out,sort,active,featured,allergens';

export async function fetchMenu(): Promise<Menu> {
  const [categories, items, options, settings] = await Promise.all([
    request<(Category & { active: boolean })[]>(
      '/rest/v1/categories?select=id,name,name_i18n,sort,active&order=sort'
    ),
    request<MenuItem[]>(`/rest/v1/menu_items?select=${ITEM_COLUMNS}&order=sort`),
    request<MenuOption[]>(
      '/rest/v1/option_prices?select=code,kind,price_sen,sort,active,allergens&order=sort'
    ),
    request<Settings[]>(`/rest/v1/settings?select=${SETTINGS_COLUMNS}`)
  ]);
  return { categories, items, options, settings: settings[0] ?? null };
}

const SETTINGS_COLUMNS =
  'business_name,online_paused,online_hours,timezone,halal_status,halal_cert_no,payment_gateway,opening_hours,location,location_url,contact_phone';

/**
 * Sold-out flags + the pause switch only (Q8): about 1 KB, polled every 30 s while the
 * menu or cart is on screen. The full menu is fetched again only on resume.
 */
/** A dead connection can leave a request hanging: give the live check up after 3 s. */
const deadline = () => AbortSignal.timeout?.(3_000);

export async function fetchLiveState(): Promise<LiveState> {
  const [items, settings] = await Promise.all([
    request<{ id: string; sold_out: boolean }[]>('/rest/v1/menu_items?select=id,sold_out', {
      signal: deadline()
    }),
    request<{ online_paused: boolean; online_hours?: OnlineHours | null }[]>(
      '/rest/v1/settings?select=online_paused,online_hours',
      { signal: deadline() }
    )
  ]);
  return {
    items,
    online_paused: settings[0]?.online_paused ?? false,
    online_hours: settings[0]?.online_hours ?? null
  };
}

export interface CreateOrderBody {
  lines: CartLineInput[];
  pickup_name: string;
  note: string | null;
  method: 'tng' | 'duitnow';
  /** Random id of this checkout attempt (Q9): a retry returns the same order. */
  request_id?: string;
  /** Cloudflare Turnstile token (RT-02), only when the site key is configured. */
  turnstile_token?: string;
}

export interface CreateOrderResult {
  token: string;
  /** RT-04: opaque ref in the gateway's return link (/r/<returnRef>). */
  returnRef: string;
  redirectUrl: string;
  totalSen: number;
  expiresAt: string;
}

/** Sends ONLY item ids, options, qty and notes. The server prices everything. */
export function createOrder(body: CreateOrderBody): Promise<CreateOrderResult> {
  return request('/functions/v1/create-order', { method: 'POST', body: JSON.stringify(body) });
}

export interface OrderStatusView {
  order_no: string | null;
  status: OrderStatus;
  pickup_name: string;
  total_sen: number;
  method: PaymentMethod;
  items: {
    name: string;
    qty: number;
    options: NormalizedOptions;
    note: string | null;
    unit_price_sen: number;
    line_total_sen: number;
  }[];
}

export const TOKEN_PATTERN = /^[0-9a-f]{48}$/;
export const RETURN_REF_PATTERN = /^[0-9a-f]{32}$/;

/** RT-04: what a return ref alone reveals (no name, no items, no token). */
export interface ReturnStatusView {
  status: OrderStatus;
  order_no: string | null;
  total_sen: number;
}

/** null when the ref is unknown or older than 24 h. */
export function getReturnStatus(ref: string): Promise<ReturnStatusView | null> {
  return request('/rest/v1/rpc/get_order_status_by_return_ref', {
    method: 'POST',
    body: JSON.stringify({ p_ref: ref })
  });
}

export type PayCheckTarget = { token: string } | { return_ref: string };
export interface PayCheckResult {
  state: 'paid' | 'pending' | 'wait' | 'closed' | 'unknown';
  retryAfterS?: number;
}

/** Webhook-miss fallback: ask the server to look the payment up at the gateway. */
export function checkPayment(target: PayCheckTarget): Promise<PayCheckResult> {
  return request('/functions/v1/check-payment', {
    method: 'POST',
    body: JSON.stringify(target)
  });
}

/** null when the token is unknown. */
export function getOrderStatus(token: string): Promise<OrderStatusView | null> {
  return request('/rest/v1/rpc/get_order_status', {
    method: 'POST',
    body: JSON.stringify({ p_token: token })
  });
}

// ---- dev-only mock gateway --------------------------------------------------
export interface MockPaymentInfo {
  amountSen: number;
  status: OrderStatus;
  businessName: string;
  returnPath: string;
}

export function getMockPayment(ref: string): Promise<MockPaymentInfo> {
  return request(`/functions/v1/mock-gateway?ref=${encodeURIComponent(ref)}`);
}

export function submitMockPayment(
  ref: string,
  result: 'paid' | 'failed'
): Promise<{ delivered: boolean; outcome: string | null; returnPath: string }> {
  return request('/functions/v1/mock-gateway', {
    method: 'POST',
    body: JSON.stringify({ ref, result })
  });
}
