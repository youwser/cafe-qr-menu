<script lang="ts">
  // Bottom sheet on a native modal <dialog>: the rest of the page is inert (focus trap),
  // Escape closes, and focus returns to whatever opened it. Tapping the dimmed
  // backdrop closes too.
  import type { Snippet } from 'svelte';
  import { settle } from '../tapguard.ts';

  let {
    open,
    onclose,
    labelledby,
    children,
    footer,
    testid,
    returnFocus
  }: {
    open: boolean;
    onclose: () => void;
    labelledby: string;
    children: Snippet;
    footer?: Snippet;
    testid?: string;
    /** Fallback focus target (selector) when the opener is gone after closing. */
    returnFocus?: string;
  } = $props();

  let dialog = $state<HTMLDialogElement>();
  let opener: HTMLElement | null = null;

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
    } else if (!open && d.open) {
      d.close();
    }
  });

  function handleClose() {
    settle(); // the page under the finger is revealed: swallow a double tap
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

<!-- Escape is handled natively by <dialog>; the click handler only catches backdrop taps. -->
<dialog
  bind:this={dialog}
  class="sheet"
  aria-labelledby={labelledby}
  data-testid={testid}
  onclose={handleClose}
  onclick={onBackdrop}
>
  {#if open}
    <div class="sheet__body">
      <div class="sheet__scroll">{@render children()}</div>
      {#if footer}<div class="sheet__foot">{@render footer()}</div>{/if}
    </div>
  {/if}
</dialog>

<style>
  .sheet {
    position: fixed;
    inset: auto 0 0 0;
    margin: 0 auto;
    width: min(100%, var(--col));
    max-width: 100%;
    max-height: 92vh;
    max-height: 92dvh;
    padding: 0;
    border: 0;
    border-top: 1px solid var(--line);
    border-radius: var(--r) var(--r) 0 0;
    background: var(--surface);
    color: var(--ink);
    overflow: hidden;
  }
  .sheet[open] {
    display: flex;
    animation: sheet-up 0.22s ease-out;
  }
  .sheet::backdrop {
    background: var(--scrim);
  }
  .sheet__body {
    display: flex;
    flex-direction: column;
    width: 100%;
    max-height: inherit;
    min-height: 0;
  }
  .sheet__scroll {
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0 20px 16px;
    flex: 1;
    min-height: 0;
  }
  .sheet__foot {
    display: flex;
    gap: 12px;
    align-items: center;
    padding: 12px 16px calc(12px + var(--safe-b));
    border-top: 1px solid var(--line);
    background: var(--surface);
  }
  @keyframes sheet-up {
    from {
      transform: translateY(24px);
      opacity: 0.4;
    }
    to {
      transform: none;
      opacity: 1;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .sheet[open] {
      animation: none;
    }
  }
</style>
