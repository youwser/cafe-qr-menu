// Stops an unfinished shop from being published. Runs first in `npm run build`, but
// only checks when RELEASE_CHECK=production (set it in Cloudflare Pages' *Production*
// environment variables, not Preview). Branch previews and demo builds are unaffected.
//
// Try it by hand:  RELEASE_CHECK=production node web/scripts/release-check.mjs
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const WEB = resolve(import.meta.dirname, '..');

/** Fields of OWNER_DETAILS (src/lib/customer/business.ts) a real shop must fill in. */
const SELLER_FIELDS = [
  'ssmNo',
  'address',
  'email',
  'privacyContact',
  'effectiveDate',
  'refundRules'
];

/** TypeScript module with no imports -> its exports. */
async function loadTs(file) {
  const { default: ts } = await import('typescript');
  const js = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
}

function* sources(dir) {
  for (const name of readdirSync(dir)) {
    const file = join(dir, name);
    if (statSync(file).isDirectory()) {
      if (name !== 'demo') yield* sources(file);
    } else if (/\.(ts|svelte|html|json|webmanifest)$/.test(name) && !name.includes('.test.')) {
      yield file;
    }
  }
}

/** The column list the customer menu really asks for, read from api/public.ts. */
export function menuColumns(web = WEB) {
  const src = readFileSync(join(web, 'src/lib/api/public.ts'), 'utf8');
  const get = (name) => new RegExp(`const ${name} =\\s*'([^']+)'`).exec(src)?.[1];
  return { items: get('ITEM_COLUMNS'), settings: get('SETTINGS_COLUMNS') };
}

function checkEnv(env) {
  const out = [];
  const url = env.VITE_SUPABASE_URL?.trim() ?? '';
  if (!url) out.push('VITE_SUPABASE_URL is not set');
  else if (!url.startsWith('https://') || /localhost|127\.0\.0\.1|xyzcompany|\.invalid/.test(url)) {
    out.push('VITE_SUPABASE_URL is not a real https Supabase address');
  }
  const key = env.VITE_SUPABASE_ANON_KEY?.trim() ?? '';
  let role = '';
  try {
    role = JSON.parse(Buffer.from(key.split('.')[1] ?? '', 'base64url').toString()).role;
  } catch {
    // not a JWT (new style "publishable" keys)
  }
  if (!key) out.push('VITE_SUPABASE_ANON_KEY is not set');
  else if (/paste|replace|dummy/i.test(key)) out.push('VITE_SUPABASE_ANON_KEY is a placeholder');
  else if (role === 'service_role' || key.startsWith('sb_secret_')) {
    out.push('VITE_SUPABASE_ANON_KEY is the SECRET key. It would be published to everyone');
  }
  const site = env.VITE_TURNSTILE_SITE_KEY?.trim() ?? '';
  if (!site) out.push('VITE_TURNSTILE_SITE_KEY is not set (robot check must be on at launch)');
  else if (/^[123]x0{20}[A-F]{2}$/.test(site)) {
    out.push('VITE_TURNSTILE_SITE_KEY is a Cloudflare test key');
  }
  return out;
}

async function checkSources(web) {
  const out = [];
  const { POLICIES_DRAFT, OWNER_DETAILS } = await loadTs(join(web, 'src/lib/customer/business.ts'));
  if (POLICIES_DRAFT !== false) out.push('business.ts: POLICIES_DRAFT is still true');
  const empty = SELLER_FIELDS.filter((f) => !OWNER_DETAILS?.[f]?.trim());
  if (empty.length) out.push(`business.ts: OWNER_DETAILS is empty for ${empty.join(', ')}`);
  for (const file of sources(join(web, 'src'))) {
    // comments may mention it; only text that can reach a customer counts
    const code = readFileSync(file, 'utf8').replace(
      /\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|^\s*\/\/.*$/gm,
      ''
    );
    if (code.includes('(placeholder)')) {
      out.push(`${relative(web, file)} still says "(placeholder)"`);
    }
  }
  return out;
}

/** What customers will read from the database, and whether the migrations are applied. */
async function checkBackend(env, web, fetcher) {
  const url = env.VITE_SUPABASE_URL.replace(/\/+$/, '');
  const key = env.VITE_SUPABASE_ANON_KEY;
  const get = async (path) => {
    const res = await fetcher(`${url}/rest/v1/${path}`, {
      headers: { apikey: key, authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(20_000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    return res.json();
  };
  const columns = menuColumns(web);
  if (!columns.items || !columns.settings) {
    return ['release-check cannot find ITEM_COLUMNS / SETTINGS_COLUMNS in api/public.ts'];
  }
  let items, settings;
  try {
    [items, [settings]] = await Promise.all([
      get(`menu_items?select=${columns.items}`),
      get(`settings?select=${columns.settings}`)
    ]);
  } catch (e) {
    return [
      `the database did not answer the menu query (run "supabase db push" BEFORE deploying the web app): ${e.message}`
    ];
  }
  const out = [];
  if (!settings) return ['database: the settings row is missing (run seed.sql once)'];
  if (/placeholder/i.test(settings.business_name))
    out.push('database: business_name is a placeholder');
  for (const f of ['contact_phone', 'payment_gateway']) {
    if (!settings[f]?.trim()) out.push(`database: settings.${f} is empty`);
  }
  if (!items.length) out.push('database: the menu is empty');
  const unchecked = items.filter((i) => /placeholder/i.test(i.allergens ?? ''));
  if (unchecked.length) {
    out.push(`database: allergens are still placeholders on ${unchecked.length} menu items`);
  }
  return out;
}

export async function releaseProblems({ env, web = WEB, fetcher = fetch }) {
  const envProblems = checkEnv(env);
  const problems = [...envProblems, ...(await checkSources(web))];
  if (!envProblems.some((p) => p.startsWith('VITE_SUPABASE'))) {
    problems.push(...(await checkBackend(env, web, fetcher)));
  }
  return problems;
}

async function main() {
  const flag = process.env.RELEASE_CHECK ?? '';
  if (!flag) {
    console.log('release-check: skipped (preview build; RELEASE_CHECK is not "production")');
    return;
  }
  if (flag !== 'production') {
    console.error(`release-check: RELEASE_CHECK="${flag}" is not understood (use "production")`);
    process.exit(1);
  }
  const { loadEnv } = await import('vite');
  const env = { ...loadEnv('production', WEB, 'VITE_'), ...process.env };
  const problems = await releaseProblems({ env });
  if (problems.length) {
    console.error(`release-check: NOT ready to publish:\n  - ${problems.join('\n  - ')}`);
    process.exit(1);
  }
  console.log('release-check: ready to publish');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
