/**
 * The menu as the customer app sees it. Module state, so moving between the menu and
 * the cart does not refetch or flash. Refreshed when the page comes back into view
 * (sold-out / paused may have changed while the phone was in a pocket).
 */
import { buildCatalog, type PricingCatalog } from '#lib/shared.ts';
import { loadCustomerApi } from './api.ts';
import type { Menu, MenuItem } from './types.ts';

const STALE_MS = 15_000;

class MenuStore {
  menu = $state<Menu | null>(null);
  /** Load failed and nothing is shown yet. */
  failed = $state(false);
  notConfigured = $state(false);
  demo = $state(false);
  #inflight: Promise<void> | null = null;
  #again: Promise<void> | null = null;
  #loadedAt = 0;

  catalog = $derived<PricingCatalog | null>(
    this.menu ? buildCatalog(this.menu.items, this.menu.options, this.menu.categories) : null
  );

  byId = $derived(new Map<string, MenuItem>((this.menu?.items ?? []).map((i) => [i.id, i])));

  paused = $derived(this.menu?.settings?.online_paused ?? false);

  /**
   * Fetch the menu. Called while a fetch is in flight (e.g. the page came back into
   * view just as it started), it queues ONE more fetch so the newest state wins.
   */
  load(): Promise<void> {
    if (this.#inflight) {
      this.#again ??= this.#inflight.then(() => {
        this.#again = null;
        return this.load();
      });
      return this.#again;
    }
    this.#inflight = (async () => {
      try {
        const api = await loadCustomerApi();
        this.demo = api.demo;
        if (!api.configured) {
          this.notConfigured = true;
          return;
        }
        const m = await api.fetchMenu();
        this.menu = {
          ...m,
          categories: m.categories.filter((c) => c.active),
          items: m.items.filter((i) => i.active)
        };
        this.failed = false;
        this.#loadedAt = Date.now();
      } catch {
        // keep showing the last good menu; only an empty screen becomes an error
        if (!this.menu) this.failed = true;
      } finally {
        this.#inflight = null;
      }
    })();
    return this.#inflight;
  }

  /** Load once, or again if older than a few seconds. Joins a load already in flight. */
  ensureFresh(): Promise<void> {
    if (this.#inflight) return this.#inflight;
    if (this.menu && Date.now() - this.#loadedAt < STALE_MS) return Promise.resolve();
    return this.load();
  }
}

export const menuStore = new MenuStore();
