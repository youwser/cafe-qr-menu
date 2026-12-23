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
//   - Cloudflare Turnstile (RT-02), only when VITE_TURNSTILE_SITE_KEY is set: script-src
//     and frame-src https://challenges.cloudflare.com.
// The policy text itself is built in ./csp-policy.mjs (unit-tested).
// When a real payment gateway is added, extend form-action / connect-src for it there.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadEnv } from 'vite';
import { buildPolicy } from './csp-policy.mjs';

const web = resolve(import.meta.dirname, '..');
const dir = process.argv[2] ?? 'build';
const demo = dir === 'build-demo';
const out = resolve(web, dir);

const html = readFileSync(join(out, 'index.html'), 'utf8');
const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(
  (m) => `'sha256-${createHash('sha256').update(m[1], 'utf8').digest('base64')}'`
);
if (!hashes.length) throw new Error(`csp: no inline <script> found in ${dir}/index.html`);

const env = demo ? {} : loadEnv('production', web, 'VITE_');
const supabaseUrl = demo ? undefined : (process.env.VITE_SUPABASE_URL ?? env.VITE_SUPABASE_URL);
const turnstileSiteKey = demo
  ? undefined
  : (process.env.VITE_TURNSTILE_SITE_KEY ?? env.VITE_TURNSTILE_SITE_KEY);
const policy = buildPolicy({ hashes, supabaseUrl, turnstileSiteKey, demo });
const connect = /connect-src ([^;]*)/.exec(policy)[1].split(' ');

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
  `csp: ${dir}/_headers (${hashes.length} inline script hash, connect ${connect.join(' ')}${
    policy.includes('challenges.cloudflare.com') ? ', Turnstile' : ''
  })`
);
