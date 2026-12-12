/**
 * The last menu this phone loaded, kept in localStorage so a returning customer sees the
 * menu at once while a fresh copy loads (stale-while-revalidate). Best effort: private
 * mode, a full disk or junk in the key simply means no cached menu (the skeleton shows).
 *
 * Never trusted for money or availability: the store marks a cached menu `stale` until
 * the refresh lands, the cart will not pay from a stale menu, and the server re-checks
 * sold-out / paused and prices every order anyway. No personal data: menu only.
 */
import type { Menu } from '#lib/api/public.ts';
import { readJson, writeJson, type KV } from './persist.ts';

/** Bump the version when the Menu shape changes: older copies are then ignored. */
export const MENU_CACHE_KEY = 'kopi-menu-cache-v1';
/** Older than a day: show the skeleton and load, as on a first visit. */
export const MENU_CACHE_MAX_AGE_MS = 24 * 60 * 60_000;

interface CachedMenu {
  v: 1;
  /** When this copy was fetched (ms since epoch). */
  at: number;
  menu: Menu;
}

const isArr = (x: unknown): x is unknown[] => Array.isArray(x);

/** The cached menu if it is well-formed and at most a day old, else null. */
export function readMenuCache(store: KV | null, now: number): Menu | null {
  const c = readJson(store, MENU_CACHE_KEY) as Partial<CachedMenu> | null;
  if (!c || typeof c !== 'object' || c.v !== 1 || typeof c.at !== 'number') return null;
  // from the future (clock changed) or too old: not worth showing
  if (c.at > now + 60_000 || now - c.at > MENU_CACHE_MAX_AGE_MS) return null;
  const m = c.menu as Partial<Menu> | undefined;
  if (!m || !isArr(m.categories) || !isArr(m.items) || !isArr(m.options)) return null;
  const itemsOk = m.items.every(
    (i) =>
      !!i &&
      typeof (i as { id?: unknown }).id === 'string' &&
      typeof (i as { price_sen?: unknown }).price_sen === 'number' &&
      typeof (i as { sold_out?: unknown }).sold_out === 'boolean'
  );
  if (!itemsOk) return null;
  return { ...(m as Menu), settings: m.settings ?? null };
}

export function writeMenuCache(store: KV | null, menu: Menu, now: number): void {
  writeJson(store, MENU_CACHE_KEY, { v: 1, at: now, menu } satisfies CachedMenu);
}
