/**
 * DEMO ONLY — StaffApi over the demo db (db.ts) with seed orders, so the owner can click through the
 * staff app as a static build without a Supabase project. Only reachable when the app
 * is built with `--mode demo` (see #lib/staff/api.ts); a production build contains
 * none of this file. Business rules mirror the SQL RPCs closely (status lifecycle,
 * owner-only writes, server pricing via the shared pricing mirror, order numbers per
 * business day) but nothing here is a security boundary.
 */
import { toDataUrl } from '#lib/staff/photo.ts';
import {
  buildCatalog,
  cleanText,
  charLength,
  LIMITS,
  OrderError,
  priceLines
} from '#lib/shared.ts';
import type { CartLineInput } from '#lib/shared.ts';
import type { OrderStatus } from '#lib/status.ts';
import { businessDate } from '#lib/staff/format.ts';
import { hoursProblem } from '#lib/staff/hours.ts';
import {
  StaffError,
  type BoardOrder,
  type CashOrderResult,
  type PaymentIssue,
  type ShopDetails,
  type StaffApi,
  type StaffMenu,
  type StaffOption,
  type StaffSession,
  type SubscribeHandlers
} from '#lib/staff/types.ts';
import {
  createDemoDb,
  isPaid,
  randomHex,
  type DemoDb,
  type DemoOrder,
  type DemoState
} from './db.ts';
import { DEMO_CATEGORIES, DEMO_OPTIONS, DEMO_SHOP } from './menu-data.ts';
import { computeDayStats } from './stats.ts';

/**
 * Also the build marker: web/scripts/assert-no-demo.mjs fails `npm run build` if this
 * string appears in web/build (and checks it IS present in the demo build).
 */
const SESSION_KEY = 'kopi-demo-adapter-session';
const NEXT: Partial<Record<OrderStatus, OrderStatus>> = {
  received: 'preparing',
  preparing: 'ready',
  ready: 'collected'
};
const PREV: Partial<Record<OrderStatus, OrderStatus>> = {
  preparing: 'received',
  ready: 'preparing',
  collected: 'ready'
};

/** Staff-only demo data, kept in the same stored object as the shared demo db. */
type State = DemoState & {
  issues?: (PaymentIssue & { resolved?: boolean })[];
  /** Cash order request ids -> the ticket and what was returned. */
  requests?: Record<string, { ticket: string; result: CashOrderResult }>;
};
type Row = DemoOrder & {
  refunded_at?: string | null;
  checked_at?: string | null;
  /** refund_done_sen before the last "Refunded" tap (for its undo). */
  refund_undo_sen?: number;
  /** "The gateway has the money": the next check finds it. */
  demo_paid?: boolean;
};

const DAY_MS = 86_400_000;
const NO_SHOP: ShopDetails = { online_hours: null, ...DEMO_SHOP };

export interface DemoControls {
  simulateOnlineOrder(): Promise<BoardOrder>;
  disconnect(): void;
  reconnect(): void;
  expireSession(): void;
  isConnected(): boolean;
  /** An online order still unpaid, and a "paid twice" problem. */
  simulatePaymentProblem(): void;
  payUnpaidOrder(orderId: string): void;
}

export interface DemoOptions {
  now?: () => number;
  /** Artificial latency per call (ms) so the demo feels like a network app. */
  latencyMs?: number;
  /** Session storage for the demo login. Default: sessionStorage. */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  /** Shared demo data. Default: a db over localStorage (memory outside the browser). */
  db?: DemoDb;
}

type SeedLine = CartLineInput;

const RANDOM_NAMES = [
  'Amir',
  'Chloe',
  'Kumar',
  'Lina',
  'Zul',
  'Grace',
  'Haziq',
  'Mei',
  'Arjun',
  'Sofia'
];
const RANDOM_CARTS: SeedLine[][] = [
  [{ item_id: 'latte', qty: 1, options: { temp: 'iced', size: 'large' } }],
  [
    { item_id: 'kopio', qty: 2, options: { sugar: 50 } },
    { item_id: 'currypuff', qty: 2 }
  ],
  [{ item_id: 'matcha', qty: 1, options: { temp: 'iced', extras: ['oat_milk'] } }],
  [
    { item_id: 'cappuccino', qty: 1 },
    { item_id: 'croissant', qty: 1 }
  ],
  [
    { item_id: 'coldbrew', qty: 2 },
    { item_id: 'cookie', qty: 2 }
  ]
];

function sessionStore(opt: DemoOptions['storage']) {
  if (opt !== undefined) return opt;
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

export function createDemoStaffApi(opts: DemoOptions = {}): StaffApi & { controls: DemoControls } {
  const now = opts.now ?? (() => Date.now());
  const latency = opts.latencyMs ?? 120;
  const storage = sessionStore(opts.storage);
  const db = opts.db ?? createDemoDb({ now });
  const tz = db.tz;

  const subs = new Set<SubscribeHandlers>();
  const authSubs = new Set<(s: StaffSession | null) => void>();
  let connected = true;
  let session: StaffSession | null = null;
  try {
    const raw = storage?.getItem(SESSION_KEY);
    if (raw) session = JSON.parse(raw) as StaffSession;
  } catch {
    session = null;
  }

  const wait = <T>(v: T): Promise<T> =>
    latency > 0 ? new Promise((r) => setTimeout(() => r(v), latency)) : Promise.resolve(v);
  const clone = <T>(v: T): T => structuredClone(v);
  const options = (s: State): StaffOption[] => s.options ?? DEMO_OPTIONS;
  const iso = (ms = now()) => new Date(ms).toISOString();
  /** Like a real write with no internet: it fails and nothing changes. */
  function requireOnline() {
    if (!connected) throw new StaffError('network');
  }
  /** The board only ever sees PAID orders (like RLS on orders). */
  const paid = (s: DemoState): BoardOrder[] => s.orders.filter(isPaid);

  function notify() {
    if (!connected) return; // like Realtime: events while offline are simply missed
    for (const s of subs) s.onChange();
  }
  // Another tab (e.g. a customer demo order being paid) changed the shared data.
  db.onExternalChange(notify);

  function requireOwner() {
    if (!session) throw new StaffError('auth');
    if (!session.isOwner) throw new StaffError('forbidden');
  }

  function toStaffError(e: unknown): StaffError {
    if (e instanceof StaffError) return e;
    if (e instanceof OrderError) return new StaffError(e.code, e.detail);
    return new StaffError('unknown');
  }

  function find(s: DemoState, id: string): DemoOrder & BoardOrder {
    const o = s.orders.find((x) => x.id === id);
    if (!o || !isPaid(o)) throw new StaffError('stale_status');
    return o;
  }

  const write = <T>(fn: (s: State) => T): Promise<T> =>
    run((s) => {
      requireOwner();
      requireOnline();
      return fn(s);
    });

  async function run<T>(fn: (s: State) => T): Promise<T> {
    try {
      const v = db.tx(fn);
      return await wait(v);
    } catch (e) {
      await wait(null);
      throw toStaffError(e);
    }
  }

  function setSession(s: StaffSession | null) {
    session = s;
    try {
      if (s) storage?.setItem(SESSION_KEY, JSON.stringify(s));
      else storage?.removeItem(SESSION_KEY);
    } catch {
      /* storage unavailable: session lives in memory only */
    }
    for (const cb of authSubs) cb(s);
  }

  const controls: DemoControls = {
    async simulateOnlineOrder() {
      const pick = <T>(xs: readonly T[]) => xs[Math.floor(Math.random() * xs.length)]!;
      const o = db.tx((s) =>
        db.insertOrder(s, {
          lines: pick(RANDOM_CARTS),
          name: pick(RANDOM_NAMES),
          note: null,
          method: Math.random() < 0.6 ? 'tng' : 'duitnow',
          status: 'received',
          at: now(),
          paid: true,
          cashPending: false,
          allowSoldOut: true
        })
      );
      notify();
      return clone(o as BoardOrder);
    },
    disconnect() {
      connected = false;
      for (const s of subs) s.onStatus('offline');
    },
    reconnect() {
      for (const s of subs) s.onStatus('connecting');
      setTimeout(() => {
        connected = true;
        for (const s of subs) s.onStatus('live');
      }, 400);
    },
    expireSession() {
      setSession(null);
    },
    isConnected: () => connected,
    simulatePaymentProblem() {
      db.tx((s: State) => {
        db.insertOrder(s, {
          lines: [{ item_id: 'latte', qty: 1, options: { temp: 'iced' } }],
          name: 'Devi',
          note: null,
          method: 'tng',
          status: 'awaiting_payment',
          at: now() - 3 * 60_000,
          paid: false,
          cashPending: false,
          allowSoldOut: true
        });
        const first = s.orders.find(isPaid);
        (s.issues ??= []).push({
          id: randomHex(8),
          kind: 'paid_twice',
          amount_sen: first?.total_sen ?? 1200,
          expected_sen: first?.total_sen ?? 1200,
          currency: 'MYR',
          order_id: first?.id ?? null,
          order_no: first?.order_no ?? null,
          pickup_name: first?.pickup_name ?? null,
          gateway_ref: `demo-${randomHex(4)}`,
          created_at: iso()
        });
      });
      notify();
    },
    payUnpaidOrder(orderId) {
      db.tx((s) => {
        const o = s.orders.find((x) => x.id === orderId) as Row | undefined;
        if (o) o.demo_paid = true;
      });
    }
  };

  const api: StaffApi & { controls: DemoControls } = {
    demo: true,
    controls,

    getSession: () => wait(session ? { ...session } : null),

    async signIn(email, password) {
      await wait(null);
      if (!email.trim() || !password) throw new StaffError('auth');
      const s = { email: email.trim(), isOwner: true };
      setSession(s);
      return { ...s };
    },

    async signOut() {
      await wait(null);
      setSession(null);
    },

    onAuthChange(cb) {
      authSubs.add(cb);
      return () => authSubs.delete(cb);
    },

    fetchMenu: () =>
      run<StaffMenu>((s) => {
        requireOwner();
        return clone({
          categories: DEMO_CATEGORIES,
          items: s.items,
          options: options(s),
          businessName: s.settings.businessName,
          onlinePaused: s.settings.onlinePaused,
          timezone: tz,
          shop: s.shop ?? NO_SHOP
        });
      }),

    fetchBoard: (today) =>
      run((s) => {
        requireOwner();
        return clone(
          paid(s).filter(
            (o) =>
              ['received', 'preparing', 'ready'].includes(o.status) ||
              o.business_date === today ||
              (o.cash_pending && o.status !== 'cancelled')
          )
        );
      }),

    fetchOrdersForDate: (date) =>
      run((s) => {
        requireOwner();
        return clone(paid(s).filter((o) => o.business_date === date));
      }),

    advance: (id, from) =>
      write((s) => {
        const next = NEXT[from];
        if (!next) throw new OrderError('invalid_transition', from);
        const o = find(s, id);
        if (o.status !== from) throw new OrderError('stale_status');
        o.status = next;
        o.status_updated_at = new Date(now()).toISOString();
        queueMicrotask(notify);
        return next;
      }),

    undoAdvance: (id, current) =>
      write((s) => {
        const prev = PREV[current];
        if (!prev) throw new OrderError('invalid_transition', current);
        const o = find(s, id);
        const fresh = now() - new Date(o.status_updated_at).getTime() < 60_000;
        if (o.status !== current || !fresh) throw new OrderError('stale_status');
        o.status = prev;
        o.status_updated_at = new Date(now()).toISOString();
        queueMicrotask(notify);
        return prev;
      }),

    cancel: (id) =>
      write((s) => {
        const o = find(s, id);
        const recent =
          o.business_date === businessDate(now(), tz) ||
          o.business_date === businessDate(now() - DAY_MS, tz);
        if (
          !['received', 'preparing', 'ready'].includes(o.status) &&
          !(o.status === 'collected' && recent)
        ) {
          throw new OrderError('invalid_transition', 'cancel');
        }
        o.status = 'cancelled';
        o.status_updated_at = iso();
        const received = o.payment_method !== 'cash' || !o.cash_pending;
        if (received) {
          o.refund_status = 'owed';
          o.refund_sen = o.total_sen;
        }
        queueMicrotask(notify);
        return { refund_required: received };
      }),

    createCashOrder: (input) =>
      write((s) => {
        const ticket = JSON.stringify([input.lines, input.pickupName, input.note]);
        const again = input.requestId ? s.requests?.[input.requestId] : undefined;
        if (again) {
          if (again.ticket !== ticket) throw new OrderError('invalid_cart');
          return again.result;
        }
        const name = cleanText(input.pickupName) ?? 'Walk-in';
        if (charLength(name) > LIMITS.maxPickupName) throw new OrderError('invalid_name');
        const note = cleanText(input.note);
        if (note !== null && charLength(note) > LIMITS.maxNote)
          throw new OrderError('invalid_note');
        // Priced here from the menu, never from the client (mirrors create_cash_order).
        const o = db.insertOrder(s, {
          lines: input.lines,
          name,
          note,
          method: 'cash',
          status: 'received',
          at: now(),
          paid: true,
          cashPending: !input.cashReceived
        });
        // the shared demo db prices extras from the seed; apply the owner's edited prices
        const priced = priceLines(input.lines, buildCatalog(s.items, options(s), DEMO_CATEGORIES));
        o.items = priced.lines.map((l) => ({ ...l }));
        o.total_sen = priced.total_sen;
        queueMicrotask(notify);
        const result = {
          order_id: o.id,
          order_no: o.order_no!,
          total_sen: o.total_sen,
          cash_pending: o.cash_pending
        };
        if (input.requestId) (s.requests ??= {})[input.requestId] = { ticket, result };
        return result;
      }),

    markCashPaid: (id) =>
      write((s) => {
        const o = find(s, id);
        if (o.payment_method !== 'cash' || !o.cash_pending || o.status === 'cancelled') {
          throw new OrderError('invalid_transition', 'mark_paid');
        }
        o.cash_pending = false;
        o.cash_paid_at = new Date(now()).toISOString();
        queueMicrotask(notify);
      }),

    undoMarkCashPaid: (id) =>
      write((s) => {
        const o = find(s, id);
        const at = o.cash_paid_at ? new Date(o.cash_paid_at).getTime() : 0;
        if (
          o.payment_method !== 'cash' ||
          o.cash_pending ||
          o.status === 'cancelled' ||
          now() - at >= 60_000
        ) {
          throw new OrderError('stale_status', 'undo_mark_paid');
        }
        o.cash_pending = true;
        o.cash_paid_at = null;
        queueMicrotask(notify);
      }),

    setSoldOut: (itemId, soldOut) =>
      write((s) => {
        const it = s.items.find((i) => i.id === itemId);
        if (!it) throw new OrderError('unknown_item', itemId);
        it.sold_out = soldOut;
      }),

    setFeatured: (itemId, featured) =>
      write((s) => {
        const it = s.items.find((i) => i.id === itemId);
        if (!it) throw new OrderError('unknown_item', itemId);
        it.featured = featured;
      }),

    setOnlinePaused: (paused) =>
      write((s) => {
        s.settings.onlinePaused = paused;
      }),

    refundItem: (id, lineNo, qty, already) =>
      write((s) => {
        const o = find(s, id);
        const l = o.items.find((x) => x.line_no === lineNo);
        if (o.cash_pending || ['cancelled', 'expired', 'awaiting_payment'].includes(o.status)) {
          throw new OrderError('invalid_transition', 'refund_item');
        }
        const gone = l?.refunded_qty ?? 0;
        if (l && gone !== already) throw new OrderError('stale_status', 'refund_item');
        if (!l || qty < 1 || qty > l.qty - gone) throw new OrderError('invalid_qty', 'refund_item');
        l.refunded_qty = gone + qty;
        o.refund_sen = (o.refund_sen ?? 0) + qty * l.unit_price_sen;
        o.refund_status = 'owed';
        if (o.items.every((x) => (x.refunded_qty ?? 0) >= x.qty)) {
          o.status = 'cancelled';
          o.status_updated_at = iso();
        }
        queueMicrotask(notify);
      }),

    // the demo keeps the picture itself: there is no server to send it to
    uploadMenuPhoto: (photo) => toDataUrl(photo),
    removeMenuPhoto: async () => {},

    markRefundDone: (id) =>
      write((s) => {
        const o = find(s, id) as Row & BoardOrder;
        if (o.refund_status !== 'owed') throw new OrderError('invalid_transition', 'refund');
        o.refund_status = 'done';
        o.refund_undo_sen = o.refund_done_sen ?? 0;
        o.refund_done_sen = o.refund_sen ?? 0;
        o.refunded_at = iso();
        queueMicrotask(notify);
      }),

    undoMarkRefundDone: (id) =>
      write((s) => {
        const o = find(s, id) as Row & BoardOrder;
        const at = o.refunded_at ? Date.parse(o.refunded_at) : 0;
        if (o.refund_status !== 'done' || now() - at >= 60_000) {
          throw new OrderError('stale_status', 'undo_refund');
        }
        o.refund_status = 'owed';
        o.refund_done_sen = o.refund_undo_sen ?? 0;
        o.refunded_at = null;
        queueMicrotask(notify);
      }),

    listRefundsOwed: () =>
      run((s) => {
        requireOwner();
        return paid(s)
          .filter((o) => o.refund_status === 'owed')
          .map((o) => ({
            order_id: o.id,
            order_no: o.order_no,
            business_date: o.business_date,
            pickup_name: o.pickup_name,
            payment_method: o.payment_method,
            refund_sen: (o.refund_sen ?? o.total_sen) - (o.refund_done_sen ?? 0),
            items:
              o.status === 'cancelled'
                ? null
                : o.items
                    .filter((l) => (l.refunded_qty ?? 0) > 0)
                    .map((l) => ({ name: l.name, qty: l.refunded_qty ?? 0 }))
          }));
      }),

    listUnpaidOrders: () =>
      run((s) => {
        requireOwner();
        return (s.orders as Row[])
          .filter(
            (o) =>
              o.payment_method !== 'cash' &&
              (o.status === 'awaiting_payment' || o.status === 'expired') &&
              now() - Date.parse(o.created_at) < DAY_MS
          )
          .sort((a, b) => b.created_at.localeCompare(a.created_at))
          .slice(0, 50)
          .map((o) => ({
            order_id: o.id,
            pickup_name: o.pickup_name,
            total_sen: o.total_sen,
            payment_method: o.payment_method,
            status: o.status as 'awaiting_payment' | 'expired',
            created_at: o.created_at,
            items: o.items.map((l) => ({ name: l.name, qty: l.qty })),
            last_checked_at: o.checked_at ?? null
          }));
      }),

    listPaymentIssues: () =>
      run((s) => {
        requireOwner();
        return (s.issues ?? [])
          .filter((i) => !i.resolved)
          .reverse()
          .slice(0, 50)
          .map(({ resolved: _, ...i }) => i);
      }),

    resolvePaymentIssue: (id) =>
      write((s) => {
        const issue = s.issues?.find((i) => i.id === id);
        if (issue) issue.resolved = true;
      }),

    saveMenuItem: (draft) =>
      write((s) => {
        const name = cleanText(draft.name);
        const price = draft.price_sen;
        if (
          !name ||
          charLength(name) > 60 ||
          !Number.isSafeInteger(price) ||
          price <= 0 ||
          !DEMO_CATEGORIES.some((c) => c.id === draft.category_id)
        ) {
          throw new StaffError('invalid_menu_item');
        }
        const fields = {
          ...draft,
          name,
          description: cleanText(draft.description) ?? '',
          allergens: cleanText(draft.allergens)
        };
        const old = draft.id ? s.items.find((i) => i.id === draft.id) : undefined;
        if (draft.id && !old) throw new StaffError('invalid_menu_item');
        if (old) {
          Object.assign(old, fields, { id: old.id });
          return old.id;
        }
        const id = `item-${randomHex(4)}`;
        s.items.push({
          ...fields,
          id,
          icon: draft.icon ?? 'cup',
          sort: draft.sort ?? 1 + Math.max(0, ...s.items.map((i) => i.sort)),
          sold_out: false,
          featured: false
        });
        return id;
      }),

    saveOptionPrice: (code, priceSen, allergens, active) =>
      write((s) => {
        if (!Number.isSafeInteger(priceSen) || priceSen < 0) {
          throw new StaffError('invalid_menu_item');
        }
        s.options = options(s).map((o) =>
          o.code === code
            ? { ...o, price_sen: priceSen, allergens: cleanText(allergens), active }
            : o
        );
      }),

    saveShopSettings: ({ business_name, ...patch }) =>
      write((s) => {
        if (
          (business_name !== undefined && !cleanText(business_name)) ||
          (patch.online_hours && hoursProblem(patch.online_hours))
        ) {
          throw new StaffError('invalid_settings');
        }
        // like the server: the field that is wrong is named
        if (patch.location_url && !/^https:\/\/\S+$/.test(patch.location_url)) {
          throw new StaffError('invalid_settings', 'location_url');
        }
        if (patch.contact_phone && !/^\+?[0-9][0-9 ()-]{5,22}$/.test(patch.contact_phone)) {
          throw new StaffError('invalid_settings', 'contact_phone');
        }
        if (business_name !== undefined) s.settings.businessName = cleanText(business_name)!;
        s.shop = { ...(s.shop ?? NO_SHOP), ...patch };
      }),

    reconcilePayments: (orderId) =>
      write((s) => {
        const rows = (s.orders as Row[]).filter(
          (o) =>
            !isPaid(o) &&
            o.payment_method !== 'cash' &&
            (o.status === 'awaiting_payment' || o.status === 'expired') &&
            now() - Date.parse(o.created_at) < DAY_MS
        );
        const gap = orderId ? 10_000 : 120_000;
        const due = rows
          .filter((o) => !orderId || o.id === orderId)
          .filter((o) => !o.checked_at || now() - Date.parse(o.checked_at) >= gap)
          .slice(0, 10);
        if (orderId && !due.length) {
          return { checked: 0, paid: 0, state: 'busy' as const };
        }
        let found = 0;
        for (const o of due) {
          o.checked_at = iso();
          if (o.demo_paid) {
            db.markPaid(s, o, now());
            found++;
          }
        }
        if (found) queueMicrotask(notify);
        return {
          checked: due.length,
          paid: found,
          ...(orderId ? { state: found ? ('paid' as const) : ('unpaid' as const) } : {})
        };
      }),

    requestPasswordReset: () => wait(undefined),
    onRecovery: (cb) => {
      cb(false); // the demo sends no emails
      return () => {};
    },
    updatePassword: () => write(() => undefined),

    getStats: (date) =>
      run((s) => {
        requireOwner();
        return computeDayStats(paid(s), date ?? businessDate(now(), tz), tz);
      }),

    subscribe(h) {
      subs.add(h);
      h.onStatus('connecting');
      setTimeout(() => {
        if (subs.has(h)) h.onStatus(connected ? 'live' : 'offline');
      }, 50);
      return () => subs.delete(h);
    }
  };

  return api;
}
