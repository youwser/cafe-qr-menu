<script lang="ts">
  // RT-04: the payment gateway sends the customer back here (/r/<return_ref>), never to
  // /order/<token>: the status token does not travel to a third party.
  //  - Same browser (the usual case): this phone stored the ref beside the order's token,
  //    so go straight to the full order page.
  //  - Another browser (e.g. the payment app reopened the link): ask the server for the
  //    minimal status of this ref only (status, order number once paid, total). No name,
  //    no items. Polls like the order page and asks the server to check the payment at the
  //    gateway if its webhook is late (webhook-miss fallback).
  import { onMount, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { RETURN_REF_PATTERN } from '#lib/api/public.ts';
  import { BRAND_FALLBACK, STATUS_POLL_MS } from '#lib/config.ts';
  import LangSelect from '#lib/customer/components/LangSelect.svelte';
  import { loadCustomerApi } from '#lib/customer/api.ts';
  import { menuStore } from '#lib/customer/menu.svelte.ts';
  import { createPayCheck } from '#lib/customer/paycheck.ts';
  import { recentOrders } from '#lib/customer/recent.svelte.ts';
  import { statusAnnouncement } from '#lib/customer/labels.ts';
  import type { ReturnStatusView } from '#lib/customer/types.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import { formatSen } from '#lib/shared.ts';
  import { isTerminal } from '#lib/status.ts';
  import { poll } from '#lib/util/poll.ts';

  const ref = $derived(page.params.ref ?? '');
  let view = $state<ReturnStatusView | null>(null);
  let notFound = $state(false);
  let offline = $state(false);
  let redirecting = $state(true);

  const brand = $derived.by(() => {
    const n = menuStore.menu?.settings?.business_name ?? BRAND_FALLBACK;
    return /^(.*?)\s*\(.*\)\s*$/.exec(n)?.[1] || n;
  });

  onMount(() => void menuStore.ensureFresh());

  $effect(() => {
    const r = ref;
    view = null;
    notFound = false;
    offline = false;
    if (!RETURN_REF_PATTERN.test(r)) {
      notFound = true;
      redirecting = false;
      return;
    }
    // read storage once, without making this effect depend on the list it rewrites
    const mine = untrack(() => {
      recentOrders.reload();
      return recentOrders.byReturnRef(r);
    });
    if (mine) {
      // replaceState: Back from the order page must not land here again
      void goto(resolve('/(customer)/order/[token]', { token: mine.token }), {
        replaceState: true
      });
      return;
    }
    redirecting = false;

    let alive = true;
    let stop: (() => void) | null = null;
    const check = createPayCheck({
      createdAt: Date.now(),
      ask: async () => (await loadCustomerApi()).checkPayment({ return_ref: r })
    });
    const task = async () => {
      const api = await loadCustomerApi();
      let v = await api.getReturnStatus(r);
      if (!alive) return { done: true };
      offline = false;
      if (!v) {
        notFound = true;
        return { done: true };
      }
      if (v.status === 'awaiting_payment' && (await check.maybe())) {
        v = (await api.getReturnStatus(r)) ?? v;
      }
      if (!alive) return { done: true };
      view = v;
      return { done: isTerminal(v.status) };
    };
    stop = poll(task, STATUS_POLL_MS, () => (offline = true));
    return () => {
      alive = false;
      stop?.();
    };
  });
</script>

<svelte:head><title>{view ? t(`status.${view.status}`) : t('order.number')}</title></svelte:head>

<main class="cust ret" data-testid={view ? 'return-status' : undefined} data-status={view?.status}>
  <div class="crow">
    <span class="wordmark">{brand}</span>
    <LangSelect />
  </div>

  {#if notFound}
    <div class="box">
      <p class="placeholder" data-testid="return-not-found">{t('return.notFound')}</p>
      <a class="pbtn pbtn--go pbtn--block" href={resolve('/(customer)')}>{t('order.startOver')}</a>
    </div>
  {:else if !view}
    <p class="box state" aria-busy="true">
      {redirecting ? t('return.opening') : t('app.loading')}
    </p>
  {:else}
    <div class="box">
      <p class="sr-only" role="status" aria-live="polite">{statusAnnouncement(view.status)}</p>
      {#if view.order_no}
        <p class="eyebrow">{t('order.label')}</p>
        <h1 class="head no" data-testid="order-no">{view.order_no}</h1>
        <p class="title">{t(`status.${view.status}`)}</p>
      {:else}
        <h1 class="head title">{t(`status.${view.status}`)}</h1>
      {/if}
      <p class="row">
        <span>{t('return.total')}</span><b data-testid="order-total">{formatSen(view.total_sen)}</b>
      </p>
      {#if view.status === 'expired' || view.status === 'awaiting_payment'}
        <p class="fine"><b>{t('slip.title')}.</b> {t('slip.receipt')}</p>
      {/if}
      <p class="fine" data-testid="return-limited">{t('return.limited')}</p>
      {#if offline}<p class="fine offline" data-testid="offline">{t('order.offline')}</p>{/if}
      <a class="pbtn pbtn--block" href={resolve('/(customer)')}>{t('order.startOver')}</a>
    </div>
  {/if}
</main>

<style>
  .box {
    padding: 0 var(--gutter);
    text-align: center;
  }
  .state {
    margin-top: 48px;
    color: var(--ink2);
  }
  .placeholder {
    margin: 48px 0 16px;
  }
  .eyebrow {
    margin-top: 56px;
    letter-spacing: 0.18em;
  }
  .no {
    margin-top: 6px;
    font-size: min(4.5rem, 23vw);
    line-height: 1;
    letter-spacing: 0.06em;
  }
  .title {
    margin-top: 16px;
    font-family: var(--font-head);
    font-size: 1.5rem;
    font-weight: 700;
    line-height: 1.3;
  }
  h1.title {
    margin-top: 56px;
  }
  .row {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    margin: 32px 0 0;
    padding: 14px 4px;
    border-top: 1px solid var(--line);
    border-bottom: 1px solid var(--line);
    font-size: 0.9375rem;
  }
  .fine {
    max-width: 300px;
    margin: 20px auto 24px;
    font-size: 0.875rem;
    line-height: 1.55;
    color: var(--ink2);
  }
  .offline {
    color: var(--accent);
  }
</style>
