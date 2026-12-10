// Test server for the owner (tests/owner) and accessibility (tests/a11y) suites.
//
//   demo build                 -> web/build-demo  on T2_DEMO_PORT (default 4450)
//   production build, fixture  -> web/build       on T2_PROD_PORT (default 4451)
//
// The production build points VITE_SUPABASE_URL at a host that never resolves
// (FIXTURE_URL); the few tests that use it answer every Supabase call with Playwright
// route mocks. No backend, no real keys. Both builds are served with their own
// `_headers` (CSP and security headers), exactly as Cloudflare Pages would.
// T2_SKIP_BUILD=1 serves whatever is already in build/ and build-demo/.
import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import { serveStatic } from '../../scripts/serve-static.mjs';

// Same fixture host as the UX suite, so tests/ux/fixtures.ts route mocks work here too.
export const FIXTURE_URL = 'https://ux-fixture.supabase.invalid';
const web = resolve(import.meta.dirname, '..', '..');
const demoPort = Number(process.env.T2_DEMO_PORT ?? 4450);
const prodPort = Number(process.env.T2_PROD_PORT ?? 4451);

if (process.env.T2_SKIP_BUILD !== '1') {
  const env = {
    ...process.env,
    VITE_SUPABASE_URL: FIXTURE_URL,
    VITE_SUPABASE_ANON_KEY: 'ux-fixture-dummy-anon-key'
  };
  // Production first: `build:demo` reuses SvelteKit's generated types (see ux-test-plan).
  execSync('npm run build', { cwd: web, stdio: 'inherit', env });
  execSync('npm run build:demo', { cwd: web, stdio: 'inherit', env: process.env });
}

// Prod first: Playwright waits for the demo port, so both are up when it answers.
serveStatic('build', prodPort);
serveStatic('build-demo', demoPort);
