import { defineConfig } from '@playwright/test';

/**
 * UX STUDY (not a CI suite): persona journeys on the DEMO build, measured, not asserted.
 *
 *   npx playwright test -c tests/ux-study/playwright.study.config.ts      (from web/)
 *
 * Matrix: iPhone SE 375×667, iPhone 13 390×844, Android 360×800 × text 100 % / 200 %
 * (Safari-style page zoom: half the CSS viewport at twice the DPR) × 5 personas, every
 * journey on slow 4G with a 4× CPU slowdown (Chrome DevTools Protocol, so Chromium).
 *
 * Env:
 *   STUDY_BUILD  folder to serve (default: build-demo; copy a build aside to compare)
 *   STUDY_OUT    where journeys/*.json, study.json and study.md go
 *                (default: test-results/ux-study)
 *   STUDY_BASELINE  a previous study.json: study.md then adds a before/after table
 *   STUDY_SHOTS  folder for screenshots of each new screen (iPhone SE + iPhone 13 only)
 *   STUDY_PORT   port of the static server (default 4420)
 *   STUDY_ONLY   regexp over journey ids, e.g. "group|hurry"
 *   PW_CHROMIUM_EXECUTABLE  Chromium binary
 * Build first (npm run build:demo); the study never builds.
 */
const exe = process.env.PW_CHROMIUM_EXECUTABLE;
const PORT = Number(process.env.STUDY_PORT ?? 4420);

export default defineConfig({
  testDir: '.',
  testMatch: /\.study\.ts$/,
  outputDir: '../../test-results/ux-study-runs',
  // timings: one journey at a time (CPU throttling multiplies any contention)
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 240_000,
  reporter: [['list']],
  globalTeardown: './report.ts',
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
    env: { STUDY_PORT: String(PORT), STUDY_BUILD: process.env.STUDY_BUILD ?? 'build-demo' }
  }
});
