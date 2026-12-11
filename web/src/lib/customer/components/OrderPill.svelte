<script lang="ts">
  // "Your order #A013 · Preparing ›": the way back to an order in progress on this
  // phone. On the menu and on the empty cart (where Back from the status page can land).
  import { resolve } from '$app/paths';
  import { recentOrders } from '#lib/customer/recent.svelte.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import Icon from './Icon.svelte';

  const pill = $derived(recentOrders.pill);
</script>

{#if pill}
  <a
    class="pill"
    href={resolve('/(customer)/order/[token]', { token: pill.token })}
    data-testid="order-pill"
  >
    <span class="dot dot--live" aria-hidden="true"></span>
    <span class="pill__t"
      >{t('menu.pill', { no: `#${pill.orderNo}`, status: t(`status.${pill.status}`) })}</span
    >
    <Icon name="next" size={16} stroke={2} />
  </a>
{/if}

<style>
  .pill {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 52px;
    padding: 8px 20px;
    border-radius: var(--pill);
    background: var(--surface);
    box-shadow: var(--shadow-soft);
    font-size: 0.9375rem;
    font-weight: 500;
    text-align: left;
    text-decoration: none;
  }
  .pill__t {
    flex: 1;
  }
</style>
