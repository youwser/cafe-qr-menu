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
    place,
    primaryConfirm = false,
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
    /** Away from the finger: the half of the screen she did not just tap. */
    place?: 'top' | 'bottom';
    /** The action is the normal, expected one (money received): it is the big button. */
    primaryConfirm?: boolean;
    /** Receives the click so callers can apply the double-tap guard. */
    onconfirm: (e?: MouseEvent) => void;
    oncancel: (e?: MouseEvent) => void;
    children: Snippet;
  } = $props();

  // several dialogs live on one screen: each needs its own ids
  const uid = $props.id();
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
  class:at-top={place === 'top'}
  class:at-bottom={place === 'bottom'}
  aria-labelledby="{uid}-title"
  aria-describedby="{uid}-body"
  oncancel={(e) => {
    e.preventDefault();
    oncancel();
  }}
>
  {#if eyebrow}<p class="s-eyebrow">{eyebrow}</p>{/if}
  <h2 id="{uid}-title" class="s-dialog__title" class:has-eyebrow={!!eyebrow}>{title}</h2>
  <div class="confirm__body" id="{uid}-body">{@render children()}</div>
  <div class="confirm__acts">
    {#if primaryConfirm}
      <button type="button" class="s-btn s-btn--block" disabled={busy} onclick={(e) => onconfirm(e)}
        >{confirmLabel}</button
      >
      <button type="button" class="confirm__danger" onclick={(e) => oncancel(e)}
        >{cancelLabel}</button
      >
    {:else}
      <button type="button" class="s-btn s-btn--block" onclick={(e) => oncancel(e)}
        >{cancelLabel}</button
      >
      <button type="button" class="confirm__danger" disabled={busy} onclick={(e) => onconfirm(e)}
        >{confirmLabel}</button
      >
    {/if}
  </div>
</dialog>

<style>
  .confirm.at-top {
    margin-top: 12px;
    margin-bottom: auto;
    max-height: calc(50% - 16px);
    padding-top: 24px;
    padding-bottom: 16px;
  }
  .confirm.at-bottom {
    margin-top: auto;
    margin-bottom: 12px;
    max-height: calc(50% - 16px);
    padding-top: 24px;
    padding-bottom: 16px;
  }
  .at-top .confirm__acts,
  .at-bottom .confirm__acts {
    margin-top: 16px;
  }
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
