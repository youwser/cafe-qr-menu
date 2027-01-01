/**
 * Shared helpers for the owner (tests/owner) and accessibility (tests/a11y) suites.
 *
 * `test` adds an automatic guard: every page of the test's browser context reports
 * Content-Security-Policy violations, and the test fails if any happened. Both builds
 * are served with their real `_headers` (tests/owner/serve.mjs), so every flow below
 * also proves the app works under the production CSP.
 */
import { expect, test as base, type BrowserContext, type Page } from '@playwright/test';

export const DEMO_DB_KEY = 'kopi-demo-db-v1';
export const SHIFT_DISMISSED_KEY = 'kopi-staff-shift-dismissed-v1';
export const DEMO_URL = `http://localhost:${process.env.T2_DEMO_PORT ?? 4450}`;
export const PROD_URL = `http://localhost:${process.env.T2_PROD_PORT ?? 4451}`;

type Violation = { page: string; directive: string; blocked: string; sample: string };

/** Record CSP violations on every page of a context (call before opening pages). */
export async function guardCsp(context: BrowserContext, sink: Violation[]): Promise<void> {
  await context.exposeBinding('__t2csp', ({ page }, v: Omit<Violation, 'page'>) => {
    sink.push({ page: page?.url() ?? '?', ...v });
  });
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      (window as unknown as { __t2csp: (v: unknown) => void }).__t2csp({
        directive: e.effectiveDirective,
        blocked: e.blockedURI,
        sample: e.sample
      });
    });
  });
}

export const test = base.extend<{ cspViolations: Violation[] }>({
  cspViolations: [
    async ({ context }, use) => {
      const sink: Violation[] = [];
      await guardCsp(context, sink);
      await use(sink);
      expect(sink, 'Content-Security-Policy violations').toEqual([]);
    },
    { auto: true }
  ]
});
export { expect };

// ---- staff (demo build) -------------------------------------------------------------
export const card = (page: Page, no: string) => page.locator(`[data-order-no="${no}"]`);

/** Sign in on the demo build. `shift: 'skip'` dismisses the Start-shift prompt. */
export async function signIn(page: Page, opts: { shift?: 'skip' | 'keep'; path?: string } = {}) {
  await page.goto(opts.path ?? '/staff');
  await expect(page).toHaveURL(/\/staff\/login\?next=/);
  await page.getByLabel('Email').fill('owner@demo.test');
  await page.getByLabel('Password').fill('demo');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/staff\/login/);
  if ((opts.path ?? '/staff') !== '/staff') return;
  const prompt = page.getByRole('dialog', { name: 'Start your shift' });
  // "Not now" is remembered on this device for the business day (qc2 #12): a second
  // sign-in in the same browser the same day shows no prompt.
  const dismissedToday = await page.evaluate(
    (key) => localStorage.getItem(key) !== null,
    SHIFT_DISMISSED_KEY
  );
  if (dismissedToday) {
    await expect(page.getByTestId('conn-state')).toHaveAttribute('data-state', 'live');
    await expect(prompt).toBeHidden();
    await expect(page.getByTestId('start-shift')).toBeVisible();
    return;
  }
  await expect(prompt).toBeVisible();
  if ((opts.shift ?? 'skip') === 'skip') {
    await prompt.getByRole('button', { name: 'Not now' }).click();
    await expect(prompt).toBeHidden();
  }
  await expect(page.getByTestId('conn-state')).toHaveAttribute('data-state', 'live');
}

export interface DemoOrderRow {
  id: string;
  order_no: string | null;
  business_date: string | null;
  status: string;
  payment_method: 'tng' | 'duitnow' | 'cash';
  total_sen: number;
  pickup_name: string;
  paid_at: string | null;
  cash_pending: boolean;
  items: { name: string; qty: number; unit_price_sen: number; line_total_sen: number }[];
}
export interface DemoDbShape {
  seedDate: string;
  orders: DemoOrderRow[];
  counters: Record<string, number>;
  items: { id: string; sold_out: boolean }[];
  settings: { onlinePaused: boolean };
}

/** The shared demo "database" as the server would see it. */
export function readDb(page: Page): Promise<DemoDbShape> {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), DEMO_DB_KEY);
}

/**
 * Change the demo database from the page itself. Same-document writes fire no `storage`
 * event, so the app is NOT notified: this models a change the board missed (a dead
 * socket while the iPad slept). `fn` receives the parsed db.
 */
export async function editDbSilently(page: Page, fn: string): Promise<void> {
  await page.evaluate(
    ([key, body]) => {
      const db = JSON.parse(localStorage.getItem(key)!);
      new Function('db', body)(db);
      localStorage.setItem(key, JSON.stringify(db));
    },
    [DEMO_DB_KEY, fn] as const
  );
}

/** "RM 1,234.50" -> 123450 sen (integer parse, no float math). */
export function senOf(text: string): number {
  const m = /RM\s*([\d,]+)\.(\d{2})/.exec(text);
  if (!m) throw new Error(`no RM amount in "${text}"`);
  return Number(m[1]!.replace(/,/g, '')) * 100 + Number(m[2]);
}
