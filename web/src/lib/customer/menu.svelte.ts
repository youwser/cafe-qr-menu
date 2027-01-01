/**
 * The menu as the customer app sees it. Module state, so moving between the menu and
 * the cart does not refetch or flash. Refreshed when the page comes back into view
 * (sold-out / paused may have changed while the phone was in a pocket).
 *
 * Stale-while-revalidate: a returning phone shows the last menu it loaded (localStorage,
 * at most a day old, #lib/customer/menucache.ts) at once, marked `stale`, and the first
 * load replaces it, sold-out and paused included. Nothing is paid from a stale menu (the
 * cart waits for the fresh one) and the server re-checks everything anyway. A first
 * visit has no cached menu: the skeleton shows until the load lands.
 *
 * While the cached copy is on screen nothing can be added ("Updating menu…"); if its
 * refresh fails (`refreshFailed`) the menu says it may be out of date and Pay stays
 * blocked until a fresh menu loads. A fresh menu that changes the cart's total sets
 * `priceChange` (the new total) so the cart can say so before anything is paid.
 */
import { buildCatalog, type PricingCatalog } from '#lib/shared.ts';
import { loadCustomerApi } from './api.ts';
import { cart } from './cart.svelte.ts';
import { openState } from './hours.ts';
import { cartTotal } from './menu.ts';
import { readMenuCache, writeMenuCache } from './menucache.ts';
import { browserStorage } from './persist.ts';
import type { Menu, MenuItem } from './types.ts';

const STALE_MS = 15_000;
/** While the menu or cart is on screen, sold-out / paused are re-checked this often (Q8). */
export const LIVE_POLL_MS = 30_000;
/** On the cart a dead connection must show within 15 s: it is checked more often. */
export const CART_POLL_MS = 12_000;

class MenuStore {
  menu = $state<Menu | null>(null);
  /** The menu on screen is the cached copy: no load has succeeded yet in this visit. */
  stale = $state(false);
  /** Load failed and nothing is shown yet. */
  failed = $state(false);
  /** The refresh of the cached menu failed: what is shown may be out of date. */
  refreshFailed = $state(false);
  /** A fresh menu changed the cart's total to this (sen); null once seen or none. */
  priceChange = $state<number | null>(null);
  /** The last live check did not get through (the browser may still say "online"). */
  unreachable = $state(false);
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

  /** The clock the opening hours are read against (moved on by every check). */
  now = $state(Date.now());
  opening = $derived(
    openState(
      this.menu?.settings?.online_hours,
      this.now,
      this.menu?.settings?.timezone || 'Asia/Kuala_Lumpur'
    )
  );
  /** Outside the online ordering hours: the basket stays, Pay waits. */
  closed = $derived(!this.opening.open);

  constructor() {
    if (typeof window === 'undefined') return;
    const cached = readMenuCache(browserStorage(), Date.now());
    if (cached) {
      this.menu = cached;
      this.stale = true;
    }
  }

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
      this.refreshFailed = false;
      try {
        const api = await loadCustomerApi();
        this.demo = api.demo;
        if (!api.configured) {
          this.notConfigured = true;
          return;
        }
        const m = await api.fetchMenu();
        const before =
          this.catalog && cart.lines.length ? cartTotal(cart.lines, this.catalog) : null;
        this.menu = {
          ...m,
          categories: m.categories.filter((c) => c.active),
          items: m.items.filter((i) => i.active)
        };
        this.now = Date.now();
        this.stale = false;
        this.failed = false;
        this.unreachable = false;
        if (before !== null && this.catalog && cart.lines.length) {
          const after = cartTotal(cart.lines, this.catalog);
          if (after !== before) this.priceChange = after;
        }
        this.#loadedAt = Date.now();
        writeMenuCache(browserStorage(), this.menu, this.#loadedAt);
      } catch {
        // keep showing the last good menu; only an empty screen becomes an error
        if (!this.menu) this.failed = true;
        else if (this.stale) this.refreshFailed = true;
      } finally {
        this.#inflight = null;
      }
    })();
    return this.#inflight;
  }

  /**
   * Re-check only what changes during service (sold out, paused): a small request, not
   * the whole menu. If the set of items changed (one switched off / on), reload fully.
   */
  async refreshLive(): Promise<void> {
    // a full reload in flight may have started before the change: check after it
    if (this.#inflight) await this.#inflight.catch(() => {});
    this.now = Date.now();
    if (!this.menu) return;
    try {
      const api = await loadCustomerApi();
      const live = await api.fetchLiveState();
      this.unreachable = false;
      if (this.#inflight) await this.#inflight.catch(() => {});
      const cur = this.menu;
      if (!cur) return;
      const flags = new Map(live.items.map((i) => [i.id, i.sold_out]));
      if (flags.size !== cur.items.length || cur.items.some((i) => !flags.has(i.id))) {
        void this.load();
        return;
      }
      const soldChanged = cur.items.some((i) => flags.get(i.id) !== i.sold_out);
      const pauseChanged = (cur.settings?.online_paused ?? false) !== live.online_paused;
      const hours = live.online_hours ?? null;
      const hoursChanged =
        JSON.stringify(cur.settings?.online_hours ?? null) !== JSON.stringify(hours);
      if (!soldChanged && !pauseChanged && !hoursChanged) return;
      this.menu = {
        ...cur,
        items: soldChanged
          ? cur.items.map((i) => ({ ...i, sold_out: flags.get(i.id) ?? i.sold_out }))
          : cur.items,
        settings: cur.settings && {
          ...cur.settings,
          online_paused: live.online_paused,
          online_hours: hours
        }
      };
    } catch {
      // keep what we have; the next tick or resume tries again (the cart says so)
      this.unreachable = true;
    }
  }

  /**
   * Poll refreshLive() every LIVE_POLL_MS while the page is visible; stop while hidden
   * (the resume handler reloads when it comes back); check at once when back online.
   * Returns the cleanup for onMount.
   */
  liveWhileVisible(every = LIVE_POLL_MS): () => void {
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = () => {
      clearInterval(timer);
      timer = undefined;
    };
    const start = () => {
      stop();
      if (document.visibilityState === 'visible') {
        timer = setInterval(() => void this.refreshLive(), every);
      }
    };
    const onOnline = () => void this.refreshLive();
    document.addEventListener('visibilitychange', start);
    window.addEventListener('online', onOnline);
    start();
    return () => {
      stop();
      document.removeEventListener('visibilitychange', start);
      window.removeEventListener('online', onOnline);
    };
  }

  /** Load once, or again if older than a few seconds. Joins a load already in flight. */
  ensureFresh(): Promise<void> {
    if (this.#inflight) return this.#inflight;
    if (this.menu && Date.now() - this.#loadedAt < STALE_MS) return Promise.resolve();
    return this.load();
  }
}

export const menuStore = new MenuStore();
