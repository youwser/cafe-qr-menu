<script lang="ts">
  // A form in a modal <dialog>. It only closes on Save (when it worked) or Cancel.
  import type { Snippet } from 'svelte';
  import { t } from '#lib/i18n/index.svelte.ts';
  import { staff } from '../store.svelte.ts';

  let {
    title,
    busy = false,
    error = '',
    doneOnly,
    onsave,
    onclose,
    children
  }: {
    title: string;
    busy?: boolean;
    error?: string;
    /** Only one button (nothing to cancel), with this label. */
    doneOnly?: string;
    onsave: () => void;
    onclose: () => void;
    children: Snippet;
  } = $props();

  // what went wrong with the last Save, from the form itself or the server
  const problem = $derived(error || staff.saveError);
  staff.saveError = ''; // a new form starts clean

  const uid = $props.id();
  let dlg = $state<HTMLDialogElement | null>(null);
  $effect(() => {
    if (dlg && !dlg.open) dlg.showModal();
  });
</script>

<dialog
  bind:this={dlg}
  class="s-dialog formdlg"
  aria-labelledby="{uid}-title"
  data-testid="edit-dialog"
  oncancel={(e) => {
    e.preventDefault();
    onclose();
  }}
>
  <form
    novalidate
    onsubmit={(e) => {
      e.preventDefault();
      onsave();
    }}
  >
    <h2 id="{uid}-title" class="s-dialog__title">{title}</h2>
    <div class="formdlg__body">{@render children()}</div>
    {#if problem}<p class="s-err formdlg__err" role="alert" data-testid="form-error">
        {problem}
      </p>{/if}
    <div class="formdlg__acts">
      {#if doneOnly}
        <button type="submit" class="s-btn s-btn--ghost">{doneOnly}</button>
      {:else}
        <button
          type="button"
          class="s-btn s-btn--ghost"
          onclick={(e) => {
            staff.acceptTap(e);
            onclose();
          }}>{t('staff.menu.cancel')}</button
        >
        <button type="submit" class="s-btn" disabled={busy}>{t('staff.menu.save')}</button>
      {/if}
    </div>
  </form>
</dialog>

<style>
  .formdlg {
    width: min(620px, calc(100% - 32px));
    padding: 28px 28px 20px;
  }
  .formdlg__body {
    margin-top: 16px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .formdlg__err {
    margin-top: 14px;
  }
  .formdlg__acts {
    display: flex;
    justify-content: flex-end;
    gap: 12px;
    margin-top: 22px;
  }
  .formdlg :global(label.field) {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-weight: 600;
  }
  .formdlg :global(label.field .s-input),
  .formdlg :global(select.s-input) {
    min-height: 52px;
    font-size: 1.125rem;
    font-weight: 400;
    padding: 0 14px;
  }
  .formdlg :global(label.tick) {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 48px;
    font-size: 1.0625rem;
  }
  .formdlg :global(label.tick input) {
    width: 28px;
    height: 28px;
    flex: none;
    accent-color: var(--moss);
  }
  .formdlg :global(.ticks) {
    display: flex;
    flex-wrap: wrap;
    gap: 0 24px;
  }
  .formdlg :global(.warnnote) {
    padding: 10px 14px;
    border-radius: var(--radius-sm);
    background: var(--caramel);
  }
</style>
