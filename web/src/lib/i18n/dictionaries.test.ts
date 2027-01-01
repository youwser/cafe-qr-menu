import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { en as customerText, type MessageKey } from './en.ts';
import { enStaff } from './en-staff.ts';
import { isCustomerKey } from './locale.ts';
import { ms } from './ms.ts';
import { zh } from './zh.ts';

const en = { ...customerText, ...enStaff };
const keys = Object.keys(en) as MessageKey[];
const customer = keys.filter(isCustomerKey);
const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

const src = resolve(import.meta.dirname, '../..');
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.(svelte|ts)$/.test(name) && !name.endsWith('.test.ts') ? [p] : [];
  });
}

describe.each([
  ['ms', ms],
  ['zh', zh]
])('%s dictionary', (_, dict) => {
  it('has every customer-facing key', () => {
    expect(customer.filter((k) => !dict[k]?.trim())).toEqual([]);
  });
  it('has no staff keys or unknown keys', () => {
    expect(Object.keys(dict).filter((k) => !customer.includes(k as MessageKey))).toEqual([]);
  });
  it('keeps every {placeholder}', () => {
    const wrong = customer.filter((k) => dict[k] && holes(dict[k]!).join() !== holes(en[k]).join());
    expect(wrong).toEqual([]);
  });
  it('keeps the brand names', () => {
    for (const k of customer) {
      if (/Touch ['’]n Go/.test(en[k])) expect(dict[k], k).toMatch(/Touch ['’]n Go/);
      if (en[k].includes('DuitNow')) expect(dict[k], k).toContain('DuitNow');
    }
  });
});

it('customer screens use no key that counts as staff-only', () => {
  const customerFiles = [
    'lib/customer',
    'lib/legal',
    'routes/(customer)',
    'lib/demo/CustomerDemoBar.svelte'
  ].flatMap((p) => (p.endsWith('.svelte') ? [join(src, p)] : files(join(src, p))));
  const used = customerFiles.flatMap((f) =>
    [...readFileSync(f, 'utf8').matchAll(/['"`]([a-z]+(?:\.[A-Za-z0-9_]+)+)['"`]/g)].map(
      (m) => m[1]!
    )
  );
  expect(used.filter((k) => k in en && !isCustomerKey(k as MessageKey))).toEqual([]);
});

it('the staff file holds no text a customer screen needs', () => {
  expect(Object.keys(enStaff).filter((k) => isCustomerKey(k as MessageKey))).toEqual([]);
});
