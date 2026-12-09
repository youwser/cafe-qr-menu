<script lang="ts">
  // Customer order status. Polls get_order_status every 5 s (STATUS_POLL_MS), pauses
  // while the tab is hidden and refreshes on return, stops at terminal statuses.
  // The token is only ever sent to get_order_status (Referrer-Policy: no-referrer).
  import { tick } from 'svelte';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { TOKEN_PATTERN } from '#lib/api/public.ts';
  import { STATUS_POLL_MS } from '#lib/config.ts';
  import { loadCustomerApi } from '#lib/customer/api.ts';
  import { cart } from '#lib/customer/cart.svelte.ts';
  import { optionSummary } from '#lib/customer/labels.ts';
  import { live } from '#lib/customer/live.svelte.ts';
  import { checkoutSignature } from '#lib/customer/persist.ts';
  import { recentOrders } from '#lib/customer/recent.svelte.ts';
  import type { OrderStatusView } from '#lib/customer/types.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import { cleanText, formatSen } from '#lib/shared.ts';
  import { isTerminal, type OrderStatus } from '#lib/status.ts';
  import { poll } from '#lib/util/poll.ts';
  import Icon from '#lib/customer/components/Icon.svelte';
  import StatusTracker from '#lib/customer/components/StatusTracker.svelte';

  const PAID: readonly OrderStatus[] = ['received', 'preparing', 'ready', 'collected'];

  const token = $derived(page.params.token ?? '');
  let order = $state<OrderStatusView | null>(null);
  let notFound = $state(false);
  let notConfigured = $state(false);
  let offline = $state(false);
  let heading = $state<HTMLElement>();

  const rec = $derived(recentOrders.list.find((r) => r.token === token) ?? null);
  const paid = $derived(order ? PAID.includes(order.status) : false);
  const canContinue = $derived(
    order?.status === 'awaiting_payment' && !!rec && Date.parse(rec.expiresAt) > Date.now()
  );
  const title = $derived(
    !order
      ? t('order.number')
      : order.order_no
        ? `${t(`status.${order.status}`)} · #${order.order_no}`
        : t(`status.${order.status}`)
  );

  /** Back to the gateway page we were given for this order (http(s) only). */
  function continuePay(url: string) {
    const u = new URL(url, window.location.href);
    if (u.protocol === 'https:' || u.protocol === 'http:') window.location.assign(u.href);
  }

  /** The cart on this phone is exactly what this (now paid) order contained. */
  function cartIsThisOrder(sig: string): boolean {
    return (
      cart.lines.length > 0 &&
      checkoutSignature({
        lines: cart.lines,
        pickup_name: cleanText(cart.pickupName) ?? '',
        note: cleanText(cart.note),
        method: cart.method
      }) === sig
    );
  }

  async function apply(tk: string, o: OrderStatusView) {
    const prev = order?.status ?? null;
    order = o;
    recentOrders.update(tk, { orderNo: o.order_no, status: o.status });
    const r = recentOrders.get(tk);
    if (PAID.includes(o.status) && r && cartIsThisOrder(r.signature)) cart.clearOrder();

    if (prev === o.status) return;
    if (prev !== null) live.announce(`${t(`status.${o.status}`)}. ${t(`statusMsg.${o.status}`)}`);
    if (o.status === 'ready' && prev !== null) {
      // gentle buzz where supported (Android); iOS Safari ignores it
      try {
        navigator.vibrate?.([180, 90, 180]);
      } catch {
        /* not allowed */
      }
    }
    if (prev === 'awaiting_payment' && PAID.includes(o.status)) {
      await tick();
      heading?.focus();
    }
  }

  $effect(() => {
    const tk = token;
    order = null;
    notFound = false;
    offline = false;
    if (!TOKEN_PATTERN.test(tk)) {
      notFound = true;
      return;
    }

    let stop: (() => void) | null = null;
    let done = false;
    let alive = true;

    const task = async () => {
      const api = await loadCustomerApi();
      if (!api.configured) {
        notConfigured = true;
        return { done: true };
      }
      const o = await api.getOrderStatus(tk);
      if (!alive) return { done: true };
      offline = false;
      if (!o) {
        notFound = true;
        done = true;
        return { done: true };
      }
      await apply(tk, o);
      done = isTerminal(o.status);
      return { done };
    };
    const start = () => {
      stop?.();
      stop = poll(task, STATUS_POLL_MS, () => (offline = true));
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        stop?.();
        stop = null;
      } else if (!done) start();
    };
    const onRefresh = () => {
      if (!done) start();
    };
    // Back from the payment app / restored from the back-forward cache: fetch now.
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted && !done) start();
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('kopi:refresh', onRefresh);
    window.addEventListener('pageshow', onPageShow);
    start();
    return () => {
      alive = false;
      stop?.();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('kopi:refresh', onRefresh);
      window.removeEventListener('pageshow', onPageShow);
    };
  });
</script>

<svelte:head><title>{title}</title></svelte:head>

<main class="cust">
  {#if notConfigured}
    <p class="placeholder" data-testid="not-configured">{t('app.notConfigured')}</p>
  {:else if notFound}
    <div class="conf">
      <p class="placeholder" data-testid="order-not-found">{t('order.notFound')}</p>
      <a class="btn" href={resolve('/(customer)')}>{t('order.startOver')}</a>
    </div>
  {:else if !order}
    <p class="state" aria-busy="true">{t('app.loading')}</p>
  {:else}
    <section class="conf" data-testid="order-status" data-status={order.status}>
      {#if order.status === 'ready'}
        <div class="readypanel" data-testid="ready-banner">
          <span class="ready__ic"><Icon name="check" size={28} /></span>
          <p class="label ready__label">{t('order.readyTitle')}</p>
          <h1 class="no" tabindex="-1" bind:this={heading} data-testid="order-no">
            #{order.order_no}
          </h1>
          <p class="ready__come">{t('order.readyCome', { name: order.pickup_name })}</p>
          <p class="ready__show">{t('order.readyShow')}</p>
        </div>
      {:else}
        <div class="conf__ic" class:is-warn={!paid && order.status !== 'awaiting_payment'}>
          <Icon
            name={paid ? 'check' : order.status === 'awaiting_payment' ? 'clock' : 'alert'}
            size={28}
          />
        </div>
        <p class="label">{t('order.number')}</p>
        <h1 class="no" tabindex="-1" bind:this={heading} data-testid="order-no">
          {order.order_no ? `#${order.order_no}` : '—'}
        </h1>
        <p class="name">{t('order.for', { name: order.pickup_name })}</p>
      {/if}

      {#if paid}
        <StatusTracker status={order.status} />
      {/if}

      {#if order.status !== 'ready'}
        <div class="statuscard" role="status" data-testid="status-line">
          <Icon
            name={order.status === 'received'
              ? 'bell'
              : order.status === 'preparing' || order.status === 'awaiting_payment'
                ? 'clock'
                : paid
                  ? 'check'
                  : 'alert'}
          />
          <div>
            <b>{t(`status.${order.status}`)}</b>
            <span>{t(`statusMsg.${order.status}`)}</span>
          </div>
        </div>
      {:else}
        <p class="sr-only" role="status" data-testid="status-line">
          {t('status.ready')}. {t('statusMsg.ready')}
        </p>
      {/if}

      {#if order.status === 'awaiting_payment'}
        <p class="note">{t('order.awaitingHint')}</p>
        <div class="acts">
          {#if canContinue && rec}
            <button
              type="button"
              class="btn btn--primary btn--lg"
              onclick={() => continuePay(rec.redirectUrl)}
              data-testid="continue-pay">{t('order.continuePay')}</button
            >
          {/if}
          {#if cart.lines.length}
            <a class="btn" href={resolve('/(customer)/cart')}>{t('order.backToCart')}</a>
          {/if}
        </div>
      {:else if order.status === 'expired' && cart.lines.length}
        <div class="acts">
          <a class="btn btn--primary" href={resolve('/(customer)/cart')} data-testid="back-to-cart"
            >{t('order.backToCart')}</a
          >
        </div>
      {/if}

      {#if paid}
        <div class="paidtag">
          <Icon name="check" size={18} />{t('order.paidVia', {
            method: t(`method.${order.method}`)
          })}
        </div>
      {/if}

      {#if offline}
        <p class="note offline" data-testid="offline">{t('order.offline')}</p>
      {:else if !isTerminal(order.status)}
        <p class="note">{t('order.refreshing')}</p>
      {/if}

      <div class="summary">
        <h2 class="label">{t('order.items')}</h2>
        {#each order.items as line, i (i)}
          {@const opts = optionSummary(line.options)}
          <div class="trow">
            <span>
              {line.qty} × {line.name}
              {#if opts}<small>{opts}</small>{/if}
              {#if line.note}<small>“{line.note}”</small>{/if}
            </span>
            <span class="price">{formatSen(line.line_total_sen)}</span>
          </div>
        {/each}
        <div class="trow total">
          <span>{t('cart.total')}</span><span data-testid="order-total"
            >{formatSen(order.total_sen)}</span
          >
        </div>
      </div>
    </section>
  {/if}
</main>

{#if order}
  <div class="bottombar">
    <a class="btn btn--block btn--lg" href={resolve('/(customer)')} data-testid="order-more"
      >{paid ? t('order.orderMore') : t('order.startOver')}</a
    >
  </div>
{/if}

<style>
  .state {
    margin: 24px 20px;
    color: var(--ink2);
  }
  .conf {
    padding: 32px 20px 0;
    text-align: center;
  }
  .conf__ic {
    width: 56px;
    height: 56px;
    margin: 0 auto 16px;
    display: grid;
    place-items: center;
    border: 1px solid var(--ink);
    border-radius: 50%;
  }
  .conf__ic.is-warn {
    border-color: var(--accent);
    color: var(--accent);
  }
  .no {
    margin: 6px 0 4px;
    font-size: 64px;
    font-weight: 400;
    letter-spacing: 0.06em;
    line-height: 1.05;
  }
  .no:focus {
    outline: none;
  }
  .name {
    font-size: 18px;
  }
  /* Ready: the one place green is used (soft moss panel, edge to edge). */
  .readypanel {
    margin: -32px -20px 0;
    padding: 28px 20px 24px;
    background: var(--moss-bg);
  }
  .ready__ic {
    width: 64px;
    height: 64px;
    margin: 0 auto 12px;
    display: grid;
    place-items: center;
    border-radius: 50%;
    background: var(--moss);
    color: #fff;
  }
  .conf .ready__label {
    color: var(--moss);
  }
  .readypanel .no {
    font-size: 72px;
  }
  .ready__come {
    font-size: 18px;
    font-weight: 500;
  }
  .ready__show {
    margin-top: 4px;
    color: var(--ink2);
  }
  .statuscard {
    margin-top: 20px;
    padding: 16px;
    display: flex;
    gap: 12px;
    text-align: left;
    border: 1px solid var(--line);
    border-radius: var(--r);
    background: var(--surface);
  }
  .statuscard b {
    display: block;
    font-weight: 500;
  }
  .statuscard span {
    color: var(--ink2);
    font-size: 15px;
  }
  .note {
    margin-top: 12px;
  }
  .offline {
    color: var(--accent);
  }
  .acts {
    margin-top: 16px;
    display: grid;
    gap: 8px;
  }
  .paidtag {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-top: 16px;
    padding: 6px 12px;
    border: 1px solid var(--ink);
    border-radius: var(--r);
    font-weight: 500;
  }
  .summary {
    margin-top: 28px;
    text-align: left;
  }
  .trow {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 0;
    border-bottom: 1px solid var(--line);
  }
  .trow small {
    display: block;
    font-size: 14px;
    color: var(--ink2);
  }
  .trow.total {
    border-bottom: 0;
    font-size: 18px;
    font-weight: 500;
  }
</style>
