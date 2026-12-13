/**
 * Motion rules for the whole app (customer and staff):
 *   - 150–300 ms, ease-out; exits about 20 % shorter than entrances; no bounce
 *     (no overshoot past the end state, no spring);
 *   - transform / opacity / filter only, on the compositor, never blocking a tap;
 *   - OFF under prefers-reduced-motion: the state still changes, instantly.
 * CSS animations and transitions are switched off for reduced motion in app.css /
 * staff.css. Web Animations (element.animate, Svelte transitions and animate:flip) are
 * not, so JS motion goes through these helpers.
 */

/** Entrance and exit durations (exit = 80 % of the entrance). */
export const MOTION = {
  enter: 240,
  exit: 190,
  quick: 180,
  quickExit: 150,
  ease: 'ease-out',
  /** CSS cubic-bezier for ease-out without overshoot, for Svelte's easing functions */
  easeOut: (t: number) => 1 - (1 - t) * (1 - t) * (1 - t)
} as const;

export function reduceMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Duration to use for a Svelte transition / animation: 0 under reduced motion. */
export function ms(duration: number): number {
  return reduceMotion() ? 0 : duration;
}

/**
 * A short "look here" pulse: grows a little and settles back, ease-out, no overshoot
 * below the resting size. Does nothing under reduced motion.
 */
export function pulse(el: Element | null | undefined, scale = 1.18, duration = 260): void {
  if (!el || typeof el.animate !== 'function' || reduceMotion()) return;
  el.animate(
    [
      { transform: 'scale(1)' },
      { transform: `scale(${scale})`, offset: 0.4 },
      { transform: 'scale(1)' }
    ],
    { duration: Math.min(duration, 300), easing: MOTION.ease }
  );
}

const ghosts = new Set<HTMLElement>();

/** A ghost belongs to its page: drop any still fading when the app navigates. */
export function clearGhosts(): void {
  for (const g of ghosts) g.remove();
  ghosts.clear();
}

/**
 * Exit of a modal sheet without holding the page hostage: call it just BEFORE
 * dialog.close(). It leaves a still copy of the sheet (a plain <div>: no dialog, no ids,
 * no test ids, inert, aria-hidden, pointer-events: none) in the same place and fades it
 * down and out while the real dialog is already closed, so the page under it takes taps
 * at once. Removed when done. Nothing under reduced motion.
 */
export function ghostExit(
  el: HTMLElement | null | undefined,
  opts: { y?: number; duration?: number; scale?: number } = {}
): void {
  if (!el || reduceMotion() || typeof el.animate !== 'function') return;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const g = document.createElement('div');
  g.className = el.className;
  g.innerHTML = el.innerHTML;
  for (const n of [g, ...g.querySelectorAll('*')]) {
    n.removeAttribute('id');
    n.removeAttribute('data-testid');
    n.removeAttribute('role');
    n.removeAttribute('aria-live');
    n.removeAttribute('name');
  }
  // keep what was on screen: scroll positions and typed values
  const src = [...el.querySelectorAll<HTMLElement>('*')];
  const dst = [...g.querySelectorAll<HTMLElement>('*')];
  const ghostOf = (n: HTMLElement) => dst[src.indexOf(n)];
  for (const n of src) {
    if (n.scrollTop) ghostOf(n)?.setAttribute('data-ghost-scroll', String(n.scrollTop));
    if (n instanceof HTMLInputElement || n instanceof HTMLTextAreaElement) {
      const d = ghostOf(n) as HTMLInputElement | undefined;
      if (d) d.value = n.value;
    }
  }
  g.setAttribute('aria-hidden', 'true');
  g.inert = true;
  g.dataset.ghost = '';
  Object.assign(g.style, {
    position: 'fixed',
    left: `${r.left}px`,
    top: `${r.top}px`,
    width: `${r.width}px`,
    height: `${r.height}px`,
    margin: '0',
    inset: 'auto',
    maxWidth: 'none',
    maxHeight: 'none',
    display: getComputedStyle(el).display,
    flexDirection: getComputedStyle(el).flexDirection,
    zIndex: '1000',
    visibility: 'visible',
    pointerEvents: 'none'
  });
  (el.parentElement ?? document.body).appendChild(g);
  ghosts.add(g);
  for (const n of g.querySelectorAll<HTMLElement>('[data-ghost-scroll]')) {
    n.scrollTop = Number(n.dataset.ghostScroll);
  }
  const y = opts.y ?? 24;
  const s = opts.scale ?? 1;
  const a = g.animate(
    [
      { transform: 'none', opacity: 1 },
      { transform: `translateY(${y}px) scale(${s})`, opacity: 0 }
    ],
    { duration: opts.duration ?? MOTION.exit, easing: MOTION.ease, fill: 'forwards' }
  );
  const done = () => {
    g.remove();
    ghosts.delete(g);
  };
  a.onfinish = done;
  a.oncancel = done;
  setTimeout(done, (opts.duration ?? MOTION.exit) + 200); // belt and braces
}

/**
 * Svelte out-transition for toasts: 150 ms fade (+ a small drop), 20 % shorter than the
 * 190 ms entrance, taking no taps while it fades. No DOM changes on purpose: a toast
 * shown again before the fade ends gets the same element back (Svelte reverses the
 * outro), so everything must undo itself; pointer-events lives in the keyframes, which
 * go away with the animation (Svelte also makes a leaving element inert). `x` keeps a
 * translateX the toast is positioned with. `handoff`: the same toast lives on elsewhere
 * (floating → docked on a bar): no fade, so there is only ever one toast on screen.
 */
export function toastOut(
  _node: Element,
  { x = '0px', y = 6, handoff = false }: { x?: string; y?: number; handoff?: boolean } = {}
) {
  return {
    duration: handoff ? 0 : ms(MOTION.quickExit),
    easing: MOTION.easeOut,
    css: (t: number) =>
      `opacity: ${t}; transform: translate(${x}, ${(1 - t) * y}px); pointer-events: none`
  };
}

/** Most cards that animate after one change of the board; the rest just jump. */
export const GLIDE_CAP = 9;
let glidesThisFrame = 0;
let glideReset = false;

/**
 * Svelte `animate:` for the order board grid (replaces animate:flip there).
 *   - a card that stays in its row slides sideways, one that stays in its column slides
 *     up or down;
 *   - a card that changes row and column (wrapping in the 3-column grid) does not slide
 *     diagonally across its neighbours: it fades in at its new place;
 *   - cards off screen before and after, and any beyond GLIDE_CAP in one change, jump:
 *     one tap on a busy board starts a handful of animations, not dozens;
 *   - nothing under reduced motion.
 * No getComputedStyle per card (unlike svelte/animate's flip): the slots have no
 * transform of their own.
 */
export function glide(
  _node: Element,
  { from, to }: { from: DOMRect; to: DOMRect },
  params: { duration?: number } = {}
): { duration: number; easing?: (t: number) => number; css?: (t: number, u: number) => string } {
  const duration = ms(params.duration ?? MOTION.enter);
  const dx = from.left - to.left;
  const dy = from.top - to.top;
  if (!duration || (Math.abs(dx) < 1 && Math.abs(dy) < 1)) return { duration: 0 };
  const vh = typeof innerHeight === 'number' ? innerHeight : 1e6;
  const off = (r: DOMRect) => r.bottom < 0 || r.top > vh;
  if (off(from) && off(to)) return { duration: 0 };
  if (!glideReset) {
    glideReset = true;
    requestAnimationFrame(() => {
      glidesThisFrame = 0;
      glideReset = false;
    });
  }
  if (glidesThisFrame >= GLIDE_CAP) return { duration: 0 };
  glidesThisFrame++;
  const easing = MOTION.easeOut;
  if (Math.abs(dy) < 2)
    return { duration, easing, css: (_t, u) => `transform: translate(${u * dx}px, 0px);` };
  if (Math.abs(dx) < 2)
    return { duration, easing, css: (_t, u) => `transform: translate(0px, ${u * dy}px);` };
  // changed row: crossfade in place
  return { duration, easing, css: (t) => `opacity: ${t};` };
}
