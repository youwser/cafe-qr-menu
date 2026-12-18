import { expect, test, type Page } from '@playwright/test';

// Rush-hour readability and mis-tap safety on the owner iPad (demo build). Found by the
// rush simulation (tests/ux-study/rush.ts): text under 16 px on the cards, a New tab that
// does not show an order has waited too long, and Advance sitting a few px from Undo.

async function signIn(page: Page) {
  await page.goto('/staff');
  await page.getByLabel('Email').fill('owner@demo.test');
  await page.getByLabel('Password').fill('demo');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/staff$/);
  await page
    .getByRole('dialog', { name: 'Start your shift' })
    .getByRole('button', { name: 'Not now' })
    .click();
  await expect(page.getByTestId('conn-state')).toHaveAttribute('data-state', 'live');
}

test('card text is at least 16 px on every tab (readable at arm’s length)', async ({ page }) => {
  await signIn(page);
  const small: string[] = [];
  for (const tab of ['new', 'preparing', 'ready', 'done']) {
    await page.getByTestId(`tab-${tab}`).click();
    await expect(page.getByTestId('order-card').first()).toBeVisible();
    small.push(
      ...(await page.evaluate((t) => {
        const out: string[] = [];
        for (const c of document.querySelectorAll('[data-testid="order-card"]')) {
          const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
          let n: Node | null;
          while ((n = w.nextNode())) {
            const txt = (n.textContent ?? '').trim();
            const el = n.parentElement;
            if (!txt || !el) continue;
            const px = parseFloat(getComputedStyle(el).fontSize);
            if (px < 16)
              out.push(
                `${t}: ${el.className.toString().split(' ')[0]} ${px}px “${txt.slice(0, 20)}”`
              );
          }
        }
        return out;
      }, tab))
    );
  }
  expect([...new Set(small)]).toEqual([]);
});

test('the New tab says when its oldest order has waited long, without opening it', async ({
  page
}) => {
  await signIn(page);
  // the seed has an order that has waited 5 minutes ("waiting")
  await page.getByTestId('tab-ready').click();
  const badge = page.getByTestId('count-new');
  await expect(badge).toHaveAttribute('data-level', /^(warn|late)$/);
  await expect(page.getByTestId('wait-new')).toContainText('min');
});

test('Advance keeps a clear gap from Mark paid and Undo (no mis-tap on the big button)', async ({
  page
}) => {
  await signIn(page);
  const gap = async (a: ReturnType<Page['locator']>, b: ReturnType<Page['locator']>) => {
    const ra = (await a.boundingBox())!;
    const rb = (await b.boundingBox())!;
    return Math.max(rb.y - (ra.y + ra.height), ra.y - (rb.y + rb.height));
  };
  // unpaid cash order: "Mark paid" under Advance
  const cash = page.locator('[data-testid="order-card"]', { hasText: 'Not paid' }).first();
  await expect(cash).toBeVisible();
  expect(
    await gap(cash.getByTestId('advance'), cash.getByRole('button', { name: /Mark paid/ }))
  ).toBeGreaterThanOrEqual(16);
  // an order just advanced: "Undo" under Advance on its new tab
  const first = page.getByTestId('order-card').first();
  const no = await first.getAttribute('data-order-no');
  await first.getByTestId('advance').click();
  await page.getByTestId('tab-preparing').click();
  const moved = page.locator(`[data-order-no="${no}"]`);
  await expect(moved.getByTestId('card-undo')).toBeVisible();
  expect(
    await gap(moved.getByTestId('advance'), moved.getByTestId('card-undo'))
  ).toBeGreaterThanOrEqual(16);
});

test('All open: every open order in one list, each with its own big action, oldest first', async ({
  page
}) => {
  await signIn(page);
  const n = async (tab: string) => Number(await page.getByTestId(`count-${tab}`).textContent());
  const open = await n('open');
  expect(open).toBe((await n('new')) + (await n('preparing')) + (await n('ready')));
  await page.getByTestId('tab-open').click();
  const cards = page.getByTestId('order-card');
  await expect(cards).toHaveCount(open);
  // oldest first = order numbers rise down the list
  const nos = await cards.evaluateAll((els) => els.map((e) => e.getAttribute('data-order-no')!));
  expect([...nos].sort()).toEqual(nos);
  // each card names its stage and has exactly one primary action for that stage
  await expect(page.getByTestId('card-stage')).toHaveCount(open);
  const first = cards.first();
  const stage = (await first.getByTestId('card-stage').textContent())!.trim();
  const label = { New: 'Start preparing', Preparing: 'Mark ready', Ready: 'Mark collected' }[
    stage
  ]!;
  await expect(first.getByTestId('advance')).toHaveText(label);
  // acting from here keeps the card in the list until it is collected
  if (stage === 'New') {
    await first.getByTestId('advance').click();
    await expect(page.locator(`[data-order-no="${nos[0]}"]`).getByTestId('advance')).toHaveText(
      'Mark ready'
    );
    await expect(page.locator(`[data-order-no="${nos[0]}"]`).getByTestId('card-stage')).toHaveText(
      'Preparing'
    );
  }
});

test('all five tabs stay in view, even in portrait with long waits showing', async ({ page }) => {
  await signIn(page);
  const w = await page.locator('.stabs').evaluate((el) => [el.scrollWidth, el.clientWidth]);
  expect(w[0]).toBeLessThanOrEqual(w[1]! + 1);
  for (const tab of ['open', 'new', 'preparing', 'ready', 'done']) {
    await expect(page.getByTestId(`tab-${tab}`)).toBeInViewport({ ratio: 1 });
  }
});
