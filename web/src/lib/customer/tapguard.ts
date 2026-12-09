/**
 * Double-tap protection for actions that move content under the finger (closing a
 * sheet, removing a cart line, a gateway step swapping its buttons, the cart bar
 * sliding in). After such an action, settle() remembers where the finger was; for a
 * short moment a new tap at (about) the same spot is swallowed, because whatever is
 * there now is not what the person aimed at. Taps elsewhere, and keyboard activation,
 * are never blocked.
 */
const SETTLE_MS = 400;
const RADIUS_PX = 48;
/** A click counts as a pointer tap only if a pointerdown happened this recently. */
const POINTER_FRESH_MS = 800;

interface Point {
  x: number;
  y: number;
  t: number;
}

let last: Point | null = null;
let zone: (Point & { until: number }) | null = null;

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Record a pointer press (installed on document below; exported for tests). */
export function notePointer(x: number, y: number): void {
  last = { x, y, t: now() };
}

if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (e) => notePointer(e.clientX, e.clientY), {
    capture: true,
    passive: true
  });
}

export function settle(ms = SETTLE_MS): void {
  const t = now();
  if (!last || t - last.t > POINTER_FRESH_MS) return; // keyboard / programmatic
  zone = { ...last, until: t + ms };
}

export function blocked(): boolean {
  const t = now();
  if (!zone || t > zone.until || !last || t - last.t > POINTER_FRESH_MS) return false;
  if (last.t <= zone.t) return false; // same press that settled
  return Math.hypot(last.x - zone.x, last.y - zone.y) < RADIUS_PX;
}
