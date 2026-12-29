/** No order keyed in twice after a refresh; two identical orders are pointed out. */
import { card, editDbSilently, expect, readDb, signIn, test } from './helpers.ts';

test('a refresh in the middle of a cash order keeps the ticket', async ({ page }) => {
  await signIn(page);
  await page.getByTestId('new-cash-order').click();
  const sheet = page.getByTestId('cash-sheet');
  await sheet.locator('[data-item-id="croissant"]').click();
  await sheet.locator('[data-item-id="croissant"]').click();
  await page.reload();
  await page.getByTestId('new-cash-order').click();
  await expect(page.getByTestId('cash-create')).toBeEnabled();
  await expect(sheet).toContainText('2 items');
  const before = (await readDb(page)).orders.length;
  await page.getByTestId('cash-create').click();
  await expect(sheet).toBeHidden();
  const after = (await readDb(page)).orders;
  expect(after).toHaveLength(before + 1);
  // placed: the next ticket starts empty, also after a refresh
  await page.reload();
  await page.getByTestId('new-cash-order').click();
  await expect(page.getByTestId('cash-create')).toBeDisabled();
});

test('refreshed after the order was made but before the iPad heard: still one order', async ({
  page
}) => {
  await signIn(page);
  await page.getByTestId('new-cash-order').click();
  const sheet = page.getByTestId('cash-sheet');
  await sheet.locator('[data-item-id="croissant"]').click();
  const before = (await readDb(page)).orders.length;
  // the saved ticket as it was while the order was being sent
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      set.call(this, k, v);
      if (k === 'kopi-staff-ticket-v1' && v.includes('"id"')) set.call(this, 'sent', v);
    };
  });
  await page.getByTestId('cash-create').click();
  await expect(sheet).toBeHidden();
  await page.evaluate(() =>
    sessionStorage.setItem('kopi-staff-ticket-v1', sessionStorage.getItem('sent')!)
  );
  await page.reload();
  await page.getByTestId('new-cash-order').click();
  await page.getByTestId('cash-create').click();
  await expect(sheet).toBeHidden();
  expect((await readDb(page)).orders).toHaveLength(before + 1);
});

test('same name and items within half an hour: the later card says ask first', async ({ page }) => {
  await signIn(page);
  await expect(page.getByTestId('card-twin')).toHaveCount(0);
  await editDbSilently(
    page,
    `const o = db.orders.find((x) => x.order_no === 'A012');
     db.orders.push({ ...structuredClone(o), id: 'twin-1', order_no: 'A099',
       paid_at: new Date(Date.parse(o.paid_at) + 60000).toISOString() });`
  );
  await page.reload();
  await expect(card(page, 'A099').getByTestId('card-twin')).toHaveText(
    /Same name and items as A012\. Ask before making\./
  );
  await expect(card(page, 'A012').getByTestId('card-twin')).toHaveCount(0);
  await page.screenshot({ path: '/tmp/shots/twin.png' });
});
