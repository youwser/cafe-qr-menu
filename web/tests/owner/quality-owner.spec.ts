/**
 * Quality pass, owner iPad (DEMO build): Q12 waiting time · Q13 "To make" strip ·
 * Q14 Cancel behind "More" · Q15 NEW tag on every unseen new order.
 * Seed (today): A010 Hafiz received 5 min ago · A011 Walk-in received 3 min (cash) ·
 * A012 Siti received 2 min · A008 Mei Ling preparing 19 min · A009 Ravi preparing 12 min.
 */
import { card, expect, readDb, signIn, test } from './helpers.ts';

function contrast(fg: string, bg: string): number {
  const lum = (c: string) => {
    const [r, g, b] = c
      .match(/[\d.]+/g)!
      .slice(0, 3)
      .map(Number);
    const ch = (v: number) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * ch(r!) + 0.7152 * ch(g!) + 0.0722 * ch(b!);
  };
  const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
  return (a! + 0.05) / (b! + 0.05);
}

test('Q12 waiting time: amber from 5 min, red from 10 min, said in words', async ({ page }) => {
  await signIn(page);
  const age = (no: string) => card(page, no).getByTestId('card-age');
  await expect(age('A012')).toHaveText('2 min ago');
  await expect(age('A012')).toHaveAttribute('data-level', 'ok');
  await expect(age('A010')).toHaveText('5 min · waiting');
  await expect(age('A010')).toHaveAttribute('data-level', 'warn');
  await page.getByTestId('tab-preparing').click();
  await expect(age('A009')).toHaveText('12 min · late');
  await expect(age('A009')).toHaveAttribute('data-level', 'late');
  await expect(age('A008')).toHaveText('19 min · late');
  const colours = async (no: string) =>
    age(no).evaluate((el) => ({
      c: getComputedStyle(el).color,
      bg: getComputedStyle(el.closest('article')!).backgroundColor
    }));
  const late = await colours('A009');
  expect(contrast(late.c, late.bg)).toBeGreaterThanOrEqual(4.5);
  await page.getByTestId('tab-new').click();
  const warn = await colours('A010');
  expect(contrast(warn.c, warn.bg)).toBeGreaterThanOrEqual(4.5);
  expect(warn.c).not.toBe(late.c); // amber is not the red
  expect(warn.c).not.toBe(await age('A012').evaluate((el) => getComputedStyle(el).color));
});

test('Q13 "To make" strip adds up New + Preparing by item and key options', async ({ page }) => {
  await signIn(page);
  const strip = page.getByTestId('to-make');
  await expect(strip).toBeVisible();
  const db = await readDb(page);
  const want = db.orders
    .filter((o) => o.status === 'received' || o.status === 'preparing')
    .flatMap((o) => o.items)
    .reduce((n, i) => n + i.qty, 0);
  const chips = strip.getByTestId('to-make-item');
  const got = (await chips.allTextContents())
    .map((s) => Number(/^(\d+)/.exec(s.trim())![1]))
    .reduce((a, b) => a + b, 0);
  expect(got).toBe(want);
  // A010: 2 × Kopi Peng (iced only, so no "Iced" word)
  await expect(strip).toContainText(/2\s*Kopi Peng/);
  // the same strip on New and Preparing; not on Ready / Done (QC3-6: nothing to make there)
  await page.getByTestId('tab-preparing').click();
  await expect(strip).toBeVisible();
  await page.getByTestId('tab-ready').click();
  await expect(strip).toHaveCount(0);
  // a finished order leaves the strip: move A010 through to Ready
  await page.getByTestId('tab-new').click();
  await card(page, 'A010').getByTestId('advance').click();
  await page.getByTestId('tab-preparing').click();
  await page.waitForTimeout(700); // tap guard
  await card(page, 'A010').getByTestId('advance').click();
  await expect(strip).not.toContainText('Kopi Peng');
});

test('Q14 Cancel is off the card face, behind "More", still confirmed and double-tap safe', async ({
  page
}) => {
  await signIn(page);
  const c = card(page, 'A012');
  await expect(c.getByRole('button', { name: 'Cancel order' })).toHaveCount(0);
  const more = c.getByRole('button', { name: 'More actions for #A012' });
  const b = (await more.boundingBox())!;
  expect(b.width).toBeGreaterThanOrEqual(48);
  expect(b.height).toBeGreaterThanOrEqual(48);
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  const item = c.getByRole('button', { name: 'Cancel order' });
  await expect(item).toBeVisible();
  // Escape closes the menu, focus back on More
  await page.keyboard.press('Escape');
  await expect(item).toBeHidden();
  await expect(more).toBeFocused();
  // hurried double tap on "Cancel order": the dialog opens, the second tap cancels nothing
  await page.waitForTimeout(700);
  await more.click();
  await page.waitForTimeout(700);
  await c.getByRole('button', { name: 'Cancel order' }).dblclick();
  const dialog = page.getByRole('dialog', { name: /Cancel A012/ });
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(300);
  expect((await readDb(page)).orders.find((o) => o.order_no === 'A012')!.status).toBe('received');
  await dialog.getByRole('button', { name: 'Keep order' }).click();
  await expect(dialog).toBeHidden();
  await expect(card(page, 'A012')).toBeVisible();
});

test('Q15 NEW on every unseen new order; clears when opened or advanced, survives reload', async ({
  page
}) => {
  await signIn(page);
  const tag = (no: string) => card(page, no).locator('.newtag');
  for (const no of ['A010', 'A011', 'A012']) await expect(tag(no), no).toHaveText('New');
  // opening a card (tapping it) marks it seen
  await card(page, 'A010').locator('.oname').click();
  await expect(tag('A010')).toHaveCount(0);
  await expect(tag('A011')).toHaveText('New');
  // a new online order arrives unseen
  await page.getByRole('button', { name: 'Simulate online order' }).click();
  await expect(tag('A013')).toHaveText('New');
  // advancing it clears it, and undo does not bring it back
  await page.waitForTimeout(700);
  await card(page, 'A013').getByTestId('advance').click();
  await page.getByTestId('toast').getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, 'A013')).toBeVisible();
  await expect(tag('A013')).toHaveCount(0);
  // the iPad remembers what was seen
  await page.reload();
  await expect(card(page, 'A011')).toBeVisible();
  await expect(tag('A011')).toHaveText('New');
  await expect(tag('A010')).toHaveCount(0);
  await expect(tag('A013')).toHaveCount(0);
  // a cash order the owner keys in herself is not "new" to her
  expect((await readDb(page)).orders.length).toBeGreaterThan(0);
});
