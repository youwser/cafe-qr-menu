/**
 * DEMO ONLY — StaffApi over the demo db (db.ts) with seed orders, so the owner can click through the
 * staff app as a static build without a Supabase project. Only reachable when the app
 * is built with `--mode demo` (see #lib/staff/api.ts); a production build contains
 * none of this file. Business rules mirror the SQL RPCs closely (status lifecycle,
 * owner-only writes, server pricing via the shared pricing mirror, order numbers per
 * business day) but nothing here is a security boundary.
 */
import { cleanText, charLength, LIMITS, OrderError } from '#lib/shared.ts';
import type { CartLineInput } from '#lib/shared.ts';
import type { OrderStatus } from '#lib/status.ts';
import { businessDate } from '#lib/staff/format.ts';
import {
  StaffError,
  type BoardOrder,
  type StaffApi,
  type StaffMenu,
  type StaffSession,
  type SubscribeHandlers
} from '#lib/staff/types.ts';
import { createDemoDb, isPaid, type DemoDb, type DemoOrder, type DemoState } from './db.ts';
import { DEMO_CATEGORIES, DEMO_OPTIONS } from './menu-data.ts';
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

export interface DemoControls {
  simulateOnlineOrder(): Promise<BoardOrder>;
  disconnect(): void;
  reconnect(): void;
  expireSession(): void;
  isConnected(): boolean;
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

  async function run<T>(fn: (s: DemoState) => T): Promise<T> {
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
          method: Math.random() < 0.6 ? 'tng' : 'fpx',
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
    isConnected: () => connected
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
          options: DEMO_OPTIONS,
          businessName: s.settings.businessName,
          onlinePaused: s.settings.onlinePaused,
          timezone: tz
        });
      }),

    fetchBoard: (today) =>
      run((s) => {
        requireOwner();
        return clone(
          paid(s).filter(
            (o) =>
              ['received', 'preparing', 'ready'].includes(o.status) || o.business_date === today
          )
        );
      }),

    fetchOrdersForDate: (date) =>
      run((s) => {
        requireOwner();
        return clone(paid(s).filter((o) => o.business_date === date));
      }),

    advance: (id, from) =>
      run((s) => {
        requireOwner();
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
      run((s) => {
        requireOwner();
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
      run((s) => {
        requireOwner();
        const o = find(s, id);
        if (!['received', 'preparing', 'ready'].includes(o.status)) {
          throw new OrderError('invalid_transition', 'cancel');
        }
        o.status = 'cancelled';
        o.status_updated_at = new Date(now()).toISOString();
        queueMicrotask(notify);
        return { refund_required: o.payment_method !== 'cash' };
      }),

    createCashOrder: (input) =>
      run((s) => {
        requireOwner();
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
        queueMicrotask(notify);
        return {
          order_id: o.id,
          order_no: o.order_no!,
          total_sen: o.total_sen,
          cash_pending: o.cash_pending
        };
      }),

    markCashPaid: (id) =>
      run((s) => {
        requireOwner();
        const o = find(s, id);
        if (o.payment_method !== 'cash' || !o.cash_pending || o.status === 'cancelled') {
          throw new OrderError('invalid_transition', 'mark_paid');
        }
        o.cash_pending = false;
        o.cash_paid_at = new Date(now()).toISOString();
        queueMicrotask(notify);
      }),

    undoMarkCashPaid: (id) =>
      run((s) => {
        requireOwner();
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
      run((s) => {
        requireOwner();
        const it = s.items.find((i) => i.id === itemId);
        if (!it) throw new OrderError('unknown_item', itemId);
        it.sold_out = soldOut;
      }),

    setFeatured: (itemId, featured) =>
      run((s) => {
        requireOwner();
        const it = s.items.find((i) => i.id === itemId);
        if (!it) throw new OrderError('unknown_item', itemId);
        it.featured = featured;
      }),

    setOnlinePaused: (paused) =>
      run((s) => {
        requireOwner();
        s.settings.onlinePaused = paused;
      }),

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
