/**
 * Public, browser-safe configuration (Vite env, baked in at build time).
 * Only the Supabase URL and ANON key belong here. Never the service-role key.
 */
export const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL ?? '').replace(/\/+$/, '');
export const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY ?? '';
export const isConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

/**
 * Cloudflare Turnstile PUBLIC site key (RT-02). Empty = no robot check, nothing loaded.
 * (The matching secret is TURNSTILE_SECRET in the Edge Function env, never here.)
 */
export const TURNSTILE_SITE_KEY = (import.meta.env.VITE_TURNSTILE_SITE_KEY ?? '').trim();

/**
 * Demo mode: in-memory data, no backend. A BUILD-TIME constant that is only true for
 * `vite build --mode demo` / `vite dev --mode demo`. Never true in a production build
 * (MODE is 'production' there), whatever env vars are set. Always labelled "DEMO" on screen.
 */
export const DEMO = import.meta.env.MODE === 'demo';

/** Shown until settings.business_name loads. */
export const BRAND_FALLBACK = 'Kopi Kinari (placeholder)';

/** Customer status page polling interval. */
export const STATUS_POLL_MS = 5000;

/** A shop name without the "(placeholder)" note. */
export const shopName = (name: string = BRAND_FALLBACK): string => name.replace(/\s*\(.*\)$/, '');
