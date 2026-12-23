/**
 * Staff app state (one owner, one iPad). Lives for the whole /staff session so the
 * chime, live connection and board survive switching between Orders / Sales / Menu.
 *
 * Data rules:
 *  - Realtime events and payloads are only a hint: every event triggers a refetch.
 *  - Refetch on (re)connect, on page visibility, when the browser comes back online,
 *    and every 60 s as a safety net, so no paid order is ever missed.
 *  - Writes are optimistic where it helps the owner (advance, sold-out) and are
 *    reverted by a refetch if the server says no.
 */
import { t } from '#lib/i18n/index.svelte.ts';
import { buildCatalog, formatSen, type PricingCatalog } from '#lib/shared.ts';
import type { OrderStatus } from '#lib/status.ts';
import { loadStaffApi } from './api.ts';
import { chime, releaseWakeLock, requestWakeLock, unlockAudio, type WakeState } from './chime.ts';
import { businessDate, DEFAULT_TZ } from './format.ts';
import {
  StaffError,
  type BoardOrder,
  type CashOrderInput,
  type CashOrderResult,
  type ConnectionState,
  type StaffApi,
  type StaffMenu,
  type StaffSession
} from './types.ts';

/** 'open' = New + Preparing + Ready in one list (the lunch rush: no switching tabs). */
export type BoardTab = 'open' | 'new' | 'preparing' | 'ready' | 'done';
export const BOARD_TABS: readonly BoardTab[] = ['open', 'new', 'preparing', 'ready', 'done'];
const TAB_STATUS: Record<Exclude<BoardTab, 'done' | 'open'>, OrderStatus> = {
  new: 'received',
  preparing: 'preparing',
  ready: 'ready'
};
const NEXT: Partial<Record<OrderStatus, OrderStatus>> = {
  received: 'preparing',
  preparing: 'ready',
  ready: 'collected'
};

/** How long a toast with Undo stays (the server allows 60 s; the card keeps its own). */
export const UNDO_MS = 10_000;
/** Per-order undo stays on the card this long (the server allows 60 s; keep a margin). */
export const UNDO_WINDOW_MS = 50_000;
/**
 * Double-tap guard: after a board action, a second tap within this time and distance is
 * ignored. The tapped card leaves its tab at once (optimistic update) and the next card's
 * button slides under the finger; without this, a hurried double tap moved two orders.
 */
export const TAP_GUARD_MS = 600;
export const TAP_GUARD_PX = 80;
const SAFETY_REFRESH_MS = 60_000;
/** New orders the owner has opened or acted on, on this iPad (Q15). */
const SEEN_KEY = 'kopi-staff-seen-v1';
/** Business date on which the owner chose "Not now" on the start-shift prompt. */
const SHIFT_DISMISSED_KEY = 'kopi-staff-shift-dismissed-v1';

function readKey(key: string): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeKey(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* private mode / full: the prompt just comes back after a reload */
  }
}

function loadSeen(): Record<string, true> {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(SEEN_KEY);
    const ids = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(ids)
      ? Object.fromEntries(ids.filter((x) => typeof x === 'string').map((x) => [x, true]))
      : {};
  } catch {
    return {};
  }
}
const CLOCK_MS = 15_000;

export interface RecentAdvance {
  from: OrderStatus;
  to: OrderStatus;
  at: number;
}

export interface Toast {
  id: number;
  message: string;
  kind: 'info' | 'error';
  undo?: () => void;
}

export function tabOf(o: BoardOrder): BoardTab {
  switch (o.status) {
    case 'received':
      return 'new';
    case 'preparing':
      return 'preparing';
    case 'ready':
      return 'ready';
    default:
      return 'done';
  }
}

/** Orders for one tab: oldest first; Done (today's collected + cancelled) newest first. */
export function ordersForTab(orders: readonly BoardOrder[], tab: BoardTab, today: string) {
  if (tab === 'done') {
    return orders
      .filter(
        (o) => (o.status === 'collected' || o.status === 'cancelled') && o.business_date === today
      )
      .sort((a, b) => b.status_updated_at.localeCompare(a.status_updated_at));
  }
  if (tab === 'open') {
    return orders
      .filter((o) => o.status === 'received' || o.status === 'preparing' || o.status === 'ready')
      .sort((a, b) => a.paid_at.localeCompare(b.paid_at));
  }
  return orders
    .filter((o) => o.status === TAB_STATUS[tab])
    .sort((a, b) => a.paid_at.localeCompare(b.paid_at));
}

class StaffStore {
  api = $state.raw<StaffApi | null>(null);
  ready = $state(false);
  session = $state<StaffSession | null>(null);
  /** Set when a session ended unexpectedly (expired / signed out elsewhere). */
  sessionEnded = $state(false);

  menu = $state<StaffMenu | null>(null);
  orders = $state<BoardOrder[]>([]);
  loaded = $state(false);
  loadError = $state(false);
  connection = $state<ConnectionState>('connecting');
  everLive = $state(false);
  now = $state(Date.now());
  /** Time of the last successful board fetch ("Last update" in the reconnect banner). */
  lastSync = $state<number | null>(null);
  /** Paid online orders that arrived live (not on first load): id -> arrival time. */
  arrived = $state<Record<string, number>>({});

  shiftStarted = $state(false);
  soundOk = $state(false);
  wake = $state<WakeState>('off');
  /**
   * Business date of the last "Not now" on the start-shift prompt (remembered on this
   * iPad). The prompt stays away for the rest of that business day, across reloads,
   * until the owner signs out.
   */
  shiftDismissedOn = $state<string | null>(readKey(SHIFT_DISMISSED_KEY));

  tab = $state<BoardTab>('new');
  busy = $state<Record<string, boolean>>({});
  /** Orders advanced from this iPad recently: each card offers its own undo. */
  recent = $state<Record<string, RecentAdvance>>({});
  toast = $state<Toast | null>(null);
  /** Order ids the owner has seen (opened, advanced, cancelled, created). */
  seen = $state<Record<string, true>>(loadSeen());

  tz = $derived(this.menu?.timezone ?? DEFAULT_TZ);
  today = $derived(businessDate(this.now, this.tz));
  catalog = $derived<PricingCatalog | null>(
    this.menu ? buildCatalog(this.menu.items, this.menu.options, this.menu.categories) : null
  );
  shiftPromptDismissed = $derived(this.shiftDismissedOn === this.today);
  counts = $derived(
    Object.fromEntries(
      BOARD_TABS.map((tab) => [tab, ordersForTab(this.orders, tab, this.today).length])
    ) as Record<BoardTab, number>
  );
  /** Show the "Reconnecting…" banner. */
  reconnecting = $derived(
    this.connection === 'offline' || (this.connection === 'connecting' && this.everLive)
  );

  #known = new Set<string>();
  #firstLoad = true;
  // Fetch generations: a fetch whose generation is outdated when it returns is dropped.
  // Optimistic writes bump the generation so an older in-flight fetch cannot undo them.
  #seq = 0;
  #menuSeq = 0;
  #stops: (() => void)[] = [];
  #authUnsub: (() => void) | null = null;
  #toastTimer: ReturnType<typeof setTimeout> | undefined;
  #toastSeq = 0;
  /** Last status reported by the live subscription (the browser's online/offline is only a hint). */
  #rtStatus: ConnectionState = 'connecting';
  // Previous and current pointer click anywhere (document capture listener). A tap is
  // "the second tap of a double tap" only if the click right before it was a board action.
  #prevTap: { t: number; x: number; y: number; action: boolean } | null = null;
  #curTap: { t: number; x: number; y: number; action: boolean } | null = null;
  #recentTimers = new Map<string, ReturnType<typeof setTimeout>>();

  #initing: Promise<void> | null = null;

  /** Load the adapter and the session. Safe to call again: callers share one load. */
  init(): Promise<void> {
    this.#initing ??= this.#init().catch((e) => {
      this.#initing = null;
      throw e;
    });
    return this.#initing;
  }

  async #init(): Promise<void> {
    if (typeof document !== 'undefined')
      document.addEventListener(
        'click',
        (e) => {
          if (e.detail === 0) return; // keyboard / programmatic
          this.#prevTap = this.#curTap;
          this.#curTap = { t: performance.now(), x: e.clientX, y: e.clientY, action: false };
        },
        true
      );
    const api = await loadStaffApi();
    this.api = api;
    this.session = await api.getSession().catch(() => null);
    this.#authUnsub = api.onAuthChange((s) => {
      // Only an OWNER session ending is "your session ended". A non-owner sign-in is
      // signed out again by signIn() below, which must not add that message.
      const had = !!this.session?.isOwner;
      this.session = s;
      if (!s && had) this.#ended();
    });
    this.ready = true;
  }

  #ended() {
    this.session = null;
    this.sessionEnded = true;
    this.stopLive();
  }

  async signIn(email: string, password: string): Promise<void> {
    const api = this.api!;
    const s = await api.signIn(email, password);
    if (!s.isOwner) {
      await api.signOut().catch(() => {});
      throw new StaffError('forbidden');
    }
    this.sessionEnded = false;
    this.session = s;
  }

  async signOut(): Promise<void> {
    this.stopLive();
    // Signing out ends the shift: let the iPad sleep again, and the next sign-in starts
    // a fresh shift (prompt, sound unlock, wake lock).
    this.shiftStarted = false;
    this.wake = 'off';
    this.shiftDismissedOn = null;
    writeKey(SHIFT_DISMISSED_KEY, null);
    void releaseWakeLock();
    const api = this.api;
    this.session = null;
    this.sessionEnded = false;
    await api?.signOut().catch(() => {});
  }

  // ---- live data ------------------------------------------------------------
  startLive(): void {
    if (this.#stops.length || !this.api) return;
    const api = this.api;
    this.#firstLoad = true;
    this.#known.clear();

    this.#stops.push(
      api.subscribe({
        onChange: () => void this.refreshBoard(),
        onStatus: (s) => {
          this.#rtStatus = s;
          this.connection = s;
          if (s === 'live') {
            this.everLive = true;
            void this.refreshAll(); // (re)connected: fetch everything so nothing is missed
          }
        }
      })
    );

    const clock = setInterval(() => (this.now = Date.now()), CLOCK_MS);
    const safety = setInterval(() => void this.refreshBoard(), SAFETY_REFRESH_MS);
    this.#stops.push(
      () => clearInterval(clock),
      () => clearInterval(safety)
    );

    if (typeof document !== 'undefined') {
      const onVisible = () => {
        if (document.visibilityState !== 'visible') return;
        this.now = Date.now();
        void this.refreshAll();
        if (this.shiftStarted) void requestWakeLock().then((w) => (this.wake = w));
      };
      // Back online: refetch, then show what the live subscription last reported. If the
      // socket survived a short drop it is still 'live' and emits nothing new, so the
      // banner must not wait for an event that never comes.
      const onOnline = async () => {
        this.connection = 'connecting';
        await this.refreshAll();
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
        this.connection = this.loadError ? 'offline' : this.#rtStatus;
      };
      const onOffline = () => (this.connection = 'offline');
      document.addEventListener('visibilitychange', onVisible);
      window.addEventListener('online', onOnline);
      window.addEventListener('offline', onOffline);
      this.#stops.push(() => {
        document.removeEventListener('visibilitychange', onVisible);
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
      });
    }
    void this.refreshAll();
  }

  stopLive(): void {
    for (const s of this.#stops.splice(0)) s();
  }

  async refreshAll(): Promise<void> {
    await Promise.all([this.refreshMenu(), this.refreshBoard()]);
  }

  async refreshMenu(): Promise<void> {
    if (!this.api || !this.session) return;
    const seq = ++this.#menuSeq;
    try {
      const menu = await this.api.fetchMenu();
      if (seq === this.#menuSeq) this.menu = menu;
    } catch (e) {
      if (seq === this.#menuSeq) this.#handle(e, { silent: true });
    }
  }

  async refreshBoard(): Promise<void> {
    if (!this.api || !this.session) return;
    const seq = ++this.#seq;
    this.now = Date.now();
    try {
      const orders = await this.api.fetchBoard(this.today);
      if (seq !== this.#seq) return; // a newer refresh already landed
      const fresh = orders.filter(
        (o) => o.status === 'received' && o.payment_method !== 'cash' && !this.#known.has(o.id)
      );
      for (const o of orders) this.#known.add(o.id);
      if (!this.#firstLoad && fresh.length) {
        if (this.shiftStarted) chime();
        const at = Date.now();
        this.arrived = { ...this.arrived, ...Object.fromEntries(fresh.map((o) => [o.id, at])) };
      }
      this.#firstLoad = false;
      this.orders = orders;
      // forget seen ids of orders that left the board (keeps the stored list small)
      const ids = new Set(orders.map((o) => o.id));
      const kept = Object.keys(this.seen).filter((id) => ids.has(id));
      if (kept.length !== Object.keys(this.seen).length) {
        this.seen = Object.fromEntries(kept.map((id) => [id, true]));
        this.#saveSeen();
      }
      this.loaded = true;
      this.loadError = false;
      this.lastSync = Date.now();
    } catch (e) {
      if (seq !== this.#seq) return;
      this.loadError = true;
      this.#handle(e, { silent: true });
    }
  }

  // ---- shift --------------------------------------------------------------------
  /** Must run inside the tap handler (browsers unlock audio only on a user gesture). */
  async startShift(): Promise<void> {
    const sound = unlockAudio();
    this.soundOk = await sound;
    if (this.soundOk) chime({ check: true });
    this.wake = await requestWakeLock();
    this.shiftStarted = true;
  }

  /** "Not now" on the start-shift prompt: hidden for the rest of this business day. */
  dismissShiftPrompt(): void {
    this.shiftDismissedOn = this.today;
    writeKey(SHIFT_DISMISSED_KEY, this.today);
  }

  // ---- tap guard ------------------------------------------------------------------
  /**
   * Call first in every board action handler. Returns false for the second tap of a
   * double tap (same spot, within TAP_GUARD_MS), whatever element it landed on.
   * Keyboard activation (detail 0) is never blocked.
   */
  acceptTap(e?: MouseEvent): boolean {
    if (!e || e.detail === 0) return true;
    const cur = this.#curTap;
    const prev = this.#prevTap;
    // Mark this click as an action, accepted or not: a triple tap is blocked too.
    if (cur) cur.action = true;
    if (!cur || !prev?.action) return true;
    return !(
      cur.t - prev.t < TAP_GUARD_MS && Math.hypot(cur.x - prev.x, cur.y - prev.y) < TAP_GUARD_PX
    );
  }

  // ---- NEW tag (Q15) ------------------------------------------------------------------
  /** A paid order in New that the owner has not opened or acted on yet. */
  isNew(o: BoardOrder): boolean {
    return o.status === 'received' && !this.seen[o.id];
  }

  markSeen(id: string): void {
    if (this.seen[id]) return;
    this.seen = { ...this.seen, [id]: true };
    this.#saveSeen();
  }

  #saveSeen(): void {
    try {
      localStorage.setItem(SEEN_KEY, JSON.stringify(Object.keys(this.seen)));
    } catch {
      /* private mode / full: the tags just come back after a reload */
    }
  }

  // ---- actions --------------------------------------------------------------------
  #patch(id: string, patch: Partial<BoardOrder>) {
    this.#seq++;
    this.orders = this.orders.map((o) => (o.id === id ? { ...o, ...patch } : o));
  }

  #setBusy(id: string, v: boolean) {
    const next = { ...this.busy };
    if (v) next[id] = true;
    else delete next[id];
    this.busy = next;
  }

  async advance(o: BoardOrder): Promise<void> {
    const next = NEXT[o.status];
    if (!next || this.busy[o.id] || !this.api) return;
    const from = o.status;
    this.markSeen(o.id);
    this.#setBusy(o.id, true);
    this.#patch(o.id, { status: next, status_updated_at: new Date().toISOString() });
    try {
      await this.api.advance(o.id, from);
      this.#remember(o.id, { from, to: next, at: Date.now() });
      this.showToast(t('board.moved', { no: o.order_no, status: t(`status.${next}`) }), {
        undo: () => void this.undo(o, next)
      });
    } catch (e) {
      this.#handle(e);
      void this.refreshBoard();
    } finally {
      this.#setBusy(o.id, false);
    }
  }

  /** The undo this card can offer now, if any (same status as we left it, within the window). */
  undoFor(o: BoardOrder): RecentAdvance | null {
    const r = this.recent[o.id];
    return r && r.to === o.status ? r : null;
  }

  #remember(id: string, r: RecentAdvance | null) {
    clearTimeout(this.#recentTimers.get(id));
    this.#recentTimers.delete(id);
    const next = { ...this.recent };
    if (r) {
      next[id] = r;
      this.#recentTimers.set(
        id,
        setTimeout(() => this.#remember(id, null), UNDO_WINDOW_MS)
      );
    } else delete next[id];
    this.recent = next;
  }

  async undo(o: BoardOrder, current: OrderStatus): Promise<void> {
    if (!this.api || this.busy[o.id]) return;
    if (this.toast?.undo) this.dismissToast();
    this.#remember(o.id, null);
    this.#setBusy(o.id, true);
    try {
      const prev = await this.api.undoAdvance(o.id, current);
      this.#patch(o.id, { status: prev });
      this.showToast(t('board.undone', { no: o.order_no, status: t(`status.${prev}`) }));
    } catch (e) {
      this.#handle(e);
    } finally {
      this.#setBusy(o.id, false);
      void this.refreshBoard();
    }
  }

  async cancel(o: BoardOrder): Promise<boolean> {
    if (!this.api) return false;
    this.markSeen(o.id);
    this.#setBusy(o.id, true);
    try {
      await this.api.cancel(o.id);
      this.#patch(o.id, { status: 'cancelled', status_updated_at: new Date().toISOString() });
      this.showToast(t('board.cancelled', { no: o.order_no }));
      return true;
    } catch (e) {
      this.#handle(e);
      void this.refreshBoard();
      return false;
    } finally {
      this.#setBusy(o.id, false);
    }
  }

  async markPaid(o: BoardOrder): Promise<void> {
    if (!this.api || this.busy[o.id]) return;
    this.markSeen(o.id);
    this.#setBusy(o.id, true);
    try {
      await this.api.markCashPaid(o.id);
      this.#patch(o.id, { cash_pending: false });
      this.showToast(t('board.markedPaid', { no: o.order_no }), {
        undo: () => void this.undoMarkPaid(o)
      });
    } catch (e) {
      this.#handle(e);
      void this.refreshBoard();
    } finally {
      this.#setBusy(o.id, false);
    }
  }

  /** The Mark paid toast's Undo: back to "not paid" (the server allows 60 s). */
  async undoMarkPaid(o: BoardOrder): Promise<void> {
    if (!this.api || this.busy[o.id]) return;
    if (this.toast?.undo) this.dismissToast();
    this.#setBusy(o.id, true);
    try {
      await this.api.undoMarkCashPaid(o.id);
      this.#patch(o.id, { cash_pending: true });
      this.showToast(t('board.unmarkedPaid', { no: o.order_no }));
    } catch (e) {
      this.#handle(e);
      void this.refreshBoard();
    } finally {
      this.#setBusy(o.id, false);
    }
  }

  /** Throws StaffError for the sheet to show (auth errors also end the session). */
  async createCashOrder(input: CashOrderInput): Promise<CashOrderResult> {
    if (!this.api) throw new StaffError('unknown');
    try {
      const r = await this.api.createCashOrder(input);
      this.#known.add(r.order_id);
      this.markSeen(r.order_id); // she keyed it in herself: not "new" to her
      this.tab = 'new';
      const price = formatSen(r.total_sen);
      this.showToast(
        r.cash_pending
          ? t('cash.createdUnpaid', { no: r.order_no, price })
          : t('cash.created', { no: r.order_no, price })
      );
      void this.refreshBoard();
      return r;
    } catch (e) {
      const err = e instanceof StaffError ? e : new StaffError('unknown');
      if (err.code === 'auth') this.#ended();
      if (err.code === 'item_sold_out') void this.refreshMenu();
      throw err;
    }
  }

  /**
   * Sold out / back in stock. The owner's own switch gets a toast with Undo (a mis-tap
   * on a long list is easy); the Undo itself only confirms.
   */
  async setSoldOut(itemId: string, soldOut: boolean, opts: { undo?: boolean } = {}): Promise<void> {
    if (!this.api || !this.menu) return;
    const item = this.menu.items.find((i) => i.id === itemId);
    if (!item) return;
    if (this.toast?.undo) this.dismissToast();
    this.#menuSeq++;
    this.menu = {
      ...this.menu,
      items: this.menu.items.map((i) => (i.id === itemId ? { ...i, sold_out: soldOut } : i))
    };
    try {
      await this.api.setSoldOut(itemId, soldOut);
      const msg = t(soldOut ? 'menuMgr.markedSoldOut' : 'menuMgr.backInStock', { name: item.name });
      this.showToast(
        msg,
        opts.undo === false
          ? {}
          : { undo: () => void this.setSoldOut(itemId, !soldOut, { undo: false }) }
      );
    } catch (e) {
      this.#handle(e);
      void this.refreshMenu();
    }
  }

  /**
   * In / out of the customer menu's "Popular" row. Same shape as setSoldOut: optimistic,
   * a toast with Undo for the owner's own tap, the Undo itself only confirms.
   */
  async setFeatured(
    itemId: string,
    featured: boolean,
    opts: { undo?: boolean } = {}
  ): Promise<void> {
    if (!this.api || !this.menu) return;
    const item = this.menu.items.find((i) => i.id === itemId);
    if (!item) return;
    if (this.toast?.undo) this.dismissToast();
    this.#menuSeq++;
    this.menu = {
      ...this.menu,
      items: this.menu.items.map((i) => (i.id === itemId ? { ...i, featured } : i))
    };
    try {
      await this.api.setFeatured(itemId, featured);
      const msg = t(featured ? 'menuMgr.featuredOn' : 'menuMgr.featuredOff', { name: item.name });
      this.showToast(
        msg,
        opts.undo === false
          ? {}
          : { undo: () => void this.setFeatured(itemId, !featured, { undo: false }) }
      );
    } catch (e) {
      this.#handle(e);
      void this.refreshMenu();
    }
  }

  async setOnlinePaused(paused: boolean, opts: { toast?: boolean } = {}): Promise<void> {
    if (!this.api || !this.menu) return;
    this.#menuSeq++;
    this.menu = { ...this.menu, onlinePaused: paused };
    try {
      await this.api.setOnlinePaused(paused);
      if (opts.toast) this.showToast(t(paused ? 'menuMgr.pausedToast' : 'menuMgr.resumedToast'));
    } catch (e) {
      this.#handle(e);
      void this.refreshMenu();
    }
  }

  // ---- feedback ----------------------------------------------------------------
  showToast(message: string, opts: { kind?: Toast['kind']; undo?: () => void } = {}): void {
    clearTimeout(this.#toastTimer);
    const id = ++this.#toastSeq;
    this.toast = { id, message, kind: opts.kind ?? 'info', undo: opts.undo };
    this.#toastTimer = setTimeout(
      () => {
        if (this.toast?.id === id) this.toast = null;
      },
      opts.undo ? UNDO_MS : opts.kind === 'error' ? 6000 : 3000
    );
  }

  dismissToast(): void {
    clearTimeout(this.#toastTimer);
    this.toast = null;
  }

  #handle(e: unknown, opts: { silent?: boolean } = {}): void {
    const err = e instanceof StaffError ? e : new StaffError('unknown');
    if (err.code === 'auth') {
      this.#ended();
      return;
    }
    if (opts.silent && err.code === 'network') return;
    this.showToast(errorMessage(err, this.menu), { kind: 'error' });
  }

  /** Test/demo helper: forget everything (used on sign-out). */
  reset(): void {
    this.stopLive();
    this.orders = [];
    this.menu = null;
    this.loaded = false;
    this.everLive = false;
    this.connection = 'connecting';
    this.toast = null;
    this.lastSync = null;
    this.arrived = {};
    for (const id of [...this.#recentTimers.keys()]) this.#remember(id, null);
  }

  dispose(): void {
    this.stopLive();
    this.#authUnsub?.();
  }
}

export function errorMessage(err: StaffError, menu: StaffMenu | null): string {
  const itemName = () => menu?.items.find((i) => i.id === err.detail)?.name ?? err.detail ?? '';
  switch (err.code) {
    case 'stale_status':
      return t('err.stale_status');
    case 'invalid_transition':
      return t('err.invalid_transition');
    case 'item_sold_out':
      return t('err.item_sold_out', { name: itemName() });
    case 'item_unavailable':
      return t('err.item_unavailable', { name: itemName() });
    case 'network':
      return t('err.network');
    case 'forbidden':
      return t('err.forbidden');
    default:
      return t('err.generic');
  }
}

export const staff = new StaffStore();
