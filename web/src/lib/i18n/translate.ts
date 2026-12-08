import type { MessageKey, Messages } from './en.ts';

export type Vars = Record<string, string | number>;

/** Pure lookup + {placeholder} interpolation with English fallback. */
export function translate(
  dict: Partial<Messages>,
  fallback: Messages,
  key: MessageKey,
  vars?: Vars
): string {
  const template = dict[key] ?? fallback[key] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (m, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : m
  );
}

/** Choose `<key>.one` / `<key>.other` (English-style plural rules; extend per locale later). */
export function pluralKey<K extends string>(base: K, n: number): `${K}.one` | `${K}.other` {
  return n === 1 ? `${base}.one` : `${base}.other`;
}
