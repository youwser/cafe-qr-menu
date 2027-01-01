/** Recent order tokens on this phone (see persist.ts). */
import type { OrderStatus } from '#lib/status.ts';
import {
  browserStorage,
  ORDERS_KEY,
  parseRecentOrders,
  patchRecent,
  pillOrders,
  readJson,
  upsertRecent,
  writeJson,
  type RecentOrder
} from './persist.ts';

class RecentOrders {
  list = $state<RecentOrder[]>([]);
  pills = $derived(pillOrders(this.list));
  pill = $derived(this.pills[0] ?? null);
  readonly #store = browserStorage();

  constructor() {
    this.reload();
    // another tab placed, paid or settled an order: follow it
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (e) => {
        if (e.key === ORDERS_KEY) this.reload();
      });
    }
  }

  reload(): void {
    this.list = parseRecentOrders(readJson(this.#store, ORDERS_KEY), Date.now());
  }

  #save(list: RecentOrder[]) {
    this.list = list;
    writeJson(this.#store, ORDERS_KEY, list);
  }

  get(token: string): RecentOrder | undefined {
    return this.list.find((r) => r.token === token);
  }

  /** RT-04: the order this phone placed for a gateway return ref, if any. */
  byReturnRef(ref: string): RecentOrder | undefined {
    return this.list.find((r) => r.returnRef === ref);
  }

  add(rec: RecentOrder): void {
    this.reload();
    this.#save(upsertRecent(this.list, rec));
  }

  /** What has been done about this order's items in the basket (persist.ts). */
  mark(token: string, basket: 'settled' | 'removed'): void {
    this.#save(patchRecent(this.list, token, { basket }));
  }

  update(token: string, patch: { orderNo?: string | null; status?: OrderStatus }): void {
    this.reload();
    const cur = this.get(token);
    if (!cur || (cur.status === patch.status && cur.orderNo === patch.orderNo)) return;
    this.#save(patchRecent(this.list, token, patch));
  }
}

export const recentOrders = new RecentOrders();
