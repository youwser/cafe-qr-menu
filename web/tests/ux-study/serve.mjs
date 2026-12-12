// Static server for the UX study: serves STUDY_BUILD (a demo build folder) on STUDY_PORT
// with gzip and long-lived caching of /_app/immutable/*, like Cloudflare Pages, so the
// throttled timings reflect real transfer sizes. SPA fallback to index.html.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, isAbsolute, join, normalize, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const web = resolve(import.meta.dirname, '..', '..');
const dirArg = process.env.STUDY_BUILD ?? 'build-demo';
const root = isAbsolute(dirArg) ? dirArg : join(web, dirArg);
const port = Number(process.env.STUDY_PORT ?? 4420);
if (!existsSync(join(root, 'index.html'))) {
  console.error(`no build in ${root}: run npm run build:demo first`);
  process.exit(1);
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
const ZIP = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt']);

createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  let file = normalize(join(root, path));
  if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) {
    file = join(root, 'index.html');
  }
  const ext = extname(file);
  let body = readFileSync(file);
  /** @type {Record<string, string>} */
  const headers = {
    'content-type': TYPES[ext] ?? 'application/octet-stream',
    'cache-control': path.startsWith('/_app/immutable/')
      ? 'public, max-age=31536000, immutable'
      : 'no-cache'
  };
  if (ZIP.has(ext) && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) {
    body = gzipSync(body);
    headers['content-encoding'] = 'gzip';
  }
  res.writeHead(200, headers);
  res.end(body);
}).listen(port, () => console.log(`ux-study: ${root} on http://localhost:${port}`));
