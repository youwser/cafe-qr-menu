<script lang="ts">
  // The board's toast lives in its own strip under the scrolling page (staff layout):
  // while it shows, the page above is shorter, so the toast never covers a card's button.
  // Leaving: a 150 ms fade (20 % under the 190 ms entrance); the strip keeps its room
  // until the fade is done, and the leaving toast takes no taps.
  import { t } from '#lib/i18n/index.svelte.ts';
  import { toastOut } from '#lib/motion.ts';
  import { staff } from '../store.svelte.ts';

  let leaving = $state(false);
</script>

<div class="toastwrap" class:is-on={!!staff.toast || leaving} aria-live="polite">
  {#if staff.toast}
    {@const toast = staff.toast}
    <div
      class="toast"
      class:is-error={toast.kind === 'error'}
      role="status"
      data-testid="toast"
      out:toastOut={{ y: 0 }}
      onoutrostart={() => (leaving = true)}
      onoutroend={() => (leaving = false)}
    >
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
    flex: none;
    display: flex;
    justify-content: center;
    padding: 0 16px;
  }
  .toastwrap.is-on {
    padding: 12px 16px calc(16px + env(safe-area-inset-bottom, 0px));
    border-top: 1px solid var(--line);
    background: var(--bg);
  }
  .toast {
    display: flex;
    align-items: center;
    gap: 8px;
    max-width: 100%;
    min-height: 60px;
    padding: 6px 6px 6px 22px;
    background: var(--ink);
    color: var(--surface);
    border-radius: var(--pill);
    font-size: 1rem;
    box-shadow: 0 10px 24px rgba(58, 46, 38, 0.2);
    animation: toast-in 0.19s ease-out both;
  }
  .toast.is-error {
    background: var(--accent);
  }
  .toast__undo {
    flex: none;
    min-height: 48px;
    min-width: 72px;
    padding: 0 18px;
    border-radius: var(--pill);
    background: var(--surface);
    color: var(--ink);
    font-weight: 600;
  }
  .toast__x {
    flex: none;
    min-width: 48px;
    min-height: 48px;
    border-radius: 50%;
    color: var(--surface);
    font-size: 1.5rem;
    line-height: 1;
  }
  /* fade only: the strip below the page already makes room, and a sliding toast would
     sit between pixels (and between hit targets) while it moves */
  @keyframes toast-in {
    from {
      opacity: 0;
    }
  }
</style>
