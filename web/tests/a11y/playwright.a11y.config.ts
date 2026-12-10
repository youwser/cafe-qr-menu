import { defineConfig, devices, type Project } from '@playwright/test';

/**
 * Accessibility: axe-core scans of every customer and staff screen (demo build), plus a
 * keyboard-only order. Run: `npm run test:a11y -w web` (same server as test:owner,
 * ports 4450/4451; T2_SKIP_BUILD=1 reuses the builds).
 *   a11y-phone     customer screens, iPhone 13
 *   a11y-ipad      staff screens, iPad landscape
 *   a11y-keyboard  keyboard-only order placement (desktop Chrome: a hardware keyboard)
 * Browser switch as in the other configs: PW_FORCE_CHROMIUM=1 PW_CHROMIUM_EXECUTABLE=…
 */
const forceChromium = process.env.PW_FORCE_CHROMIUM === '1';
const chromiumExe = process.env.PW_CHROMIUM_EXECUTABLE;
const DEMO = `http://localhost:${process.env.T2_DEMO_PORT ?? 4450}`;

function device(name: keyof typeof devices): Project['use'] {
  const d = { ...devices[name], baseURL: DEMO };
  if (!forceChromium) return d;
  return {
    ...d,
    browserName: 'chromium',
    defaultBrowserType: 'chromium',
    ...(chromiumExe ? { launchOptions: { executablePath: chromiumExe } } : {})
  };
}

export default defineConfig({
  testDir: '.',
  outputDir: '../../test-results/a11y',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { trace: 'retain-on-failure' },
  projects: [
    { name: 'a11y-phone', testMatch: /customer\.a11y\.spec\.ts/, use: device('iPhone 13') },
    {
      name: 'a11y-ipad',
      testMatch: /staff\.a11y\.spec\.ts/,
      use: device('iPad (gen 7) landscape')
    },
    { name: 'a11y-keyboard', testMatch: /keyboard\.a11y\.spec\.ts/, use: device('Desktop Chrome') }
  ],
  webServer: {
    command: 'node tests/owner/serve.mjs',
    cwd: '../..',
    url: DEMO,
    reuseExistingServer: !process.env.CI,
    timeout: 300_000
  }
});
