/**
 * Swipe down to close a sheet (customer item sheet, staff cash order sheet).
 *
 * A Svelte action on the <dialog>. A downward drag that starts while the content under
 * the finger is scrolled to the top (the nearest vertically scrolling box inside the
 * sheet, if any) moves the sheet with the finger; letting go past a distance
 * threshold, or with a quick downward flick, closes it; otherwise it settles back
 * (180 ms ease-out). Everything else is left alone:
 *   - inner scrolling: a drag that starts with the content scrolled down, or that goes
 *     up first, is a normal scroll; once a drag has started it owns that touch;
 *   - horizontal swipes (a strip of chips) and pinch-zoom (two fingers) are ignored;
 *   - the × button stays the visible way to close.
 * Touch only (a mouse never drags the sheet). Under reduced motion the sheet still
 * follows the finger (direct manipulation), but settling back is instant.
 */
import { MOTION, reduceMotion } from './motion.ts';

export interface SwipeOptions {
  /** Close the sheet (the caller closes it with its usual exit). */
  onclose: () => void;
  /** Distance (px) past which letting go closes. Default: 25 % of the height, 80–160. */
  distance?: number;
  /**
   * CSS selector of the parts a drag may start from (grab handle, header). Without it a
   * drag may start anywhere. A big sheet that holds work (the staff cash ticket) sets it,
   * so a drag over its lists can never close it by accident.
   */
  handle?: string;
}

/** Downward speed (px/ms) that closes even when the distance is short. */
export const FLICK_SPEED = 0.5;
/** Smallest drag that a flick can close. */
const FLICK_MIN = 24;
/** Movement before we decide between "drag the sheet" and "leave it to the browser". */
const SLOP = 8;

/** The nearest box between `target` and `root` that scrolls vertically right now. */
function scrollerOf(target: EventTarget | null, root: HTMLElement): HTMLElement | null {
  for (
    let el = target instanceof Element ? target : null;
    el && el !== root;
    el = el.parentElement
  ) {
    if (!(el instanceof HTMLElement)) continue;
    const oy = getComputedStyle(el).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1) return el;
  }
  return null;
}

export function swipeToClose(node: HTMLElement, initial: SwipeOptions) {
  let opts = initial;
  let id: number | null = null;
  let x0 = 0;
  let y0 = 0;
  let mode: 'idle' | 'maybe' | 'drag' | 'scroll' = 'idle';
  let dy = 0;
  let samples: { y: number; t: number }[] = [];
  let sc: HTMLElement | null = null;

  const set = (y: number) => {
    node.style.transform = y > 0 ? `translateY(${y}px)` : '';
  };

  function start(e: TouchEvent) {
    if (e.touches.length !== 1) {
      cancel();
      return;
    }
    if (opts.handle) {
      const el = e.target instanceof Element ? e.target.closest(opts.handle) : null;
      if (!el || !node.contains(el)) {
        mode = 'idle';
        return;
      }
    }
    const t = e.touches[0]!;
    id = t.identifier;
    x0 = t.clientX;
    y0 = t.clientY;
    dy = 0;
    samples = [{ y: y0, t: performance.now() }];
    sc = scrollerOf(e.target, node);
    mode = sc && sc.scrollTop > 0 ? 'scroll' : 'maybe';
  }

  function move(e: TouchEvent) {
    if (mode === 'idle' || mode === 'scroll') return;
    if (e.touches.length !== 1) {
      cancel();
      return;
    }
    const t = [...e.touches].find((x) => x.identifier === id);
    if (!t) return;
    const ddx = t.clientX - x0;
    const ddy = t.clientY - y0;
    if (mode === 'maybe') {
      if (Math.abs(ddx) < SLOP && Math.abs(ddy) < SLOP) return;
      // up, or mostly sideways: not ours
      if (ddy <= 0 || Math.abs(ddx) > Math.abs(ddy)) {
        mode = 'scroll';
        return;
      }
      if (sc && sc.scrollTop > 0) {
        mode = 'scroll';
        return;
      }
      mode = 'drag';
      y0 = t.clientY; // no jump by the slop
      node.style.transition = 'none';
      node.dataset.dragging = '';
    }
    e.preventDefault(); // the sheet moves, the page / content does not scroll
    dy = Math.max(0, t.clientY - y0);
    set(dy);
    const now = performance.now();
    samples.push({ y: t.clientY, t: now });
    while (samples.length > 2 && now - samples[0]!.t > 100) samples.shift();
  }

  function end() {
    if (mode !== 'drag') {
      mode = 'idle';
      return;
    }
    mode = 'idle';
    delete node.dataset.dragging;
    const a = samples[0]!;
    const b = samples.at(-1)!;
    const speed = b.t > a.t ? (b.y - a.y) / (b.t - a.t) : 0;
    const h = node.getBoundingClientRect().height || 600;
    const limit = opts.distance ?? Math.min(160, Math.max(80, h * 0.25));
    if (dy > limit || (dy > FLICK_MIN && speed > FLICK_SPEED)) {
      node.dataset.swiped = '';
      opts.onclose();
      // the caller's exit copies the sheet where it is now; reset for the next opening
      requestAnimationFrame(() => {
        set(0);
        node.style.transition = '';
        delete node.dataset.swiped;
      });
      return;
    }
    settle();
  }

  function settle() {
    const from = dy;
    dy = 0;
    set(0);
    node.style.transition = '';
    if (from > 0 && !reduceMotion() && typeof node.animate === 'function') {
      node.animate([{ transform: `translateY(${from}px)` }, { transform: 'none' }], {
        duration: MOTION.quick,
        easing: MOTION.ease
      });
    }
  }

  function cancel() {
    if (mode === 'drag') settle();
    mode = 'idle';
    delete node.dataset.dragging;
  }

  node.addEventListener('touchstart', start, { passive: true });
  node.addEventListener('touchmove', move, { passive: false });
  node.addEventListener('touchend', end, { passive: true });
  node.addEventListener('touchcancel', cancel, { passive: true });
  return {
    update(o: SwipeOptions) {
      opts = o;
    },
    destroy() {
      node.removeEventListener('touchstart', start);
      node.removeEventListener('touchmove', move);
      node.removeEventListener('touchend', end);
      node.removeEventListener('touchcancel', cancel);
    }
  };
}
