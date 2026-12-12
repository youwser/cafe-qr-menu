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
