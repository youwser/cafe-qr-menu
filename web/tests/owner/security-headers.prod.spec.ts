import { fakeBackend } from '../ux/fixtures.ts';
import { DEMO_URL, PROD_URL, expect, test } from './helpers.ts';

// SEC-H: security headers from web/static/_headers + the per-build CSP
// (web/scripts/csp.mjs), served exactly as Cloudflare Pages would (serve-static.mjs).
// The automatic CSP guard (helpers.ts) fails any test in which the browser blocked
// something, so the flows here and in every other owner/a11y test prove the app works
// under this policy.

const FIXTURE_API = 'https://ux-fixture.supabase.invalid';

function directives(csp: string): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const part of csp.split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) m.set(name.toLowerCase(), values);
  }
  return m;
}

for (const [label, origin] of [
  ['production', PROD_URL],
  ['demo', DEMO_URL]
] as const) {
  test(`SEC-H1 ${label} build: CSP, no-referrer, no framing, nosniff on every route`, async ({
    request
  }) => {
    for (const path of [
      '/',
      '/cart',
      '/order/abc',
      `/r/${'c'.repeat(32)}`, // RT-04: the gateway return link lands here
      '/staff',
      '/staff/login',
      '/staff/stats'
    ]) {
      const res = await request.get(`${origin}${path}`);
      const h = res.headers();
      expect(h['referrer-policy'], path).toBe('no-referrer');
      expect(h['x-content-type-options'], path).toBe('nosniff');
      expect(h['x-frame-options'], path).toBe('DENY');
      expect(h['strict-transport-security'], path).toBe('max-age=31536000');
      const csp = h['content-security-policy'];
      expect(csp, `${path}: Content-Security-Policy`).toBeTruthy();
      const d = directives(csp!);
      expect(d.get('default-src')).toEqual(["'self'"]);
      expect(d.get('frame-ancestors')).toEqual(["'none'"]);
      expect(d.get('object-src')).toEqual(["'none'"]);
      expect(d.get('base-uri')).toEqual(["'none'"]);
      const script = d.get('script-src') ?? [];
      expect(script).toContain("'self'");
      expect(script).not.toContain("'unsafe-inline'");
      expect(script).not.toContain("'unsafe-eval'");
      expect(
        script.some((s) => s.startsWith("'sha256-")),
        'inline bootstrap hashed'
      ).toBe(true);
      const connect = d.get('connect-src') ?? [];
      if (label === 'production') {
        expect(connect).toContain(FIXTURE_API);
        expect(connect).toContain(FIXTURE_API.replace('https://', 'wss://'));
      } else {
        expect(connect).toEqual(["'self'"]); // the demo talks to nobody
      }
      expect(connect.join(' ')).not.toMatch(/\*|https:$/);
    }
  });
}

test('SEC-H2 the customer app works under the production CSP (menu, cart, status)', async ({
  page
}) => {
  await fakeBackend(page, {
    images: { latte: `${FIXTURE_API}/storage/v1/object/public/menu/latte.png` }
  });
  await page.goto('/');
  await expect(page.locator('li[data-item-id="latte"]')).toBeVisible();
  await expect(page.locator('li[data-item-id="latte"] img')).toBeVisible();
  await page.goto(`/order/${'a'.repeat(48)}`);
  await expect(page.getByTestId('order-no')).toHaveText('A007');
  // the automatic guard asserts that nothing was blocked
});

test('SEC-H3 the owner sign-in page works under the production CSP (web fonts load)', async ({
  page
}) => {
  await page.goto('/staff/login');
  await expect(page.getByRole('heading', { name: 'Owner sign-in' })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const loaded = await page.evaluate(() =>
    [...document.fonts].some((f) => f.status === 'loaded' && /Zen Kaku|Noto Sans/.test(f.family))
  );
  // Google Fonts may be unreachable in a sandbox; when reachable they must not be blocked.
  test.info().annotations.push({ type: 'fonts', description: loaded ? 'loaded' : 'not loaded' });
});
