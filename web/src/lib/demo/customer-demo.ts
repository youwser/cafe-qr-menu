/**
 * DEMO ONLY — CustomerApi over the demo db (db.ts), so the whole customer flow
 * (menu → cart → mock payment → live status) works as a static build with no backend.
 * Only reachable from `--mode demo` builds (see #lib/customer/api.ts).
 *
 * Mirrors the real rules: the "server" validates and prices from the menu (the client
 * never sends prices), online ordering can be paused, items can be sold out, orders are
 * numbered only when the (mock) payment arrives, unpaid orders expire after 15 minutes,
 * and create-order is rate limited. Orders land in the same storage as the demo staff
 * board, so the owner can advance them from /staff in another tab.
 */
import { ApiError } from '#lib/api/public.ts';
import type { Menu, OrderStatusView } from '#lib/api/public.ts';
import { LIMITS, OrderError, parseCreateOrderRequest } from '#lib/shared.ts';
import type { CartLineInput, OrderErrorCode } from '#lib/shared.ts';
import type { OrderStatus } from '#lib/status.ts';
import type { CustomerApi } from '#lib/customer/types.ts';
import { createDemoDb, randomHex, type DemoDb, type DemoOrder, type DemoState } from './db.ts';
import { openState } from '#lib/customer/hours.ts';
import {
  DEMO_CATEGORIES,
  DEMO_CATEGORY_NAMES,
  DEMO_DESCRIPTIONS,
  DEMO_NAMES_ZH,
  DEMO_ITEMS,
  DEMO_OPTIONS,
  DEMO_SHOP
} from './menu-data.ts';

/** Build marker checked by web/scripts/assert-no-demo.mjs. */
export const CUSTOMER_DEMO_MARKER = 'kopi-demo-customer-adapter';

const RATE_LIMIT = 30;

/**
 * The About sheet's business info in DEMO builds only. Clearly sample values: the real
 * ones come from public.settings, which the seed leaves NULL (nothing is shown).
 */
const DEMO_BUSINESS_INFO = {
  payment_gateway: 'Test payment'
};
const RATE_WINDOW_MS = 10 * 60_000;
const NEXT: Partial<Record<OrderStatus, OrderStatus>> = {
  received: 'preparing',
  preparing: 'ready',
  ready: 'collected'
};

/** Address, hours text and contact as the demo owner last saved them. */
function shopText(s: DemoState) {
  const { opening_hours, location, location_url, contact_phone } = s.shop ?? DEMO_SHOP;
  return { opening_hours, location, location_url, contact_phone };
}
/** An edited text shows the owner's words, not the old translation (like save_menu_item). */
function translations(i: DemoState['items'][number]) {
  const was = DEMO_ITEMS.find((d) => d.id === i.id);
  const [name, desc] = [was?.name === i.name, was?.description === i.description];
  return {
    zh: {
      name: name ? DEMO_NAMES_ZH[i.id] : undefined,
      description: desc ? DEMO_DESCRIPTIONS[i.id]?.zh : undefined
    },
    ms: { description: desc ? DEMO_DESCRIPTIONS[i.id]?.ms : undefined }
  };
}

export interface CustomerDemoControls {
  /** Plays the barista: moves a paid order one step (received → … → collected). */
  advance(token: string): OrderStatus | null;
}

export interface CustomerDemoOptions {
  db?: DemoDb;
  latencyMs?: number;
}

function httpStatus(code: OrderErrorCode): number {
  if (code === 'rate_limited') return 429;
  if (code === 'busy') return 503;
  if (['online_paused', 'item_sold_out', 'item_unavailable'].includes(code)) return 409;
  return 400;
}

export function createDemoCustomerApi(
  opts: CustomerDemoOptions = {}
): CustomerApi & { controls: CustomerDemoControls; marker: string } {
  const db = opts.db ?? createDemoDb();
  const latency = opts.latencyMs ?? 250;
  const wait = <T>(v: T, ms = latency): Promise<T> =>
    ms > 0 ? new Promise((r) => setTimeout(() => r(v), ms)) : Promise.resolve(v);

  async function call<T>(fn: (s: DemoState) => T, ms?: number): Promise<T> {
    try {
      // tabs share one storage: one change at a time, like a real database
      const locks = opts.db || typeof navigator === 'undefined' ? null : navigator.locks;
      const v = locks ? await locks.request('kopi-demo-db', () => db.tx(fn)) : db.tx(fn);
      return await wait(v as T, ms);
    } catch (e) {
      await wait(null, ms);
      if (e instanceof OrderError) {
        throw new ApiError(httpStatus(e.code), e.code, e.detail);
      }
      throw e;
    }
  }

  const effectiveStatus = (o: DemoOrder): OrderStatus =>
    o.status === 'awaiting_payment' && o.expires_at && Date.parse(o.expires_at) < db.now()
      ? 'expired'
      : o.status;

  const byToken = (s: DemoState, token: string) => s.orders.find((o) => o.public_token === token);
  const byRef = (s: DemoState, ref: string) => s.orders.find((o) => o.gateway_ref === ref);
  const byReturnRef = (s: DemoState, ref: string) =>
    s.orders.find((o) => !!o.return_ref && o.return_ref === ref);
  /** RT-04: the (mock) gateway sends the phone back to /r/<return_ref>, never the token. */
  const returnPath = (o: DemoOrder) =>
    o.return_ref ? `/r/${o.return_ref}` : `/order/${o.public_token}`;
  const view = (o: DemoOrder) => ({
    status: effectiveStatus(o),
    order_no: o.paid_at ? o.order_no : null,
    total_sen: o.total_sen
  });

  return {
    demo: true,
    configured: true,
    marker: CUSTOMER_DEMO_MARKER,

    fetchMenu: () =>
      call<Menu>((s) => ({
        categories: DEMO_CATEGORIES.map((c) => ({
          ...c,
          name_i18n: DEMO_CATEGORY_NAMES[c.id] ?? {}
        })),
        items: s.items.map((i) => ({
          ...i,
          i18n: translations(i),
          image_url: i.image_url ?? null
        })),
        options: (s.options ?? DEMO_OPTIONS).map(
          ({ code, kind, price_sen, sort, active, allergens }) => ({
            code,
            kind,
            price_sen,
            sort,
            active,
            allergens: allergens ?? null
          })
        ),
        settings: {
          business_name: s.settings.businessName,
          online_paused: s.settings.onlinePaused,
          online_hours: s.shop?.online_hours ?? null,
          timezone: db.tz,
          ...DEMO_BUSINESS_INFO,
          ...shopText(s)
        }
      })),

    fetchLiveState: () =>
      call((s) => ({
        items: s.items.filter((i) => i.active).map(({ id, sold_out }) => ({ id, sold_out })),
        online_paused: s.settings.onlinePaused,
        online_hours: s.shop?.online_hours ?? null
      })),

    createOrder: (body) =>
      call((s) => {
        const input = parseCreateOrderRequest(body);
        // a retried checkout gets the order it already created (like create_online_order)
        const again = input.request_id
          ? s.orders.find((o) => o.request_id === input.request_id)
          : undefined;
        if (again) {
          if (again.pickup_name !== input.pickup_name || again.payment_method !== input.method) {
            throw new OrderError('invalid_cart', 'request id already used');
          }
          return {
            token: again.public_token,
            returnRef: again.return_ref ?? '',
            redirectUrl: `/pay/mock/${again.gateway_ref}?return=${encodeURIComponent(returnPath(again))}`,
            totalSen: again.total_sen,
            expiresAt: again.expires_at!
          };
        }
        if (s.settings.onlinePaused) throw new OrderError('online_paused');
        const now = db.now();
        if (!openState(s.shop?.online_hours ?? null, now, db.tz).open) {
          throw new ApiError(409, 'shop_closed');
        }
        s.rate = s.rate.filter((t) => t > now - RATE_WINDOW_MS);
        if (s.rate.length >= RATE_LIMIT) throw new OrderError('rate_limited');
        s.rate.push(now);
        const ref = `mock_${randomHex(16)}`;
        const expiresAt = new Date(now + LIMITS.paymentWindowMinutes * 60_000).toISOString();
        const o = db.insertOrder(s, {
          // unknown[] on purpose: priceLines() validates every line like the SQL does
          lines: input.lines as CartLineInput[],
          name: input.pickup_name,
          note: input.note,
          method: input.method,
          status: 'awaiting_payment',
          at: now,
          paid: false,
          cashPending: false,
          gatewayRef: ref,
          expiresAt
        });
        o.request_id = input.request_id;
        o.return_ref = randomHex(16);
        return {
          token: o.public_token,
          returnRef: o.return_ref,
          redirectUrl: `/pay/mock/${ref}?return=${encodeURIComponent(returnPath(o))}`,
          totalSen: o.total_sen,
          expiresAt
        };
      }, latency * 2),

    getOrderStatus: (token) =>
      call((s): OrderStatusView | null => {
        const o = byToken(s, token);
        if (!o) return null;
        return {
          order_no: o.order_no,
          status: effectiveStatus(o),
          pickup_name: o.pickup_name ?? '', // as get_order_status: a removed name reads as ""
          total_sen: o.total_sen,
          method: o.payment_method,
          items: o.items.map((i) => ({
            name: i.name,
            qty: i.qty,
            options: i.options,
            note: i.note,
            unit_price_sen: i.unit_price_sen,
            line_total_sen: i.line_total_sen
          }))
        };
      }),

    getReturnStatus: (ref) =>
      call((s) => {
        const o = /^[0-9a-f]{32}$/.test(ref) ? byReturnRef(s, ref) : undefined;
        return o && Date.parse(o.created_at) > db.now() - 24 * 3600_000 ? view(o) : null;
      }),

    // The demo "gateway" pays in-page (submitMockPayment), so no webhook can be missed:
    // the check just reports what the demo db already knows.
    checkPayment: (target) =>
      call((s) => {
        const o = 'token' in target ? byToken(s, target.token) : byReturnRef(s, target.return_ref);
        if (!o) return { state: 'unknown' as const };
        return { state: o.paid_at ? ('paid' as const) : ('pending' as const) };
      }),

    getMockPayment: (ref) =>
      call((s) => {
        const o = byRef(s, ref);
        if (!o) throw new ApiError(404, 'not_found');
        return {
          amountSen: o.total_sen,
          status: effectiveStatus(o),
          businessName: s.settings.businessName,
          returnPath: returnPath(o)
        };
      }),

    submitMockPayment: (ref, result) =>
      call((s) => {
        const o = byRef(s, ref);
        if (!o) throw new ApiError(404, 'not_found');
        let outcome = 'ignored';
        if (result === 'paid') {
          // Like apply_payment_event: a verified late payment on an expired order is
          // still accepted (real money); anything already paid is a no-op.
          if (o.status === 'awaiting_payment' || o.status === 'expired') {
            db.markPaid(s, o, db.now());
            outcome = 'applied';
          } else {
            outcome = 'already_paid';
          }
        }
        return { delivered: true, outcome, returnPath: returnPath(o) };
      }, latency * 3),

    controls: {
      advance(token) {
        return db.tx((s) => {
          const o = byToken(s, token);
          const next = o && o.paid_at ? NEXT[o.status] : undefined;
          if (!o || !next) return null;
          o.status = next;
          o.status_updated_at = new Date(db.now()).toISOString();
          return next;
        });
      }
    }
  };
}
