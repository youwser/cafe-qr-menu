import { defineConfig } from '@playwright/test';

/**
 * RUSH SIMULATION (not a CI suite): see rush.ts.
 *   npm run build:demo && npx playwright test -c tests/ux-study/playwright.rush.config.ts
 * Env: RUSH_BUILD folder to serve (default build-demo), RUSH_PORT (default 4430), and
 * those listed in rush.ts. No CPU throttling: the iPad is on shop wifi.
 */
const exe = process.env.PW_CHROMIUM_EXECUTABLE;
const PORT = Number(process.env.RUSH_PORT ?? 4430);

export default defineConfig({
  testDir: '.',
  testMatch: /rush\.ts$/,
  outputDir: '../../test-results/rush-runs',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    browserName: 'chromium',
    ...(exe ? { launchOptions: { executablePath: exe } } : {})
  },
  webServer: {
    command: `node tests/ux-study/serve.mjs`,
    cwd: '../..',
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 30_000,
    env: { STUDY_PORT: String(PORT), STUDY_BUILD: process.env.RUSH_BUILD ?? 'build-demo' }
  }
});
