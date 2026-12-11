/**
 * One polite aria-live region and one toast for the customer pages (rendered by the
 * (customer) layout), so screen readers hear cart and status changes.
 */
/** How long a toast stays: short, it only confirms what the screen already shows. */
export const TOAST_MS = 1600;
/** A toast with an action (Undo) stays long enough to read and reach. */
export const ACTION_TOAST_MS = 5000;

export interface ToastAction {
  label: string;
  run: () => void;
}

class Live {
  message = $state('');
  toast = $state<{ id: number; text: string; action?: ToastAction } | null>(null);
  /**
   * Bottom bars (cart bar, pay bar) currently on screen that show the toast docked on top
   * of themselves (Q6). With none, the layout shows it floating at the bottom.
   */
  docks = $state(0);
  #timer: ReturnType<typeof setTimeout> | undefined;
  #n = 0;

  announce(text: string): void {
    // clear first so the same text is announced again
    this.message = '';
    setTimeout(() => (this.message = text), 40);
  }

  /** A bottom bar shows the toast from now on. Returns the undo for its unmount. */
  dock(): () => void {
    this.docks++;
    return () => this.docks--;
  }

  showToast(text: string, ms = TOAST_MS, action?: ToastAction): void {
    clearTimeout(this.#timer);
    this.toast = { id: ++this.#n, text, action };
    this.#timer = setTimeout(
      () => (this.toast = null),
      action ? Math.max(ms, ACTION_TOAST_MS) : ms
    );
  }

  hideToast(): void {
    clearTimeout(this.#timer);
    this.toast = null;
  }
}

export const live = new Live();

/** A 10 ms tick when something is added (Android; iOS Safari has no vibrate). */
export function buzz(): void {
  try {
    navigator.vibrate?.(10);
  } catch {
    /* not allowed (no user activation, or blocked) */
  }
}
