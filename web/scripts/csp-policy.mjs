// The Content-Security-Policy text, as a pure function (unit-tested in
// src/lib/util/csp-policy.test.ts). scripts/csp.mjs writes it into the build's _headers.
//
// RT-02: when VITE_TURNSTILE_SITE_KEY is set (production builds only), Cloudflare
// Turnstile needs its script and its iframe from https://challenges.cloudflare.com.
// Nothing else is opened for it, and nothing at all when the key is unset.
export const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';

/**
 * @param {{ hashes: string[], supabaseUrl?: string, turnstileSiteKey?: string, demo?: boolean }} o
 * @returns {string}
 */
export function buildPolicy({ hashes, supabaseUrl, turnstileSiteKey, demo = false }) {
  let connect = ["'self'"];
  if (!demo && supabaseUrl) {
    const u = new URL(supabaseUrl);
    connect = ["'self'", u.origin, `${u.protocol === 'http:' ? 'ws:' : 'wss:'}//${u.host}`];
  }
  const turnstile = !demo && Boolean(turnstileSiteKey?.trim());
  return [
    "default-src 'self'",
    `script-src 'self' ${hashes.join(' ')}${turnstile ? ` ${TURNSTILE_ORIGIN}` : ''}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: https:",
    `connect-src ${connect.join(' ')}`,
    ...(turnstile ? [`frame-src 'self' ${TURNSTILE_ORIGIN}`] : []),
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ].join('; ');
}
