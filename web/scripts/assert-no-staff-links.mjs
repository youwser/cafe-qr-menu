// Customers must never be pointed at the owner's pages. Fails if any code that a
// customer page loads (its route node, its layouts and everything they import, statically
// or lazily) contains a "/staff" path.
//   node scripts/assert-no-staff-links.mjs build                -> production: must be clean
//   node scripts/assert-no-staff-links.mjs build-demo --expect  -> the demo build DOES link
//     to /staff (from its "About this demo" text), proving the check can see a link.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const dir = resolve(import.meta.dirname, '..', process.argv[2] ?? 'build');
const expect = process.argv.includes('--expect');
const imm = join(dir, '_app', 'immutable');

const fail = (msg) => {
  console.error(`assert-no-staff-links: ${msg}`);
  process.exit(1);
};

// The client app entry holds the route table: "/(customer)/cart":[page,[layouts],...]
const entry = readdirSync(join(imm, 'entry')).find((f) => /^app\..*\.js$/.test(f));
if (!entry) fail(`no app entry in ${imm}/entry`);
const app = readFileSync(join(imm, 'entry', entry), 'utf8');
const routes = [...app.matchAll(/"(\/\(customer\)[^"]*)":\[(-?\d+),\[([\d,]*)\]/g)];
if (routes.length < 4) fail(`found only ${routes.length} customer routes in ${entry}`);

const nodeIds = new Set([0]); // root layout
for (const [, , page, layouts] of routes) {
  nodeIds.add(Math.abs(Number(page)));
  for (const l of layouts.split(',').filter(Boolean)) nodeIds.add(Number(l));
}
const nodeFiles = readdirSync(join(imm, 'nodes'));
const start = [...nodeIds].map((id) => {
  const f = nodeFiles.find((n) => n.startsWith(`${id}.`) && n.endsWith('.js'));
  if (!f) fail(`node ${id} not found`);
  return join(imm, 'nodes', f);
});

// Walk static and dynamic imports of the customer nodes.
const seen = new Set();
const queue = [...start];
while (queue.length) {
  const f = queue.pop();
  if (seen.has(f)) continue;
  seen.add(f);
  const src = readFileSync(f, 'utf8');
  for (const m of src.matchAll(/(?:from\s*|import\s*\(?\s*)["'`](\.{1,2}\/[^"'`]+\.js)["'`]/g)) {
    const p = resolve(dirname(f), m[1]);
    if (existsSync(p)) queue.push(p);
  }
}

const STAFF = /["'`]\/staff(?:[/"'`?#]|$)/;
const hits = [...seen].filter((f) => STAFF.test(readFileSync(f, 'utf8')));

if (expect) {
  if (!hits.length) fail(`expected a /staff link in ${dir} (demo "About this demo"), found none`);
  console.log(`assert-no-staff-links: demo build links to /staff (${hits.length} file)`);
} else {
  if (hits.length)
    fail(`customer pages link to /staff in a production build:\n  ${hits.join('\n  ')}`);
  console.log(`assert-no-staff-links: ${seen.size} customer files in ${dir}, none link to /staff`);
}
