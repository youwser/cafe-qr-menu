/** Dec 23 quality pass, owner iPad (DEMO build): Back, early sign-in, toast Undo. */
import { card, expect, signIn, test } from './helpers.ts';

test('Back from the board never leaves the app', async ({ page }) => {
  await signIn(page);
  await page.getByTestId('tab-preparing').click();
  await page.getByTestId('tab-done').click();
  for (let i = 0; i < 3; i++) {
    await page.goBack();
    await expect(page).toHaveURL(/\/staff$/);
    await expect(page.getByTestId('conn-state')).toBeVisible();
  }
});

test('Back between staff pages still works, then stays in the app', async ({ page }) => {
  await signIn(page);
  await page.getByRole('link', { name: 'Sales' }).click();
  await expect(page).toHaveURL(/\/staff\/stats$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/staff$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/staff$/);
  await expect(page.getByTestId('conn-state')).toBeVisible();
});

test('Enter before the app is ready is kept, with a "Getting ready" cue', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  // hold the sign-in adapter's chunk (found by its build marker)
  await page.route('**/_app/immutable/**/*.js', async (route) => {
    const res = await route.fetch();
    if ((await res.text()).includes('kopi-demo-adapter-session')) await held;
    await route.fulfill({ response: res });
  });
  await page.goto('/staff/login', { waitUntil: 'commit' });
  await page.getByLabel('Email').fill('owner@demo.test');
  await page.getByLabel('Password', { exact: true }).fill('demo');
  const go = page.getByTestId('staff-login').locator('button[type="submit"]');
  await expect(go).toHaveText('Getting ready…');
  await expect(go).toHaveAttribute('aria-busy', 'true');
  await expect(go).toBeEnabled();
  await page.getByLabel('Password', { exact: true }).press('Enter');
  release();
  await expect(page).toHaveURL(/\/staff$/);
});

test('the Undo toast is still there 8 s later, after switching tabs and back', async ({ page }) => {
  await page.clock.install();
  await signIn(page);
  await card(page, 'A010').getByRole('button', { name: 'Start preparing' }).click();
  const toast = page.getByTestId('toast');
  await expect(toast).toContainText('#A010 moved to Preparing');
  await page.getByTestId('tab-done').click();
  await page.clock.fastForward(8_000);
  await page.getByTestId('tab-new').click();
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, 'A010')).toBeVisible();
  await expect(toast).toContainText('#A010 moved back to Received');
});
