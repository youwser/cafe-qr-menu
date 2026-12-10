<script lang="ts">
  // Dark "View order" bar floating at the bottom of the menu. While online ordering is
  // paused it turns quiet (oat, "Paused") but still opens the order, so the customer
  // can review it; the cart page explains and keeps Pay disabled.
  import { resolve } from '$app/paths';
  import { t, tn } from '#lib/i18n/index.svelte.ts';
  import { formatSen } from '#lib/shared.ts';
  import Icon from './Icon.svelte';

  let {
    count,
    totalSen,
    paused = false
  }: { count: number; totalSen: number; paused?: boolean } = $props();
</script>

{#if count > 0}
  <div class="bottombar">
    <a
      class="cartbar"
      class:is-paused={paused}
      href={resolve('/(customer)/cart')}
      data-testid="cart-bar"
    >
      <span class="left">
        <span data-testid="cart-bar-count">{tn('cart.items', count)}</span>
        <span aria-hidden="true">·</span>
        <b data-testid="cart-bar-total">{formatSen(totalSen)}</b>
      </span>
      {#if paused}
        <span class="go"><Icon name="hold" size={14} stroke={2.2} />{t('menu.pausedPill')}</span>
      {:else}
        <span class="go">{t('menu.viewOrder')}<Icon name="next" size={16} stroke={2} /></span>
      {/if}
    </a>
  </div>
{/if}

<style>
  .cartbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    width: 100%;
    min-height: 58px;
    padding: 0 22px;
    border-radius: var(--pill);
    background: var(--ink);
    color: var(--surface);
    box-shadow: 0 14px 30px rgba(58, 46, 38, 0.22);
    font-size: 15px;
    text-decoration: none;
  }
  .left {
    display: flex;
    flex-wrap: wrap;
    gap: 0 6px;
  }
  b {
    font-weight: 600;
  }
  .go {
    display: flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
  }
  .cartbar.is-paused {
    background: var(--line);
    color: #5b4e44;
    box-shadow: none;
  }
  .is-paused .go {
    gap: 8px;
    font-size: 14px;
  }
</style>
