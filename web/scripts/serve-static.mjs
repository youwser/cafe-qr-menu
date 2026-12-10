// Minimal static server with SPA fallback (like Cloudflare Pages without 404.html).
// Used by the demo e2e tests:  node scripts/serve-static.mjs build-demo 4175
//
// Like Cloudflare Pages it applies the build's own `_headers` file (security headers,
// CSP, cache rules), so every e2e run exercises the headers that production will send.
// Supported subset of the Pages syntax: path patterns with `*` splats, `Name: value`
// lines indented under a pattern, `#` comments. Rules for the same header from several
// matching patterns are joined with ", " (as Pages does).
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

/**
 * Parse a Cloudflare Pages `_headers` file.
 * @param {string} text
 * @returns {{ pattern: RegExp, headers: [string, string][] }[]}
 */
export function parseHeaders(text) {
  /** @type {{ pattern: RegExp, headers: [string, string][] }[]} */
  const rules = [];
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    if (!/^\s/.test(raw)) {
      const src = raw
        .trim()
        .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*');
      rules.push({ pattern: new RegExp(`^${src}$`), headers: [] });
      continue;
    }
    const m = /^\s+([A-Za-z0-9-]+):\s*(.*)$/.exec(raw);
    const rule = rules[rules.length - 1];
    if (m && rule) rule.headers.push([String(m[1]).toLowerCase(), String(m[2])]);
  }
  return rules;
}

/**
 * Headers for a request path.
 * @param {ReturnType<typeof parseHeaders>} rules
 * @param {string} path
 */
export function headersFor(rules, path) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const r of rules) {
    if (!r.pattern.test(path)) continue;
    for (const [k, v] of r.headers) out[k] = out[k] ? `${out[k]}, ${v}` : v;
  }
  return out;
}

/**
 * Serve a build directory on a port. Returns the http.Server.
 * @param {string} dir absolute or relative to web/
 * @param {number} port
 */
export function serveStatic(dir, port) {
  const root = resolve(import.meta.dirname, '..', dir);
  const headersFile = join(root, '_headers');
  const rules = existsSync(headersFile) ? parseHeaders(readFileSync(headersFile, 'utf8')) : [];
  return createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    let file = normalize(join(root, path));
    if (!file.startsWith(root)) {
      res.writeHead(403).end();
      return;
    }
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html');
    res.writeHead(200, {
      'content-type':
        TYPES[/** @type {keyof typeof TYPES} */ (extname(file))] ?? 'application/octet-stream',
      'referrer-policy': 'no-referrer',
      ...headersFor(rules, path)
    });
    createReadStream(file).pipe(res);
  }).listen(port, () => console.log(`serving ${root} on http://localhost:${port}`));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  serveStatic(process.argv[2] ?? 'build-demo', Number(process.argv[3] ?? 4175));
}
