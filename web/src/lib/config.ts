/**
 * Public, browser-safe configuration (Vite env, baked in at build time).
 * Only the Supabase URL and ANON key belong here. Never the service-role key.
 */
export const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL ?? '').replace(/\/+$/, '');
export const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY ?? '';
export const isConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

/** Shown until settings.business_name loads. */
export const BRAND_FALLBACK = 'Kopi Kinari (placeholder)';

/** Customer status page polling interval. */
export const STATUS_POLL_MS = 5000;
