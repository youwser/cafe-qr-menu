<script lang="ts">
  // Modal confirm built on <dialog> (focus trap + Escape for free on iPadOS Safari 15.4+).
  // The safe choice is the big brown button and gets focus first; the destructive
  // choice is red text under it.
  import type { Snippet } from 'svelte';

  let {
    open,
    title,
    eyebrow = '',
    confirmLabel,
    cancelLabel,
    busy = false,
    onconfirm,
    oncancel,
    children
  }: {
    open: boolean;
    title: string;
    /** Small caps context line above the title. */
    eyebrow?: string;
    confirmLabel: string;
    cancelLabel: string;
    busy?: boolean;
    /** Receives the click so callers can apply the double-tap guard. */
    onconfirm: (e?: MouseEvent) => void;
    oncancel: (e?: MouseEvent) => void;
    children: Snippet;
  } = $props();

  let dlg = $state<HTMLDialogElement | null>(null);

  $effect(() => {
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  });
</script>

<dialog
  bind:this={dlg}
  class="s-dialog confirm"
  aria-labelledby="confirm-title"
  aria-describedby="confirm-body"
  oncancel={(e) => {
    e.preventDefault();
    oncancel();
  }}
>
  {#if eyebrow}<p class="s-eyebrow">{eyebrow}</p>{/if}
  <h2 id="confirm-title" class="s-dialog__title" class:has-eyebrow={!!eyebrow}>{title}</h2>
  <div class="confirm__body" id="confirm-body">{@render children()}</div>
  <div class="confirm__acts">
    <button type="button" class="s-btn s-btn--block" onclick={(e) => oncancel(e)}
      >{cancelLabel}</button
    >
    <button type="button" class="confirm__danger" disabled={busy} onclick={(e) => onconfirm(e)}
      >{confirmLabel}</button
    >
  </div>
</dialog>

<style>
  .has-eyebrow {
    margin-top: 10px;
  }
  .confirm__body {
    margin-top: 12px;
    font-size: 1rem;
    line-height: 1.6;
  }
  .confirm__body :global(.confirm__sub) {
    margin-top: 8px;
    font-size: 0.875rem;
    line-height: 1.55;
    color: var(--ink2);
  }
  .confirm__acts {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 32px;
  }
  .confirm__danger {
    min-height: 52px;
    border-radius: var(--pill);
    color: var(--accent);
    font-size: 1rem;
    font-weight: 600;
  }
  .confirm__danger:active:not(:disabled) {
    background: var(--accent-bg);
  }
  .confirm__danger:disabled {
    color: var(--disabled);
    cursor: not-allowed;
  }
</style>
