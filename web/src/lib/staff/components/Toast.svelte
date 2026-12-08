<script lang="ts">
  import { t } from '#lib/i18n/index.svelte.ts';
  import { staff } from '../store.svelte.ts';
</script>

<div class="toastwrap" aria-live="polite">
  {#if staff.toast}
    {@const toast = staff.toast}
    <div class="toast" class:is-error={toast.kind === 'error'} role="status" data-testid="toast">
      <span>{toast.message}</span>
      {#if toast.undo}
        <button type="button" class="toast__undo" onclick={() => toast.undo?.()}
          >{t('board.undo')}</button
        >
      {/if}
      <button
        type="button"
        class="toast__x"
        aria-label={t('app.close')}
        onclick={() => staff.dismissToast()}>×</button
      >
    </div>
  {/if}
</div>

<style>
  .toastwrap {
    position: fixed;
    z-index: 60;
    left: 50%;
    bottom: calc(24px + var(--safe-b));
    transform: translateX(-50%);
    width: max-content;
    max-width: calc(100% - 32px);
  }
  .toast {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 56px;
    padding: 6px 6px 6px 18px;
    background: var(--ink);
    color: #fff;
    border-radius: var(--r);
    font-size: 16px;
    box-shadow: 0 6px 24px rgba(60, 60, 60, 0.25);
  }
  .toast.is-error {
    background: var(--accent);
  }
  .toast__undo {
    min-height: 48px;
    min-width: 72px;
    padding: 0 14px;
    color: #fff;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 4px;
  }
  .toast__x {
    min-width: 48px;
    min-height: 48px;
    color: #fff;
    font-size: 24px;
    line-height: 1;
  }
</style>
