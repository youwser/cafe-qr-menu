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
      <button type="button" class="btn" onclick={() => controls.simulateOnlineOrder()}
        >{t('demo.simulateOrder')}</button
      >
      {#if offline}
        <button
          type="button"
          class="btn"
          onclick={() => {
            controls.reconnect();
            offline = false;
          }}>{t('demo.reconnect')}</button
        >
      {:else}
        <button
          type="button"
          class="btn"
          onclick={() => {
            controls.disconnect();
            offline = true;
          }}>{t('demo.disconnect')}</button
        >
      {/if}
      <button type="button" class="btn" onclick={() => controls.expireSession()}
        >{t('demo.expire')}</button
      >
    </div>
  </div>
{/if}

<style>
  .demobar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    padding: 6px 16px;
    background: var(--beige);
    border-bottom: 1px solid var(--line);
    font-size: 14px;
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
  .demobar .btn {
    min-height: 48px;
    font-size: 14px;
    padding: 0 12px;
  }
</style>
