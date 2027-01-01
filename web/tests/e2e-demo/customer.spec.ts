import { expect, test, type BrowserContext, type Page } from '@playwright/test';

// Customer app against the DEMO build (in-browser data, mock payment). Runs on an
// iPhone 13 and a 360×640 Android phone (playwright.demo.config.ts). Seed: A001..A012
// today, Almond Croissant sold out, so the first customer order becomes #A013.

const DB_KEY = 'kopi-demo-db-v1';

interface DemoDbShape {
  items: { id: string; sold_out: boolean }[];
  settings: { onlinePaused: boolean };
  orders: { status: string; pickup_name: string; order_no: string | null }[];
}

/** Read/modify the shared demo db (what the staff app would change). */
async function editDb(page: Page, fn: string) {
  await page.evaluate(
    ([key, body]) => {
      const db = JSON.parse(localStorage.getItem(key)!);
      new Function('db', body)(db);
      localStorage.setItem(key, JSON.stringify(db));
    },
    [DB_KEY, fn] as const
  );
}

async function readDb(page: Page): Promise<DemoDbShape> {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), DB_KEY);
}

/** --accent (MUJI red), used only for the next-step action. */
const RED = 'rgb(127, 0, 25)';

const item = (page: Page, id: string) => page.locator(`li[data-item-id="${id}"]`);

async function openMenu(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('demo-tag')).toBeVisible();
  await expect(item(page, 'latte')).toBeVisible();
}

async function addCroissant(page: Page) {
  await item(page, 'croissant').getByTestId('quick-add').click();
  await expect(page.getByTestId('toast')).toHaveText('Added Butter Croissant');
}

async function toCartWithName(page: Page, name = 'Aiman') {
  await page.getByTestId('cart-bar').click();
  await expect(page).toHaveURL(/\/cart$/);
  await page.getByTestId('pickup-name').fill(name);
}

async function staffBoard(context: BrowserContext): Promise<Page> {
  const staff = await context.newPage();
  await staff.goto('/staff');
  await staff.getByLabel('Email').fill('owner@demo.test');
  await staff.getByLabel('Password').fill('demo');
  await staff.getByRole('button', { name: 'Sign in' }).click();
  // The board opens with the "Start your shift" prompt; dismiss it like the staff tests do.
  const prompt = staff.getByRole('dialog', { name: 'Start your shift' });
  await expect(prompt).toBeVisible();
  await prompt.getByRole('button', { name: 'Not now' }).click();
  await expect(prompt).toBeHidden();
  await expect(staff.getByTestId('conn-state')).toHaveAttribute('data-state', 'live');
  // the board's double-tap guard swallows a tap at the same spot within 600 ms of "Not
  // now" (dialogs now open and close faster, so the next step can come that soon)
  await staff.waitForTimeout(700); // tap guard
  return staff;
}

test('customers see nothing about staff; the demo keeps the owner link in its own notes', async ({
  page
}) => {
  await openMenu(page);
  const ownerLink = page.locator('a[href*="/staff"]');
  await expect(ownerLink).toHaveCount(1);
  await expect(ownerLink).toBeHidden(); // inside the collapsed "About this demo"
  expect(await page.locator('main').innerText()).not.toMatch(/staff|owner/i);
  await page.getByText('About this demo').click();
  await expect(page.getByTestId('demo-about')).toContainText('Owner’s iPad view: /staff');
  await expect(ownerLink).toBeVisible();
});

test('happy path: search, options, cart, TNG success, live status from the staff board', async ({
  page,
  context
}) => {
  await openMenu(page);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Kopi Kinari');
  await expect(page.getByText('Takeaway only')).toBeVisible();

  // search: no results + clear, then a match
  const search = page.getByTestId('menu-search');
  await search.fill('zzz');
  await expect(page.getByTestId('no-results')).toContainText('Nothing matches “zzz”');
  await expect(page.getByTestId('no-results')).toContainText('Recommended');
  await expect(
    page.getByTestId('no-results').getByRole('button', { name: 'Teh Tarik' })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Clear search' }).first().click();
  await expect(search).toHaveValue('');
  await search.fill('silky');
  await expect(page.getByTestId('menu-item')).toHaveCount(1);
  await expect(page.getByTestId('result-count')).toHaveText('1 result for “silky”');
  await expect(page.getByTestId('open-pill')).toHaveText('Open');

  // options sheet with live price: Latte 12 + iced 1 + large 2 + oat 2 = 17 × 2
  await item(page, 'latte').locator('.item__main').click();
  const sheet = page.getByTestId('item-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Close' })).toBeFocused();
  await sheet.getByRole('radio', { name: /^Iced/ }).check();
  await sheet.getByRole('radio', { name: /^Large/ }).check();
  await sheet.getByRole('radio', { name: 'Less sugar' }).check(); // sugar 50%
  // extras are chips on the page (Q3: no extra tap to reveal them)
  await sheet.getByRole('checkbox', { name: /^Oat milk/ }).check();
  await sheet.getByTestId('item-note').fill('less ice');
  await sheet.getByTestId('item-qty-more').click();
  await expect(sheet.getByTestId('item-add')).toHaveText(/^Add( to order)?\s·\sRM\s34\.00$/);
  await expect(sheet.getByTestId('item-add')).toHaveCSS('background-color', RED);
  await sheet.getByTestId('item-add').click();
  await expect(sheet).toBeHidden();
  // the row's "+" became a − 2 + pill, labelled for screen readers
  const inCart = item(page, 'latte').getByTestId('in-cart');
  await expect(inCart).toHaveAttribute('aria-label', '2 in your order');
  await expect(inCart).toHaveText('2');

  await search.fill('');
  await addCroissant(page);
  await expect(page.getByTestId('cart-bar-count')).toHaveText('3');
  await expect(page.getByTestId('cart-bar')).toHaveText(/View order \(3\) · RM 42\.00/);
  await expect(page.getByTestId('cart-bar')).toHaveAttribute(
    'aria-label',
    'View order (3) · RM 42.00, 3 items'
  );
  await expect(page.getByTestId('cart-bar-total')).toHaveText('RM 42.00');
  await expect(page.getByTestId('cart-bar')).toHaveCSS('background-color', RED);
  await expect(page.getByTestId('cart-bar')).toContainText('View order');

  // cart: name is required
  await page.getByTestId('cart-bar').click();
  await expect(page.getByTestId('cart-line')).toHaveCount(2);
  await expect(page.getByTestId('cart-line').first()).toContainText(
    'Iced · Large · Less sugar · + Oat milk'
  );
  await page.getByTestId('pay').click();
  await expect(page.getByTestId('name-error')).toBeVisible();
  await expect(page.getByTestId('pickup-name')).toBeFocused();
  await page.getByTestId('pickup-name').fill('Aiman');
  await expect(page.getByTestId('pay-tng')).toBeChecked();
  await expect(page.getByTestId('pay')).toHaveText('Pay RM 42.00 · Touch ’n Go');
  await expect(page.getByTestId('steps')).toHaveAttribute('data-current', '1');
  // red means "next step": the Pay button, the bar on the menu and the item page's add
  await expect(page.getByTestId('pay')).toHaveCSS('background-color', RED);
  await page.getByTestId('pay').click();

  // mock TNG: opens "the app", no QR code
  await expect(page).toHaveURL(/\/pay\/mock\/mock_[0-9a-f]{32}/);
  await expect(page.getByTestId('mock-progress')).toHaveText('Opening Touch ’n Go eWallet…');
  await expect(page.getByTestId('mock-amount')).toHaveText('RM 42.00');
  await page.getByTestId('mock-pay').click();

  // status page
  await expect(page).toHaveURL(/\/order\/[0-9a-f]{48}$/);
  await expect(page.getByTestId('order-no')).toHaveText('A013');
  await expect(page.getByTestId('status-line')).toContainText('Received');
  await expect(page.getByTestId('order-total')).toHaveText('RM 42.00');
  await expect(page.getByTestId('steps')).toHaveAttribute('data-current', '3');
  await expect(page.getByTestId('do-now')).toHaveText('Keep this page open — we’ll show Ready.');
  await expect(page.locator('[data-step="received"]')).toHaveAttribute('aria-current', 'step');

  // the owner advances it on the demo staff board (another tab, same storage)
  const staff = await staffBoard(context);
  const card = staff.locator('[data-order-no="A013"]');
  await expect(card).toContainText('Aiman');
  await card.getByTestId('advance').click();
  await page.bringToFront();
  await expect(page.getByTestId('status-line')).toContainText('Preparing', { timeout: 12_000 });

  await staff.locator('.stabs, [role="tablist"]').first().waitFor();
  await staff.getByRole('tab', { name: /Preparing/ }).click();
  await staff.locator('[data-order-no="A013"]').getByTestId('advance').click();
  await expect(page.getByTestId('ready-banner')).toBeVisible({ timeout: 12_000 });
  await expect(page.getByTestId('do-now')).toHaveText('Go to the truck and show A013.');
  await expect(page.getByTestId('ready-banner')).toContainText('It’s ready, Aiman.');
  await expect(page).toHaveTitle('Ready · #A013 · Kopi Kinari');

  // cart was cleared after payment; the menu shows the order pill
  await page.getByTestId('order-more').click();
  await expect(page.getByTestId('cart-bar')).toHaveCount(0);
  await expect(page.getByTestId('order-pill')).toHaveText(/Your order #A013 · Ready/);
});

test('DuitNow: told to save the QR, sees the QR, success', async ({ page }) => {
  await openMenu(page);
  await addCroissant(page);
  await toCartWithName(page, 'Mei');
  await page.getByTestId('pay-duitnow').check();
  await expect(page.getByTestId('pay-duitnow')).toBeChecked();
  // the QR is on the same phone as the bank app: say how before they pay
  await expect(page.getByTestId('duitnow-hint')).toContainText('Save the QR');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/cart-duitnow.png` });
  await page.getByTestId('pay').click();

  await expect(page.getByTestId('mock-qr')).toBeVisible();
  await expect(page.getByTestId('mock-app')).toContainText('Save this QR code');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/qr.png` });
  await page.getByTestId('mock-pay').click();
  await expect(page.getByTestId('order-no')).toHaveText('A013');
  await expect(page.getByText('Paid · DuitNow')).toBeVisible();
});

test('payment failure, then retry succeeds on the same order', async ({ page }) => {
  await openMenu(page);
  await addCroissant(page);
  await toCartWithName(page);
  await page.getByTestId('pay').click();
  await page.getByTestId('mock-fail').click();
  const failed = page.getByTestId('mock-failed');
  await expect(failed).toContainText('Payment didn’t go through');
  await expect(failed).toContainText('You have not been charged.');

  // cancel back to the cart: still intact, and paying again reuses the unpaid order
  await page.getByTestId('mock-cancel').click();
  await expect(page).toHaveURL(/\/cart$/);
  await expect(page.getByTestId('cart-line')).toHaveCount(1);
  await page.getByTestId('pay').click();
  await expect(page.getByTestId('mock-app')).toBeVisible();
  await page.getByTestId('mock-fail').click();
  await page.getByTestId('mock-retry').click();
  await page.getByTestId('mock-pay').click();
  await expect(page.getByTestId('order-no')).toHaveText('A013');

  const db = await readDb(page);
  expect(db.orders.filter((o) => o.pickup_name === 'Aiman')).toHaveLength(1);
});

test('sold out: flagged in the cart, and a sale lost at checkout can be removed', async ({
  page
}) => {
  await openMenu(page);
  // sold-out item cannot be added
  await expect(item(page, 'almond').getByTestId('quick-add')).toBeDisabled();
  await expect(item(page, 'almond')).toContainText('Sold out');

  await addCroissant(page);
  await item(page, 'banana').getByTestId('quick-add').click();
  await toCartWithName(page);

  // Owner marks croissants sold out while the customer is on the cart page.
  await editDb(page, "db.items.find((i) => i.id === 'croissant').sold_out = true;");
  await page.getByTestId('pay').click();
  const err = page.getByTestId('checkout-error');
  await expect(err).toContainText('Butter Croissant has just sold out. Remove it to continue.');
  await expect(page.getByTestId('pay')).toBeDisabled();
  await page.getByTestId('error-remove').click();
  await expect(page.getByTestId('cart-line')).toHaveCount(1);
  await expect(page.getByTestId('pay')).toBeEnabled();

  // Banana bread sells out too: after a refresh the line is flagged before paying.
  await editDb(page, "db.items.find((i) => i.id === 'banana').sold_out = true;");
  await page.reload();
  const line = page.getByTestId('cart-line');
  await expect(line).toHaveAttribute('data-issue', 'sold_out');
  await expect(page.getByTestId('cart-issues')).toBeVisible();
  await expect(page.getByTestId('pay')).toBeDisabled();
  await line.getByTestId('line-remove').click();
  await expect(page.getByTestId('cart-empty')).toBeVisible();
});

test('ordering paused: menu browsable with a banner, Pay disabled', async ({ page }) => {
  await openMenu(page);
  await addCroissant(page);
  await editDb(page, 'db.settings.onlinePaused = true;');
  await page.reload();
  await expect(page.getByTestId('paused-banner')).toContainText('Online ordering is paused');
  await expect(page.getByTestId('open-pill')).toHaveText('Paused');
  await expect(item(page, 'latte')).toBeVisible();
  await page.getByTestId('cart-bar').click();
  await expect(page).toHaveURL(/\/cart$/);
  await expect(page.getByTestId('paused-banner')).toBeVisible();
  await expect(page.getByTestId('pay')).toBeDisabled();
  // QC3-5: nothing to fill in while paused
  await expect(page.getByTestId('pickup-name')).toHaveCount(0);

  // reopened: the cart page picks it up when the tab comes back into view
  await editDb(page, 'db.settings.onlinePaused = false;');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByTestId('pay')).toBeEnabled();
  await page.getByTestId('pickup-name').fill('Aiman');
});

test('refresh keeps the cart, name, note and payment method', async ({ page }) => {
  await openMenu(page);
  await addCroissant(page);
  await item(page, 'croissant').getByTestId('quick-add').click();
  await toCartWithName(page, 'Siti');
  await page.getByTestId('order-note').fill('Pack separately');
  await page.getByTestId('pay-duitnow').check();
  await page.reload();
  await expect(page.getByTestId('cart-line')).toHaveCount(1);
  await expect(page.getByTestId('line-qty').locator('output')).toHaveText('2');
  await expect(page.getByTestId('pickup-name')).toHaveValue('Siti');
  await expect(page.getByTestId('order-note')).toHaveValue('Pack separately');
  await expect(page.getByTestId('pay-duitnow')).toBeChecked();
  await expect(page.getByTestId('cart-total')).toHaveText('RM 16.00');
});

test('double-tapping Pay creates exactly one order', async ({ page }) => {
  await openMenu(page);
  await addCroissant(page);
  await toCartWithName(page, 'Double');
  await page.getByTestId('pay').dblclick();
  await expect(page).toHaveURL(/\/pay\/mock\//);
  const db = await readDb(page);
  expect(db.orders.filter((o) => o.pickup_name === 'Double')).toHaveLength(1);
});

test('layout fits the phone: no horizontal scroll, 16px inputs, 44px targets', async ({ page }) => {
  await openMenu(page);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
  expect(
    await page
      .getByTestId('menu-search')
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
  ).toBeGreaterThanOrEqual(16);
  for (const b of await page.getByTestId('quick-add').all()) {
    const box = await b.boundingBox();
    if (box) expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');
});

test('double-tap on a cart "remove" does not also remove the line that slides up', async ({
  page
}) => {
  await openMenu(page);
  await addCroissant(page);
  await item(page, 'banana').getByTestId('quick-add').click();
  await page.getByTestId('cart-bar').click();
  await expect(page.getByTestId('cart-line')).toHaveCount(2);
  await page.getByRole('button', { name: 'Remove Butter Croissant' }).dblclick();
  await expect(page.getByTestId('cart-line')).toHaveCount(1);
  await expect(page.getByTestId('cart-line')).toContainText('Banana Bread');
});

test('sold-out rows stay readable (WCAG AA text contrast) and text is at least 13px', async ({
  page
}) => {
  await openMenu(page);
  const ratio = await item(page, 'almond').evaluate((li) => {
    const lum = (c: string) => {
      const [r, g, b] = c
        .match(/\d+/g)!
        .slice(0, 3)
        .map((v) => {
          const s = Number(v) / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const bg = lum(getComputedStyle(document.body).backgroundColor);
    return ['.name', '.desc', '.price', '.soldtag'].map((sel) => {
      const el = li.querySelector(sel)!;
      const cs = getComputedStyle(el);
      // any opacity on the text or its ancestors would lower the real contrast
      let op = 1;
      for (let n: Element | null = el; n; n = n.parentElement)
        op *= Number(getComputedStyle(n).opacity);
      const fg = lum(cs.color);
      const [hi, lo] = fg > bg ? [fg, bg] : [bg, fg];
      return { sel, ratio: (hi + 0.05) / (lo + 0.05), op };
    });
  });
  for (const r of ratio) {
    expect(r.op, r.sel).toBe(1);
    expect(r.ratio, r.sel).toBeGreaterThanOrEqual(4.5);
  }
  const smallest = await page.evaluate(() => {
    let min = 99;
    for (const el of document.querySelectorAll('main *, .demobar *')) {
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
      if (own && (el as HTMLElement).offsetParent !== null) {
        min = Math.min(min, parseFloat(getComputedStyle(el).fontSize));
      }
    }
    return min;
  });
  expect(smallest).toBeGreaterThanOrEqual(13);
});
