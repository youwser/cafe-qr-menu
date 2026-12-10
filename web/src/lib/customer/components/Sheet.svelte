<script lang="ts">
  // Full-screen item page on a native modal <dialog>: the rest of the page is inert
  // (focus trap), Escape closes, and focus returns to whatever opened it. A caramel
  // hero (the `hero` snippet) sits behind a white sheet that rises into place; the
  // `footer` snippet is a bar pinned to the bottom.
  // It feels like a page, so it gets a history entry (SvelteKit shallow routing): the
  // phone's Back button / swipe-back closes it instead of leaving the site (C12).
  import { untrack, type Snippet } from 'svelte';
  import { pushState } from '$app/navigation';
  import { page } from '$app/state';
  import { settle } from '../tapguard.ts';

  let {
    open,
    onclose,
    labelledby,
    children,
    hero,
    footer,
    testid,
    returnFocus,
    heroHeight = 250
  }: {
    open: boolean;
    onclose: () => void;
    labelledby: string;
    children: Snippet;
    hero?: Snippet;
    footer?: Snippet;
    testid?: string;
    /** Fallback focus target (selector) when the opener is gone after closing. */
    returnFocus?: string;
    /** Height of the caramel hero in px. */
    heroHeight?: number;
  } = $props();

  let dialog = $state<HTMLDialogElement>();
  let opener: HTMLElement | null = null;
  /** Id of the history entry this sheet pushed while open (0 = none). */
  let entry = 0;
  let nextEntry = Date.now();
  /** Closing because of Back: no finger on the page, so no double-tap guard. */
  let closingByBack = false;

  $effect(() => {
    const d = dialog;
    if (!d) return;
    if (open && !d.open) {
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      d.showModal();
      document.documentElement.classList.add('is-locked');
      // Start on the element marked data-autofocus (the close button), else the first
      // control. Browsers differ on what showModal() focuses by itself.
      d.querySelector<HTMLElement>(
        '[data-autofocus], button:not([disabled]), input, textarea'
      )?.focus();
      entry = ++nextEntry;
      pushState('', { ...untrack(() => page.state), sheet: entry });
    } else if (!open && d.open) {
      d.close();
    }
  });

  // Back pressed while open: our entry is gone from the top of the history.
  $effect(() => {
    const top = page.state.sheet;
    if (entry && top !== entry) {
      entry = 0;
      closingByBack = true;
      dialog?.close();
    }
  });

  function handleClose() {
    // Closed from inside (×, Escape, Add): drop the entry we pushed, so Back does not
    // need an extra press.
    if (entry) {
      const mine = page.state.sheet === entry;
      entry = 0;
      if (mine) history.back();
    }
    if (!closingByBack) settle(); // the page under the finger is revealed: swallow a double tap
    closingByBack = false;
    document.documentElement.classList.remove('is-locked');
    const target =
      opener?.isConnected && !opener.hasAttribute('disabled')
        ? opener
        : returnFocus
          ? document.querySelector<HTMLElement>(returnFocus)
          : null;
    target?.focus({ preventScroll: true });
    opener = null;
    if (open) onclose();
  }

  function onBackdrop(e: MouseEvent) {
    if (e.target === dialog) dialog?.close();
  }
</script>

<!-- Escape is handled natively by <dialog>; the click handler only catches backdrop taps
     (visible beside the page on wide screens). -->
<dialog
  bind:this={dialog}
  class="sheet"
  aria-labelledby={labelledby}
  data-testid={testid}
  onclose={handleClose}
  onclick={onBackdrop}
>
  {#if open}
    <div class="sheet__scroll">
      {#if hero}<div class="sheet__hero" style:height="{heroHeight}px">{@render hero()}</div>{/if}
      <div class="sheet__body">{@render children()}</div>
    </div>
    {#if footer}<div class="sheet__foot">{@render footer()}</div>{/if}
  {/if}
</dialog>

<style>
  .sheet {
    position: fixed;
    inset: 0;
    margin: 0 auto;
    width: min(100%, var(--col));
    max-width: 100%;
    height: 100%;
    max-height: none;
    padding: 0;
    border: 0;
    background: var(--caramel);
    color: var(--ink);
    overflow: hidden;
  }
  .sheet[open] {
    display: flex;
    flex-direction: column;
  }
  .sheet::backdrop {
    background: var(--scrim);
  }
  .sheet__scroll {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .sheet__hero {
    position: relative;
    flex: none;
    display: grid;
    place-items: center;
    color: var(--stroke);
  }
  .sheet__body {
    flex: 1 0 auto;
    margin-top: -24px;
    padding: 30px 28px 24px;
    border-radius: 32px 32px 0 0;
    background: var(--surface);
    box-shadow: 0 -10px 40px rgba(58, 46, 38, 0.08);
    animation: rise 0.5s cubic-bezier(0.2, 1.1, 0.4, 1) both;
  }
  .sheet__foot {
    flex: none;
    display: flex;
    gap: 12px;
    align-items: center;
    padding: 16px var(--gutter) calc(20px + var(--safe-b));
    background: var(--surface);
  }
  @keyframes rise {
    from {
      transform: translateY(30px);
      opacity: 0.4;
    }
    to {
      transform: none;
      opacity: 1;
    }
  }
  @media (min-width: 520px) {
    .sheet {
      border-left: 1px solid var(--line);
      border-right: 1px solid var(--line);
    }
  }
</style>
