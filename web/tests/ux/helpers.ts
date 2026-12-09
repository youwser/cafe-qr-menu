/**
 * Shared helpers for the UX suite: CDP throttling, Web Vitals, tap latency,
 * evidence (screenshots + metrics), contrast and touch-target audits.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Page, TestInfo } from '@playwright/test';

export const EVIDENCE_DIR = resolve(
  process.env.UX_EVIDENCE_DIR ??
    join(import.meta.dirname, '..', '..', 'test-results', 'ux-evidence')
);

// ---- throttling --------------------------------------------------------------------
/**
 * Chrome DevTools network presets (download/upload in bytes/s, latency in ms, as in
 * DevTools' NetworkManager) plus 4× CPU slowdown ≈ a mid-range Android phone.
 */
export const PROFILES = {
  'fast-4g': {
    latency: 165,
    download: (9_000_000 / 8) * 0.9,
    upload: (1_500_000 / 8) * 0.9,
    cpu: 4
  },
  'slow-4g': {
    latency: 562.5,
    download: (1_600_000 / 8) * 0.9,
    upload: (750_000 / 8) * 0.9,
    cpu: 4
  },
  'cpu-only': { latency: 0, download: -1, upload: -1, cpu: 4 }
} as const;
export type ProfileName = keyof typeof PROFILES;

export async function throttle(page: Page, name: ProfileName): Promise<void> {
  const p = PROFILES[name];
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: p.latency,
    downloadThroughput: p.download,
    uploadThroughput: p.upload
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: p.cpu });
}

// ---- web vitals ----------------------------------------------------------------------
/** Install before navigation: records LCP, CLS (sum of unexpected shifts) and event timings. */
export async function installVitals(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const ux = { lcp: 0, cls: 0, shifts: [] as string[], events: [] as [string, number][] };
    (window as unknown as { __ux: typeof ux }).__ux = ux;
    const obs = (type: string, cb: (e: PerformanceEntry) => void, extra = {}) => {
      try {
        new PerformanceObserver((l) => l.getEntries().forEach(cb)).observe({
          type,
          buffered: true,
          ...extra
        } as PerformanceObserverInit);
      } catch {
        /* unsupported */
      }
    };
    obs('largest-contentful-paint', (e) => (ux.lcp = e.startTime));
    obs('layout-shift', (e) => {
      const s = e as PerformanceEntry & {
        value: number;
        hadRecentInput: boolean;
        sources?: { node?: Node }[];
      };
      if (s.hadRecentInput) return;
      ux.cls += s.value;
      const n = s.sources?.[0]?.node as Element | undefined;
      ux.shifts.push(`${s.value.toFixed(4)} ${n?.nodeName ?? '?'}.${n?.className ?? ''}`);
    });
    obs('event', (e) => ux.events.push([e.name, e.duration]), { durationThreshold: 16 });
  });
}

export interface Vitals {
  lcp: number;
  cls: number;
  shifts: string[];
  events: [string, number][];
}
export const vitals = (page: Page): Promise<Vitals> =>
  page.evaluate(() => (window as unknown as { __ux: Vitals }).__ux);

/** Longest input→next-paint for click/pointer/key events since `since` index (≈ INP). */
export async function worstInteraction(page: Page, since = 0): Promise<number> {
  // Event timing entries are delivered after the next frame.
  await page.waitForTimeout(250);
  const v = await vitals(page);
  return Math.max(
    0,
    ...v.events
      .slice(since)
      .filter(([n]) => /pointer|click|key|touch/.test(n))
      .map(([, d]) => d)
  );
}

/**
 * Time (ms, page clock) from just before a click until `predicate` becomes true,
 * measured inside the page with requestAnimationFrame so test-runner latency is excluded.
 * `predicate` is a string expression evaluated in the page.
 */
export async function clickToFeedback(
  page: Page,
  selector: string,
  predicate: string
): Promise<number> {
  return page.evaluate(
    ({ selector, predicate }) =>
      new Promise<number>((done, fail) => {
        const el = document.querySelector<HTMLElement>(selector);
        if (!el) return fail(new Error(`no ${selector}`));
        const t0 = performance.now();
        el.click();
        const check = () => {
          if (new Function(`return (${predicate})`)()) done(performance.now() - t0);
          else if (performance.now() - t0 > 5000) fail(new Error(`timeout: ${predicate}`));
          else requestAnimationFrame(check);
        };
        check();
      }),
    { selector, predicate }
  );
}

/** Time (ms since navigation start) when `predicate` (page expression) first holds. */
export async function timeUntil(page: Page, predicate: string, timeout = 20_000): Promise<number> {
  const h = await page.waitForFunction(
    (p) => (new Function(`return (${p})`)() ? performance.now() : false),
    predicate,
    { polling: 'raf', timeout }
  );
  return (await h.jsonValue()) as number;
}

// ---- evidence ---------------------------------------------------------------------------
const slug = (s: string) =>
  s
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();

/** Record a metric for metrics.json (merged in globalTeardown). */
export function metric(info: TestInfo, key: string, value: unknown, pass?: boolean): void {
  const dir = join(EVIDENCE_DIR, 'metrics');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${slug(info.project.name)}--${slug(key)}.json`);
  writeFileSync(
    file,
    JSON.stringify({ project: info.project.name, test: info.title, key, value, pass }, null, 2)
  );
}

export async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
  mkdirSync(join(EVIDENCE_DIR, 'screenshots'), { recursive: true });
  await page.screenshot({
    path: join(EVIDENCE_DIR, 'screenshots', `${slug(info.project.name)}--${slug(name)}.png`)
  });
}

// ---- audits -----------------------------------------------------------------------------
export interface ContrastIssue {
  text: string;
  ratio: number;
  need: number;
  fg: string;
  bg: string;
}

/** WCAG AA text contrast for visible, enabled text inside `root` (opaque backgrounds only). */
export function contrastIssues(page: Page, root = 'body'): Promise<ContrastIssue[]> {
  return page.evaluate((root) => {
    const parse = (c: string) => {
      const m = c.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0];
      return { r: m[0]!, g: m[1]!, b: m[2]!, a: m[3] ?? 1 };
    };
    const lum = ({ r, g, b }: { r: number; g: number; b: number }) => {
      const f = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const bgOf = (el: Element | null): string => {
      for (let e = el; e; e = e.parentElement) {
        const c = getComputedStyle(e).backgroundColor;
        if (parse(c).a >= 0.99) return c;
      }
      return 'rgb(255,255,255)';
    };
    const out: {
      text: string;
      ratio: number;
      need: number;
      fg: string;
      bg: string;
    }[] = [];
    const walker = document.createTreeWalker(
      document.querySelector(root) ?? document.body,
      NodeFilter.SHOW_TEXT
    );
    const seen = new Set<Element>();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || seen.has(el) || !n.textContent?.trim()) continue;
      seen.add(el);
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (!r.width || !r.height || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
      if (el.closest(':disabled, [aria-disabled="true"], .sr-only')) continue;
      let opacity = 1;
      for (let e: Element | null = el; e; e = e.parentElement)
        opacity *= Number(getComputedStyle(e).opacity);
      const fg = parse(cs.color);
      const bgC = bgOf(el);
      const bg = parse(bgC);
      const a = fg.a * opacity;
      const mix = {
        r: fg.r * a + bg.r * (1 - a),
        g: fg.g * a + bg.g * (1 - a),
        b: fg.b * a + bg.b * (1 - a)
      };
      const [l1, l2] = [lum(mix), lum(bg)].sort((x, y) => y - x) as [number, number];
      const ratio = (l1 + 0.05) / (l2 + 0.05);
      const px = parseFloat(cs.fontSize);
      const large = px >= 24 || (px >= 18.66 && Number(cs.fontWeight) >= 700);
      const need = large ? 3 : 4.5;
      if (ratio < need)
        out.push({
          text: n.textContent.trim().slice(0, 40),
          ratio: Number(ratio.toFixed(2)),
          need,
          fg: cs.color,
          bg: bgC
        });
    }
    return out;
  }, root);
}

/** Interactive elements smaller than `min` px in either dimension. */
export function smallTargets(page: Page, min: number, root = 'body') {
  return page.evaluate(
    ({ min, root }) => {
      const els = document
        .querySelector(root)!
        .querySelectorAll<HTMLElement>(
          'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=switch]'
        );
      const out: { el: string; w: number; h: number }[] = [];
      for (const el of els) {
        // radios/checkboxes count via their (clickable) label
        const target =
          el instanceof HTMLInputElement && /radio|checkbox/.test(el.type)
            ? (el.closest('label') ?? el)
            : el;
        const r = target.getBoundingClientRect();
        const cs = getComputedStyle(target);
        if (!r.width || !r.height || cs.visibility === 'hidden') continue;
        if (el.closest('.sr-only')) continue;
        if (r.width < min || r.height < min)
          out.push({
            el: `${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute('aria-label') || (el as HTMLInputElement).placeholder || '').trim().slice(0, 30)}"`,
            w: Math.round(r.width),
            h: Math.round(r.height)
          });
      }
      return out;
    },
    { min, root }
  );
}

export const horizontalOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
