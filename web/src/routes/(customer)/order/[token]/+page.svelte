<script lang="ts">
  // Customer order status. Polls get_order_status every 5 s until a terminal status.
  // Feature agents: restyle to match the prototype (big order number, progress track).
  import { page } from '$app/state';
  import { getOrderStatus, TOKEN_PATTERN, type OrderStatusView } from '#lib/api/public.ts';
  import { isConfigured, STATUS_POLL_MS } from '#lib/config.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import { isTerminal } from '#lib/status.ts';
  import { poll } from '#lib/util/poll.ts';
  import { formatSen } from '#lib/shared.ts';

  const token = $derived(page.params.token ?? '');
  let order = $state<OrderStatusView | null>(null);
  let notFound = $state(false);

  $effect(() => {
    const tk = token;
    order = null;
    notFound = false;
    if (!isConfigured || !TOKEN_PATTERN.test(tk)) {
      notFound = true;
      return;
    }
    return poll(async () => {
      const o = await getOrderStatus(tk);
      if (!o) {
        notFound = true;
        return { done: true };
      }
      order = o;
      return { done: isTerminal(o.status) };
    }, STATUS_POLL_MS);
  });
</script>

<svelte:head><title>{order?.order_no ?? t('order.number')}</title></svelte:head>

<main class="cust">
  {#if notFound}
    <p class="placeholder" data-testid="order-not-found">{t('order.notFound')}</p>
  {:else if !order}
    <p class="placeholder">{t('app.loading')}</p>
  {:else}
    <section class="conf">
      <p class="label">{t('order.number')}</p>
      <h1 class="no">{order.order_no ? `#${order.order_no}` : '—'}</h1>
      <p>{t('order.for', { name: order.pickup_name })}</p>
      <p class="status" aria-live="polite">
        <b>{t(`status.${order.status}`)}.</b>
        {t(`statusMsg.${order.status}`)}
      </p>
      <ul class="panel">
        {#each order.items as line, i (i)}
          <li>
            {line.qty} × {line.name} <span class="price">{formatSen(line.line_total_sen)}</span>
          </li>
        {/each}
        <li><b>{t('cart.total')}</b> <b class="price">{formatSen(order.total_sen)}</b></li>
      </ul>
      {#if !isTerminal(order.status)}<p class="note">{t('order.refreshing')}</p>{/if}
    </section>
  {/if}
</main>

<style>
  .conf {
    padding: 32px 20px;
    text-align: center;
    display: grid;
    gap: 12px;
  }
  .no {
    font-size: 64px;
    font-weight: 400;
    letter-spacing: 0.06em;
    line-height: 1.05;
  }
  .status {
    padding: 12px 0;
    border-top: 1px solid var(--line);
    border-bottom: 1px solid var(--line);
  }
  .panel li {
    display: flex;
    justify-content: space-between;
    padding: 6px 0;
    text-align: left;
  }
</style>
