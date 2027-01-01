<script lang="ts">
  // "Your order #A013 · Preparing ›": the way back to an order in progress on this
  // phone. On the menu and on the empty cart (where Back from the status page can land).
  // When the order turns Ready while the pill is on screen it gives one short pulse.
  // Two or more (ordering for friends): a compact pill for each, side by side.
  import { untrack } from 'svelte';
  import { resolve } from '$app/paths';
  import { recentOrders } from '#lib/customer/recent.svelte.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import { pulse } from '#lib/motion.ts';
  import Icon from './Icon.svelte';

  const pill = $derived(recentOrders.pill);
  let el = $state<HTMLElement>();
  let prev = untrack(() => recentOrders.pill?.status);

  $effect(() => {
    const s = pill?.status;
    if (s === 'ready' && prev && prev !== 'ready') pulse(el, 1.05, 280);
    prev = s;
  });
</script>

{#if recentOrders.pills.length > 1}
  <ul class="pills">
    {#each recentOrders.pills as o (o.token)}
      <li>
        <a
          class="pill pill--small"
          href={resolve('/(customer)/order/[token]', { token: o.token })}
          data-testid="order-pill"
          data-status={o.status}
        >
          <span class="dot dot--live" aria-hidden="true"></span>
          <span class="pill__t">#{o.orderNo} · {t(`status.${o.status}`)}</span>
          <Icon name="next" size={14} stroke={2} />
        </a>
      </li>
    {/each}
  </ul>
{:else if pill}
  <a
    bind:this={el}
    class="pill"
    href={resolve('/(customer)/order/[token]', { token: pill.token })}
    data-testid="order-pill"
    data-status={pill.status}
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
  .pills {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .pills li {
    flex: 1 1 9rem;
  }
  .pill--small {
    gap: 8px;
    min-height: 44px;
    padding: 6px 14px;
    font-size: 0.875rem;
  }
  .pill__t {
    flex: 1;
  }
</style>
