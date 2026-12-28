/**
 * RUSH-HOUR SIMULATION (not a CI suite): the owner's iPad (1024×768 landscape) on the DEMO
 * build through a 30-minute lunch rush compressed ×3 (10 real minutes; the page clock
 * runs 3× faster, so "5 min waiting" amber and "10 min late" red really appear).
 *
 *   npm run build:demo && npx playwright test -c tests/ux-study/playwright.rush.config.ts
 *
 * 40 orders: 32 online (with a burst of 6 inside 2 s) + 8 cash (3 entered unpaid, marked
 * paid later). Also: 2 cancellations, 3 undos of a slip, 1 item selling out mid-rush and
 * a short pause of online orders.
 *
 * The "aunt" is a model, the same before and after a change: she looks at the tab counts,
 * collects what is Ready first, then marks Ready what has had its make time, then starts
 * the oldest New order; 0.7 s of reaction before every tap
 * (about 2 s of a real person's looking and aiming once compressed ×3). Only HER taps are counted
 * (arrivals come from a second tab in the same browser, like a customer paying).
 *
 * Env: RUSH_BUILD (default build-demo), RUSH_OUT (default test-results/rush),
 *      RUSH_SHOTS (screenshot folder), RUSH_PORT (default 4430), RUSH_SECONDS (600),
 *      RUSH_SCALE (3), PW_CHROMIUM_EXECUTABLE.
 * Output: rush.json and rush.md in RUSH_OUT.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const OUT = process.env.RUSH_OUT ?? join(import.meta.dirname, '../../test-results/rush');
const SHOTS = process.env.RUSH_SHOTS;
const SECONDS = Number(process.env.RUSH_SECONDS ?? 600);
const SCALE = Number(process.env.RUSH_SCALE ?? 3);
const D = SECONDS * 1000;
const REACT_MS = 700;
const MAKE_MS = 70_000 / SCALE; // about 70 s of making a drink, compressed
const COLLECT_MS = 15_000 / SCALE; // the customer walks up to a Ready order

// ---- page-side helpers (run in the browser before any page script) -------------------
function pageInit(opts: { scale: number; seed: number }) {
  // faster clock: ages (waiting / late), undo windows and order timestamps run ×scale
  const real = Date.now.bind(Date);
  const t0 = real();
  const RealDate = Date;
  const fast = () => t0 + (real() - t0) * opts.scale;
  class FastDate extends RealDate {
    constructor(...a: unknown[]) {
      // @ts-expect-error spread into the Date overloads
      super(...(a.length ? a : [fast()]));
    }
    static now() {
      return fast();
    }
  }
  (window as unknown as { Date: DateConstructor }).Date = FastDate as unknown as DateConstructor;
  // seeded Math.random: the same random carts and names every run
  let s = opts.seed >>> 0;
  Math.random = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // a counting AudioContext: every chime starts two oscillators
  const w = window as unknown as Record<string, unknown>;
  w.__osc = [] as number[];
  class FakeCtx {
    state = 'suspended';
    currentTime = 0;
    destination = {};
    resume() {
      this.state = 'running';
      return Promise.resolve();
    }
    createGain() {
      return {
        gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {}
      };
    }
    createOscillator() {
      return {
        type: '',
        frequency: { value: 0 },
        connect: (g: unknown) => g,
        start: () => (w.__osc as number[]).push(performance.now()),
        stop() {}
      };
    }
  }
  w.AudioContext = FakeCtx;
  // main-thread jank: long tasks (≥50 ms) on the board page
  w.__long = [] as number[];
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) (w.__long as number[]).push(e.duration);
    }).observe({ type: 'longtask', buffered: true });
  } catch {
    /* not supported */
  }
}

interface DbOrder {
  id: string;
  order_no: string | null;
  status: string;
  paid_at: string | null;
  pickup_name: string;
  payment_method: string;
  cash_pending: boolean;
  status_updated_at: string;
}

async function readOrders(page: Page): Promise<DbOrder[]> {
  return page.evaluate(() => {
    const raw = localStorage.getItem('kopi-demo-db-v1');
    return raw ? (JSON.parse(raw).orders as never[]) : [];
  });
}

async function signIn(page: Page) {
  await page.goto('/staff/login?next=%2Fstaff');
  await page.getByLabel('Email').fill('owner@demo.test');
  await page.getByLabel('Password').fill('demo');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/staff$/);
  await expect(page.getByTestId('conn-state')).toHaveAttribute('data-state', 'live');
}

// ---- measurement state ---------------------------------------------------------------
type TapKind =
  'advance' | 'tab' | 'undo' | 'cancel' | 'cash' | 'markpaid' | 'menu-visit' | 'switch' | 'swipe';
const taps: Record<TapKind, number> = {
  advance: 0,
  tab: 0,
  undo: 0,
  cancel: 0,
  cash: 0,
  markpaid: 0,
  'menu-visit': 0,
  switch: 0,
  swipe: 0
};
let ineffective = 0;
const tapErrors: string[] = [];
const settleMs: number[] = [];
const noteError = (label: string, e: unknown) => {
  ineffective++;
  if (tapErrors.length < 3) tapErrors.push(`${label}: ${String((e as Error).message)}`);
};
/** From deciding on an order to the tap landing, per kind of action (ms). */
const actionMs: Record<string, number[]> = {};
let movedTargets = 0;
const tapLog: { kind: TapKind; label: string; ms: number }[] = [];

const small = new Map<string, { w: number; h: number; n: number }>();
const textBelow16 = new Map<string, { size: number; sample: string; n: number }>();
let minAdvanceGap = Infinity;
let sampleCount = 0;
let oldestFirstOk = 0;
let oldestFirstTotal = 0;
let otherTabOldest = 0; // samples where the oldest waiting order is on another tab
let otherTabOldestSignalled = 0;
let maxNewWaitMin = 0;
let cardsRead = 0;
let advanceSizes: { w: number; h: number }[] = [];

let t0 = 0;
const two = (x: number) => Number(x.toFixed(2));
const byPaid = (a: DbOrder, b: DbOrder) =>
  Date.parse(a.paid_at ?? '') - Date.parse(b.paid_at ?? '');
const oldestRow = (rows: DbOrder[], status: string) =>
  rows.filter((r) => r.status === status && r.paid_at).sort(byPaid)[0];
let pageT0 = 0;
/** A real (Node) timestamp on the page's fast clock. */
const pageMs = (real: number) => pageT0 + (real - (t0 + 0)) * SCALE;
const now = () => Date.now() - t0;

async function sampleGeometry(page: Page, tab: string) {
  const g = await page.evaluate(() => {
    const out = {
      small: [] as { key: string; w: number; h: number }[],
      below16: [] as { key: string; size: number; sample: string }[],
      advanceGap: Infinity,
      advance: [] as { w: number; h: number }[],
      order: [] as string[],
      cards: 0,
      tabSignal: {} as Record<string, string | null>
    };
    const sel = 'button, a[href], [role="tab"], input:not([type=hidden]), [role="switch"]';
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.pointerEvents === 'none') continue;
      if (Math.round(r.width) < 48 || Math.round(r.height) < 48) {
        const key =
          el.getAttribute('data-testid') ||
          el.getAttribute('aria-label') ||
          el.className.toString().split(' ')[0] ||
          el.tagName;
        out.small.push({ key, w: Math.round(r.width), h: Math.round(r.height) });
      }
    }
    const cards = [...document.querySelectorAll<HTMLElement>('[data-testid="order-card"]')];
    out.cards = cards.length;
    for (const c of cards) {
      out.order.push(c.dataset.orderNo ?? '');
      const adv = c.querySelector<HTMLElement>('[data-testid="advance"]');
      if (adv) {
        const a = adv.getBoundingClientRect();
        out.advance.push({ w: Math.round(a.width), h: Math.round(a.height) });
        for (const o of c.querySelectorAll<HTMLElement>('button, a')) {
          if (o === adv) continue;
          const b = o.getBoundingClientRect();
          if (!b.width) continue;
          const gx = Math.max(0, Math.max(a.left - b.right, b.left - a.right));
          const gy = Math.max(0, Math.max(a.top - b.bottom, b.top - a.bottom));
          out.advanceGap = Math.min(out.advanceGap, Math.hypot(gx, gy));
        }
      }
      const walker = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
      let n: Node | null;
      while ((n = walker.nextNode())) {
        const txt = (n.textContent ?? '').trim();
        const el = n.parentElement;
        if (!txt || !el) continue;
        const px = parseFloat(getComputedStyle(el).fontSize);
        if (px < 16) {
          out.below16.push({
            key: `${el.tagName.toLowerCase()}.${el.className.toString().split(' ')[0]}`,
            size: px,
            sample: txt.slice(0, 24)
          });
        }
      }
    }
    for (const t of ['new', 'preparing', 'ready']) {
      const n = document.querySelector<HTMLElement>(`[data-testid="count-${t}"]`);
      out.tabSignal[t] = n
        ? (n.dataset.level ?? n.closest('[role=tab]')?.getAttribute('data-level') ?? null)
        : null;
    }
    return out;
  });
  sampleCount++;
  for (const s of g.small) {
    const k = `${s.key} ${s.w}×${s.h}`;
    const cur = small.get(k);
    if (cur) cur.n++;
    else small.set(k, { w: s.w, h: s.h, n: 1 });
  }
  for (const s of g.below16) {
    const k = `${s.key} ${s.size}px`;
    const cur = textBelow16.get(k);
    if (cur) cur.n++;
    else textBelow16.set(k, { size: s.size, sample: s.sample, n: 1 });
  }
  minAdvanceGap = Math.min(minAdvanceGap, g.advanceGap);
  advanceSizes = advanceSizes.concat(g.advance).slice(-50);
  cardsRead += g.cards;
  return { order: g.order, tabSignal: g.tabSignal, tab };
}

// ---- the aunt ------------------------------------------------------------------------
class Aunt {
  readyAt = new Map<string, number>();
  startedAt = new Map<string, number>();
  collectedAt = new Map<string, number>();
  tab = 'new';
  chimeLog: number[] = [];

  constructor(
    readonly page: Page,
    readonly sim: Page
  ) {}

  /** One tap, as a person: look (0.7 s), tap, glance. Counts it. */
  async tap(loc: Locator, kind: TapKind, label: string) {
    await this.page.waitForTimeout(REACT_MS);
    const at = now();
    await loc
      .first()
      .tap({ timeout: 6_000 })
      .catch(() => {
        ineffective++;
      });
    taps[kind]++;
    tapLog.push({ kind, label, ms: at });
    await this.page.waitForTimeout(150);
  }

  /** The card the finger would land on moved while she was reading (layout shift). */
  async tapAdvance(card: Locator, kind: TapKind, label: string): Promise<boolean> {
    const btn = card.getByTestId('advance');
    if (!(await btn.count())) return false; // the card moved on while she looked
    await this.page.waitForTimeout(REACT_MS);
    // below the fold: one thumb swipe to bring it up (counted, not a tap)
    const vis = await btn.boundingBox({ timeout: 3_000 }).catch(() => null);
    if (vis && vis.y + vis.height > 768 - 8) {
      taps.swipe++;
      await btn.scrollIntoViewIfNeeded().catch(() => {});
      await this.page.waitForTimeout(250);
    }
    // does the button hold still while she reads it? (waits until it has not moved for
    // 240 ms; long waits = a list that keeps reflowing under her finger)
    const t1 = Date.now();
    let prev = '';
    let same = 0;
    while (Date.now() - t1 < 4_000 && same < 4) {
      const r = await btn.boundingBox({ timeout: 3_000 }).catch(() => null);
      const k = r ? `${Math.round(r.x)},${Math.round(r.y)}` : 'gone';
      same = k === prev ? same + 1 : 0;
      prev = k;
      await this.page.waitForTimeout(60);
    }
    const settle = Date.now() - t1;
    settleMs.push(settle);
    if (settle > 700) movedTargets++;
    const at = now();
    (actionMs[label] ??= []).push(Date.now() - this.lastShowAt);
    await btn.tap({ timeout: 5_000 }).catch((e) => noteError(label, e));
    taps[kind]++;
    tapLog.push({ kind, label, ms: at });
    await this.page.waitForTimeout(150);
    return true;
  }

  /**
   * Bring an order's card up: tab-based boards need its stage tab, "All open" needs none.
   * Returns the card (she finds it by its number, as on the real board).
   */
  lastShowAt = 0;
  async show(row: Pick<DbOrder, 'order_no' | 'status'>, useOpen: boolean): Promise<Locator> {
    this.lastShowAt = Date.now();
    const stageTab = { received: 'new', preparing: 'preparing', ready: 'ready' } as Record<
      string,
      string
    >;
    await this.goTab(useOpen ? 'open' : (stageTab[row.status] ?? 'new'));
    return this.page.locator(`[data-order-no="${row.order_no}"]`);
  }

  async goTab(tab: string) {
    // the board remembers its tab across Menu visits: read it, never assume it
    const sel = await this.page
      .locator('[role="tab"][aria-selected="true"]')
      .getAttribute('id', { timeout: 3_000 })
      .catch(() => null);
    this.tab = sel?.replace('tab-', '') ?? this.tab;
    if (this.tab === tab) return;
    await this.tap(this.page.getByTestId(`tab-${tab}`), 'tab', `tab ${tab}`);
    this.tab = tab;
  }

  async counts() {
    const read = async (t: string) =>
      Number((await this.page.getByTestId(`count-${t}`).textContent())?.trim() ?? 0);
    return {
      new: await read('new'),
      preparing: await read('preparing'),
      ready: await read('ready')
    };
  }

  async sample() {
    const s = await sampleGeometry(this.page, this.tab);
    const rows = await readOrders(this.page);
    const byNo = new Map(rows.filter((r) => r.order_no).map((r) => [r.order_no!, r]));
    // within the tab: the first card is the oldest (lowest paid_at) of those shown
    if (s.order.length >= 2) {
      const paid = s.order.map((no) => Date.parse(byNo.get(no)?.paid_at ?? '') || 0);
      oldestFirstTotal++;
      if (paid.every((p, i) => i === 0 || paid[i - 1]! <= p)) oldestFirstOk++;
    }
    // across tabs: the oldest order still to be made, and is it on the tab she is looking at?
    const waiting = rows
      .filter((r) => r.paid_at && (r.status === 'received' || r.status === 'preparing'))
      .sort((a, b) => Date.parse(a.paid_at!) - Date.parse(b.paid_at!));
    const oldest = waiting[0];
    if (oldest) {
      const tabOf = oldest.status === 'received' ? 'new' : 'preparing';
      const nowMs = await this.page.evaluate(() => Date.now());
      const newest = rows
        .filter((r) => r.status === 'received' && r.paid_at)
        .map((r) => (nowMs - Date.parse(r.paid_at!)) / 60_000);
      maxNewWaitMin = Math.max(maxNewWaitMin, ...newest, 0);
      if (tabOf !== this.tab) {
        otherTabOldest++;
        if (s.tabSignal[tabOf]) otherTabOldestSignalled++;
      }
    }
  }
}

// ---- schedule ------------------------------------------------------------------------
interface Ev {
  at: number;
  kind: 'online' | 'cash' | 'cancel' | 'undo' | 'soldout' | 'pause';
  unpaid?: boolean;
}

function schedule(): Ev[] {
  const ev: Ev[] = [];
  // 32 online: smoothstep arrival density (busiest in the middle) + a burst of 6 in 2 s
  const burstAt = 0.5 * D;
  for (let i = 0; i < 26; i++) {
    const u = (i + 0.5) / 26;
    const t = 0.9 * D * (3 * u * u - 2 * u * u * u);
    ev.push({ at: t, kind: 'online' });
  }
  for (let i = 0; i < 6; i++) ev.push({ at: burstAt + i * 350, kind: 'online' });
  // 8 cash walk-ups; #1, #4 and #6 are entered before the money is handed over
  for (let i = 0; i < 8; i++) {
    ev.push({ at: ((i + 0.7) / 8.4) * 0.9 * D, kind: 'cash', unpaid: [1, 4, 6].includes(i) });
  }
  ev.push({ at: 0.3 * D, kind: 'cancel' }, { at: 0.72 * D, kind: 'cancel' });
  for (const f of [0.22, 0.45, 0.8]) ev.push({ at: f * D, kind: 'undo' });
  ev.push({ at: 0.58 * D, kind: 'soldout' });
  ev.push({ at: 0.66 * D, kind: 'pause' });
  return ev.sort((a, b) => a.at - b.at);
}

// ---- the run -------------------------------------------------------------------------
test('lunch rush on the owner iPad', async ({ browser }) => {
  test.setTimeout(SECONDS * 1000 + 300_000);
  const ctx = await browser.newContext({
    viewport: { width: 1024, height: 768 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent:
      'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
  });
  await ctx.addInitScript(pageInit, { scale: SCALE, seed: 20261218 });
  const page = await ctx.newPage();
  const sim = await ctx.newPage(); // customers paying (not the aunt)
  await signIn(sim);
  await signIn(page);
  // her usual morning: dismiss nothing, start the shift (sound on)
  const prompt = page.getByTestId('shift-prompt');
  if (await prompt.isVisible().catch(() => false)) {
    await page.getByTestId('shift-prompt-start').tap();
  } else if (
    await page
      .getByTestId('start-shift')
      .isVisible()
      .catch(() => false)
  ) {
    await page.getByTestId('start-shift').tap();
  }
  await expect(page.getByTestId('shift-on')).toBeVisible();
  const seedRows = await readOrders(page);
  const seedIds = new Set(seedRows.map((r) => r.id));

  page.setDefaultTimeout(5_000);
  const aunt = new Aunt(page, sim);
  // the improved board has an All open tab: with it she never switches tabs
  const useOpen = (await page.getByTestId('tab-open').count()) > 0;
  const events = schedule();
  const arrivals = new Map<string, number>(); // id -> arrival ms (page clock, scaled)
  let evI = 0;
  let cancelsDone = 0;
  let undosDone = 0;
  let soldOut = false;
  let paused = false;
  let pauseCycles = 0;
  let resumedAt = 0;
  const due: Ev[] = [];

  const simClick = () =>
    sim
      .locator('.demobar button')
      .first()
      .evaluate((b: HTMLElement) => b.click());
  const registerNew = async () => {
    for (const r of await readOrders(page)) {
      if (!seedIds.has(r.id) && !arrivals.has(r.id))
        arrivals.set(r.id, Date.parse(r.paid_at ?? '') || 0);
    }
  };

  t0 = Date.now();
  pageT0 = await page.evaluate(() => Date.now());
  // arrivals from the second tab, on their own clock (never block on the aunt)
  const feeder = (async () => {
    for (const e of events.filter((x) => x.kind === 'online')) {
      const wait = e.at - now();
      if (wait > 0) await sim.waitForTimeout(wait);
      if (now() > D + 20_000) break;
      await simClick();
    }
  })();

  const endAt = D + 100_000; // hard stop for the cool-down
  let lastSample = 0;
  while (now() < endAt) {
    // events that come due for her
    while (evI < events.length && events[evI]!.at <= now()) {
      const e = events[evI++]!;
      if (e.kind !== 'online') due.push(e);
    }
    if (now() - lastSample > 2_500) {
      lastSample = now();
      await registerNew();
      await aunt.sample();
    }

    const ev = due.shift();
    if (ev) {
      if (ev.kind === 'cash') {
        await aunt.tap(page.getByTestId('new-cash-order'), 'cash', 'open cash sheet');
        const sheet = page.getByTestId('cash-sheet');
        await sheet.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => {});
        const item = soldOut || Math.random() < 0.5 ? 'croissant' : 'currypuff';
        await aunt.tap(
          sheet.locator(`[data-testid="cash-item"][data-item-id="${item}"]`),
          'cash',
          'item'
        );
        if (ev.unpaid) await aunt.tap(sheet.getByTestId('cash-received'), 'cash', 'unpaid');
        await aunt.tap(sheet.getByTestId('cash-create'), 'cash', 'create');
        await sheet.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {});
        await registerNew();
        continue;
      }
      if (ev.kind === 'cancel') {
        // a customer walks away: cancel the oldest order still in New
        const row = oldestRow(await readOrders(page), 'received');
        if (!row) {
          due.unshift(ev); // nothing waiting in New yet: try again shortly
          await page.waitForTimeout(500);
          continue;
        }
        const card = await aunt.show(row, useOpen);
        await aunt.tap(card.getByTestId('card-more'), 'cancel', 'More');
        await aunt.tap(
          card.getByRole('button', { name: 'Cancel order' }),
          'cancel',
          'Cancel order'
        );
        const dlg = page.locator('dialog[open]');
        await aunt.tap(dlg.getByRole('button', { name: 'Cancel order' }), 'cancel', 'confirm');
        await dlg.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {});
        cancelsDone++;
        continue;
      }
      if (ev.kind === 'undo') {
        // a slip: she starts the wrong order, sees it, and takes it back
        const row = oldestRow(await readOrders(page), 'received');
        if (!row) {
          due.unshift(ev);
          await page.waitForTimeout(500);
          continue;
        }
        const card = await aunt.show(row, useOpen);
        await aunt.tapAdvance(card, 'advance', 'slip advance');
        const back = await aunt.show({ ...row, status: 'preparing' }, useOpen);
        await back
          .getByTestId('card-undo')
          .waitFor({ state: 'visible', timeout: 5_000 })
          .catch(() => {});
        if (await back.getByTestId('card-undo').count()) {
          await aunt.tap(back.getByTestId('card-undo'), 'undo', 'undo');
          undosDone++;
        }
        continue;
      }
      if (ev.kind === 'soldout') {
        await aunt.tap(page.getByRole('link', { name: 'Menu' }), 'menu-visit', 'Menu');
        await aunt.tap(page.getByTestId('soldout-currypuff'), 'switch', 'sold out');
        await aunt.tap(page.getByRole('link', { name: 'Orders' }), 'menu-visit', 'Orders');
        soldOut = true;
        aunt.tab = 'new';
        continue;
      }
      if (ev.kind === 'pause') {
        await aunt.tap(page.getByRole('link', { name: 'Menu' }), 'menu-visit', 'Menu');
        await aunt.tap(page.getByTestId('pause-switch'), 'switch', 'pause');
        await aunt.tap(
          page.locator('dialog[open]').getByRole('button', { name: 'Pause online orders' }),
          'switch',
          'confirm pause'
        );
        await aunt.tap(page.getByRole('link', { name: 'Orders' }), 'menu-visit', 'Orders');
        paused = true;
        pauseCycles++;
        resumedAt = now() + 12_000;
        aunt.tab = 'new';
        continue;
      }
    }

    if (paused && now() >= resumedAt) {
      await aunt.tap(
        page.getByRole('button', { name: 'Turn on' }),
        'switch',
        'turn online back on'
      );
      paused = false;
      continue;
    }

    // normal work: Ready → collect, made → Ready, oldest New → start
    const rows = await readOrders(page);
    const startedAt = (id: string) => aunt.startedAt.get(id) ?? t0;
    const readyAt = (id: string) => aunt.readyAt.get(id) ?? t0;
    const ripe = rows
      .filter((r) => r.status === 'ready' && Date.now() - readyAt(r.id) >= COLLECT_MS)
      .sort(byPaid)[0];
    const made = rows
      .filter((r) => r.status === 'preparing' && Date.now() - startedAt(r.id) >= MAKE_MS)
      .sort(byPaid)[0];
    const next = oldestRow(rows, 'received');
    let did = false;
    if (ripe) {
      const card = await aunt.show(ripe, useOpen);
      // an unpaid cash order is paid at the window: she takes the money, then hands over
      const mark = card.getByRole('button', { name: /Mark paid/ });
      if (await mark.count()) {
        await aunt.tap(mark, 'markpaid', 'mark paid');
        await aunt.tap(
          card.page().getByRole('button', { name: /Yes, I have RM/ }),
          'markpaid',
          'confirm cash'
        );
      }
      if (await aunt.tapAdvance(card, 'advance', 'collect'))
        aunt.collectedAt.set(ripe.id, Date.now());
      did = true;
    } else if (made) {
      const card = await aunt.show(made, useOpen);
      if (await aunt.tapAdvance(card, 'advance', 'ready')) aunt.readyAt.set(made.id, Date.now());
      did = true;
    } else if (next) {
      const card = await aunt.show(next, useOpen);
      if (await aunt.tapAdvance(card, 'advance', 'start')) aunt.startedAt.set(next.id, Date.now());
      did = true;
    }
    if (!did) {
      await page.waitForTimeout(400);
      if (now() > D && evI >= events.length && !due.length) {
        const left = (await readOrders(page)).filter(
          (r) =>
            r.paid_at && !seedIds.has(r.id) && ['received', 'preparing', 'ready'].includes(r.status)
        );
        if (!left.length) break;
      }
    }
    if (did && now() > 0.45 * D && now() < 0.5 * D + 6_000 && SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, `rush-peak-${aunt.tab}.png`) });
    }
  }
  await feeder;
  await registerNew();
  const longTasks = await page.evaluate(() => (window as unknown as { __long: number[] }).__long);
  // chime log
  const osc = await page.evaluate(() => (window as unknown as { __osc: number[] }).__osc);
  const chimes: number[] = [];
  for (let i = 0; i + 1 < osc.length; i += 2) chimes.push(osc[i]!);
  let maxIn5 = 0;
  for (const c of chimes)
    maxIn5 = Math.max(maxIn5, chimes.filter((x) => x >= c && x < c + 5_000).length);

  // ---- results ----------------------------------------------------------------------
  const final = (await readOrders(page)).filter((r) => !seedIds.has(r.id));
  const mine = final.filter((r) => r.paid_at);
  const waits: number[] = [];
  for (const r of mine) {
    const ready = aunt.readyAt.get(r.id);
    if (!ready) continue;
    // arrival in page clock → real ms: scaled; ready tap was taken on the page clock too
    waits.push(Math.round(pageMs(ready) - Date.parse(r.paid_at!)));
  }
  waits.sort((a, b) => a - b);
  const pct = (p: number) => waits[Math.min(waits.length - 1, Math.floor(p * waits.length))] ?? 0;
  const orders = mine.length;
  const totalTaps = Object.values(taps).reduce((a, b) => a + b, 0);
  const orderTaps = taps.advance + taps.tab + taps.undo + taps.cancel + taps.cash + taps.markpaid;
  const done = mine.filter((r) => r.status === 'collected').length;
  const cancelled = mine.filter((r) => r.status === 'cancelled').length;

  const result = {
    orders,
    online: mine.filter((r) => r.payment_method !== 'cash').length,
    cash: mine.filter((r) => r.payment_method === 'cash').length,
    collected: done,
    cancelled,
    taps,
    total_taps: totalTaps,
    taps_per_order: two(totalTaps / Math.max(1, orders)),
    order_taps_per_order: two(orderTaps / Math.max(1, orders)),
    advance_taps_per_collected: two(taps.advance / Math.max(1, done)),
    tab_taps: taps.tab,
    // new → ready, in page-clock seconds (the page runs ×SCALE)
    new_to_ready_s: {
      n: waits.length,
      p50: Math.round(pct(0.5) / 1000),
      p90: Math.round(pct(0.9) / 1000),
      max: Math.round((waits.at(-1) ?? 0) / 1000)
    },
    scale: SCALE,
    max_new_wait_min: Math.round(maxNewWaitMin * 10) / 10,
    mis_tap: {
      targets_under_48: [...small.entries()]
        .map(([k, v]) => ({ target: k, samples: v.n }))
        .sort((a, b) => b.samples - a.samples),
      advance_button_px: advanceSizes.length
        ? {
            w: Math.min(...advanceSizes.map((a) => a.w)),
            h: Math.min(...advanceSizes.map((a) => a.h))
          }
        : null,
      min_gap_advance_to_other_button_px: Number.isFinite(minAdvanceGap)
        ? Math.round(minAdvanceGap)
        : null,
      target_moved_while_reading: movedTargets,
      cancel_depth_taps: 3
    },
    oldest_obvious: {
      in_tab_first_card_is_oldest: `${oldestFirstOk}/${oldestFirstTotal}`,
      oldest_on_other_tab_samples: otherTabOldest,
      of_which_tab_shows_a_signal: otherTabOldestSignalled
    },
    readability: {
      card_text_below_16px: [...textBelow16.entries()]
        .map(([k, v]) => ({ text: k, sample: v.sample, samples: v.n }))
        .sort((a, b) => b.samples - a.samples)
    },
    sound: {
      arrivals_online: events.filter((e) => e.kind === 'online').length,
      chimes: chimes.length,
      max_chimes_in_5s: maxIn5
    },
    events: { cancelsDone, undosDone, soldOut, pauseCycles, stillPaused: paused },
    taps_that_did_nothing: ineffective,
    tap_errors: tapErrors,
    action_ms_mean: Object.fromEntries(
      Object.entries(actionMs).map(([k, v]) => [
        k,
        Math.round(v.reduce((a, b) => a + b, 0) / v.length)
      ])
    ),
    settle_ms: {
      mean: Math.round(settleMs.reduce((a, b) => a + b, 0) / Math.max(1, settleMs.length)),
      p90: [...settleMs].sort((a, b) => a - b)[Math.floor(settleMs.length * 0.9)] ?? 0,
      max: Math.max(0, ...settleMs)
    },
    long_tasks: {
      count: longTasks.length,
      total_ms: Math.round(longTasks.reduce((a, b) => a + b, 0)),
      max_ms: Math.round(Math.max(0, ...longTasks))
    },
    duration_s: Math.round(now() / 1000),
    seconds_per_tap: two(now() / 1000 / Math.max(1, totalTaps)),
    samples: sampleCount,
    cards_read: cardsRead
  };
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'rush.json'), JSON.stringify(result, null, 2));
  writeFileSync(join(OUT, 'rush.md'), render(result));
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, 'rush-end.png') });
  }
  console.log(render(result));
  expect(orders).toBeGreaterThanOrEqual(38);
  await ctx.close();
});

// the result is a plain JSON blob built just above; this report script does not type it
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function render(r: Record<string, any>): string {
  const small = (r.mis_tap.targets_under_48 as { target: string; samples: number }[])
    .slice(0, 8)
    .map((s) => `${s.target} (${s.samples})`)
    .join(', ');
  const txt = (r.readability.card_text_below_16px as { text: string; sample: string }[])
    .slice(0, 8)
    .map((s) => `${s.text} “${s.sample}”`)
    .join('; ');
  return `# Rush simulation

- Orders: ${r.orders} (${r.online} online, ${r.cash} cash); collected ${r.collected}, cancelled ${r.cancelled}.
- Taps: ${r.total_taps} in total = **${r.taps_per_order} per order** (${JSON.stringify(r.taps)}).
  - Orders only (no Menu visits): ${r.order_taps_per_order} per order; advance taps per collected order ${r.advance_taps_per_collected}; tab switches ${r.tab_taps}.
- New → Ready (page clock, ×${r.scale}): median ${r.new_to_ready_s.p50} s, p90 ${r.new_to_ready_s.p90} s, max ${r.new_to_ready_s.max} s (n=${r.new_to_ready_s.n}). Longest a New order waited unstarted: ${r.max_new_wait_min} min.
- Mis-tap risk:
  - Targets under 48 px: ${small || 'none'}.
  - Advance button smallest size: ${r.mis_tap.advance_button_px ? `${r.mis_tap.advance_button_px.w}×${r.mis_tap.advance_button_px.h}` : 'n/a'} px; gap to the nearest other button on the card: ${r.mis_tap.min_gap_advance_to_other_button_px} px.
  - Advance button still moving 0.7 s after she looked: ${r.mis_tap.target_moved_while_reading} times; time to hold still: mean ${r.settle_ms.mean} ms, p90 ${r.settle_ms.p90} ms, max ${r.settle_ms.max} ms.
  - Cancel needs ${r.mis_tap.cancel_depth_taps} taps (More → Cancel order → confirm).
- Oldest order obvious: first card is the oldest in its tab in ${r.oldest_obvious.in_tab_first_card_is_oldest} samples; the oldest waiting order was on another tab in ${r.oldest_obvious.oldest_on_other_tab_samples} samples, and that tab showed a signal in ${r.oldest_obvious.of_which_tab_shows_a_signal}.
- Card text under 16 px: ${txt || 'none'}.
- Sound: ${r.sound.chimes} chimes for ${r.sound.arrivals_online} online arrivals; at most ${r.sound.max_chimes_in_5s} chimes inside any 5 s.
- Decide-to-tap per action (ms): ${JSON.stringify(r.action_ms_mean)}.
- Main-thread long tasks (≥50 ms): ${r.long_tasks.count}, ${r.long_tasks.total_ms} ms in total, longest ${r.long_tasks.max_ms} ms.
- Pace: ${r.seconds_per_tap} s per tap over ${r.duration_s} s.
- Events done: ${JSON.stringify(r.events)}; taps that failed to land: ${r.taps_that_did_nothing}.
`;
}
