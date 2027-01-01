/**
 * RT-04 + webhook-miss fallback, phone side (PRODUCTION build, fake backend).
 *   R1 the gateway's return link /r/<ref> on the phone that ordered -> the full order page
 *   R2 the same link in another browser -> status, number, total only (no name, no items)
 *   R3 an unknown / malformed ref -> a generic "not valid" page
 *   R4 an unpaid order older than ~20 s: the status page asks check-payment (token only)
 *      and shows the order paid as soon as the server recovers it
 */
import { expect, test, type Page } from '@playwright/test';
import { RETURN_REF, TOKEN, fakeBackend } from '../ux/fixtures.ts';

const ORDERS_KEY = 'kopi-orders-v1';

async function seedRecent(page: Page, ageMs: number, returnRef?: string) {
  await page.addInitScript(
    ([key, token, ref, age]) => {
      const now = Date.now();
      localStorage.setItem(
        key as string,
        JSON.stringify([
          {
            token,
            createdAt: now - (age as number),
            expiresAt: new Date(now - (age as number) + 15 * 60_000).toISOString(),
            redirectUrl: '/pay/mock/x',
            method: 'tng',
            totalSen: 2100,
            signature: 's',
            orderNo: null,
            status: 'awaiting_payment',
            ...(ref ? { returnRef: ref } : {})
          }
        ])
      );
    },
    [ORDERS_KEY, TOKEN, returnRef ?? null, ageMs] as const
  );
}

test('R1 return link on the phone that ordered opens the full order page', async ({ page }) => {
  const b = await fakeBackend(page, { status: 'received', orderNo: 'A007' });
  await seedRecent(page, 5_000, RETURN_REF);
  await page.goto(`/r/${RETURN_REF}`);
  await expect(page).toHaveURL(new RegExp(`/order/${TOKEN}$`));
  await expect(page.getByTestId('order-no')).toHaveText('A007');
  // the order page knows the name; it came from get_order_status with the token
  await expect(page.getByTestId('order-status')).toContainText('Aisyah');
  expect(b.calls.some((c) => c.includes('get_order_status_by_return_ref'))).toBe(false);
});

test('R2 return link in another browser: status, number and total only', async ({ page }) => {
  const b = await fakeBackend(page, { status: 'received', orderNo: 'A007' });
  await page.goto(`/r/${RETURN_REF}`);
  const view = page.getByTestId('return-status');
  await expect(view).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/r/${RETURN_REF}$`));
  await expect(view.getByTestId('order-no')).toHaveText('A007');
  await expect(view.getByTestId('order-total')).toHaveText('RM 21.00');
  await expect(view.getByTestId('return-limited')).toBeVisible();
  await expect(view).not.toContainText('Aisyah');
  await expect(view).not.toContainText('Latte');
  // the token is never requested or sent from this page
  expect(
    b.calls.some((c) => c.includes('get_order_status?') || c.endsWith('get_order_status'))
  ).toBe(false);
  expect(b.calls.join('\n')).not.toContain(TOKEN);
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');
});

test('R3 an unknown or malformed return ref gets a generic page', async ({ page }) => {
  await fakeBackend(page);
  await page.goto(`/r/${'0'.repeat(32)}`);
  await expect(page.getByTestId('return-not-found')).toBeVisible();
  await page.goto(`/r/${TOKEN}`);
  await expect(page.getByTestId('return-not-found')).toBeVisible();
});

test('R4 a late webhook: the status page asks check-payment and shows the order paid', async ({
  page
}) => {
  const b = await fakeBackend(page, { status: 'awaiting_payment', orderNo: 'A009' });
  b.checkState = 'paid';
  await seedRecent(page, 60_000, RETURN_REF);
  await page.goto(`/order/${TOKEN}`);
  await expect(page.getByTestId('order-no')).toHaveText('A009', { timeout: 15_000 });
  expect(b.checkBodies).toEqual([{ token: TOKEN }]);
});

test('R4b a fresh unpaid order is not checked before ~20 s', async ({ page }) => {
  const b = await fakeBackend(page, { status: 'awaiting_payment' });
  await seedRecent(page, 1_000, RETURN_REF);
  await page.goto(`/order/${TOKEN}`);
  await expect(page.getByTestId('order-status')).toHaveAttribute('data-status', 'awaiting_payment');
  await page.waitForTimeout(6_000); // at least one more 5 s poll
  expect(b.checkBodies).toEqual([]);
});
