import { defineConfig, devices, type Project } from '@playwright/test';

/**
 * Staff app e2e against the DEMO build (in-memory data, no backend), at iPad size in
 * landscape and portrait. Same WebKit/Chromium switch as playwright.config.ts:
 *   PW_FORCE_CHROMIUM=1 [PW_CHROMIUM_EXECUTABLE=/usr/bin/google-chrome] npm run test:e2e:demo
 */
const forceChromium = process.env.PW_FORCE_CHROMIUM === '1';
const chromiumExe = process.env.PW_CHROMIUM_EXECUTABLE;

function device(name: keyof typeof devices): Project['use'] {
  const d = devices[name];
  if (!forceChromium) return d;
  return {
    ...d,
    browserName: 'chromium',
    defaultBrowserType: 'chromium',
    ...(chromiumExe ? { launchOptions: { executablePath: chromiumExe } } : {})
  };
}

const PORT = 4175;

export default defineConfig({
  testDir: 'tests/e2e-demo',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    acceptDownloads: true
  },
  projects: [
    { name: 'ipad-landscape', use: device('iPad (gen 7) landscape') },
    { name: 'ipad-portrait', use: device('iPad (gen 7)') }
  ],
  webServer: {
    command: `npm run build:demo && node scripts/serve-static.mjs build-demo ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000
  }
});
