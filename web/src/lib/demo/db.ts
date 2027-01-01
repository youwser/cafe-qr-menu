/**
 * DEMO ONLY — the in-browser "database" behind both demo adapters (staff-demo.ts and
 * customer-demo.ts). Only reachable from `--mode demo` builds.
 *
 * State lives in localStorage when available, so a customer demo order placed in one
 * tab shows up on the demo staff board in another tab of the same browser, and the
 * owner's sold-out / pause switches reach the demo menu. Without storage (tests, private
 * mode) it lives in memory. Seed orders are recreated on a new business day.
 *
 * Business rules mirror the SQL closely (pricing via the shared mirror, numbering per
 * business day when an order becomes paid), but nothing here is a security boundary.
 */
import { buildCatalog, priceLines } from '#lib/shared.ts';
import type { CartLineInput } from '#lib/shared.ts';
import type { OrderStatus, PaymentMethod } from '#lib/status.ts';
import { businessDate, DEFAULT_TZ } from '#lib/staff/format.ts';
import type {
  BoardItem,
  BoardOrder,
  ShopDetails,
  StaffMenuItem,
  StaffOption
} from '#lib/staff/types.ts';
import { DEMO_CATEGORIES, DEMO_ITEMS, DEMO_OPTIONS } from './menu-data.ts';

/** localStorage key (versioned: bump on incompatible shape changes). */
export const DEMO_DB_KEY = 'kopi-demo-db-v1';
const MIN = 60_000;

/** An order row as the demo "database" holds it (online orders may still be unpaid). */
export interface DemoOrder extends Omit<BoardOrder, 'order_no' | 'business_date' | 'paid_at'> {
  order_no: string | null;
  business_date: string | null;
  paid_at: string | null;
  public_token: string;
  /** RT-04: the opaque ref in the (mock) gateway's return link. */
  return_ref?: string;
  gateway_ref: string | null;
  expires_at: string | null;
  /** Checkout request id (create-order retries return this order). */
  request_id?: string | null;
  /** When Mark paid confirmed the cash (undo window), as in the real table. */
  cash_paid_at?: string | null;
}

export interface DemoState {
  v: 1;
  /** Business day the seed orders belong to; a new day reseeds. */
  seedDate: string;
  items: StaffMenuItem[];
  settings: { businessName: string; onlinePaused: boolean };
  /** Extras and shop details once the demo owner has edited them (both apps read them). */
  options?: StaffOption[];
  shop?: ShopDetails;
  orders: DemoOrder[];
  /** Order numbers per business day. */
  counters: Record<string, number>;
  /** create-order timestamps (ms) for the demo rate limit. */
  rate: number[];
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

export interface DemoDbOptions {
  now?: () => number;
  /** Shared storage. Default: localStorage in the browser; undefined/null = memory only. */
  storage?: Store | null;
}

export function isPaid(o: DemoOrder): o is DemoOrder & BoardOrder {
  return o.paid_at !== null && o.order_no !== null && o.business_date !== null;
}

export function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

function uuid(): string {
  return globalThis.crypto?.randomUUID?.() ?? `demo-${randomHex(16)}`;
}

function defaultStorage(): Store | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

// ---- seed -------------------------------------------------------------------
interface SeedOrder {
  name: string;
  minutesAgo: number;
  status: OrderStatus;
  method: PaymentMethod;
  lines: CartLineInput[];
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
    method: 'duitnow',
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
    method: 'duitnow',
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
    method: 'duitnow',
    lines: [
      { item_id: 'gulamelaka', qty: 1, options: { temp: 'iced' } },
      { item_id: 'coldbrew', qty: 1, options: { size: 'large' } },
      { item_id: 'basque', qty: 1 }
    ]
  }
];

export interface InsertInput {
  lines: CartLineInput[];
  name: string;
  note: string | null;
  method: PaymentMethod;
  status: OrderStatus;
  at: number;
  /** Paid orders get a number now; online orders get one when the payment arrives. */
  paid: boolean;
  cashPending: boolean;
  allowSoldOut?: boolean;
  /** Seed only: count the order on this business day. */
  forceDate?: string;
  gatewayRef?: string | null;
  expiresAt?: string | null;
}

export interface DemoDb {
  readonly tz: string;
  now(): number;
  /** Read-modify-write against the shared storage. */
  tx<T>(fn: (s: DemoState) => T): T;
  /** Read only (fresh from storage). */
  read<T>(fn: (s: DemoState) => T): T;
  catalog(s: DemoState): ReturnType<typeof buildCatalog>;
  insertOrder(s: DemoState, input: InsertInput): DemoOrder;
  /** Mark an unpaid order paid and number it (like apply_payment_event). */
  markPaid(s: DemoState, o: DemoOrder, at: number): void;
  /** Another tab changed the data. Returns unsubscribe. */
  onExternalChange(cb: () => void): () => void;
}

export function createDemoDb(opts: DemoDbOptions = {}): DemoDb {
  const now = opts.now ?? (() => Date.now());
  const storage = opts.storage === undefined ? defaultStorage() : opts.storage;
  const tz = DEFAULT_TZ;
  let mem: DemoState | null = null;

  const catalog = (s: DemoState) =>
    buildCatalog(s.items, s.options ?? DEMO_OPTIONS, DEMO_CATEGORIES);

  function nextNumber(s: DemoState, at: number): { no: string; date: string } {
    const date = businessDate(at, tz);
    const n = (s.counters[date] ?? 0) + 1;
    s.counters[date] = n;
    return { no: `A${n < 1000 ? String(n).padStart(3, '0') : n}`, date };
  }

  function insertOrder(s: DemoState, input: InsertInput): DemoOrder {
    const priced = priceLines(input.lines, catalog(s), { allowSoldOut: input.allowSoldOut });
    const iso = new Date(input.at).toISOString();
    let no: string | null = null;
    let date: string | null = null;
    if (input.paid) {
      ({ no, date } = nextNumber(
        s,
        input.forceDate ? Date.parse(`${input.forceDate}T12:00:00+08:00`) : input.at
      ));
    }
    const order: DemoOrder = {
      id: uuid(),
      order_no: no,
      business_date: date,
      status: input.status,
      payment_method: input.method,
      total_sen: priced.total_sen,
      pickup_name: input.name,
      note: input.note,
      created_at: iso,
      paid_at: input.paid ? iso : null,
      status_updated_at: iso,
      cash_pending: input.cashPending,
      items: priced.lines.map((l): BoardItem => ({ ...l })),
      public_token: randomHex(24),
      gateway_ref: input.gatewayRef ?? null,
      expires_at: input.expiresAt ?? null
    };
    s.orders.push(order);
    return order;
  }

  function markPaid(s: DemoState, o: DemoOrder, at: number) {
    const { no, date } = nextNumber(s, at);
    const iso = new Date(at).toISOString();
    o.order_no = no;
    o.business_date = date;
    o.paid_at = iso;
    o.status = 'received';
    o.status_updated_at = iso;
  }

  function fresh(): DemoState {
    const seedDate = businessDate(now(), tz);
    const s: DemoState = {
      v: 1,
      seedDate,
      items: DEMO_ITEMS.map((i) => ({ ...i })),
      settings: { businessName: 'Kopi Kinari (placeholder)', onlinePaused: false },
      orders: [],
      counters: {},
      rate: []
    };
    // Seed orders always belong to TODAY's business day, even just after midnight
    // (otherwise the older ones would fall on yesterday and the board would look empty).
    // Their times stay relative to now so ages read naturally.
    for (const o of SEED) {
      insertOrder(s, {
        forceDate: seedDate,
        lines: o.lines,
        name: o.name,
        note: o.note ?? null,
        method: o.method,
        status: o.status,
        at: now() - o.minutesAgo * MIN,
        paid: true,
        cashPending: o.cashPending ?? false,
        allowSoldOut: true
      });
    }
    return s;
  }

  function load(): DemoState {
    if (storage) {
      try {
        const raw = storage.getItem(DEMO_DB_KEY);
        if (raw) {
          const s = JSON.parse(raw) as DemoState;
          if (s?.v === 1 && s.seedDate === businessDate(now(), tz) && Array.isArray(s.orders)) {
            mem = s;
            return s;
          }
        }
      } catch {
        /* corrupt or unavailable: fall through to memory / reseed */
      }
    }
    if (!mem || mem.seedDate !== businessDate(now(), tz)) mem = fresh();
    return mem;
  }

  /** The state is in storage already (a first visit still has to put it there). */
  function stored(): boolean {
    try {
      return !storage || storage.getItem(DEMO_DB_KEY) !== null;
    } catch {
      return true;
    }
  }

  function save(s: DemoState) {
    mem = s;
    try {
      storage?.setItem(DEMO_DB_KEY, JSON.stringify(s));
    } catch {
      /* quota or private mode: keep in memory */
    }
  }

  return {
    tz,
    now,
    tx(fn) {
      const s = load();
      const before = JSON.stringify(s);
      const r = fn(s);
      // a plain read must not write: it could undo what another tab saved a moment ago
      if (JSON.stringify(s) !== before || !stored()) save(s);
      return r;
    },
    read(fn) {
      return fn(load());
    },
    catalog,
    insertOrder,
    markPaid,
    onExternalChange(cb) {
      if (!storage || typeof window === 'undefined') return () => {};
      const h = (e: StorageEvent) => {
        if (e.key === DEMO_DB_KEY || e.key === null) cb();
      };
      window.addEventListener('storage', h);
      return () => window.removeEventListener('storage', h);
    }
  };
}
