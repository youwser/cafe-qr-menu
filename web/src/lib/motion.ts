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
