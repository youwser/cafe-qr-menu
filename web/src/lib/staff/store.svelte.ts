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
import { clearSavedTicket } from './ticket.ts';
import { twinsOf } from './twins.ts';
import '#lib/i18n/en-staff.ts';
import { t } from '#lib/i18n/index.svelte.ts';
import { buildCatalog, formatSen, type PricingCatalog } from '#lib/shared.ts';
import type { OrderStatus } from '#lib/status.ts';
import { loadStaffApi } from './api.ts';
import { offlineDue, repeatDue } from './alerts.ts';
import {
  audioReady,
  chime,
  releaseWakeLock,
  requestWakeLock,
  resumeAudio,
  unlockAudio,
  type WakeState
} from './chime.ts';
import { businessDate, DEFAULT_TZ } from './format.ts';
import {
  StaffError,
  type BoardItem,
  type BoardOrder,
  type CashOrderInput,
  type CashOrderResult,
  type ConnectionState,
  type PaymentIssue,
  type RefundOwed,
  type StaffApi,
  type StaffMenu,
  type StaffSession,
  type UnpaidOrder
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
/**
 * A card that leaves the list keeps its place (a plain note, no buttons under the finger)
 * until she touches something else, or this long after her last card action.
 */
export const HOLD_MS = 6_000;
/** "Undo paid" and "Undo refunded" stay as long as the server allows. */
export const MONEY_UNDO_MS = 60_000;
const RECONCILE_MS = 120_000;
const ALERT_TICK_MS = 5_000;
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

export interface Hold {
  /** The order as it was when it left (number, place in the list). */
  order: BoardOrder;
  tab: BoardTab;
  to: OrderStatus;
  /** Height of the card, so nothing below it moves. */
  height: number;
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
        (o) =>
          (o.status === 'collected' || o.status === 'cancelled') &&
          (o.business_date === today || (o.status === 'collected' && o.cash_pending))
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
  /** This tab was opened from a password email. */
  recovering = $state(false);
  /** Why the open form's last Save failed (FormDialog shows it). */
  saveError = $state('');

  menu = $state<StaffMenu | null>(null);
  orders = $state<BoardOrder[]>([]);
  /** Orders that may be the same person ordering twice (twins.ts). */
  twins = $derived(twinsOf(this.orders));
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
  holds = $state<Record<string, Hold>>({});
  /** Orders marked paid here in the last 60 s (the card and Sales offer Undo). */
  paidRecent = $state<Record<string, BoardOrder>>({});
  /** Refunds ticked off here in the last 60 s. */
  refundedRecent = $state<Record<string, RefundOwed>>({});
  issues = $state<PaymentIssue[]>([]);
  unpaid = $state<UnpaidOrder[]>([]);
  refunds = $state<RefundOwed[]>([]);
  /** Things on the Payments screen that need her. */
  attention = $derived(this.issues.length + this.refunds.length);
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
  #holdTimer: ReturnType<typeof setTimeout> | undefined;
  #paidTimers = new Map<string, ReturnType<typeof setTimeout>>();
  #refundTimers = new Map<string, ReturnType<typeof setTimeout>>();
  #paySeq = 0;
  /** New orders nobody has touched or seen yet: id -> arrival time (they keep chiming). */
  #unheard = new Map<string, number>();
  #lastAlert = 0;
  #offlineSince: number | null = null;
  #lastOfflineSound: number | null = null;

  /** Load the adapter and the session. Safe to call again: callers share one load. */
  init(): Promise<void> {
    this.#initing ??= this.#init().catch((e) => {
      this.#initing = null;
      throw e;
    });
    return this.#initing;
  }

  async #init(): Promise<void> {
    if (typeof document !== 'undefined') {
      // she touched the iPad: she is here, stop repeating the new-order sound
      document.addEventListener('pointerdown', () => this.#unheard.clear(), true);
      // a tap anywhere else lets the held places go (after that tap has done its work)
      document.addEventListener('click', (e) => {
        if (e.detail === 0 || this.#curTap?.action) return;
        if (e.target instanceof Element && e.target.closest('[data-held]')) return;
        this.releaseHolds();
      });
      document.addEventListener(
        'click',
        (e) => {
          if (e.detail === 0) return; // keyboard / programmatic
          this.#prevTap = this.#curTap;
          this.#curTap = { t: performance.now(), x: e.clientX, y: e.clientY, action: false };
        },
        true
      );
    }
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
    api.onRecovery((r) => (this.recovering = r));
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
            void this.reconcile();
          }
        }
      })
    );

    const clock = setInterval(() => (this.now = Date.now()), CLOCK_MS);
    const safety = setInterval(() => {
      void this.refreshBoard();
      void this.refreshPayments();
    }, SAFETY_REFRESH_MS);
    const reconcile = setInterval(() => void this.reconcile(), RECONCILE_MS);
    const alerts = setInterval(() => this.#alertTick(), ALERT_TICK_MS);
    this.#stops.push(
      () => clearInterval(clock),
      () => clearInterval(safety),
      () => clearInterval(reconcile),
      () => clearInterval(alerts)
    );

    if (typeof document !== 'undefined') {
      const onVisible = () => {
        if (document.visibilityState !== 'visible') return;
        this.now = Date.now();
        void this.refreshAll();
        void this.reconcile();
        if (this.shiftStarted) {
          void requestWakeLock().then((w) => (this.wake = w));
          void resumeAudio().then((ok) => (this.soundOk = ok));
        }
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
    await Promise.all([this.refreshMenu(), this.refreshBoard(), this.refreshPayments()]);
  }

  async refreshPayments(): Promise<void> {
    if (!this.api || !this.session) return;
    const seq = ++this.#paySeq;
    try {
      const [issues, unpaid, refunds] = await Promise.all([
        this.api.listPaymentIssues(),
        this.api.listUnpaidOrders(),
        this.api.listRefundsOwed()
      ]);
      if (seq !== this.#paySeq) return;
      this.issues = issues;
      this.unpaid = unpaid;
      this.refunds = refunds;
    } catch (e) {
      if (seq === this.#paySeq) this.#handle(e, { silent: true });
    }
  }

  /** Ask the gateway about unpaid orders (safety net for lost webhooks). Quiet. */
  async reconcile(): Promise<void> {
    if (!this.api || !this.session || this.#browserOffline() || this.connection === 'offline')
      return;
    try {
      const r = await this.api.reconcilePayments();
      if (r.paid) await this.refreshBoard();
      if (r.checked) await this.refreshPayments();
    } catch {
      /* quiet: the next round tries again */
    }
  }

  /** The Payments screen's "Check payment". Null when the check itself failed. */
  async checkPayment(orderId: string) {
    if (!this.api || this.#blocked() || this.busy[orderId]) return null;
    this.#setBusy(orderId, true);
    try {
      const r = await this.api.reconcilePayments(orderId);
      return r.state ?? (r.paid ? 'paid' : 'unpaid');
    } catch (e) {
      // gateway down, order not found, server error: say what to do, not "something failed"
      const code = e instanceof StaffError ? e.code : 'unknown';
      if (code === 'unknown') this.showToast(t('staff.pay.checkFailed'), { kind: 'error' });
      else this.#handle(e);
      return null;
    } finally {
      this.#setBusy(orderId, false);
      void this.refreshBoard();
      void this.refreshPayments();
    }
  }

  async markRefunded(r: RefundOwed): Promise<void> {
    if (!this.api || this.#blocked() || this.busy[r.order_id]) return;
    this.#setBusy(r.order_id, true);
    try {
      await this.api.markRefundDone(r.order_id);
      this.#keep(this.#refundTimers, r.order_id, () => this.#setRefunded(r.order_id, null));
      this.#setRefunded(r.order_id, r);
      await this.refreshPayments();
    } catch (e) {
      this.#handle(e);
    } finally {
      this.#setBusy(r.order_id, false);
    }
  }

  async undoRefunded(r: RefundOwed): Promise<void> {
    if (!this.api || this.#blocked() || this.busy[r.order_id]) return;
    this.#setBusy(r.order_id, true);
    try {
      await this.api.undoMarkRefundDone(r.order_id);
      this.#setRefunded(r.order_id, null);
      await this.refreshPayments();
    } catch (e) {
      this.#handle(e);
    } finally {
      this.#setBusy(r.order_id, false);
    }
  }

  #setRefunded(id: string, r: RefundOwed | null) {
    const next = { ...this.refundedRecent };
    if (r) next[id] = r;
    else delete next[id];
    this.refundedRecent = next;
  }

  async resolveIssue(id: PaymentIssue['id']): Promise<void> {
    if (!this.api || this.#blocked()) return;
    try {
      await this.api.resolvePaymentIssue(id);
      await this.refreshPayments();
    } catch (e) {
      this.#handle(e);
    }
  }

  #keep(timers: Map<string, ReturnType<typeof setTimeout>>, id: string, drop: () => void) {
    clearTimeout(timers.get(id));
    timers.set(id, setTimeout(drop, MONEY_UNDO_MS));
  }

  // ---- held places ----------------------------------------------------------
  #hold(o: BoardOrder, to: OrderStatus, height: number) {
    this.holds = { ...this.holds, [o.id]: { order: o, tab: this.tab, to, height } };
    clearTimeout(this.#holdTimer);
    this.#holdTimer = setTimeout(() => this.releaseHolds(), HOLD_MS);
  }

  #unhold(id: string) {
    if (!this.holds[id]) return;
    const next = { ...this.holds };
    delete next[id];
    this.holds = next;
  }

  releaseHolds(): void {
    clearTimeout(this.#holdTimer);
    if (Object.keys(this.holds).length) this.holds = {};
  }

  // ---- offline --------------------------------------------------------------
  #browserOffline(): boolean {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
  }

  /** No internet at all: say so and do nothing, so nothing looks saved when it is not. */
  #blocked(): boolean {
    if (!this.#browserOffline()) return false;
    this.showToast(t('staff.offline.notSaved'), { kind: 'error' });
    return true;
  }

  // ---- alerts ---------------------------------------------------------------
  /** Repeat the new-order sound, sound the offline alarm, and check the sound works. */
  #alertTick(): void {
    const now = Date.now();
    if (!this.reconnecting) {
      this.#offlineSince = null;
      this.#lastOfflineSound = null;
    } else this.#offlineSince ??= now;

    for (const id of [...this.#unheard.keys()]) {
      const o = this.orders.find((x) => x.id === id);
      if (!o || !this.isNew(o)) this.#unheard.delete(id);
    }
    if (!this.shiftStarted) return;
    this.soundOk = audioReady();
    if (!this.soundOk) return;
    if (this.#offlineSince !== null) {
      if (offlineDue(now, this.#offlineSince, this.#lastOfflineSound)) {
        this.#lastOfflineSound = now;
        chime({ offline: true });
      }
    } else if (this.#unheard.size) {
      const since = Math.max(...this.#unheard.values());
      if (repeatDue(now, since, Math.max(this.#lastAlert, since))) {
        this.#lastAlert = now;
        chime();
      }
    }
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
        const at = Date.now();
        for (const o of fresh) this.#unheard.set(o.id, at);
        this.#lastAlert = at;
        if (this.shiftStarted) this.soundOk = chime();
        this.arrived = { ...this.arrived, ...Object.fromEntries(fresh.map((o) => [o.id, at])) };
      }
      this.#firstLoad = false;
      // an earlier day's cash order just marked paid stays in the list while Undo lasts
      const have = new Set(orders.map((o) => o.id));
      this.orders = [...orders, ...Object.values(this.paidRecent).filter((o) => !have.has(o.id))];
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
    if (this.soundOk) this.soundOk = chime({ check: true });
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

  /** `height`: the tapped card's height; its place is kept if it leaves the list. */
  async advance(o: BoardOrder, height = 0): Promise<void> {
    const next = NEXT[o.status];
    if (!next || this.busy[o.id] || !this.api || this.#blocked()) return;
    const from = o.status;
    this.markSeen(o.id);
    this.#setBusy(o.id, true);
    // only a healthy connection shows the change before the server says yes
    const early = this.connection === 'live';
    const apply = () => {
      if (height && !(this.tab === 'open' && next !== 'collected')) this.#hold(o, next, height);
      this.#patch(o.id, { status: next, status_updated_at: new Date().toISOString() });
    };
    if (early) apply();
    try {
      await this.api.advance(o.id, from);
      if (!early) apply();
      this.#remember(o.id, { from, to: next, at: Date.now() });
      this.showToast(t('board.moved', { no: o.order_no, status: t(`status.${next}`) }), {
        undo: () => void this.undo(o, next)
      });
    } catch (e) {
      if (early) this.#rollback(o);
      this.#handle(e);
      void this.refreshBoard();
    } finally {
      this.#setBusy(o.id, false);
    }
  }

  #rollback(o: BoardOrder) {
    this.#unhold(o.id);
    this.#patch(o.id, { status: o.status, status_updated_at: o.status_updated_at });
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

  async undo(o: BoardOrder, current: OrderStatus, height = 0): Promise<void> {
    if (!this.api || this.busy[o.id] || this.#blocked()) return;
    if (this.toast?.undo) this.dismissToast();
    this.#remember(o.id, null);
    this.#unhold(o.id);
    this.#setBusy(o.id, true);
    try {
      const prev = await this.api.undoAdvance(o.id, current);
      if (height && this.tab !== 'open') this.#hold(o, prev, height);
      this.#patch(o.id, { status: prev });
      this.showToast(t('board.undone', { no: o.order_no, status: t(`status.${prev}`) }));
    } catch (e) {
      this.#handle(e);
    } finally {
      this.#setBusy(o.id, false);
      void this.refreshBoard();
    }
  }

  async cancel(o: BoardOrder, height = 0): Promise<boolean> {
    if (!this.api || this.#blocked()) return false;
    this.markSeen(o.id);
    this.#setBusy(o.id, true);
    try {
      const { refund_required } = await this.api.cancel(o.id);
      if (height && this.tab !== 'done') this.#hold(o, 'cancelled', height);
      this.#patch(o.id, {
        status: 'cancelled',
        status_updated_at: new Date().toISOString(),
        refund_status: refund_required ? 'owed' : null,
        refund_sen: refund_required ? o.total_sen : null
      });
      this.#setPaidRecent(o.id, null);
      this.showToast(t('board.cancelled', { no: o.order_no }));
      void this.refreshPayments();
      return true;
    } catch (e) {
      this.#handle(e);
      void this.refreshBoard();
      return false;
    } finally {
      this.#setBusy(o.id, false);
    }
  }

  /** Give back some of one line; the rest of the order goes on. From a confirm step only. */
  async refundItem(o: BoardOrder, line: BoardItem, qty: number): Promise<boolean> {
    if (!this.api || this.busy[o.id] || this.#blocked()) return false;
    this.#setBusy(o.id, true);
    try {
      await this.api.refundItem(o.id, line.line_no, qty, line.refunded_qty ?? 0);
      this.showToast(
        t('staff.refundItem.done', { no: o.order_no, price: formatSen(qty * line.unit_price_sen) })
      );
      void this.refreshPayments();
      return true;
    } catch (e) {
      this.#handle(e);
      return false;
    } finally {
      this.#setBusy(o.id, false);
      void this.refreshBoard();
    }
  }

  /** Only ever called from a confirm step: money never moves on one tap. */
  async markPaid(o: BoardOrder): Promise<void> {
    if (!this.api || this.busy[o.id] || this.#blocked()) return;
    this.markSeen(o.id);
    this.#setBusy(o.id, true);
    try {
      await this.api.markCashPaid(o.id);
      this.#keep(this.#paidTimers, o.id, () => this.#setPaidRecent(o.id, null));
      this.#setPaidRecent(o.id, { ...o, cash_pending: false });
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

  /** Back to "not paid" (the server allows 60 s). */
  async undoMarkPaid(o: BoardOrder): Promise<void> {
    if (!this.api || this.busy[o.id] || this.#blocked()) return;
    if (this.toast?.undo) this.dismissToast();
    this.#setBusy(o.id, true);
    try {
      await this.api.undoMarkCashPaid(o.id);
      this.#setPaidRecent(o.id, null);
      this.#patch(o.id, { cash_pending: true });
      this.showToast(t('board.unmarkedPaid', { no: o.order_no }));
    } catch (e) {
      this.#handle(e);
      void this.refreshBoard();
    } finally {
      this.#setBusy(o.id, false);
    }
  }

  #setPaidRecent(id: string, o: BoardOrder | null) {
    const next = { ...this.paidRecent };
    if (o) next[id] = o;
    else delete next[id];
    this.paidRecent = next;
  }

  /** Throws StaffError for the sheet to show (auth errors also end the session). */
  async createCashOrder(input: CashOrderInput): Promise<CashOrderResult> {
    if (!this.api) throw new StaffError('unknown');
    if (this.#browserOffline()) throw new StaffError('network');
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
    if (!this.api || !this.menu || this.#blocked()) return;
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
      this.menu = {
        ...this.menu!,
        items: this.menu!.items.map((i) => (i.id === itemId ? item : i))
      };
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
    if (!this.api || !this.menu || this.#blocked()) return;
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
    if (!this.api || !this.menu || this.#blocked()) return;
    const was = this.menu.onlinePaused;
    this.#menuSeq++;
    this.menu = { ...this.menu, onlinePaused: paused };
    try {
      await this.api.setOnlinePaused(paused);
      if (opts.toast) this.showToast(t(paused ? 'menuMgr.pausedToast' : 'menuMgr.resumedToast'));
    } catch (e) {
      this.menu = { ...this.menu!, onlinePaused: was };
      this.#handle(e);
      void this.refreshMenu();
    }
  }

  /** Menu and shop edits: true when saved. The form stays open (and filled) if not. */
  async save(act: (api: StaffApi) => Promise<unknown>): Promise<boolean> {
    this.saveError = '';
    if (!this.api) return false;
    // said inside the form: a toast would sit behind it, out of sight
    if (this.#browserOffline()) {
      this.saveError = t('staff.offline.notSaved');
      return false;
    }
    try {
      await act(this.api);
      await this.refreshMenu();
      this.showToast(t('staff.saved'));
      return true;
    } catch (e) {
      const err = e instanceof StaffError ? e : new StaffError('unknown');
      if (err.code === 'auth') this.#ended();
      else this.saveError = errorMessage(err, this.menu);
      return false;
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
    clearSavedTicket();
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
    this.releaseHolds();
    for (const timers of [this.#paidTimers, this.#refundTimers]) {
      for (const id of timers.values()) clearTimeout(id);
      timers.clear();
    }
    this.paidRecent = {};
    this.refundedRecent = {};
    this.issues = [];
    this.unpaid = [];
    this.refunds = [];
    this.#unheard.clear();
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
      return t('staff.offline.notSaved');
    case 'invalid_menu_item':
      return t('staff.err.menuItem');
    case 'invalid_settings':
      return err.detail === 'contact_phone'
        ? t('staff.err.phone')
        : err.detail === 'location_url'
          ? t('staff.err.mapLink')
          : t('staff.err.settings');
    case 'forbidden':
      return t('err.forbidden');
    default:
      return t('err.generic');
  }
}

export const staff = new StaffStore();
