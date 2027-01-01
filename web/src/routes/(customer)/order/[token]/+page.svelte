<script lang="ts">
  // Customer order status. Polls get_order_status every 5 s (STATUS_POLL_MS), pauses
  // while the tab is hidden and refreshes on return, stops at terminal statuses.
  // The token is only ever sent to get_order_status and to our own check-payment function
  // (Referrer-Policy: no-referrer). While the order waits for its payment, the page asks
  // check-payment to look it up at the gateway in case the webhook is late (paycheck.ts).
  import { onMount, tick, untrack } from 'svelte';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { TOKEN_PATTERN } from '#lib/api/public.ts';
  import { BRAND_FALLBACK, shopName, STATUS_POLL_MS } from '#lib/config.ts';
  import { loadCustomerApi } from '#lib/customer/api.ts';
  import { settleBasket } from '#lib/customer/basket.svelte.ts';
  import { orderTime } from '#lib/customer/when.ts';
  import { cart } from '#lib/customer/cart.svelte.ts';
  import { optionSummary, statusAnnouncement } from '#lib/customer/labels.ts';
  import { canLeaveFor } from '#lib/customer/reach.ts';
  import { menuStore } from '#lib/customer/menu.svelte.ts';
  import { itemName } from '#lib/customer/names.ts';
  import { createPayCheck } from '#lib/customer/paycheck.ts';
  import { recentOrders } from '#lib/customer/recent.svelte.ts';
  import type { OrderStatusView } from '#lib/customer/types.ts';
  import { t, tn } from '#lib/i18n/index.svelte.ts';
  import { formatSen } from '#lib/shared.ts';
  import { isTerminal, type OrderStatus } from '#lib/status.ts';
  import { poll } from '#lib/util/poll.ts';
  import LangSelect from '#lib/customer/components/LangSelect.svelte';
  import ContactButtons from '#lib/customer/components/ContactButtons.svelte';
  import Icon from '#lib/customer/components/Icon.svelte';
  import Steps from '#lib/customer/components/Steps.svelte';
  import StatusTracker from '#lib/customer/components/StatusTracker.svelte';

  const PAID: readonly OrderStatus[] = ['received', 'preparing', 'ready', 'collected'];

  const token = $derived(page.params.token ?? '');
  let order = $state<OrderStatusView | null>(null);
  let notFound = $state(false);
  let notConfigured = $state(false);
  let offline = $state(false);
  let heading = $state<HTMLElement>();
  let details = $state(false);

  const brand = $derived.by(() => {
    const n = menuStore.menu?.settings?.business_name ?? BRAND_FALLBACK;
    return /^(.*?)\s*\(.*\)\s*$/.exec(n)?.[1] || n;
  });
  const count = $derived(order ? order.items.reduce((n, l) => n + l.qty, 0) : 0);
  /** Orders store the original name: show the menu's translation where it has one. */
  const lineName = (stored: string) => {
    const item = menuStore.menu?.items.find((i) => i.name === stored);
    return item ? itemName(item) : stored;
  };
  const names = $derived(
    order
      ? order.items
          .map((l) => (l.qty > 1 ? `${l.qty} ${lineName(l.name)}` : lineName(l.name)))
          .join(', ')
      : ''
  );

  const rec = $derived(recentOrders.list.find((r) => r.token === token) ?? null);
  const paid = $derived(order ? PAID.includes(order.status) : false);
  const canContinue = $derived(
    order?.status === 'awaiting_payment' && !!rec && Date.parse(rec.expiresAt) > Date.now()
  );
  /** The one plain sentence saying what to do now. */
  const doNow = $derived(
    order ? t(`now.${order.status}`, { no: order.order_no ?? '', name: order.pickup_name }) : ''
  );
  const step = $derived<1 | 2 | 3 | null>(
    !order || order.status === 'cancelled' ? null : paid ? 3 : 2
  );
  const title = $derived(
    !order
      ? t('order.number')
      : order.order_no
        ? `${t(`status.${order.status}`)} · #${order.order_no}`
        : t(`status.${order.status}`)
  );

  /** Back to the gateway page we were given for this order (http(s) only). */
  async function continuePay(url: string) {
    if (!(await canLeaveFor(url, window.location.href))) {
      offline = true; // the next successful poll clears it
      return;
    }
    const u = new URL(url, window.location.href);
    if (u.protocol === 'https:' || u.protocol === 'http:') window.location.assign(u.href);
  }

  async function apply(tk: string, o: OrderStatusView) {
    const prev = order?.status ?? null;
    order = o;
    recentOrders.update(tk, { orderNo: o.order_no, status: o.status });
    settleBasket(tk);
    // the customer is looking at this order: the basket notice has nothing left to say
    if (recentOrders.get(tk)?.basket === 'removed' && !cart.lines.length) {
      recentOrders.mark(tk, 'settled');
    }

    if (prev === o.status) return;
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

  // the truck's number, for Call / WhatsApp
  onMount(() => void menuStore.ensureFresh());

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
    const check = createPayCheck({
      // untracked: this effect must not restart when the recent-orders list changes
      createdAt: untrack(() => recentOrders.get(tk)?.createdAt) ?? Date.now(),
      ask: async () => (await loadCustomerApi()).checkPayment({ token: tk })
    });

    const task = async () => {
      const api = await loadCustomerApi();
      if (!api.configured) {
        notConfigured = true;
        return { done: true };
      }
      let o = await api.getOrderStatus(tk);
      if (!alive) return { done: true };
      offline = false;
      if (!o) {
        notFound = true;
        done = true;
        return { done: true };
      }
      // webhook late or lost? the server asks the gateway (bounded on both sides)
      if (o.status === 'awaiting_payment' && (await check.maybe())) {
        o = (await api.getOrderStatus(tk)) ?? o;
        if (!alive) return { done: true };
      }
      await apply(tk, o);
      done = isTerminal(o.status) && o.status !== 'expired';
      return { done: isTerminal(o.status) };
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

<svelte:head
  ><title>{title} · {shopName(menuStore.menu?.settings?.business_name)}</title></svelte:head
>

<main
  class="cust st"
  class:is-ready={order?.status === 'ready'}
  data-testid={order ? 'order-status' : undefined}
  data-status={order?.status}
>
  <div class="crow">
    <span class="wordmark">{brand}</span>
    {#if order}
      <span class="crow__aside">
        {paid || order.status === 'cancelled'
          ? t('order.paidVia', { method: t(`method.${order.method}`) })
          : t('order.notPaid')}
      </span>
    {/if}
    <span class="lang"><LangSelect /></span>
  </div>

  {#if step}<Steps current={step} />{/if}

  {#if notConfigured}
    <p class="placeholder" data-testid="not-configured">{t('app.notConfigured')}</p>
  {:else if notFound}
    <div class="conf">
      <p class="placeholder" data-testid="order-not-found">{t('order.notFound')}</p>
      <a class="pbtn pbtn--go" href={resolve('/(customer)')}>{t('order.startOver')}</a>
    </div>
  {:else if !order}
    <p class="state" aria-busy="true">{t('app.loading')}</p>
  {:else}
    <!-- the ONE live region for the status (CU-3/CU-5): it alone announces a change, so
         nothing is said twice; the visible copy below -->
    <p class="sr-only" role="status" aria-live="polite" data-testid="status-line">
      {statusAnnouncement(order.status)}
    </p>

    {#if order.status === 'ready'}
      <div class="conf" data-testid="ready-banner">
        <div class="halo" aria-hidden="true">
          <span class="halo__r"></span>
          <span class="halo__r halo__r--2"></span>
          <span class="halo__c"><Icon name="check" size={44} stroke={2} /></span>
        </div>
        <p class="eyebrow ready__l up2">{t('order.readyTitle')}</p>
        <h1 class="head no no--big up2" tabindex="-1" bind:this={heading} data-testid="order-no">
          {order.order_no}
        </h1>
        <p class="now up2" data-testid="do-now">{doNow}</p>
        <p class="sub up2">{t('order.readyEnjoy', { name: order.pickup_name })}</p>
      </div>
    {:else if paid}
      <div class="conf">
        <div class="disc art" aria-hidden="true">
          {#if order.status === 'collected'}
            <span class="moss"><Icon name="check" size={56} stroke={1.6} /></span>
          {:else}
            {#if order.status === 'received'}
              <span class="ring"></span>
              <svg class="drop" width="10" height="14" viewBox="0 0 10 14"
                ><path d="M5 1C3 5 1.5 7 1.5 9a3.5 3.5 0 0 0 7 0C8.5 7 7 5 5 1z" /></svg
              >
            {:else}
              <svg
                class="steam art__steam"
                width="84"
                height="40"
                viewBox="0 0 48 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.2"
                stroke-linecap="round"
                ><path d="M18 20c-2-2.5 2-4 0-7" /><path d="M24 21c-2-2.5 2-4 0-7" /><path
                  d="M30 20c-2-2.5 2-4 0-7"
                /></svg
              >
            {/if}
            <span class="cup"
              ><span class="liquid" class:is-filling={order.status === 'preparing'}></span></span
            >
          {/if}
        </div>
        <p class="eyebrow num__l">{t('order.label')}</p>
        <h1
          class="head no"
          class:pop={order.status === 'received'}
          tabindex="-1"
          bind:this={heading}
          data-testid="order-no"
        >
          {order.order_no ?? '—'}
        </h1>
        <p class="now" data-testid="do-now">{doNow}</p>
        {#if order.status !== 'collected'}
          <p class="sub">
            {order.status === 'received'
              ? `${t('order.gotIt', { name: order.pickup_name })} ${t('order.gotItSub')}`
              : `${t('order.making', { name: order.pickup_name })} ${t('order.makingSub')}`}
          </p>
        {/if}
        {#if order.status !== 'collected'}<StatusTracker status={order.status} />{/if}
      </div>
    {:else if order.status === 'cancelled'}
      <div class="conf">
        <div class="disc art art--sm settle" aria-hidden="true">
          <svg
            width="84"
            height="84"
            viewBox="0 0 48 48"
            fill="none"
            stroke="currentColor"
            stroke-width="1.1"
            stroke-linecap="round"
            stroke-linejoin="round"
            ><path d="M14 13h20l-3 27H17z" /><path d="M12.5 13h23" /><path d="M15 9h18" /></svg
          >
          <span class="xbadge"><Icon name="close" size={18} stroke={2} /></span>
        </div>
        <p class="eyebrow cancel__l">
          {t('order.cancelledTag', { no: order.order_no ?? '' })}
        </p>
        <h1 class="head title up" tabindex="-1" bind:this={heading}>
          {t('order.cancelledTitle')}
        </h1>
        <p class="now now--sm up" data-testid="do-now">{doNow}</p>
        <p class="sub sub--wide up">{t('order.cancelledSub', { name: order.pickup_name })}</p>
        <div class="card">
          <span class="card__ic"
            ><svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
              ><path d="M4 10h16l-1.5-5h-13z" /><path d="M5 10v9h14v-9" /><path
                d="M10 19v-5h4v5"
              /></svg
            ></span
          >
          <div class="card__t">
            <div class="card__row">
              <span>{t('order.refund')}</span><span data-testid="order-total"
                >{formatSen(order.total_sen)}</span
              >
            </div>
            <p>{t('order.refundSub')}</p>
          </div>
        </div>
      </div>
    {:else}
      <!-- not paid: waiting for the payment, or expired -->
      <div class="conf">
        <div class="disc art art--sm" class:is-oat={order.status === 'expired'} aria-hidden="true">
          {#if order.status === 'expired'}
            <svg
              class="tip"
              width="76"
              height="76"
              viewBox="0 0 48 48"
              fill="none"
              stroke="currentColor"
              stroke-width="1.3"
              stroke-linecap="round"
              stroke-linejoin="round"
              ><path d="M15 8h18M15 40h18" /><path d="M17 8c0 8 7 10 7 16s-7 8-7 16" /><path
                d="M31 8c0 8-7 10-7 16s7 8 7 16"
              /><path d="M20 36.5c1.5-2 6.5-2 8 0" /></svg
            >
          {:else}
            <Icon name="clock" size={64} stroke={1.2} />
          {/if}
        </div>
        <h1 class="head title up" tabindex="-1" bind:this={heading}>
          {order.status === 'expired' ? t('order.expiredTitle') : t('order.awaitingTitle')}
        </h1>
        <p class="now now--sm up" data-testid="do-now">{doNow}</p>
        <p class="sub sub--wide up">
          {order.status === 'expired' ? t('order.expiredSub') : t('order.awaitingHint')}
        </p>
        <div class="items">
          <div class="items__row">
            <span
              >{t('order.itemsFor', {
                items: tn('cart.items', count),
                name: order.pickup_name
              })}</span
            ><b data-testid="order-total">{formatSen(order.total_sen)}</b>
          </div>
          <p>{names}</p>
        </div>
        <div class="slip" data-testid="truck-slip">
          <p><b>{t('slip.title')}</b></p>
          <dl>
            <dt>{t('slip.name')}</dt>
            <dd>{order.pickup_name}</dd>
            <dt>{t('slip.amount')}</dt>
            <dd>{formatSen(order.total_sen)}</dd>
            {#if rec}
              <dt>{t('slip.time')}</dt>
              <dd>
                {orderTime(
                  rec.createdAt,
                  menuStore.menu?.settings?.timezone || 'Asia/Kuala_Lumpur'
                )}
              </dd>
            {/if}
            <dt>{t('slip.method')}</dt>
            <dd>{t(`method.${order.method}`)}</dd>
          </dl>
          <p class="slip__fine">{t('slip.receipt')}</p>
        </div>
      </div>
    {/if}

    {#if offline}
      <p class="fine offline" data-testid="offline">{t('order.offline')}</p>
    {/if}

    <div class="foot">
      <div class="contact">
        <ContactButtons phone={menuStore.menu?.settings?.contact_phone} testid="order-contact" />
      </div>
      {#if paid}
        {#if order.status === 'ready'}
          <div class="sumrow">
            <span>{names}</span><span data-testid="order-total">{formatSen(order.total_sen)}</span>
          </div>
        {:else}
          <button
            type="button"
            class="sumrow"
            aria-expanded={details}
            aria-controls="order-lines"
            onclick={() => (details = !details)}
          >
            <span
              >{tn('cart.items', count)} ·
              <span data-testid="order-total">{formatSen(order.total_sen)}</span></span
            ><span class="sumrow__go"
              >{t('order.details')}<span class="chev"
                ><Icon name="next" size={14} stroke={2} /></span
              ></span
            >
          </button>
          <ul class="lines" id="order-lines" hidden={!details}>
            {#each order.items as line, i (i)}
              {@const opts = optionSummary(line.options)}
              <li>
                <span>
                  {line.qty} × {lineName(line.name)}
                  {#if opts}<small>{opts}</small>{/if}
                  {#if line.note}<small>“{line.note}”</small>{/if}
                </span>
                <span>{formatSen(line.line_total_sen)}</span>
              </li>
            {/each}
          </ul>
        {/if}
        <a
          class="pbtn pbtn--text pbtn--block"
          href={resolve('/(customer)')}
          data-testid="order-more">{t('order.orderMore')}</a
        >
      {:else if order.status === 'cancelled'}
        <a
          class="pbtn pbtn--go pbtn--lg pbtn--block"
          href={resolve('/(customer)')}
          data-testid="order-more">{t('order.startOver')}</a
        >
      {:else}
        {#if order.status === 'awaiting_payment' && canContinue && rec}
          <button
            type="button"
            class="pbtn pbtn--go pbtn--lg pbtn--block"
            onclick={() => continuePay(rec.redirectUrl)}
            data-testid="continue-pay">{t('order.continuePay')}</button
          >
        {/if}
        {#if cart.lines.length}
          <a
            class="pbtn pbtn--block"
            class:pbtn--go={order.status === 'expired' || !canContinue}
            class:pbtn--lg={order.status === 'expired' || !canContinue}
            class:pbtn--ghost={order.status === 'awaiting_payment' && canContinue}
            href={resolve('/(customer)/cart')}
            data-testid="back-to-cart"
            >{order.status === 'expired' ? t('order.sameAgain') : t('order.backToCart')}</a
          >
        {/if}
        <a
          class="pbtn pbtn--block back"
          class:pbtn--text={canContinue || cart.lines.length > 0}
          class:pbtn--go={!canContinue && !cart.lines.length}
          class:pbtn--lg={!canContinue && !cart.lines.length}
          href={resolve('/(customer)')}
          data-testid="order-more">{t('order.startOver')}</a
        >
      {/if}
    </div>
  {/if}
</main>

<style>
  .st {
    display: flex;
    flex-direction: column;
    padding-bottom: calc(24px + var(--safe-b));
  }
  .crow {
    flex-wrap: wrap;
  }
  /* brand and language on the first line, the payment state under them */
  .lang {
    margin-left: auto;
  }
  .crow__aside {
    order: 1;
    flex: 1 0 100%;
  }
  .st.is-ready {
    background: var(--sage-bg);
    color: var(--moss-ink);
  }
  .is-ready .crow__aside {
    color: var(--moss-2);
  }
  .state {
    margin: 24px var(--gutter);
    color: var(--ink2);
  }
  .conf {
    padding: 0 var(--gutter);
    text-align: center;
    /* the pulsing ring grows to 1.25×: never let it widen a narrow (200 % text) page */
    overflow-x: clip;
  }
  .conf .placeholder {
    margin: 24px 0 16px;
  }
  .art {
    position: relative;
    /* shrinks on a very narrow screen (200 % text) instead of scrolling sideways */
    width: min(168px, 100%);
    height: auto;
    aspect-ratio: 1;
    margin-top: 56px;
  }
  .art--sm {
    width: min(152px, 100%);
    margin-top: 64px;
  }
  .art.is-oat {
    background: var(--oat);
  }
  .moss {
    color: var(--moss);
  }
  .art__steam {
    position: absolute;
    top: 18px;
  }
  .ring {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    border: 2px solid #e6cfa8;
    animation: ring 2.8s ease-out infinite;
  }
  @keyframes ring {
    0% {
      transform: scale(0.9);
      opacity: 0.5;
    }
    100% {
      transform: scale(1.25);
      opacity: 0;
    }
  }
  .drop {
    position: absolute;
    top: 44px;
    fill: #c08a55;
    animation: drop 2.6s ease-in infinite;
  }
  @keyframes drop {
    0% {
      transform: translateY(-14px);
      opacity: 0;
    }
    30% {
      opacity: 1;
    }
    70% {
      transform: translateY(16px);
      opacity: 1;
    }
    100% {
      transform: translateY(18px);
      opacity: 0;
    }
  }
  .cup {
    position: relative;
    width: 64px;
    height: 70px;
    margin-top: 28px;
    border: 2px solid var(--stroke);
    border-top: 0;
    border-radius: 0 0 18px 18px;
    overflow: hidden;
  }
  .liquid {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 70px;
    background: #c08a55;
    border-radius: 40% 40% 0 0 / 8px 8px 0 0;
    transform: translateY(62px);
  }
  .liquid.is-filling {
    transform: translateY(24px);
    animation: fill 7s cubic-bezier(0.4, 0, 0.2, 1) infinite alternate;
  }
  @keyframes fill {
    0% {
      transform: translateY(40px);
    }
    100% {
      transform: translateY(8px);
    }
  }
  .num__l {
    margin-top: 40px;
    letter-spacing: 0.18em;
  }
  .no {
    margin-top: 6px;
    font-size: min(4.5rem, 23vw);
    line-height: 1;
    letter-spacing: 0.06em;
  }
  .no:focus,
  .title:focus {
    outline: none;
  }
  /* what to do now: the biggest sentence on the page after the order number */
  .now {
    max-width: 320px;
    margin: 20px auto 0;
    font-family: var(--font-head);
    font-size: 1.375rem;
    font-weight: 700;
    line-height: 1.3;
    text-wrap: balance;
  }
  .now--sm {
    margin-top: 14px;
    font-size: 1.1875rem;
  }
  .sub {
    max-width: 280px;
    margin: 6px auto 0;
    font-size: 0.875rem;
    line-height: 1.55;
    color: var(--ink2);
  }
  .sub--wide {
    max-width: 300px;
    margin-top: 12px;
    font-size: 0.9375rem;
    line-height: 1.6;
  }
  .title {
    margin-top: 44px;
    font-size: 1.75rem;
    line-height: 1.3;
  }
  .cancel__l {
    margin-top: 36px;
    letter-spacing: 0.18em;
    color: var(--accent);
  }
  .cancel__l + .title {
    margin-top: 10px;
  }
  .settle {
    animation: settle 0.6s cubic-bezier(0.3, 1.5, 0.5, 1) both;
  }
  @keyframes settle {
    0% {
      transform: scale(0.7);
      opacity: 0;
    }
    60% {
      transform: scale(1.05);
      opacity: 1;
    }
    100% {
      transform: scale(1);
    }
  }
  .xbadge {
    position: absolute;
    right: 14px;
    bottom: 14px;
    width: 40px;
    height: 40px;
    display: grid;
    place-items: center;
    border-radius: 50%;
    background: var(--surface);
    color: var(--accent);
    box-shadow: 0 6px 16px rgba(58, 46, 38, 0.1);
  }
  .tip {
    transform-origin: 50% 50%;
    animation: tip 5s ease-in-out infinite;
  }
  @keyframes tip {
    0%,
    70% {
      transform: rotate(0);
    }
    85%,
    100% {
      transform: rotate(180deg);
    }
  }
  .card {
    display: flex;
    gap: 14px;
    align-items: flex-start;
    margin-top: 36px;
    padding: 20px;
    border-radius: 24px;
    background: var(--surface);
    box-shadow: var(--shadow-soft);
    text-align: left;
  }
  .card__ic {
    flex: none;
    margin-top: 1px;
    color: var(--stroke);
  }
  .card__t {
    flex: 1;
  }
  .card__row {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    font-size: 0.9375rem;
    font-weight: 600;
  }
  .card p {
    margin-top: 4px;
    font-size: 0.875rem;
    line-height: 1.5;
    color: var(--ink2);
  }
  .items {
    margin-top: 36px;
    padding: 14px 4px;
    border-top: 1px solid var(--line);
    border-bottom: 1px solid var(--line);
    text-align: left;
  }
  .items__row {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    font-size: 0.875rem;
  }
  .items__row b {
    font-weight: 600;
  }
  .items p {
    margin-top: 4px;
    font-size: 0.8125rem;
    color: var(--ink2);
  }
  .fine {
    max-width: 300px;
    margin: 24px auto 0;
    font-size: 0.8125rem;
    line-height: 1.55;
    color: var(--ink2);
    text-align: center;
  }
  .offline {
    color: var(--accent);
  }
  /* Ready: the one green screen */
  .halo {
    position: relative;
    width: 112px;
    height: 112px;
    margin: 88px auto 0;
  }
  .halo__r,
  .halo__c {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    background: var(--moss);
  }
  .halo__r {
    animation: halo 2.8s ease-out infinite;
  }
  .halo__r--2 {
    animation-delay: 1.4s;
  }
  .halo__c {
    display: grid;
    place-items: center;
    color: var(--surface);
    box-shadow: 0 14px 30px rgba(59, 82, 56, 0.3);
    animation: bloom 0.8s cubic-bezier(0.3, 1.4, 0.5, 1) both;
  }
  @keyframes halo {
    0% {
      transform: scale(0.85);
      opacity: 0.35;
    }
    100% {
      transform: scale(1.7);
      opacity: 0;
    }
  }
  @keyframes bloom {
    0% {
      transform: scale(0.5);
      opacity: 0;
    }
    60% {
      transform: scale(1.06);
      opacity: 1;
    }
    100% {
      transform: scale(1);
    }
  }
  .ready__l {
    margin-top: 48px;
    letter-spacing: 0.2em;
    color: var(--moss-2);
  }
  .no--big {
    margin-top: 8px;
    font-size: min(5.5rem, 23vw);
  }
  .is-ready .now {
    margin-top: 22px;
    font-size: 1.5rem;
  }
  .is-ready .sub {
    max-width: 270px;
    margin-top: 8px;
    font-size: 0.9375rem;
    color: var(--moss-2);
  }
  .up2 {
    animation: k-up 0.7s ease-out 0.35s both;
  }
  /* bottom: order summary and the way back to the menu */
  .foot {
    margin-top: auto;
    padding: 40px var(--gutter) 0;
    display: grid;
    gap: 8px;
  }
  .sumrow {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 52px;
    margin-bottom: 8px;
    padding: 0 4px;
    border-top: 1px solid var(--line);
    border-bottom: 1px solid var(--line);
    font-size: 0.875rem;
    text-align: left;
  }
  .is-ready .sumrow {
    border-color: #c7d1bb;
  }
  .sumrow__go {
    display: flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    color: var(--label);
  }
  .chev {
    transition: transform 0.2s;
  }
  .sumrow[aria-expanded='true'] .chev {
    transform: rotate(90deg);
  }
  .lines li {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 4px;
    font-size: 0.875rem;
    border-bottom: 1px solid var(--line);
  }
  .lines small {
    display: block;
    font-size: 0.8125rem;
    color: var(--ink2);
  }
  .is-ready .pbtn--text {
    color: var(--moss-ink);
  }
  .back {
    color: var(--label);
  }
  .contact :global(.acts) {
    justify-content: center;
    margin: 0 0 8px;
  }
  .contact:empty {
    display: none;
  }
  .slip {
    align-self: stretch;
    margin-top: 20px;
    padding: 16px 20px;
    border: 2px dashed var(--stroke);
    border-radius: 20px;
    background: var(--surface);
    text-align: left;
    font-size: 0.9375rem;
  }
  .slip dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 6px 16px;
    margin: 10px 0 0;
  }
  .slip dt {
    color: var(--ink2);
  }
  .slip dd {
    margin: 0;
    text-align: right;
    font-size: 1.125rem;
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  .slip__fine {
    margin-top: 10px;
    font-size: 0.8125rem;
    color: var(--ink2);
  }
</style>
