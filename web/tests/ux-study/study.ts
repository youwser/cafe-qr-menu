/**
 * UX study instrumentation: a "Subject" drives one persona like a person would (finds a
 * control by scrolling to it, a short reaction time before each tap) and records:
 *   taps, time, distance scrolled (page + panels), dead taps (nothing changed: no DOM
 *   change, no URL change, no form-state change), back-navigations (Back controls and
 *   browser Back used by the persona) and time to first meaningful tap on each screen.
 * Numbers are a model of a person, the same model before and after a change.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { throttle } from '../ux/helpers.ts';

export const OUT =
  process.env.STUDY_OUT ?? join(import.meta.dirname, '../../test-results/ux-study');
const SHOTS = process.env.STUDY_SHOTS;

/** Reaction time before every tap, scroll speed of a thumb flick. */
const REACT_MS = 350;
const SCROLL_STEP = 220;
const SCROLL_EVERY_MS = 90;
/** Wait after a tap before deciding whether it changed anything. */
const SETTLE_MS = 450;

export const DEVICES = {
  'iphone-se': { width: 375, height: 667, dpr: 2, ua: 'iphone' },
  'iphone-13': { width: 390, height: 844, dpr: 3, ua: 'iphone' },
  'android-360': { width: 360, height: 800, dpr: 3, ua: 'android' }
} as const;
export type DeviceName = keyof typeof DEVICES;

const UA = {
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  android:
    'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36'
};

/** Context options: text 2 = Safari-style 200 % page zoom (half the CSS px, twice the DPR). */
export function contextFor(device: DeviceName, text: 1 | 2) {
  const d = DEVICES[device];
  return {
    viewport: { width: Math.round(d.width / text), height: Math.round(d.height / text) },
    deviceScaleFactor: d.dpr * text,
    isMobile: true,
    hasTouch: true,
    userAgent: UA[d.ua]
  };
}

/** In-page counters: mutations, scroll distance, history pops. */
function instrument() {
  const s = { mut: 0, scroll: 0, pops: 0 };
  (window as unknown as { __study: typeof s }).__study = s;
  const last = new WeakMap<Element, [number, number]>();
  document.addEventListener(
    'scroll',
    (e) => {
      const el = (e.target === document ? document.scrollingElement : e.target) as Element | null;
      if (!el) return;
      const [x0, y0] = last.get(el) ?? [0, 0];
      s.scroll += Math.abs(el.scrollLeft - x0) + Math.abs(el.scrollTop - y0);
      last.set(el, [el.scrollLeft, el.scrollTop]);
    },
    { capture: true, passive: true }
  );
  window.addEventListener('popstate', () => s.pops++);
  new MutationObserver((l) => (s.mut += l.length)).observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true
  });
}

type Counters = { mut: number; scroll: number; pops: number };

export interface TapRecord {
  label: string;
  screen: string;
  at_ms: number;
  dead: boolean;
  /** Time spent finding the control (scrolling it into view), ms. */
  find_ms: number;
  /** Time inside the tap itself (waiting for the control to be stable and hittable), ms. */
  tap_ms: number;
  /** Distance scrolled while finding it, px. */
  scroll_px: number;
}

export interface JourneyResult {
  id: string;
  device: DeviceName;
  text: 1 | 2;
  persona: string;
  ok: boolean;
  error: string | null;
  taps: number;
  time_ms: number;
  scroll_px: number;
  dead_taps: number;
  back_navs: number;
  /** First visit of each screen: ms from arriving to the first tap that did something. */
  first_tap_ms: Record<string, number>;
  log: TapRecord[];
}

export class Subject {
  page!: Page;
  private t0 = 0;
  private taps: TapRecord[] = [];
  private backs = 0;
  private carried = { scroll: 0, pops: 0 };
  private screen = '';
  private arrived = 0;
  private firstTap: Record<string, number> = {};
  private shotN = 0;

  constructor(
    readonly ctx: BrowserContext,
    readonly id: string,
    private shots: boolean
  ) {}

  async open(path = '/'): Promise<void> {
    if (this.page) await this.carry();
    else {
      this.page = await this.ctx.newPage();
      await this.page.addInitScript(instrument);
      await throttle(this.page, 'slow-4g');
    }
    await this.page.goto(path, { waitUntil: 'commit' });
    this.arrive(await this.screenName());
  }

  /** Put a localStorage value in place before the first page script runs (once per key). */
  async seedStorage(key: string, value: unknown): Promise<void> {
    await this.ctx.addInitScript(
      ([k, v]) => {
        try {
          if (!sessionStorage.getItem('seeded:' + String(k))) {
            localStorage.setItem(String(k), String(v));
            sessionStorage.setItem('seeded:' + String(k), '1');
          }
        } catch {
          /* storage blocked */
        }
      },
      [key, JSON.stringify(value)]
    );
  }

  /** Start the clock (after any unmeasured setup). */
  start(): void {
    this.t0 = Date.now();
    this.taps = [];
    this.backs = 0;
    this.firstTap = {};
    this.arrived = this.t0;
  }

  elapsed(): number {
    return Date.now() - this.t0;
  }

  private async counters(): Promise<Counters> {
    return this.page
      .evaluate(() => (window as unknown as { __study?: Counters }).__study ?? null)
      .then((c) => c ?? { mut: 0, scroll: 0, pops: 0 })
      .catch(() => ({ mut: 0, scroll: 0, pops: 0 }));
  }

  private async carry(): Promise<void> {
    const c = await this.counters();
    this.carried.scroll += c.scroll;
    this.carried.pops += c.pops;
  }

  async screenName(): Promise<string> {
    const p = new URL(this.page.url()).pathname;
    const base = p.startsWith('/cart')
      ? 'cart'
      : p.startsWith('/pay/')
        ? 'gateway'
        : p.startsWith('/order/')
          ? 'status'
          : p === '/'
            ? 'menu'
            : p;
    const sheet = await this.page
      .locator('dialog[open]')
      .count()
      .catch(() => 0);
    return sheet ? `${base}+sheet` : base;
  }

  private arrive(screen: string) {
    if (screen === this.screen) return;
    this.screen = screen;
    this.arrived = Date.now();
    void this.shot(screen);
  }

  private async shot(screen: string) {
    if (!this.shots || !SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    const n = String(++this.shotN).padStart(2, '0');
    // fire-and-forget: the page may close (journey over) before the shot is taken
    try {
      await this.page.waitForTimeout(400);
      await this.page.screenshot({
        path: join(SHOTS, `${this.id}-${n}-${screen.replace('+', '-')}.png`)
      });
    } catch {
      /* no screenshot for this screen */
    }
  }

  /** Scroll like a thumb until `loc` is comfortably on screen (clear of pinned bars). */
  private async bringIntoView(loc: Locator): Promise<void> {
    await loc.waitFor({ state: 'visible', timeout: 30_000 });
    for (let i = 0; i < 200; i++) {
      const left = await loc.evaluate((el, step) => {
        const r = el.getBoundingClientRect();
        // nearest scrollable ancestor (an open sheet scrolls itself), else the page
        let box: Element | null = el.parentElement;
        while (box && box !== document.body) {
          const cs = getComputedStyle(box);
          if (/(auto|scroll)/.test(cs.overflowY) && box.scrollHeight > box.clientHeight + 1) break;
          box = box.parentElement;
        }
        const scroller = box && box !== document.body ? box : null;
        const view = scroller
          ? scroller.getBoundingClientRect()
          : { top: 0, bottom: window.innerHeight };
        // pinned bars at the bottom (cart bar, sheet footer) and the sticky tabs on top
        // (a control that lives inside a pinned bar is already in reach: it is not hidden by it)
        const pinned = [
          ...document.querySelectorAll('[data-testid="bottom-bar"], [data-testid="sheet-pinned"]')
        ]
          .filter((b) => !b.contains(el))
          .map((b) => b.getBoundingClientRect())
          .filter((b) => b.height > 0 && b.top > view.top && b.top < view.bottom)
          .reduce((m, b) => Math.min(m, b.top), view.bottom);
        const topLimit = view.top + (scroller ? 8 : 64);
        const bottomLimit = Math.min(view.bottom, pinned) - 8;
        let d = 0;
        if (r.bottom > bottomLimit) d = Math.min(step, r.bottom - bottomLimit);
        else if (r.top < topLimit) d = -Math.min(step, topLimit - r.top);
        if (d === 0) return 0;
        const before = scroller ? scroller.scrollTop : window.scrollY;
        if (scroller) scroller.scrollBy({ top: d, behavior: 'instant' });
        else window.scrollBy({ top: d, behavior: 'instant' });
        const after = scroller ? scroller.scrollTop : window.scrollY;
        return after === before ? 0 : d; // cannot scroll further
      }, SCROLL_STEP);
      if (left === 0) return;
      await this.page.waitForTimeout(SCROLL_EVERY_MS);
    }
  }

  private async formState(): Promise<string> {
    return this.page
      .evaluate(() =>
        [...document.querySelectorAll('input, textarea, select')]
          .map((e) => {
            const i = e as HTMLInputElement;
            return `${i.name}:${i.type === 'radio' || i.type === 'checkbox' ? i.checked : i.value}`;
          })
          .join('|')
      )
      .catch(() => '');
  }

  /** One tap, as a person: find it, react, tap, see whether anything happened. */
  async tap(loc: Locator, label: string, opts: { back?: boolean } = {}): Promise<void> {
    const target = loc.first();
    const tFind = Date.now();
    const sc0 = (await this.counters()).scroll;
    await this.bringIntoView(target);
    const findMs = Date.now() - tFind;
    const scrolled = Math.round((await this.counters()).scroll - sc0);
    await this.page.waitForTimeout(REACT_MS);
    const url0 = this.page.url();
    const c0 = await this.counters();
    const f0 = await this.formState();
    const screen = this.screen;
    const at = Date.now();
    await target.tap({ timeout: 15_000 });
    const tapMs = Date.now() - at;
    await this.page.waitForTimeout(SETTLE_MS);
    const url1 = this.page.url();
    const c1 = url1 === url0 ? await this.counters() : null;
    const f1 = url1 === url0 ? await this.formState() : '';
    const dead = url1 === url0 && c1 !== null && c1.mut === c0.mut && f1 === f0;
    if (opts.back) this.backs++;
    this.taps.push({
      label,
      screen,
      at_ms: at - this.t0,
      dead,
      find_ms: findMs,
      tap_ms: tapMs,
      scroll_px: scrolled
    });
    if (!dead && !(screen in this.firstTap)) this.firstTap[screen] = at - this.arrived;
    this.arrive(await this.screenName());
  }

  /** Typing is not a tap; a person types at about 5 characters a second. */
  async type(loc: Locator, text: string): Promise<void> {
    await loc.pressSequentially(text, { delay: 200 });
  }

  /** Wait until the app reaches a state (counts as part of the journey time). */
  async until(loc: Locator, timeout = 30_000): Promise<void> {
    await loc.first().waitFor({ state: 'visible', timeout });
    this.arrive(await this.screenName());
  }

  async result(
    meta: Pick<JourneyResult, 'device' | 'text' | 'persona'>,
    error: string | null
  ): Promise<JourneyResult> {
    const c = await this.counters();
    const r: JourneyResult = {
      id: this.id,
      ...meta,
      ok: error === null,
      error,
      taps: this.taps.length,
      time_ms: this.elapsed(),
      scroll_px: Math.round(this.carried.scroll + c.scroll),
      dead_taps: this.taps.filter((t) => t.dead).length,
      // history pops are not counted: closing a sheet pops its own entry
      back_navs: this.backs,
      first_tap_ms: this.firstTap,
      log: this.taps
    };
    mkdirSync(join(OUT, 'journeys'), { recursive: true });
    writeFileSync(join(OUT, 'journeys', `${this.id}.json`), JSON.stringify(r, null, 2));
    return r;
  }
}
