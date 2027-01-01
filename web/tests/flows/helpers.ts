/**
 * Shared steps for the customer flow tests on the DEMO build. The demo "server" lives in
 * the page's localStorage (web/src/lib/demo/db.ts); editDb() plays the owner/server
 * changing data (sold out, paused, cancel) exactly as the demo staff board would.
 * Seed: A001..A012 today, Almond Croissant sold out, so a first new order is #A013.
 */
import { expect, type Page } from '@playwright/test';

export const DB_KEY = 'kopi-demo-db-v1';

export interface DemoDbShape {
  items: { id: string; category_id: string; sold_out: boolean; active: boolean }[];
  settings: { onlinePaused: boolean };
  orders: {
    status: string;
    pickup_name: string;
    note: string | null;
    order_no: string | null;
    public_token: string;
    total_sen: number;
    items: { item_id: string; qty: number; note: string | null; line_total_sen: number }[];
  }[];
  counters: Record<string, number>;
  rate: number[];
}

/** Run `body` (JS, gets `db`) against the shared demo db and save it. */
export async function editDb(page: Page, body: string): Promise<void> {
  await page.evaluate(
    ([key, src]) => {
      const db = JSON.parse(localStorage.getItem(key)!);
      new Function('db', src)(db);
      localStorage.setItem(key, JSON.stringify(db));
    },
    [DB_KEY, body] as const
  );
}

export function readDb(page: Page): Promise<DemoDbShape> {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), DB_KEY);
}

/** The page came back into view (phone out of the pocket): menu/cart refresh. */
export async function resume(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
}

export const item = (page: Page, id: string) => page.locator(`li[data-item-id="${id}"]`);

export async function openMenu(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('demo-tag')).toBeVisible();
  await expect(item(page, 'latte')).toBeVisible();
}

/** "+" on an item that needs no choices. */
export async function quickAdd(page: Page, id: string, name: string): Promise<void> {
  await item(page, id).getByTestId('quick-add').click();
  await expect(page.getByTestId('toast')).toContainText(`Added ${name}`);
}

/** Open an item's options page and add it with whatever `choose` picks. */
export async function addWithOptions(
  page: Page,
  id: string,
  choose: (sheet: ReturnType<Page['getByTestId']>) => Promise<void> = async () => {}
): Promise<void> {
  await item(page, id).locator('.item__main').click();
  const sheet = page.getByTestId('item-sheet');
  await expect(sheet).toBeVisible();
  await choose(sheet);
  await sheet.getByTestId('item-add').click();
  await expect(sheet).toBeHidden();
}

export async function toCart(page: Page): Promise<void> {
  await page.getByTestId('cart-bar').click();
  await expect(page).toHaveURL(/\/cart$/);
  await expect(page.getByTestId('cart-line').first()).toBeVisible();
}

export async function fillName(page: Page, name: string): Promise<void> {
  await page.getByTestId('pickup-name').fill(name);
}

/** From the cart: Pay → mock Touch 'n Go → paid. Returns the order number shown. */
export async function payTng(page: Page): Promise<string> {
  await expect(page.getByTestId('pay')).toBeEnabled();
  await page.getByTestId('pay').click();
  await expect(page).toHaveURL(/\/pay\/mock\/mock_[0-9a-f]{32}/);
  await page.getByTestId('mock-pay').click();
  await expect(page).toHaveURL(/\/order\/[0-9a-f]{48}$/);
  await expect(page.getByTestId('order-no')).toHaveText(/^A\d{3,}$/);
  return (await page.getByTestId('order-no').textContent())!.trim();
}

export const tokenOf = (page: Page) => /\/order\/([0-9a-f]{48})/.exec(page.url())![1]!;

/** "Barista: next step" on the demo status page. */
export async function baristaNext(page: Page, expected: RegExp | string): Promise<void> {
  await page.getByTestId('demo-advance').click();
  await expect(page.getByTestId('status-line')).toContainText(expected);
}

/**
 * Nothing on the page scrolls sideways. Measured against the configured viewport: under
 * mobile emulation Chromium widens the layout viewport (innerWidth) to fit content that
 * overflows, so `scrollWidth - innerWidth` alone would hide the overflow.
 */
export async function noSideways(page: Page): Promise<void> {
  const width = page.viewportSize()!.width;
  const widest = await page.evaluate(() =>
    Math.max(document.documentElement.scrollWidth, window.innerWidth)
  );
  expect(widest - width, 'horizontal overflow (px)').toBeLessThanOrEqual(0);
}

/**
 * A one-finger touch drag through the Chrome DevTools Protocol (real touch input: the
 * browser scrolls and fires touch events as for a finger). `ms` is the whole drag time.
 */
export async function touchDrag(
  page: Page,
  from: { x: number; y: number },
  delta: { dx?: number; dy: number },
  ms = 300,
  steps = 10
): Promise<void> {
  const c = await page.context().newCDPSession(page);
  const at = (i: number) => ({
    x: from.x + ((delta.dx ?? 0) * i) / steps,
    y: from.y + (delta.dy * i) / steps
  });
  await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at(0)] });
  for (let i = 1; i <= steps; i++) {
    await page.waitForTimeout(ms / steps);
    await c.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [at(i)] });
  }
  await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await c.detach();
}
