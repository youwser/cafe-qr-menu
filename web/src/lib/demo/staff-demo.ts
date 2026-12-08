/**
 * DEMO ONLY — in-memory StaffApi with seed orders, so the owner can click through the
 * staff app as a static build without a Supabase project. Only reachable when the app
 * is built with `--mode demo` (see #lib/staff/api.ts); a production build contains
 * none of this file. Business rules mirror the SQL RPCs closely (status lifecycle,
 * owner-only writes, server pricing via the shared pricing mirror, order numbers per
 * business day) but nothing here is a security boundary.
 */
import {
  buildCatalog,
  cleanText,
  charLength,
  LIMITS,
  OrderError,
  priceLines
} from '#lib/shared.ts';
import type { CartLineInput } from '#lib/shared.ts';
import type { OrderStatus, PaymentMethod } from '#lib/status.ts';
import { businessDate, DEFAULT_TZ } from '#lib/staff/format.ts';
import {
  StaffError,
  type BoardOrder,
  type StaffApi,
  type StaffMenu,
  type StaffSession,
  type SubscribeHandlers
} from '#lib/staff/types.ts';
import { DEMO_CATEGORIES, DEMO_ITEMS, DEMO_OPTIONS } from './menu-data.ts';
import { computeDayStats } from './stats.ts';

/**
 * Also the build marker: web/scripts/assert-no-demo.mjs fails `npm run build` if this
 * string appears in web/build (and checks it IS present in the demo build).
 */
const SESSION_KEY = 'kopi-demo-adapter-session';
const MIN = 60_000;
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
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
}

type SeedLine = CartLineInput;
interface SeedOrder {
  name: string;
  minutesAgo: number;
  status: OrderStatus;
  method: PaymentMethod;
  lines: SeedLine[];
  note?: string;
  cashPending?: boolean;
}

// Order of creation (oldest first). Numbers are assigned in this order.
const SEED: SeedOrder[] = [
  {
    name: 'Farah',
    minutesAgo: 290,
    status: 'collected',
    method: 'tng',
    lines: [{ item_id: 'latte', qty: 2, options: { temp: 'iced' } }]
  },
  {
    name: 'Daniel',
    minutesAgo: 262,
    status: 'collected',
    method: 'cash',
    lines: [
      { item_id: 'kopio', qty: 1 },
      { item_id: 'kaya', qty: 2 }
    ]
  },
  {
    name: 'Priya',
    minutesAgo: 231,
    status: 'collected',
    method: 'fpx',
    lines: [
      { item_id: 'matcha', qty: 1, options: { temp: 'iced', extras: ['oat_milk'] } },
      { item_id: 'banana', qty: 1 }
    ]
  },
  {
    name: 'Wei Jie',
    minutesAgo: 205,
    status: 'cancelled',
    method: 'tng',
    lines: [{ item_id: 'mocha', qty: 1 }]
  },
  {
    name: 'Nurul',
    minutesAgo: 180,
    status: 'collected',
    method: 'tng',
    lines: [
      { item_id: 'spanish', qty: 1, options: { temp: 'iced', size: 'large' } },
      { item_id: 'croissant', qty: 1 }
    ]
  },
  {
    name: 'Aisyah',
    minutesAgo: 146,
    status: 'collected',
    method: 'tng',
    lines: [
      { item_id: 'latte', qty: 2, options: { temp: 'iced' } },
      { item_id: 'croissant', qty: 1 }
    ]
  },
  {
    name: 'Jason',
    minutesAgo: 31,
    status: 'ready',
    method: 'fpx',
    lines: [
      { item_id: 'spanish', qty: 1, options: { temp: 'iced', size: 'large' } },
      { item_id: 'americano', qty: 1 }
    ]
  },
  {
    name: 'Mei Ling',
    minutesAgo: 19,
    status: 'preparing',
    method: 'cash',
    lines: [
      { item_id: 'kaya', qty: 2 },
      { item_id: 'eggs', qty: 2 },
      { item_id: 'tehtarik', qty: 2, options: { sugar: 50 } }
    ]
  },
  {
    name: 'Ravi',
    minutesAgo: 12,
    status: 'preparing',
    method: 'tng',
    lines: [
      { item_id: 'matcha', qty: 1, options: { temp: 'iced', sugar: 50, extras: ['oat_milk'] } },
      { item_id: 'hojicha', qty: 1 }
    ]
  },
  {
    name: 'Hafiz',
    minutesAgo: 5,
    status: 'received',
    method: 'tng',
    note: 'Less ice please',
    lines: [
      { item_id: 'kopipeng', qty: 2, options: { sugar: 0 } },
      { item_id: 'currypuff', qty: 3 }
    ]
  },
  {
    name: 'Walk-in',
    minutesAgo: 3,
    status: 'received',
    method: 'cash',
    cashPending: true,
    lines: [{ item_id: 'tehtarik', qty: 1 }]
  },
  {
    name: 'Siti',
    minutesAgo: 2,
    status: 'received',
    method: 'fpx',
    lines: [
      { item_id: 'gulamelaka', qty: 1, options: { temp: 'iced' } },
      { item_id: 'coldbrew', qty: 1, options: { size: 'large' } },
      { item_id: 'basque', qty: 1 }
    ]
  }
];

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

function uuid(): string {
  return globalThis.crypto?.randomUUID?.() ?? `demo-${Math.random().toString(16).slice(2)}`;
}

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
  const tz = DEFAULT_TZ;

  const items = DEMO_ITEMS.map((i) => ({ ...i }));
  const settings = { businessName: 'Kopi Kinari (placeholder)', onlinePaused: false };
  const orders: BoardOrder[] = [];
  const counters = new Map<string, number>();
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

  const catalog = () => buildCatalog(items, DEMO_OPTIONS, DEMO_CATEGORIES);
  const wait = <T>(v: T): Promise<T> =>
    latency > 0 ? new Promise((r) => setTimeout(() => r(v), latency)) : Promise.resolve(v);
  const clone = <T>(v: T): T => structuredClone(v);

  function notify() {
    if (!connected) return; // like Realtime: events while offline are simply missed
    for (const s of subs) s.onChange();
  }

  function requireOwner() {
    if (!session) throw new StaffError('auth');
    if (!session.isOwner) throw new StaffError('forbidden');
  }

  function toStaffError(e: unknown): StaffError {
    if (e instanceof StaffError) return e;
    if (e instanceof OrderError) return new StaffError(e.code, e.detail);
    return new StaffError('unknown');
  }

  function nextNumber(at: number): { no: string; date: string } {
    const date = businessDate(at, tz);
    const n = (counters.get(date) ?? 0) + 1;
    counters.set(date, n);
    return { no: `A${n < 1000 ? String(n).padStart(3, '0') : n}`, date };
  }

  function insertOrder(input: {
    lines: CartLineInput[];
    name: string;
    note: string | null;
    method: PaymentMethod;
    status: OrderStatus;
    at: number;
    cashPending: boolean;
    allowSoldOut?: boolean;
    /** Seed only: count the order on this business day (see SEED note below). */
    forceDate?: string;
  }): BoardOrder {
    const priced = priceLines(input.lines, catalog(), { allowSoldOut: input.allowSoldOut });
    const { no, date } = nextNumber(
      input.forceDate ? Date.parse(`${input.forceDate}T12:00:00+08:00`) : input.at
    );
    const iso = new Date(input.at).toISOString();
    const order: BoardOrder = {
      id: uuid(),
      order_no: no,
      business_date: date,
      status: input.status,
      payment_method: input.method,
      total_sen: priced.total_sen,
      pickup_name: input.name,
      note: input.note,
      created_at: iso,
      paid_at: iso,
      status_updated_at: iso,
      cash_pending: input.cashPending,
      items: priced.lines.map((l) => ({ ...l }))
    };
    orders.push(order);
    return order;
  }

  // Seed orders always belong to TODAY's business day, even when the demo is opened just
  // after midnight (otherwise the older ones would fall on yesterday and the board would
  // look empty). Their times stay relative to now so ages read naturally.
  const seedDate = businessDate(now(), tz);
  for (const s of SEED) {
    insertOrder({
      forceDate: seedDate,
      lines: s.lines,
      name: s.name,
      note: s.note ?? null,
      method: s.method,
      status: s.status,
      at: now() - s.minutesAgo * MIN,
      cashPending: s.cashPending ?? false,
      allowSoldOut: true
    });
  }

  function find(id: string): BoardOrder {
    const o = orders.find((x) => x.id === id);
    if (!o) throw new StaffError('stale_status');
    return o;
  }

  async function run<T>(fn: () => T): Promise<T> {
    try {
      const v = fn();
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
      const o = insertOrder({
        lines: pick(RANDOM_CARTS),
        name: pick(RANDOM_NAMES),
        note: null,
        method: Math.random() < 0.6 ? 'tng' : 'fpx',
        status: 'received',
        at: now(),
        cashPending: false,
        allowSoldOut: true
      });
      notify();
      return clone(o);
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
      run<StaffMenu>(() => {
        requireOwner();
        return clone({
          categories: DEMO_CATEGORIES,
          items,
          options: DEMO_OPTIONS,
          businessName: settings.businessName,
          onlinePaused: settings.onlinePaused,
          timezone: tz
        });
      }),

    fetchBoard: (today) =>
      run(() => {
        requireOwner();
        return clone(
          orders.filter(
            (o) =>
              ['received', 'preparing', 'ready'].includes(o.status) || o.business_date === today
          )
        );
      }),

    fetchOrdersForDate: (date) =>
      run(() => {
        requireOwner();
        return clone(orders.filter((o) => o.business_date === date));
      }),

    advance: (id, from) =>
      run(() => {
        requireOwner();
        const next = NEXT[from];
        if (!next) throw new OrderError('invalid_transition', from);
        const o = find(id);
        if (o.status !== from) throw new OrderError('stale_status');
        o.status = next;
        o.status_updated_at = new Date(now()).toISOString();
        notify();
        return next;
      }),

    undoAdvance: (id, current) =>
      run(() => {
        requireOwner();
        const prev = PREV[current];
        if (!prev) throw new OrderError('invalid_transition', current);
        const o = find(id);
        const fresh = now() - new Date(o.status_updated_at).getTime() < 60_000;
        if (o.status !== current || !fresh) throw new OrderError('stale_status');
        o.status = prev;
        o.status_updated_at = new Date(now()).toISOString();
        notify();
        return prev;
      }),

    cancel: (id) =>
      run(() => {
        requireOwner();
        const o = find(id);
        if (!['received', 'preparing', 'ready'].includes(o.status)) {
          throw new OrderError('invalid_transition', 'cancel');
        }
        o.status = 'cancelled';
        o.status_updated_at = new Date(now()).toISOString();
        notify();
        return { refund_required: o.payment_method !== 'cash' };
      }),

    createCashOrder: (input) =>
      run(() => {
        requireOwner();
        const name = cleanText(input.pickupName) ?? 'Walk-in';
        if (charLength(name) > LIMITS.maxPickupName) throw new OrderError('invalid_name');
        const note = cleanText(input.note);
        if (note !== null && charLength(note) > LIMITS.maxNote)
          throw new OrderError('invalid_note');
        // Priced here from the menu, never from the client (mirrors create_cash_order).
        const o = insertOrder({
          lines: input.lines,
          name,
          note,
          method: 'cash',
          status: 'received',
          at: now(),
          cashPending: !input.cashReceived
        });
        notify();
        return {
          order_id: o.id,
          order_no: o.order_no,
          total_sen: o.total_sen,
          cash_pending: o.cash_pending
        };
      }),

    markCashPaid: (id) =>
      run(() => {
        requireOwner();
        const o = find(id);
        if (o.payment_method !== 'cash' || !o.cash_pending || o.status === 'cancelled') {
          throw new OrderError('invalid_transition', 'mark_paid');
        }
        o.cash_pending = false;
        notify();
      }),

    setSoldOut: (itemId, soldOut) =>
      run(() => {
        requireOwner();
        const it = items.find((i) => i.id === itemId);
        if (!it) throw new OrderError('unknown_item', itemId);
        it.sold_out = soldOut;
      }),

    setOnlinePaused: (paused) =>
      run(() => {
        requireOwner();
        settings.onlinePaused = paused;
      }),

    getStats: (date) =>
      run(() => {
        requireOwner();
        return computeDayStats(orders, date ?? businessDate(now(), tz), tz);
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
