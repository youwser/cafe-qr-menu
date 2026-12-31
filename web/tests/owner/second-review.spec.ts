/** Fixes from the second outside review (31 Dec 2026). */
import { card, editDbSilently, expect, readDb, signIn, test } from './helpers.ts';

test('shop details: a refused Save says why, inside the form', async ({ page }) => {
  await signIn(page, { path: '/staff/menu' });
  await page.getByRole('button', { name: 'Shop details' }).click();
  const form = page.getByTestId('edit-dialog');
  await form.getByLabel('Business phone').fill('abc');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByTestId('form-error')).toContainText('Check the phone number');
  await form.getByLabel('Business phone').fill('+60 12-345 6789');
  await form.getByLabel(/Map link/).fill('maps.google.com');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByTestId('form-error')).toContainText('https://');
  // the next form starts clean
  await form.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Shop details' }).click();
  await expect(page.getByTestId('form-error')).toHaveCount(0);
});

test('offline: Save says so inside the form', async ({ page, context }) => {
  await signIn(page, { path: '/staff/menu' });
  await page.getByRole('button', { name: 'Shop details' }).click();
  await context.setOffline(true);
  await page.getByTestId('edit-dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('form-error')).toBeVisible();
  await context.setOffline(false);
});

test('two items cannot share a name', async ({ page }) => {
  await signIn(page, { path: '/staff/menu' });
  await page.getByTestId('add-item').click();
  const form = page.getByTestId('edit-dialog');
  await form.getByLabel('Name').fill(' latte ');
  await form.getByLabel(/Price/).fill('12');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByTestId('form-error')).toContainText('already has this name');
});

test('opening hours that keep everyone out are said next to the switch', async ({ page }) => {
  await signIn(page, { path: '/staff/menu' });
  await expect(page.getByTestId('shut-by-hours')).toHaveCount(0);
  await page.getByRole('button', { name: 'Online order hours' }).click();
  const form = page.getByTestId('edit-dialog');
  await form.getByLabel(/No set hours/).uncheck();
  for (let d = 1; d <= 7; d++) {
    await form.getByTestId(`hours-day-${d}`).getByRole('checkbox').uncheck();
  }
  await expect(form).toContainText('customers can never order online');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();
  await expect(page.getByTestId('shut-by-hours')).toContainText('Every day is set to closed');
});

test('a long cash note says when it is full, never cuts silently', async ({ page }) => {
  await signIn(page);
  await page.getByTestId('new-cash-order').click();
  const note = page.getByTestId('cash-note');
  await expect(page.getByTestId('note-count')).toHaveCount(0);
  await note.fill('x'.repeat(50));
  await expect(page.getByTestId('note-count')).toHaveText('50/80');
  await note.fill('No peanuts please. '.repeat(6));
  await expect(page.getByTestId('note-count')).toContainText('80/80 · That is the longest');
  expect((await note.inputValue()).length).toBe(80);
});

test('handing over an unpaid order asks first', async ({ page }) => {
  await signIn(page);
  await editDbSilently(
    page,
    `const o = db.orders.find((x) => x.order_no === 'A012');
     Object.assign(o, { status: 'ready', payment_method: 'cash', cash_pending: true });`
  );
  await page.reload();
  const c = card(page, 'A012');
  await page.getByRole('tab', { name: /Ready/ }).click();
  await c.getByTestId('advance').click();
  const ask = page.getByRole('dialog', { name: '#A012 is not paid yet' });
  await expect(ask).toBeVisible();
  await page.waitForTimeout(700); // past the double-tap guard
  await ask.getByRole('button', { name: 'Go back' }).click();
  await expect(ask).toBeHidden();
  const status = async () => (await readDb(page)).orders.find((o) => o.order_no === 'A012')!.status;
  expect(await status()).toBe('ready');
  await page.waitForTimeout(700);
  await c.getByTestId('advance').click();
  await page.waitForTimeout(700);
  await ask.getByRole('button', { name: 'Hand over without payment' }).click();
  await expect.poll(status).toBe('collected');
});
