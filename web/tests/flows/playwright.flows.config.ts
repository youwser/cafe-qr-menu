import { defineConfig, devices, type Project } from '@playwright/test';

/**
 * Customer flows + edge cases from the approved test plan (C1–C14, E6–E16).
 * Run: `npm run test:flows` (root) or `npm run test:flows -w web`.
 *
 * Two builds, served by tests/ux/serve.mjs (no backend, no keys):
 *   - *.demo.spec.ts : the DEMO build (in-browser data, mock payment) on FLOWS_DEMO_PORT.
 *   - *.net.spec.ts  : the PRODUCTION build pointed at a fake API host, answered by
 *                      route mocks (tests/ux/fixtures.ts) on FLOWS_NET_PORT. Used where the
 *                      test needs a real network to fail or slow down (E6, E9): the demo
 *                      API never touches the network.
 * Devices: iPhone 13 and a 360×640 Android phone. Chromium is used for both (CDP
 * throttling, `PW_CHROMIUM_EXECUTABLE=/path/to/chrome` to pick a binary).
 * Ports 4400/4401 by default so this can run beside the other suites.
 * FLOWS_SKIP_BUILD=1 serves the existing build/ and build-demo/.
 */
const exe = process.env.PW_CHROMIUM_EXECUTABLE;
const DEMO_PORT = Number(process.env.FLOWS_DEMO_PORT ?? 4400);
const NET_PORT = Number(process.env.FLOWS_NET_PORT ?? 4401);

function chromium(name: keyof typeof devices, extra: Project['use'] = {}): Project['use'] {
  return {
    ...devices[name],
    browserName: 'chromium',
    defaultBrowserType: 'chromium',
    ...(exe ? { launchOptions: { executablePath: exe } } : {}),
    ...extra
  };
}

const android = { viewport: { width: 360, height: 640 } };
const demo = { testMatch: /\.demo\.spec\.ts/ };
const net = { testMatch: /\.net\.spec\.ts/ };

export default defineConfig({
  testDir: '.',
  outputDir: '../../test-results/flows',
  fullyParallel: true,
  workers: process.env.FLOWS_WORKERS ? Number(process.env.FLOWS_WORKERS) : 4,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 8_000 },
  reporter: [['list']],
  use: { trace: 'retain-on-failure' },
  projects: [
    {
      name: 'demo-iphone13',
      ...demo,
      use: chromium('iPhone 13', { baseURL: `http://localhost:${DEMO_PORT}` })
    },
    {
      name: 'demo-android-360',
      ...demo,
      use: chromium('Galaxy S8', { baseURL: `http://localhost:${DEMO_PORT}`, ...android })
    },
    {
      name: 'net-iphone13',
      ...net,
      use: chromium('iPhone 13', { baseURL: `http://localhost:${NET_PORT}` })
    },
    {
      name: 'net-android-360',
      ...net,
      use: chromium('Galaxy S8', { baseURL: `http://localhost:${NET_PORT}`, ...android })
    }
  ],
  webServer: {
    command: 'node tests/ux/serve.mjs',
    cwd: '../..',
    env: {
      UX_STAFF_PORT: String(DEMO_PORT),
      UX_CUSTOMER_PORT: String(NET_PORT),
      ...(process.env.FLOWS_SKIP_BUILD === '1' ? { UX_SKIP_BUILD: '1' } : {})
    },
    url: `http://localhost:${DEMO_PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 300_000
  }
});
