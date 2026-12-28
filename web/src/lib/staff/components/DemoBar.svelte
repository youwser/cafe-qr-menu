<script lang="ts">
  // Shown only in demo builds. Lets the owner (and the e2e tests) simulate the things
  // that normally come from the outside world: a customer paying online, a dropped
  // connection, an expired login.
  import { t } from '#lib/i18n/index.svelte.ts';
  import type { DemoControls } from '#lib/demo/staff-demo.ts';
  import { staff } from '../store.svelte.ts';

  const controls = $derived((staff.api as unknown as { controls?: DemoControls } | null)?.controls);
  let offline = $state(false);
</script>

{#if controls}
  <div class="demobar" role="group" aria-label={t('demo.tag')}>
    <span class="demotag" data-testid="demo-tag">{t('demo.tag')}</span>
    <span class="demobar__note">{t('demo.note')}</span>
    <div class="demobar__acts">
      <button type="button" onclick={() => controls.simulateOnlineOrder()}
        >{t('demo.simulateOrder')}</button
      >
      <button type="button" onclick={() => controls.simulatePaymentProblem()}
        >{t('staff.demo.problem')}</button
      >
      {#if offline}
        <button
          type="button"
          onclick={() => {
            controls.reconnect();
            offline = false;
          }}>{t('demo.reconnect')}</button
        >
      {:else}
        <button
          type="button"
          onclick={() => {
            controls.disconnect();
            offline = true;
          }}>{t('demo.disconnect')}</button
        >
      {/if}
      <button type="button" onclick={() => controls.expireSession()}>{t('demo.expire')}</button>
    </div>
  </div>
{/if}

<style>
  /* Demo builds only (not in the mockups): a quiet strip above the page. */
  .demobar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    padding: 8px 36px;
    border-bottom: 1px dashed var(--control);
    font-size: 0.875rem;
  }
  .demobar__note {
    color: var(--ink2);
    flex: 1;
    min-width: 200px;
  }
  .demobar__acts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .demobar button {
    min-height: 48px;
    padding: 0 16px;
    border: 1px solid var(--control);
    border-radius: var(--pill);
    font-size: 0.875rem;
    font-weight: 500;
  }
  .demobar button:active {
    background: var(--oat);
  }
  @media (max-width: 640px) {
    .demobar {
      padding: 8px 16px;
    }
  }
</style>
