// Fails if demo-only code reached a build directory (or, with --expect, if it did NOT
// reach the demo build, which would make the first check meaningless).
//   node scripts/assert-no-demo.mjs build            -> production build: must be clean
//   node scripts/assert-no-demo.mjs build-demo --expect
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Strings that only exist in src/lib/demo/* (adapter session key, demo menu data).
const MARKERS = ['kopi-demo-adapter-session', 'Stone-ground matcha whisked into milk.'];
const dir = resolve(import.meta.dirname, '..', process.argv[2] ?? 'build');
const expect = process.argv.includes('--expect');

function* files(d) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) yield* files(p);
    else if (/\.(js|html|css|json)$/.test(f)) yield p;
  }
}

const hits = [];
for (const f of files(dir)) {
  const text = readFileSync(f, 'utf8');
  for (const m of MARKERS) if (text.includes(m)) hits.push(`${f}: ${m}`);
}

if (expect && !hits.some((h) => h.endsWith(MARKERS[0]))) {
  console.error(`assert-no-demo: demo adapter marker not found in ${dir} (check the markers)`);
  process.exit(1);
}
if (!expect && hits.length) {
  console.error(`assert-no-demo: demo code found in production build:\n  ${hits.join('\n  ')}`);
  process.exit(1);
}
console.log(`assert-no-demo: ${expect ? 'demo build contains the demo adapter' : 'no demo code in'} ${dir}`);
