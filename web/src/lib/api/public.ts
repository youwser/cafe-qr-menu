/**
 * Customer-side API using plain fetch (no supabase-js) to keep the customer bundle
 * small on mobile data. Uses only the public anon key; RLS limits what it can see.
 */
import { SUPABASE_ANON_KEY, SUPABASE_URL, isConfigured } from '#lib/config.ts';
import type { OrderStatus, PaymentMethod } from '#lib/status.ts';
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
}

export interface Settings {
  business_name: string;
  online_paused: boolean;
  timezone: string;
}

export interface Menu {
  categories: (Category & { active: boolean })[];
  items: MenuItem[];
  options: PricingOption[];
  settings: Settings | null;
}

const ITEM_COLUMNS =
  'id,category_id,name,description,i18n,price_sen,has_temp,iced_only,has_size,has_sugar,has_extras,icon,image_url,sold_out,sort,active';

export async function fetchMenu(): Promise<Menu> {
  const [categories, items, options, settings] = await Promise.all([
    request<(Category & { active: boolean })[]>(
      '/rest/v1/categories?select=id,name,name_i18n,sort,active&order=sort'
    ),
    request<MenuItem[]>(`/rest/v1/menu_items?select=${ITEM_COLUMNS}&order=sort`),
    request<PricingOption[]>(
      '/rest/v1/option_prices?select=code,kind,price_sen,sort,active&order=sort'
    ),
    request<Settings[]>('/rest/v1/settings?select=business_name,online_paused,timezone')
  ]);
  return { categories, items, options, settings: settings[0] ?? null };
}

export interface CreateOrderBody {
  lines: CartLineInput[];
  pickup_name: string;
  note: string | null;
  method: 'tng' | 'fpx';
}

export interface CreateOrderResult {
  token: string;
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
