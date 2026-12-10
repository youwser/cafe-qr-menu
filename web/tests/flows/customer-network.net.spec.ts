/**
 * E6 (phone goes offline at each step) and E9 (very slow network) on the PRODUCTION
 * build. Its API host is fake; tests/ux/fixtures.ts answers every call, so the network
 * can really fail or crawl (the demo build never touches the network).
 * "Offline" = the browser is offline (navigator.onLine / online events) AND every API
 * call fails like a dropped connection.
 */
import { expect, test, type Page } from '@playwright/test';
import { API, fakeBackend, type Backend } from '../ux/fixtures.ts';
import { noSideways } from './helpers.ts';

interface Net {
  b: Backend;
  offline(on: boolean): Promise<void>;
  /** Only the API is unreachable (the page itself is already loaded). */
  apiDown(on: boolean): void;
  /** create-order requests that reached the "server" (even if the reply was lost). */
  creates: number;
  /** Lose the next create-order reply after the server handled it. */
  dropNextCreateReply: boolean;
}

async function setup(page: Page, init: Partial<Backend> = {}): Promise<Net> {
  const b = await fakeBackend(page, init);
  const net: Net = {
    b,
    creates: 0,
    dropNextCreateReply: false,
    async offline(on) {
      down = on;
      await page.context().setOffline(on);
    },
    apiDown(on) {
      down = on;
    }
  };
  let down = false;
  // Registered after fakeBackend, so it runs first.
  await page.route(`${API}/**`, async (route) => {
    if (down) return route.abort('internetdisconnected');
    const req = route.request();
    if (req.method() === 'POST' && new URL(req.url()).pathname === '/functions/v1/create-order') {
      net.creates++;
      if (net.dropNextCreateReply) {
        net.dropNextCreateReply = false;
        // the server got it (fake backend records the order) but the reply never arrives
        const res = await route.fetch().catch(() => null);
        void res;
        return route.abort('connectionreset');
      }
    }
    return route.fallback();
  });
  return net;
}

const item = (page: Page, id: string) => page.locator(`li[data-item-id="${id}"]`);

async function menuWithCroissant(page: Page) {
  await page.goto('/');
  await expect(item(page, 'croissant')).toBeVisible({ timeout: 30_000 });
  await item(page, 'croissant').getByTestId('quick-add').click();
  await expect(page.getByTestId('cart-bar')).toContainText('RM 8.00');
  await page.getByTestId('cart-bar').click();
  await expect(page).toHaveURL(/\/cart$/);
  await page.getByTestId('pickup-name').fill('Offline');
}

test('E6 offline while the menu loads → clear message, recovers by itself when back online', async ({
  page
}) => {
  const net = await setup(page);
  // The app loads, then the connection is gone before the menu arrives. (The app has no
  // offline cache: losing the signal while its own files load gives a blank page.)
  net.apiDown(true);
  await page.goto('/');
  await expect(page.getByTestId('menu-error')).toContainText('Could not load the menu');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await page.context().setOffline(true);
  await expect(page.getByTestId('menu-error')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('menu-error')).toContainText('You’re offline');
  await noSideways(page);
  // back online: the menu appears without a tap
  await net.offline(false);
  await expect(item(page, 'croissant')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('menu-error')).toHaveCount(0);
});

test('E6 offline on the cart → Pay says "No connection", sends nothing; back online Pay works once', async ({
  page
}) => {
  const net = await setup(page);
  await menuWithCroissant(page);
  await net.offline(true);
  await page.getByTestId('pay').click();
  await expect(page.getByTestId('checkout-error')).toContainText(
    'No connection. Check your mobile data or Wi-Fi, then tap Pay again.'
  );
  await expect(page).toHaveURL(/\/cart$/);
  await expect(page.getByTestId('cart-line')).toHaveCount(1);
  expect(net.creates).toBe(0);

  await net.offline(false);
  await page.getByTestId('pay').click();
  await expect(page).toHaveURL(/\/pay\/mock\//);
  expect(net.creates).toBe(1);
  expect(net.b.createOrderBodies).toHaveLength(1);
});

test('E6 connection drops right after tapping Pay → clear message, retry leads to one payment', async ({
  page
}) => {
  const net = await setup(page);
  await menuWithCroissant(page);
  net.dropNextCreateReply = true;
  await page.getByTestId('pay').click();
  await expect(page.getByTestId('checkout-error')).toContainText('No connection');
  await expect(page.getByTestId('cart-line')).toHaveCount(1);
  expect(net.creates).toBe(1); // the server did receive it

  // Tap Pay again: the phone cannot know the first order exists (no reply), so the
  // server gets a second create; the first stays unpaid, unnumbered and expires in
  // 15 min (never on the iPad: see supabase/tests/customer-edge.test.ts E6).
  await page.getByTestId('pay').click();
  await expect(page).toHaveURL(/\/pay\/mock\//);
  await page.getByTestId('mock-pay').click();
  await expect(page).toHaveURL(/\/order\//);
  await expect(page.getByTestId('order-no')).toHaveText('A007');
  expect(net.b.mockPayPosts).toBe(1); // paid exactly once
});

test('E6 offline on the status page → "Connection lost" within 15 s, recovers by itself', async ({
  page
}) => {
  const net = await setup(page, { status: 'preparing' });
  await page.goto(`/order/${'a'.repeat(48)}`);
  await expect(page.getByTestId('status-line')).toContainText('Preparing');
  await net.offline(true);
  const t0 = Date.now();
  await expect(page.getByTestId('offline')).toHaveText('Connection lost. Retrying…', {
    timeout: 15_000
  });
  expect(Date.now() - t0).toBeLessThanOrEqual(15_000);
  // the order moved on while the phone was offline
  net.b.status = 'ready';
  await net.offline(false);
  await expect(page.getByTestId('ready-banner')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('offline')).toHaveCount(0);
});

test('E9 very slow network (2G-like, 400 ms latency): the whole order still works, one order per Pay', async ({
  page
}) => {
  test.setTimeout(150_000);
  const RTT = 400;
  // Route-fulfilled API answers skip CDP throttling: give each one 2 × RTT + 80 ms.
  const net = await setup(page, { latencyMs: 2 * RTT + 80 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: RTT,
    downloadThroughput: (250 * 1024) / 8, // 250 kbit/s
    uploadThroughput: (50 * 1024) / 8
  });
  const t0 = Date.now();
  await page.goto('/', { timeout: 60_000 });
  await expect(item(page, 'croissant')).toBeVisible({ timeout: 60_000 });
  const menuMs = Date.now() - t0;
  await item(page, 'croissant').getByTestId('quick-add').click();
  await page.getByTestId('cart-bar').click();
  await expect(page).toHaveURL(/\/cart$/, { timeout: 30_000 });
  await page.getByTestId('pickup-name').fill('Slow');
  // an impatient double tap on a slow connection
  await page.getByTestId('pay').dblclick();
  await expect(page.getByTestId('pay')).toContainText(/Working/);
  await expect(page).toHaveURL(/\/pay\/mock\//, { timeout: 30_000 });
  await page.getByTestId('mock-pay').click({ timeout: 30_000 });
  await expect(page.getByTestId('status-line')).toContainText('Received', { timeout: 30_000 });
  expect(net.creates).toBe(1);
  expect(net.b.mockPayPosts).toBe(1);
  test.info().annotations.push({ type: 'E9 menu visible (ms)', description: String(menuMs) });
});
