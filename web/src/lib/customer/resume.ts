/**
 * Call `cb` when the page becomes visible again: tab switch, phone unlocked, or the
 * page restored from the back/forward cache after returning from the payment page.
 * Returns a cleanup function.
 */
export function onResume(cb: () => void, minGapMs = 1000): () => void {
  let last = 0;
  const fire = () => {
    if (document.visibilityState !== 'visible') return;
    const now = Date.now();
    if (now - last < minGapMs) return;
    last = now;
    cb();
  };
  const onShow = (e: PageTransitionEvent) => {
    if (e.persisted) fire();
  };
  document.addEventListener('visibilitychange', fire);
  window.addEventListener('focus', fire);
  window.addEventListener('pageshow', onShow);
  return () => {
    document.removeEventListener('visibilitychange', fire);
    window.removeEventListener('focus', fire);
    window.removeEventListener('pageshow', onShow);
  };
}
