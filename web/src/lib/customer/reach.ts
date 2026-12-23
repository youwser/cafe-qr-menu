/**
 * Before leaving the app for a payment page: would the browser get there? A full-page
 * navigation without a network lands on the browser's own error page, outside the app.
 * Our own origin is probed with a HEAD request; a gateway on another origin is not (CSP,
 * CORS), so there only the browser's offline flag is checked.
 */
export async function canLeaveFor(url: string, here: string): Promise<boolean> {
  if (navigator.onLine === false) return false;
  const target = new URL(url, here);
  if (target.origin !== new URL(here).origin) return true;
  try {
    await fetch(target.href, {
      method: 'HEAD',
      cache: 'no-store',
      signal: AbortSignal.timeout?.(10_000)
    });
    return true;
  } catch {
    return false;
  }
}
