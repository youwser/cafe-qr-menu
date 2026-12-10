// UX test server: builds and serves BOTH apps used by the UX suite.
//
//   customer (fixture) build  ->  web/build       on UX_CUSTOMER_PORT (default 4318)
//   staff demo build          ->  web/build-demo  on UX_STAFF_PORT    (default 4317)
//
// The customer build points VITE_SUPABASE_URL at a fake host that never resolves;
// every API call is answered by Playwright route mocks (tests/ux/fixtures.ts), so no
// backend, no real keys and no network are involved. The anon "key" is a dummy string.
//
// Like Cloudflare Pages, responses are compressed (gzip) and /_app/immutable/* is
// cached forever, so throttled load timings reflect realistic transfer sizes.
// The production build runs first on purpose: `vite build --mode demo` currently fails
// on a clean checkout unless .svelte-kit/output exists (see docs/ux-test-plan.md).
//
// UX_SKIP_BUILD=1 serves whatever is already in build/ and build-demo/.
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const FIXTURE_SUPABASE_URL = 'https://ux-fixture.supabase.invalid';
const web = resolve(import.meta.dirname, '..', '..');
const customerPort = Number(process.env.UX_CUSTOMER_PORT ?? 4318);
const staffPort = Number(process.env.UX_STAFF_PORT ?? 4317);

if (process.env.UX_SKIP_BUILD !== '1') {
  const env = {
    ...process.env,
    VITE_SUPABASE_URL: FIXTURE_SUPABASE_URL,
    VITE_SUPABASE_ANON_KEY: 'ux-fixture-dummy-anon-key'
  };
  execSync('npm run build', { cwd: web, stdio: 'inherit', env });
  execSync('npm run build:demo', { cwd: web, stdio: 'inherit', env: process.env });
}

/** @type {Record<string, string>} */
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};
const COMPRESS = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt']);
/** @type {Map<string, Buffer>} */
const cache = new Map();

/** @param {string} dir @param {number} port */
function serve(dir, port) {
  const root = resolve(web, dir);
  createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    let file = normalize(join(root, path));
    if (!file.startsWith(root)) {
      res.writeHead(403).end();
      return;
    }
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html');
    const ext = extname(file);
    /** @type {Record<string, string | number>} */
    const headers = {
      'content-type': TYPES[ext] ?? 'application/octet-stream',
      'referrer-policy': 'no-referrer',
      'cache-control': path.startsWith('/_app/immutable/')
        ? 'public, max-age=31536000, immutable'
        : 'no-cache'
    };
    /** @type {Buffer} */
    let body = readFileSync(file);
    if (COMPRESS.has(ext) && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) {
      const key = `${file}:${statSync(file).mtimeMs}`;
      if (!cache.has(key)) cache.set(key, gzipSync(body, { level: 9 }));
      body = /** @type {Buffer} */ (cache.get(key));
      headers['content-encoding'] = 'gzip';
      headers.vary = 'accept-encoding';
    }
    headers['content-length'] = body.length;
    res.writeHead(200, headers).end(body);
  }).listen(port, () => console.log(`ux: serving ${dir} on http://localhost:${port}`));
}

serve('build', customerPort);
serve('build-demo', staffPort);
