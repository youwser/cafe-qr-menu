<script lang="ts">
  // DEMO builds only (loaded by the (customer) layout behind an inline MODE check).
  // Always-visible DEMO label, plus a "barista" button on the status page so a single
  // phone can walk an order through Received → Preparing → Ready → Collected.
  // Orders also appear on the demo owner board (/staff) in another tab. Customers never
  // see a link to it: it sits inside the demo's own collapsed "About this demo" text,
  // and production builds drop this whole component (assert-no-staff-links.mjs).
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
  <details class="about" data-testid="demo-about">
    <summary>{t('demo.about')}</summary>
    <p>{t('demo.customerNote')}</p>
    <p>
      {t('demo.ownerView')}
      <a href={resolve('/staff')} target="_blank" rel="noopener">/staff</a>
    </p>
  </details>
  {#if token}
    <button type="button" class="btn" onclick={advance} data-testid="demo-advance"
      >{t('demo.advance')}</button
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
    font-size: 0.8125rem;
  }
  .demotag {
    font-size: 0.8125rem;
  }
  .about {
    flex: 1;
    min-width: 140px;
  }
  .about summary {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    font-weight: 500;
    cursor: pointer;
  }
  .about p {
    padding-bottom: 6px;
    color: var(--ink2);
  }
  .about a {
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    font-weight: 600;
    color: var(--ink);
  }
  .demobar .btn {
    min-height: 44px;
    border-radius: var(--pill);
    padding: 0 12px;
    font-size: 0.875rem;
  }
</style>
