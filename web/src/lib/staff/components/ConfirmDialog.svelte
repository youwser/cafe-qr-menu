<script lang="ts">
  // Modal confirm built on <dialog> (focus trap + Escape for free on iPadOS Safari 15.4+).
  import type { Snippet } from 'svelte';

  let {
    open,
    title,
    confirmLabel,
    cancelLabel,
    busy = false,
    onconfirm,
    oncancel,
    children
  }: {
    open: boolean;
    title: string;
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
  class="confirm"
  aria-labelledby="confirm-title"
  oncancel={(e) => {
    e.preventDefault();
    oncancel();
  }}
>
  <h2 id="confirm-title">{title}</h2>
  <div class="confirm__body">{@render children()}</div>
  <div class="confirm__acts">
    <button type="button" class="btn" onclick={(e) => oncancel(e)}>{cancelLabel}</button>
    <button type="button" class="btn btn--primary" disabled={busy} onclick={(e) => onconfirm(e)}
      >{confirmLabel}</button
    >
  </div>
</dialog>

<style>
  .confirm {
    margin: auto;
    width: min(480px, calc(100% - 32px));
    border: 1px solid var(--line);
    border-radius: var(--r);
    padding: 24px;
    background: var(--surface);
    color: var(--ink);
  }
  .confirm::backdrop {
    background: rgba(60, 60, 60, 0.38);
  }
  h2 {
    font-size: 20px;
    font-weight: 500;
  }
  .confirm__body {
    margin-top: 12px;
    color: var(--ink2);
  }
  .confirm__acts {
    display: flex;
    gap: 12px;
    margin-top: 24px;
  }
  .confirm__acts .btn {
    flex: 1;
    min-height: 56px;
  }
</style>
