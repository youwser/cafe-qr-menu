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
    left: calc(50% + var(--rail) / 2);
    bottom: calc(28px + env(safe-area-inset-bottom, 0px));
    transform: translateX(-50%);
    width: max-content;
    max-width: calc(100% - var(--rail) - 32px);
  }
  .toast {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 60px;
    padding: 6px 6px 6px 22px;
    background: var(--ink);
    color: var(--surface);
    border-radius: var(--pill);
    font-size: 16px;
    box-shadow: 0 16px 40px rgba(58, 46, 38, 0.28);
    animation: toast-in 0.4s var(--spring) both;
  }
  .toast.is-error {
    background: var(--accent);
  }
  .toast__undo {
    min-height: 48px;
    min-width: 72px;
    padding: 0 18px;
    border-radius: var(--pill);
    background: var(--surface);
    color: var(--ink);
    font-weight: 600;
  }
  .toast__x {
    min-width: 48px;
    min-height: 48px;
    border-radius: 50%;
    color: var(--surface);
    font-size: 24px;
    line-height: 1;
  }
  @keyframes toast-in {
    from {
      transform: translateY(12px);
      opacity: 0;
    }
    to {
      transform: none;
      opacity: 1;
    }
  }
  @media (max-width: 640px) {
    .toastwrap {
      left: 50%;
      max-width: calc(100% - 32px);
    }
  }
</style>
