import { defineConfig, devices, type Project } from '@playwright/test';

/**
 * Owner (iPad) flows S1–S12, edge cases E7/E8/E17 and security headers.
 * Run: `npm run test:owner -w web` (builds both apps, serves them on 4450/4451).
 *
 *   ipad-*      staff app on the DEMO build (in-browser data), landscape + portrait.
 *   prod-ipad   the PRODUCTION build with a fake Supabase host answered by route mocks
 *               (*.prod.spec.ts): real sign-in code path for wrong password / non-owner,
 *               and the real security headers.
 *
 * WebKit is used for the iPad projects unless PW_FORCE_CHROMIUM=1 (same switch as the
 * other configs): PW_FORCE_CHROMIUM=1 PW_CHROMIUM_EXECUTABLE=/path/to/chrome.
 * Ports: T2_DEMO_PORT (4450) / T2_PROD_PORT (4451). T2_SKIP_BUILD=1 reuses the builds.
 */
const forceChromium = process.env.PW_FORCE_CHROMIUM === '1';
const chromiumExe = process.env.PW_CHROMIUM_EXECUTABLE;
const DEMO = `http://localhost:${process.env.T2_DEMO_PORT ?? 4450}`;
const PROD = `http://localhost:${process.env.T2_PROD_PORT ?? 4451}`;

function device(name: keyof typeof devices, baseURL: string): Project['use'] {
  const d = { ...devices[name], baseURL };
  if (!forceChromium) return d;
  return {
    ...d,
    browserName: 'chromium',
    defaultBrowserType: 'chromium',
    ...(chromiumExe ? { launchOptions: { executablePath: chromiumExe } } : {})
  };
}

const demoSpecs = { testMatch: /^(?!.*\.prod\.spec\.ts$).*\.spec\.ts$/ };
const prodSpecs = { testMatch: /\.prod\.spec\.ts$/ };

export default defineConfig({
  testDir: '.',
  outputDir: '../../test-results/owner',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { trace: 'retain-on-failure', acceptDownloads: true },
  projects: [
    { name: 'ipad-landscape', ...demoSpecs, use: device('iPad (gen 7) landscape', DEMO) },
    { name: 'ipad-portrait', ...demoSpecs, use: device('iPad (gen 7)', DEMO) },
    { name: 'prod-ipad', ...prodSpecs, use: device('iPad (gen 7) landscape', PROD) }
  ],
  webServer: {
    command: 'node tests/owner/serve.mjs',
    cwd: '../..',
    url: DEMO,
    reuseExistingServer: !process.env.CI,
    timeout: 300_000
  }
});
