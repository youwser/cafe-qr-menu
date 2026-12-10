import { defineConfig, devices, type Project } from '@playwright/test';

/**
 * E2E against the DEMO build (in-browser data, no backend):
 *   - staff app (staff*.spec.ts) at iPad size in landscape and portrait;
 *   - customer app (customer*.spec.ts) on an iPhone 13 and a small 360×640 Android phone.
 * Same WebKit/Chromium switch as playwright.config.ts:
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

// PW_DEMO_PORT: run beside another server already using 4175.
const PORT = Number(process.env.PW_DEMO_PORT ?? 4175);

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
    {
      name: 'ipad-landscape',
      use: device('iPad (gen 7) landscape'),
      testIgnore: /customer.*\.spec\.ts/
    },
    { name: 'ipad-portrait', use: device('iPad (gen 7)'), testIgnore: /customer.*\.spec\.ts/ },
    { name: 'iphone-13', use: device('iPhone 13'), testMatch: /customer.*\.spec\.ts/ },
    {
      // small Android phone (Chromium engine even without the switch)
      name: 'android-360',
      use: {
        ...devices['Galaxy S8'],
        viewport: { width: 360, height: 640 },
        ...(chromiumExe ? { launchOptions: { executablePath: chromiumExe } } : {})
      },
      testMatch: /customer.*\.spec\.ts/
    }
  ],
  webServer: {
    command: `npm run build:demo && node scripts/serve-static.mjs build-demo ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000
  }
});
