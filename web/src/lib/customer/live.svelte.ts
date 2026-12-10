/**
 * One polite aria-live region and one toast for the customer pages (rendered by the
 * (customer) layout), so screen readers hear cart and status changes.
 */
class Live {
  message = $state('');
  toast = $state<{ id: number; text: string } | null>(null);
  #timer: ReturnType<typeof setTimeout> | undefined;
  #n = 0;

  announce(text: string): void {
    // clear first so the same text is announced again
    this.message = '';
    setTimeout(() => (this.message = text), 40);
  }

  showToast(text: string, ms = 2000): void {
    clearTimeout(this.#timer);
    this.toast = { id: ++this.#n, text };
    this.#timer = setTimeout(() => (this.toast = null), ms);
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
