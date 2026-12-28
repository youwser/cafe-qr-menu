<script lang="ts">
  // "You already paid for #A013": said on the menu and the basket after a paid order's
  // items were taken out of the basket by a page other than its own (basket.svelte.ts).
  import { resolve } from '$app/paths';
  import { recentOrders } from '#lib/customer/recent.svelte.ts';
  import { t } from '#lib/i18n/index.svelte.ts';

  const rec = $derived(recentOrders.list.find((r) => r.basket === 'removed') ?? null);
</script>

{#if rec}
  <div class="paid" role="status" data-testid="paid-notice">
    <p><b>{t('paid.title', { no: `#${rec.orderNo ?? ''}` })}</b></p>
    <p>{t('paid.removed')}</p>
    <div class="paid__row">
      <a class="pbtn pbtn--go" href={resolve('/(customer)/order/[token]', { token: rec.token })}
        >{t('paid.view')}</a
      >
      <button
        type="button"
        class="pbtn pbtn--ghost"
        onclick={() => recentOrders.mark(rec.token, 'settled')}>{t('paid.ok')}</button
      >
    </div>
  </div>
{/if}

<style>
  .paid {
    padding: 16px 20px;
    border: 2px solid var(--moss);
    border-radius: 24px;
    background: var(--surface);
    font-size: 0.9375rem;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }
  .paid__row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 12px;
  }
  .paid__row .pbtn {
    min-height: 44px;
    flex: 1 1 auto;
  }
</style>
