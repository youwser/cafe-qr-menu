/**
 * The customer's cart (reactive, Svelte 5 runes), persisted to localStorage on every
 * change so a refresh, a trip to the payment page or a closed tab does not lose it.
 * Holds NO prices: they are recomputed from the latest menu for display, and by the
 * server for payment.
 */
import { addLine, changeQty, itemCount, type AddResult, type CartLine } from '#lib/cart/cart.ts';
import type { OnlinePaymentMethod } from '#lib/shared.ts';
import { browserStorage, CART_KEY, parseDraft, readJson, writeJson, type KV } from './persist.ts';

export class CartStore {
  lines = $state<CartLine[]>([]);
  pickupName = $state('');
  note = $state('');
  method = $state<OnlinePaymentMethod>('tng');
  /** When an earlier visit left these items (persist.ts): ask before they are paid for. */
  #old = $state<number | null>(null);
  readonly #store: KV | null;
  /** Last content written/read, so a reload does not rewrite (and re-date) the draft. */
  #saved = '';

  constructor(store: KV | null = browserStorage()) {
    this.#store = store;
    this.reload();
    if (typeof window !== 'undefined') {
      // Another tab changed the cart: follow it.
      window.addEventListener('storage', (e) => {
        if (e.key === CART_KEY) this.reload();
      });
    }
    $effect.root(() => {
      $effect(() => {
        if (!this.lines.length && this.#old !== null) this.#old = null;
        const content = this.#content();
        if (content === this.#saved) return;
        this.#saved = content;
        writeJson(this.#store, CART_KEY, { v: 1, ...JSON.parse(content), savedAt: Date.now() });
      });
    });
  }

  #content(): string {
    return JSON.stringify({
      lines: $state.snapshot(this.lines),
      pickupName: this.pickupName,
      note: this.note,
      method: this.method,
      old: this.old
    });
  }

  reload(): void {
    const d = parseDraft(readJson(this.#store, CART_KEY), Date.now());
    this.lines = d.lines;
    this.pickupName = d.pickupName;
    this.note = d.note;
    this.method = d.method;
    this.#old = d.old;
    this.#saved = this.#content();
  }

  /** Pick up what another tab saved; keeps memory when storage holds nothing. */
  sync(): void {
    if (readJson(this.#store, CART_KEY) !== null) this.reload();
  }

  /** Save now, not on the next tick (another tab or page must see it at once). */
  flush(): void {
    this.#saved = this.#content();
    writeJson(this.#store, CART_KEY, {
      v: 1,
      ...JSON.parse(this.#saved),
      savedAt: Date.now()
    });
  }

  get old(): number | null {
    return this.lines.length ? this.#old : null;
  }

  /** "Keep them": these items are wanted now. */
  keepOld(): void {
    this.#old = null;
    this.flush();
  }

  /** "Start fresh": empty basket, same name and payment method. */
  startFresh(): void {
    this.lines = [];
    this.note = '';
    this.#old = null;
    this.flush();
  }

  get count(): number {
    return itemCount(this.lines);
  }

  qtyOf(itemId: string): number {
    return this.lines.reduce((n, l) => n + (l.item_id === itemId ? l.qty : 0), 0);
  }

  add(line: CartLine): AddResult {
    const r = addLine(this.lines, line);
    if (r.ok) this.lines = r.cart;
    return r;
  }

  /** Replace line `index` (edit). Merges into an identical line if there is one. */
  replace(index: number, line: CartLine): AddResult {
    const rest = this.lines.filter((_, i) => i !== index);
    const r = addLine(rest, line);
    if (!r.ok) return r;
    // keep the edited line where it was when it did not merge
    if (r.cart.length === this.lines.length) {
      const moved = r.cart.pop()!;
      r.cart.splice(index, 0, moved);
    }
    this.lines = r.cart;
    return r;
  }

  change(index: number, delta: number): void {
    this.lines = changeQty(this.lines, index, delta);
  }

  remove(index: number): void {
    this.lines = this.lines.filter((_, i) => i !== index);
  }

  /**
   * Put a removed line back where it was (Undo). Merges into an identical line if one
   * was added since; refused (false) if the order is full by now.
   */
  restore(index: number, line: CartLine): boolean {
    const r = addLine(this.lines, line);
    if (!r.ok) return false;
    if (r.cart.length > this.lines.length) {
      const back = r.cart.pop()!;
      r.cart.splice(Math.min(index, r.cart.length), 0, back);
    }
    this.lines = r.cart;
    return true;
  }

  removeItem(itemId: string): void {
    this.lines = this.lines.filter((l) => l.item_id !== itemId);
  }

  /** After a successful payment. Keeps the pickup name and method for next time. */
  clearOrder(): void {
    this.lines = [];
    this.note = '';
  }
}

export const cart = new CartStore();
