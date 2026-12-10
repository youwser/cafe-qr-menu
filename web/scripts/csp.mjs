// Adds a Content-Security-Policy to the build's `_headers` (Cloudflare Pages).
//   node scripts/csp.mjs build        (production; VITE_SUPABASE_URL from env/.env files)
//   node scripts/csp.mjs build-demo   (demo: talks to nobody)
//
// Why after the build: SvelteKit's SPA fallback (index.html) boots with one small inline
// <script> whose text changes every build, so the policy allows exactly that script by
// its SHA-256 hash instead of 'unsafe-inline'. Everything else is same-origin, plus:
//   - connect-src: the Supabase project (REST/Auth/RPC over https, Realtime over wss);
//   - Google Fonts for the owner's pages (stylesheet + font files);
//   - img-src https: for menu pictures (menu_items.image_url must be https, DB-checked);
//   - style-src 'unsafe-inline': Svelte renders style="" attributes from templates.
//     Scripts stay locked down; style injection cannot run code.
// When a real payment gateway is added, extend form-action / connect-src for it here.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadEnv } from 'vite';

const web = resolve(import.meta.dirname, '..');
const dir = process.argv[2] ?? 'build';
const demo = dir === 'build-demo';
const out = resolve(web, dir);

const html = readFileSync(join(out, 'index.html'), 'utf8');
const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(
  (m) => `'sha256-${createHash('sha256').update(m[1], 'utf8').digest('base64')}'`
);
if (!hashes.length) throw new Error(`csp: no inline <script> found in ${dir}/index.html`);

let connect = ["'self'"];
if (!demo) {
  const env = loadEnv('production', web, 'VITE_');
  const raw = process.env.VITE_SUPABASE_URL ?? env.VITE_SUPABASE_URL;
  if (raw) {
    const u = new URL(raw);
    connect = ["'self'", u.origin, `${u.protocol === 'http:' ? 'ws:' : 'wss:'}//${u.host}`];
  }
}

const policy = [
  "default-src 'self'",
  `script-src 'self' ${hashes.join(' ')}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: https:",
  `connect-src ${connect.join(' ')}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'"
].join('; ');

const file = join(out, '_headers');
const lines = readFileSync(file, 'utf8').split('\n');
if (lines.some((l) => /^\s+Content-Security-Policy:/i.test(l))) {
  throw new Error(`csp: ${dir}/_headers already has a Content-Security-Policy`);
}
const at = lines.findIndex((l) => l.trim() === '/*');
if (at < 0) throw new Error(`csp: no "/*" block in ${dir}/_headers`);
lines.splice(at + 1, 0, `  Content-Security-Policy: ${policy}`);
writeFileSync(file, lines.join('\n'));
console.log(
  `csp: ${dir}/_headers (${hashes.length} inline script hash, connect ${connect.join(' ')})`
);
