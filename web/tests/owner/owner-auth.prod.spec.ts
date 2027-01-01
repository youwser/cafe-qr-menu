import type { Page, Request } from '@playwright/test';
import { expect, test } from './helpers.ts';

// S2 (wrong password) and E17 (a signed-in NON-owner sees nothing) on the PRODUCTION
// build: the real Supabase staff API code path (#lib/api/staff.ts + supabase-js), with
// Supabase Auth answered by route mocks. No backend, no real keys; the tokens below are
// unsigned test fixtures. The database side of E17 (RLS returns no orders to a
// non-owner, owner RPCs raise "forbidden") is in supabase/tests/rls*.test.ts.

const API = 'https://ux-fixture.supabase.invalid';
const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

function session(role: 'owner' | null) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const app_metadata = { provider: 'email', providers: ['email'], ...(role ? { role } : {}) };
  const user = {
    id: role ? '00000000-0000-4000-8000-0000000000a1' : '00000000-0000-4000-8000-0000000000b2',
    aud: 'authenticated',
    role: 'authenticated',
    email: role ? 'owner@test.invalid' : 'helper@test.invalid',
    app_metadata,
    // a user can write user_metadata themselves; it must never make them the owner
    user_metadata: { role: 'owner' },
    created_at: '2026-12-01T00:00:00Z'
  };
  const access_token = [
    b64url({ alg: 'HS256', typ: 'JWT' }),
    b64url({ sub: user.id, role: 'authenticated', aud: 'authenticated', exp, app_metadata }),
    'test-signature'
  ].join('.');
  return {
    access_token,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: exp,
    refresh_token: 'test-refresh-token',
    user
  };
}

interface AuthMock {
  data: Request[];
  logouts: number;
}

/** Mock Supabase Auth; record every data request (REST/RPC/Realtime). */
async function mockAuth(page: Page): Promise<AuthMock> {
  const m: AuthMock = { data: [], logouts: 0 };
  await page.route(`${API}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': '*'
    };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (url.pathname === '/auth/v1/token') {
      const { email, password } = req.postDataJSON() as { email: string; password: string };
      if (password !== 'right-password') {
        return route.fulfill({
          status: 400,
          headers: cors,
          contentType: 'application/json',
          body: JSON.stringify({
            code: 400,
            error_code: 'invalid_credentials',
            msg: 'Invalid login credentials'
          })
        });
      }
      return route.fulfill({
        status: 200,
        headers: cors,
        contentType: 'application/json',
        body: JSON.stringify(session(email.startsWith('owner') ? 'owner' : null))
      });
    }
    if (url.pathname === '/auth/v1/user') {
      return route.fulfill({
        status: 200,
        headers: cors,
        contentType: 'application/json',
        body: JSON.stringify(session('owner').user)
      });
    }
    if (url.pathname === '/auth/v1/logout') {
      m.logouts++;
      return route.fulfill({ status: 204, headers: cors });
    }
    m.data.push(req);
    return route.fulfill({
      status: 200,
      headers: cors,
      contentType: 'application/json',
      body: '[]'
    });
  });
  await page.routeWebSocket(/ux-fixture\.supabase\.invalid/, (ws) => {
    m.data.push({ url: () => ws.url(), method: () => 'WS' } as unknown as Request);
    void ws.close();
  });
  return m;
}

async function submit(page: Page, email: string, password: string) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('S2 wrong password: clear message, stays on sign-in, nothing loaded', async ({ page }) => {
  const m = await mockAuth(page);
  await page.goto('/staff');
  await expect(page).toHaveURL(/\/staff\/login\?next=%2Fstaff$/);
  await submit(page, 'owner@test.invalid', 'wrong-password');
  await expect(page.getByRole('alert')).toHaveText(
    'Sign-in failed. Check your email and password.'
  );
  await expect(page).toHaveURL(/\/staff\/login/);
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue('wrong-password');
  expect(m.data.map((r) => r.url())).toEqual([]);
});

test('E17 a signed-in non-owner sees nothing on /staff and is signed out again', async ({
  page
}) => {
  const m = await mockAuth(page);
  await page.goto('/staff');
  await submit(page, 'helper@test.invalid', 'right-password');
  // exactly one, clear message (not also "Your session ended")
  await expect(page.getByRole('alert')).toHaveText([
    'This account is not allowed to manage orders.'
  ]);
  await expect(page).toHaveURL(/\/staff\/login/);
  await expect(page.getByTestId('order-card')).toHaveCount(0);
  await expect(page.getByRole('navigation')).toHaveCount(0);
  expect(m.logouts, 'non-owner session is ended').toBe(1);
  expect(
    await page.evaluate(() => localStorage.getItem('staff-auth')),
    'no session kept'
  ).toBeNull();

  // Typing an owner URL afterwards still shows nothing.
  for (const path of ['/staff', '/staff/stats', '/staff/menu']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/staff\/login\?next=/);
    await expect(page.getByTestId('order-card')).toHaveCount(0);
  }
  expect(
    m.data.map((r) => `${r.method()} ${r.url()}`),
    'no data requests'
  ).toEqual([]);
});

test('E17 a stored non-owner session (e.g. left on the iPad) is not let in', async ({ page }) => {
  const m = await mockAuth(page);
  const s = session(null);
  await page.addInitScript((v) => localStorage.setItem('staff-auth', v), JSON.stringify(s));
  await page.goto('/staff/stats');
  await expect(page).toHaveURL(/\/staff\/login\?next=%2Fstaff%2Fstats$/);
  await expect(page.locator('[data-testid="kpi-sales"]')).toHaveCount(0);
  await expect(page.getByRole('navigation')).toHaveCount(0);
  expect(
    m.data.map((r) => `${r.method()} ${r.url()}`),
    'no data requests'
  ).toEqual([]);
});

test('E17 control: the owner account does get past sign-in (mocks are not hiding a broken path)', async ({
  page
}) => {
  const m = await mockAuth(page);
  await page.goto('/staff');
  await submit(page, 'owner@test.invalid', 'right-password');
  await expect(page).toHaveURL(/\/staff$/);
  await expect(page.getByRole('navigation')).toBeVisible();
  await expect.poll(() => m.data.some((r) => r.url().includes('/rest/v1/orders'))).toBe(true);
});

test('a signed-in iPad cannot open the new-password form by typing the address', async ({
  page
}) => {
  await mockAuth(page);
  await page.goto('/staff');
  await page.evaluate(
    (s) => localStorage.setItem('staff-auth', JSON.stringify(s)),
    session('owner')
  );
  for (const url of ['/staff/login?reset=1', '/staff/login?reset=1#type=recovery']) {
    await page.goto('about:blank');
    await page.goto(url);
    await expect(page.getByTestId('reset-needs-email')).toBeVisible();
    await expect(page.getByTestId('new-password')).toHaveCount(0);
  }
  await page.getByRole('link', { name: 'Back to orders' }).click();
  await expect(page).toHaveURL(/\/staff$/);
});

test('the emailed link opens the new-password form, also when already signed in', async ({
  page
}) => {
  await mockAuth(page);
  const s = session('owner');
  const hash = new URLSearchParams({
    access_token: s.access_token,
    expires_at: String(s.expires_at),
    expires_in: '3600',
    refresh_token: s.refresh_token,
    token_type: 'bearer',
    type: 'recovery'
  });
  await page.goto(`/staff/login?reset=1#${hash}`);
  await expect(page.getByTestId('new-password')).toBeVisible();
  const put = page.waitForRequest((r) => r.method() === 'PUT' && r.url().includes('/auth/v1/user'));
  await page.getByLabel(/New password/).fill('a-new-long-password');
  await page.getByRole('button', { name: 'Save password' }).click();
  expect((await put).postDataJSON()).toMatchObject({ password: 'a-new-long-password' });
  await expect(page).toHaveURL(/\/staff$/);
});
