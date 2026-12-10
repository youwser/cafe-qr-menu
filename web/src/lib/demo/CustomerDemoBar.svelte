<script lang="ts">
  // DEMO builds only (loaded by the (customer) layout behind an inline MODE check).
  // Always-visible DEMO label, plus a "barista" button on the status page so a single
  // phone can walk an order through Received → Preparing → Ready → Collected.
  // Orders also appear on the demo staff board (/staff) in another tab.
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { loadCustomerApi } from '#lib/customer/api.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import type { CustomerDemoControls } from './customer-demo.ts';

  const token = $derived(page.params.token ?? null);

  async function advance() {
    const api = (await loadCustomerApi()) as unknown as { controls?: CustomerDemoControls };
    if (token && api.controls?.advance(token)) {
      window.dispatchEvent(new Event('kopi:refresh'));
    }
  }
</script>

<div class="demobar" role="group" aria-label={t('demo.tag')}>
  <span class="demotag" data-testid="demo-tag">{t('demo.tag')}</span>
  <span class="demobar__note">{t('demo.customerNote')}</span>
  {#if token}
    <button type="button" class="btn" onclick={advance} data-testid="demo-advance"
      >{t('demo.advance')}</button
    >
  {:else}
    <a class="demobar__link" href={resolve('/staff')} target="_blank" rel="noopener"
      >{t('demo.staffBoard')}</a
    >
  {/if}
</div>

<style>
  .demobar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    max-width: var(--col);
    margin: 0 auto;
    padding: 6px 16px;
    background: var(--beige);
    border-bottom: 1px solid var(--line);
    font-size: 13px;
  }
  .demotag {
    font-size: 13px;
  }
  .demobar__note {
    flex: 1;
    min-width: 160px;
    color: var(--ink2);
  }
  .demobar .btn {
    min-height: 44px;
    border-radius: var(--pill);
    padding: 0 12px;
    font-size: 14px;
  }
  .demobar__link {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    font-weight: 500;
  }
</style>
