import { defineConfig, devices, type Project } from '@playwright/test';

/**
 * Two device projects: the customer's phone (iPhone 13) and the owner's iPad.
 * Both presets default to WebKit (Safari engine) — installed in CI with
 * `npx playwright install --with-deps webkit`.
 *
 * Where WebKit cannot be downloaded, run the same device emulation (viewport, touch,
 * user agent) on Chromium instead:
 *   PW_FORCE_CHROMIUM=1 [PW_CHROMIUM_EXECUTABLE=/usr/bin/google-chrome] npm run test:e2e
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

// PW_PORT: run beside another server already using 4173.
const PORT = Number(process.env.PW_PORT ?? 4173);

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure'
  },
  projects: [
    { name: 'phone', use: device('iPhone 13') },
    { name: 'ipad', use: device('iPad (gen 7) landscape') }
  ],
  webServer: {
    command: `npm run build && npm run preview -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000
  }
});
