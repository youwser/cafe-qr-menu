import { initLocale } from '#lib/i18n/index.svelte.ts';

// Static SPA: everything renders in the browser (adapter-static fallback page).
export const ssr = false;
export const prerender = false;
export const trailingSlash = 'never';

// The customer's language (and its dictionary) before the first paint. Staff screens are
// English only, so they download nothing for it.
export async function load({ route }) {
  if (route.id?.startsWith('/(customer)')) await initLocale();
}
