import { defineConfig, devices, type Project } from '@playwright/test';

/**
 * UX smoothness suite (docs/ux-test-plan.md). Run: `npm run test:ux -w web`.
 *
 * - staff-*: the staff iPad app on the DEMO build (in-memory data, no backend).
 * - customer-*: the customer app on a production build whose API host is fake; every
 *   Supabase call is answered by route mocks (tests/ux/fixtures.ts).
 *
 * Speed checks throttle the network and CPU through the Chrome DevTools Protocol, so
 * the suite runs on Chromium with device emulation (viewport, touch, DPR, user agent).
 * WebKit/Safari behaviour (keyboard, zoom-on-focus, returning from the TNG app) is in
 * the manual real-device checklist. Override the browser binary with
 * PW_CHROMIUM_EXECUTABLE=/usr/bin/google-chrome if Playwright's Chromium is not installed.
 * Evidence (screenshots + metrics JSON) goes to UX_EVIDENCE_DIR (default test-results/ux-evidence).
 */
const exe = process.env.PW_CHROMIUM_EXECUTABLE;
const STAFF_PORT = Number(process.env.UX_STAFF_PORT ?? 4317);
const CUSTOMER_PORT = Number(process.env.UX_CUSTOMER_PORT ?? 4318);

function chromium(name: keyof typeof devices, extra: Project['use'] = {}): Project['use'] {
  return {
    ...devices[name],
    browserName: 'chromium',
    defaultBrowserType: 'chromium',
    ...(exe ? { launchOptions: { executablePath: exe } } : {}),
    ...extra
  };
}

const staff = { testMatch: /staff\.ux\.spec\.ts/ };
const customer = { testMatch: /customer\.ux\.spec\.ts/ };

export default defineConfig({
  testDir: '.',
  outputDir: '../../test-results/ux',
  fullyParallel: true,
  // Timing tests are sensitive to CPU contention (CPU throttling multiplies it): one
  // worker gives stable numbers. Override with --workers for a quick functional run.
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [['list']],
  globalTeardown: './merge-metrics.ts',
  use: { trace: 'retain-on-failure' },
  projects: [
    {
      name: 'staff-ipad-landscape',
      ...staff,
      use: chromium('iPad (gen 7) landscape', { baseURL: `http://localhost:${STAFF_PORT}` })
    },
    {
      name: 'staff-ipad-portrait',
      ...staff,
      use: chromium('iPad (gen 7)', { baseURL: `http://localhost:${STAFF_PORT}` })
    },
    {
      name: 'customer-iphone13',
      ...customer,
      use: chromium('iPhone 13', { baseURL: `http://localhost:${CUSTOMER_PORT}` })
    },
    {
      // Small Android: 360×640 is the smallest viewport we commit to.
      name: 'customer-android-360',
      ...customer,
      use: chromium('Galaxy S8', {
        baseURL: `http://localhost:${CUSTOMER_PORT}`,
        viewport: { width: 360, height: 640 }
      })
    }
  ],
  webServer: {
    command: 'node tests/ux/serve.mjs',
    cwd: '../..',
    url: `http://localhost:${STAFF_PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 300_000
  }
});
