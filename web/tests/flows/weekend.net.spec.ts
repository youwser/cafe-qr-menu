/**
 * Weekend batch A on the PRODUCTION build with the fake backend (tests/ux/fixtures.ts):
 *   W3 skeleton menu while the first menu loads · W4 cached menu (stale-while-revalidate).
 */
import { expect, test, type Page } from '@playwright/test';
import { fakeBackend } from '../ux/fixtures.ts';
import { installVitals, vitals } from '../ux/helpers.ts';

const item = (page: Page, id: string) => page.locator(`li[data-item-id="${id}"]`);

test.describe('W3 skeleton menu', () => {
  test('grey placeholder rows while the first menu loads, then the menu in their place (CLS ≤ 0.1)', async ({
    page
  }) => {
    const b = await fakeBackend(page, { latencyMs: 1500 });
    await installVitals(page);
    await page.goto('/');
    const sk = page.getByTestId('menu-skeleton');
    await expect(sk).toBeVisible();
    await expect(sk).toHaveAttribute('role', 'status');
    await expect(sk).toHaveAttribute('aria-busy', 'true');
    await expect(sk.locator('.sr-only')).toHaveText('Loading…');
    await expect(sk.locator('li')).toHaveCount(6);
    // the old "Loading…" line is gone: only the screen-reader text says it
    await expect(page.locator('main p', { hasText: 'Loading…' })).toHaveCount(0);
    b.latencyMs = 0;
    await expect(item(page, 'latte')).toBeVisible({ timeout: 15_000 });
    await expect(sk).toHaveCount(0);
    await page.waitForTimeout(500);
    const v = await vitals(page);
    expect(v.cls, v.shifts.join('\n')).toBeLessThanOrEqual(0.1);
  });
});

test.describe('W4 cached menu (stale-while-revalidate)', () => {
  const KEY = 'kopi-menu-cache-v1';

  async function firstVisit(page: Page) {
    const b = await fakeBackend(page);
    await page.goto('/');
    await expect(item(page, 'latte')).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => page.evaluate((k) => localStorage.getItem(k) !== null, KEY)).toBe(true);
    return b;
  }

  test('first visit: nothing cached, nothing stale (skeleton until the menu loads)', async ({
    page
  }) => {
    const b = await fakeBackend(page, { latencyMs: 1200 });
    await page.goto('/');
    expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBeNull();
    await expect(page.getByTestId('menu-skeleton')).toBeVisible();
    await expect(item(page, 'latte')).toHaveCount(0);
    b.latencyMs = 0;
    await expect(item(page, 'latte')).toBeVisible({ timeout: 15_000 });
  });

  test('a return visit shows the cached menu at once, then the refresh updates sold-out and paused', async ({
    page
  }) => {
    const b = await firstVisit(page);
    b.latencyMs = 2500;
    b.soldOut = ['latte'];
    b.paused = true;
    const t0 = Date.now();
    await page.reload();
    await expect(item(page, 'latte')).toBeVisible();
    expect(Date.now() - t0).toBeLessThan(2500); // before any API answer
    await expect(page.getByTestId('menu-skeleton')).toHaveCount(0);
    await expect(item(page, 'latte')).not.toHaveClass(/is-out/);
    // the refresh lands: sold out and paused, in that same refresh
    await expect(item(page, 'latte')).toHaveClass(/is-out/, { timeout: 15_000 });
    await expect(page.getByTestId('paused-banner')).toBeVisible();
    await expect(page.getByTestId('popular').locator('[data-popular-id="latte"]')).toHaveCount(0);
  });

  test('never pays from the cached menu: an item sold out meanwhile stops Pay, no order sent', async ({
    page
  }) => {
    const b = await firstVisit(page);
    await item(page, 'croissant').getByTestId('quick-add').click();
    await page.getByTestId('cart-bar').click();
    await page.getByTestId('pickup-name').fill('Aisyah');
    await page.goto('/');
    await expect(item(page, 'latte')).toBeVisible();
    // the owner marks the croissant sold out; the next menu answer is slow
    b.soldOut = ['croissant'];
    b.latencyMs = 2000;
    const sent: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/functions/v1/create-order')) sent.push(r.method());
    });
    await page.reload();
    await expect(page.getByTestId('cart-bar')).toBeVisible(); // cached menu, cart priced
    await page.getByTestId('cart-bar').click();
    await expect(page.getByTestId('pay')).toBeEnabled(); // still the cached menu
    await page.getByTestId('pay').click();
    await expect(page.getByTestId('line-issue')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('pay')).toBeDisabled();
    await page.waitForTimeout(3000); // longer than one API round trip here
    expect(sent.filter((m) => m === 'POST')).toEqual([]);
    expect(b.createOrderBodies).toHaveLength(0);
  });

  test('a copy older than a day, or a broken one, is not shown', async ({ page }) => {
    const b = await firstVisit(page);
    await page.evaluate((k) => {
      const c = JSON.parse(localStorage.getItem(k)!);
      c.at -= 25 * 60 * 60_000;
      localStorage.setItem(k, JSON.stringify(c));
    }, KEY);
    b.latencyMs = 1200;
    await page.reload();
    await expect(page.getByTestId('menu-skeleton')).toBeVisible();
    b.latencyMs = 0;
    await expect(item(page, 'latte')).toBeVisible({ timeout: 15_000 });
    await page.evaluate((k) => localStorage.setItem(k, '{broken'), KEY);
    b.latencyMs = 1200;
    await page.reload();
    await expect(page.getByTestId('menu-skeleton')).toBeVisible();
    b.latencyMs = 0;
    await expect(item(page, 'latte')).toBeVisible({ timeout: 15_000 });
  });
});
