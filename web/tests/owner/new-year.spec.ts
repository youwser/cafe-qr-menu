import { card, editDbSilently, expect, readDb, signIn, test } from './helpers.ts';

// 1 Jan 2027: give back one item, allergy notes, menu photos from the iPad.

const shot = (name: string) => `${process.env.SHOTS ?? 'test-results/shots'}/${name}.png`;

/** Make A010 (TNG) an order with 3 of one drink and one other line. */
const prepare = `
  const o = db.orders.find((x) => x.order_no === 'A010');
  const l = o.items[0];
  o.items = [
    { ...l, line_no: 1, qty: 3, unit_price_sen: 900, line_total_sen: 2700, note: null },
    { ...l, line_no: 2, item_id: 'croissant', name: 'Butter Croissant', options: {}, qty: 1,
      unit_price_sen: 800, line_total_sen: 800, note: 'No peanuts please!' }
  ];
  o.note = 'Allergic to nuts';
  o.total_sen = 3500;`;

test('refund one item: the order stays, the money is listed until she taps Refunded', async ({
  page
}) => {
  await signIn(page);
  await editDbSilently(page, prepare);
  await page.reload();
  const c = card(page, 'A010');
  await expect(c).toContainText('Butter Croissant');

  await c.getByRole('button', { name: /more/i }).click();
  await c.getByRole('button', { name: 'Refund one item' }).click();
  const d = page.getByRole('dialog', { name: 'Refund one item' });
  // nothing chosen: it says so, and nothing happens
  await d.getByRole('button', { name: 'Refund', exact: true }).click();
  await expect(d.getByRole('alert')).toHaveText('Choose an item first');
  await d.getByRole('radio').first().check();
  await d.getByRole('button', { name: 'One more' }).click();
  await expect(d.getByTestId('refund-qty')).toHaveText('2');
  await expect(d.getByTestId('refund-how')).toContainText('HitPay');
  await page.screenshot({ path: shot('refund-dialog') });
  await d.getByRole('button', { name: 'Refund RM 18.00' }).click();
  await expect(d).toBeHidden();

  await expect(c.getByTestId('line-refunded')).toHaveText('2 taken off');
  await expect(c.getByTestId('card-refund')).toContainText('To give back');
  await expect(c.getByTestId('card-refund')).toContainText('18.00');
  await page.screenshot({ path: shot('refund-card') });
  const o = (await readDb(page)).orders.find((x) => x.order_no === 'A010')!;
  expect(o.status).toBe('received');

  await page.goto('/staff/payments');
  const row = page.getByTestId('refund-items').filter({ hasText: '2×' });
  await expect(row).toBeVisible();
  await page.screenshot({ path: shot('payments') });
});

test('with one thing left, only Cancel order is offered', async ({ page }) => {
  await signIn(page);
  await editDbSilently(page, prepare);
  await page.reload();
  const c = card(page, 'A010');
  const refund = async (line: number, more: number) => {
    await c.getByRole('button', { name: /more/i }).click();
    await c.getByRole('button', { name: 'Refund one item' }).click();
    const d = page.getByRole('dialog', { name: 'Refund one item' });
    await d.getByRole('radio').nth(line).check();
    for (let i = 0; i < more; i++) await d.getByRole('button', { name: 'One more' }).click();
    await d.getByRole('button', { name: /^Refund RM/ }).click();
    await expect(d).toBeHidden();
  };
  await refund(0, 2);
  await expect(c.getByTestId('line-refunded')).toHaveText('3 taken off');
  await c.getByRole('button', { name: /more/i }).click();
  await expect(c.getByRole('button', { name: 'Refund one item' })).toHaveCount(0);
});

test('an allergy note stands out; an ordinary note does not', async ({ page }) => {
  await signIn(page);
  await editDbSilently(page, prepare);
  await page.reload();
  const notes = card(page, 'A010').getByTestId('allergy-note');
  await expect(notes).toHaveCount(2);
  await expect(notes.first()).toContainText('ALLERGY');
  await expect(card(page, 'A012').getByTestId('allergy-note')).toHaveCount(0);
});

test('a photo from the iPad: shrunk, shown, on the customer menu, and removable', async ({
  page
}) => {
  await signIn(page, { path: '/staff/menu' });
  // a 2400 × 1800 picture, made by the browser
  const big = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 2400;
    c.height = 1800;
    const g = c.getContext('2d')!;
    for (let i = 0; i < 400; i++) {
      g.fillStyle = `hsl(${(i * 47) % 360} 60% ${30 + (i % 50)}%)`;
      g.fillRect((i % 20) * 120, Math.floor(i / 20) * 90, 120, 90);
    }
    const b = await new Promise<Blob>((ok) => c.toBlob((x) => ok(x!), 'image/png'));
    return [...new Uint8Array(await b.arrayBuffer())];
  });
  const edit = page.getByRole('button', { name: /^Edit/ }).first();
  await edit.click();
  const d = page.getByRole('dialog');
  // not a picture: said plainly, nothing lost
  await d.getByTestId('photo-input').setInputFiles({
    name: 'x.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from('hello')
  });
  await expect(d.getByRole('alert')).toContainText('could not be read as a photo');
  await d.getByTestId('photo-input').setInputFiles({
    name: 'latte.png',
    mimeType: 'image/png',
    buffer: Buffer.from(big)
  });
  await expect(d.getByTestId('photo-preview')).toBeVisible();
  await expect(d.getByRole('alert')).toHaveCount(0);
  await d.getByTestId('photo-preview').scrollIntoViewIfNeeded();
  await page.screenshot({ path: shot('photo-editor') });
  await d.getByRole('button', { name: 'Save' }).click();
  await expect(d).toBeHidden();

  const url = await page.evaluate(
    () =>
      JSON.parse(localStorage.getItem('kopi-demo-db-v1')!).items.find(
        (i: { image_url?: string }) => i.image_url
      )?.image_url as string
  );
  expect(url).toMatch(/^data:image\/jpeg;base64,/);
  expect(url.length).toBeLessThan(560_000); // 400 KB as text
  const size = await page.evaluate(async (u) => {
    const i = new Image();
    i.src = u;
    await i.decode();
    return [i.naturalWidth, i.naturalHeight];
  }, url);
  expect(size).toEqual([800, 600]);

  await page.goto('/');
  await expect(page.locator('img[src^="data:image/jpeg"]').first()).toBeVisible();
  await page.screenshot({ path: shot('customer-menu') });

  await page.goto('/staff/menu');
  await page.getByRole('button', { name: /^Edit/ }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove photo' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(
    await page.evaluate(
      () =>
        JSON.parse(localStorage.getItem('kopi-demo-db-v1')!).items.filter(
          (i: { image_url?: string }) => i.image_url
        ).length
    )
  ).toBe(0);
});
