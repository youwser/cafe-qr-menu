<script lang="ts">
  // DEV/DEMO ONLY mock gateway. In production the mock-gateway Edge Function returns 404
  // (ALLOW_MOCK_PAYMENTS is never set and APP_ENV=production refuses it), so this page
  // is inert there. It mimics what a phone user sees with a real gateway:
  //   TNG: "Opening Touch 'n Go eWallet…" → confirm in the app → back to the order
  //   FPX: choose bank → "Redirecting to <bank>…" → approve → back to the order
  // with buttons to simulate success or failure.
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { loadCustomerApi } from '#lib/customer/api.ts';
  import { recentOrders } from '#lib/customer/recent.svelte.ts';
  import { blocked, settle } from '#lib/customer/tapguard.ts';
  import type { MockPaymentInfo } from '#lib/customer/types.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import { formatSen } from '#lib/shared.ts';
  import Icon from '#lib/customer/components/Icon.svelte';
  import Steps from '#lib/customer/components/Steps.svelte';

  const REF = /^mock_[0-9a-f]{32}$/;
  // never redirect anywhere else: /r/<return ref> (RT-04) or, from older links, /order/<token>
  const RETURN_REF_PATH = /^\/r\/([0-9a-f]{32})$/;
  const RETURN_TOKEN_PATH = /^\/order\/([0-9a-f]{48})$/;
  const BANKS = [
    'Maybank2u',
    'CIMB Clicks',
    'Public Bank',
    'RHB Now',
    'Hong Leong Connect',
    'AmOnline',
    'Bank Islam',
    'BSN'
  ];

  type Step = 'loading' | 'opening' | 'app' | 'bank' | 'redirecting' | 'processing' | 'fail';

  const ref = $derived(page.params.ref ?? '');
  const returnRec = $derived.by(() => {
    const p = page.url.searchParams.get('return') ?? '';
    const rr = RETURN_REF_PATH.exec(p)?.[1];
    if (rr) return recentOrders.byReturnRef(rr);
    const tk = RETURN_TOKEN_PATH.exec(p)?.[1];
    return tk ? recentOrders.get(tk) : undefined;
  });
  const method = $derived(returnRec?.method ?? null);

  let info = $state<MockPaymentInfo | null>(null);
  // "Kopi Kinari (placeholder)" -> "Kopi Kinari" for the wordmark
  const brand = $derived(
    info ? /^(.*?)\s*\(.*\)\s*$/.exec(info.businessName)?.[1] || info.businessName : ''
  );
  let bad = $state(false);
  let step = $state<Step>('loading');
  let bank = $state('');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let focusEl = $state<HTMLElement>();

  function startFlow() {
    clearTimeout(timer);
    settle(); // buttons change under the finger
    if (method === 'fpx') {
      step = 'bank';
    } else {
      step = 'opening';
      timer = setTimeout(() => (step = 'app'), 1200);
    }
  }

  $effect(() => {
    const r = ref;
    if (!REF.test(r)) {
      bad = true;
      return;
    }
    let alive = true;
    loadCustomerApi()
      .then((api) => (api.configured ? api.getMockPayment(r) : Promise.reject(new Error())))
      .then((i) => {
        if (!alive) return;
        info = i;
        if (i.status === 'awaiting_payment') startFlow();
      })
      .catch(() => alive && (bad = true));
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  });

  // move focus to the main action of each step (screen readers, keyboards)
  $effect(() => {
    void step;
    queueMicrotask(() => focusEl?.focus());
  });

  function backToOrder(path: string) {
    const ref = RETURN_REF_PATH.exec(path)?.[1];
    if (ref) return goto(resolve('/(customer)/r/[ref]', { ref }), { replaceState: true });
    const token = RETURN_TOKEN_PATH.exec(path)?.[1];
    if (token) return goto(resolve('/(customer)/order/[token]', { token }), { replaceState: true });
    return goto(resolve('/(customer)'));
  }

  async function submit(result: 'paid' | 'failed') {
    if (blocked() || step !== 'app') return;
    settle();
    step = 'processing';
    try {
      const api = await loadCustomerApi();
      const r = await api.submitMockPayment(ref, result);
      if (result === 'paid' && r.delivered) await backToOrder(r.returnPath);
      else step = 'fail';
    } catch {
      step = 'fail';
    }
  }

  function toBank() {
    if (blocked()) return;
    settle();
    step = 'redirecting';
    timer = setTimeout(() => (step = 'app'), 1000);
  }
</script>

<svelte:head><title>{t('mock.title')}</title></svelte:head>

<main class="cust gw" data-testid="mock-gateway" data-step={step}>
  {#if step === 'bank' && info}
    <div class="crow crow--back">
      <a class="cbtn" href={resolve('/(customer)/cart')} aria-label={t('mock.backToOrder')}
        ><Icon name="back" size={18} stroke={1.8} /></a
      >
      <span class="crow__aside"
        >{t('mock.fpxTitle')} <span class="mocktag">{t('mock.tag')}</span></span
      >
    </div>
  {:else}
    <div class="crow">
      <span class="wordmark">{brand}</span>
      <span class="crow__aside"
        ><Icon name="lock" size={13} stroke={2} />{t('mock.secure')}
        <span class="mocktag">{t('mock.tag')}</span></span
      >
    </div>
  {/if}
  {#if !bad}<Steps current={2} />{/if}

  {#if bad}
    <p class="placeholder">{t('mock.badLink')}</p>
  {:else if !info}
    <p class="center" aria-busy="true">{t('app.loading')}</p>
  {:else if info.status !== 'awaiting_payment'}
    <div class="mid">
      <span class="disc ic"
        ><Icon name={info.status === 'expired' ? 'clock' : 'check'} size={48} stroke={1.4} /></span
      >
      <h1 class="head h">
        {info.status === 'expired' ? t('mock.expired') : t('mock.alreadyPaid')}
      </h1>
    </div>
    <div class="foot">
      <button
        type="button"
        class="pbtn pbtn--go pbtn--lg pbtn--block"
        bind:this={focusEl}
        onclick={() => backToOrder(info!.returnPath)}>{t('mock.viewOrder')}</button
      >
    </div>
  {:else if step === 'bank'}
    <h1 class="head bank__h" id="bank-h">{t('mock.chooseBank')}</h1>
    <p class="bank__p">{t('mock.bankIntro', { price: formatSen(info.amountSen) })}</p>
    <fieldset class="banks" aria-labelledby="bank-h">
      {#each BANKS as b (b)}
        <label class="bank" class:is-on={bank === b}>
          <span>{b}</span>
          <input type="radio" name="bank" value={b} bind:group={bank} />
        </label>
      {/each}
    </fieldset>
    <p class="fine">{t('mock.note')}</p>
    <div class="foot foot--sticky">
      <button
        type="button"
        class="pbtn pbtn--go pbtn--lg pbtn--block"
        disabled={!bank}
        onclick={toBank}
        data-testid="mock-to-bank"
        ><Icon name="lock" size={16} stroke={2} />{bank
          ? t('mock.toBank', { bank })
          : t('mock.toBankNone')}</button
      >
    </div>
  {:else if step === 'fail'}
    <div class="mid">
      <span class="disc ic ic--bad settle"
        ><svg
          width="44"
          height="44"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          aria-hidden="true"><path d="M12 7v6" /><path d="M12 16.6v.2" /></svg
        ></span
      >
      <div role="alert" data-testid="mock-failed">
        <h1 class="head h up">{t('mock.failTitle')}</h1>
        <p class="strong up">{t('mock.notCharged')}</p>
      </div>
      <p class="sub up">{t('mock.failSub')}</p>
      <div class="sumrow">
        <span>{method ? t(`method.${method}`) : t('mock.payTo', { name: info.businessName })}</span
        ><b>{formatSen(info.amountSen)}</b>
      </div>
    </div>
    <div class="foot">
      <button
        type="button"
        class="pbtn pbtn--go pbtn--lg pbtn--block"
        bind:this={focusEl}
        onclick={() => !blocked() && startFlow()}
        data-testid="mock-retry">{t('mock.tryAgain')}</button
      >
      <a
        class="pbtn pbtn--ghost pbtn--block"
        href={resolve('/(customer)/cart')}
        data-testid="mock-cancel">{t('mock.changeMethod')}</a
      >
    </div>
  {:else}
    <!-- opening the wallet / redirecting to the bank / in "the app" / confirming -->
    <div class="mid">
      <div class="spinner" aria-hidden="true">
        <span class="spinner__ring" class:is-still={step === 'app'}></span>
        <span class="disc spinner__disc">
          <svg
            width="64"
            height="64"
            viewBox="0 0 48 48"
            fill="none"
            stroke="currentColor"
            stroke-width="1.3"
            stroke-linecap="round"
            stroke-linejoin="round"
            >{#if method === 'fpx'}<path
                d="M8 20l16-10 16 10M10 20h28M12 20v14M20 20v14M28 20v14M36 20v14M8 38h32"
              />{:else}<rect x="15" y="7" width="18" height="34" rx="4" /><path d="M21 11h6" /><path
                class="nudge"
                d="M20 25h8M25 22l3 3-3 3"
              />{/if}</svg
          >
        </span>
      </div>
      <p class="eyebrow paying">{t('mock.paying')}</p>
      <p class="head amount" data-testid="mock-amount">{formatSen(info.amountSen)}</p>
      {#if step === 'app'}
        <div data-testid="mock-app">
          <h1 class="head h h--sm">{method === 'fpx' ? bank : t('mock.tngApp')}</h1>
          <p class="sub">
            {method === 'fpx' ? t('mock.bankLogin', { bank }) : t('mock.confirmInApp')}
          </p>
        </div>
      {:else}
        <h1 class="head h h--sm" role="status" data-testid="mock-progress">
          {step === 'opening'
            ? t('mock.opening')
            : step === 'redirecting'
              ? t('mock.redirecting', { bank })
              : t('mock.processing')}
        </h1>
        {#if step === 'opening'}<p class="sub">{t('mock.approveTng')}</p>{/if}
      {/if}
      {#if method !== 'fpx' && (step === 'opening' || step === 'app')}
        <p class="again">
          {t('mock.didntOpen')}<button type="button" class="tlink" onclick={startFlow}
            >{t('mock.tryAgain')}</button
          >
        </p>
      {/if}
    </div>
    <div class="foot">
      {#if step === 'app'}
        <p class="fine">{t('mock.note')}</p>
        <button
          type="button"
          class="pbtn pbtn--go pbtn--lg pbtn--block"
          bind:this={focusEl}
          onclick={() => submit('paid')}
          data-testid="mock-pay">{t('mock.pay')}</button
        >
        <button
          type="button"
          class="pbtn pbtn--ghost pbtn--block"
          onclick={() => submit('failed')}
          data-testid="mock-fail">{t('mock.fail')}</button
        >
      {:else}
        <div class="sumrow">
          <span>{t('mock.payTo', { name: info.businessName })}</span><span class="muted"
            >{method ? t(`method.${method}`) : ''}</span
          >
        </div>
        <a class="pbtn pbtn--text pbtn--block" href={resolve('/(customer)/cart')}
          >{t('mock.cancel')}</a
        >
      {/if}
    </div>
  {/if}
</main>

<style>
  .gw {
    display: flex;
    flex-direction: column;
    padding-bottom: calc(24px + var(--safe-b));
  }
  /* wraps at 200 % text: a nowrap row here made the page wider than the screen, the
     phone zoomed out and the footer landed over the Pay button (Q11) */
  .crow__aside {
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 4px 6px;
    min-width: 0;
  }
  .mocktag {
    white-space: nowrap;
    padding: 0 6px;
    border: 1px solid var(--control);
    border-radius: var(--pill);
    font-size: 0.8125rem;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .center {
    padding: 48px var(--gutter);
    text-align: center;
  }
  .mid {
    padding: 0 var(--gutter);
    text-align: center;
  }
  .spinner {
    position: relative;
    width: 156px;
    height: 156px;
    margin: 72px auto 0;
  }
  .spinner__ring {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    border: 3px solid var(--line);
    border-top-color: var(--ink);
    animation: k-spin 1.6s linear infinite;
  }
  .spinner__ring.is-still {
    border-top-color: var(--line);
    animation: none;
  }
  .spinner__disc {
    position: absolute;
    inset: 16px;
  }
  .nudge {
    animation: nudge 1.8s ease-in-out infinite;
  }
  @keyframes nudge {
    0%,
    100% {
      transform: translateX(0);
    }
    50% {
      transform: translateX(4px);
    }
  }
  .paying {
    margin-top: 40px;
  }
  .amount {
    margin-top: 6px;
    font-size: 2.75rem;
    line-height: 1.1;
  }
  .h {
    margin-top: 44px;
    font-size: 1.75rem;
    line-height: 1.3;
  }
  .h--sm {
    margin-top: 24px;
    font-size: 1.3125rem;
  }
  .sub {
    max-width: 290px;
    margin: 10px auto 0;
    font-size: 0.9375rem;
    line-height: 1.6;
    color: var(--ink2);
  }
  .strong {
    margin-top: 14px;
    font-size: 1.0625rem;
    font-weight: 600;
  }
  [role='alert'] + .sub {
    margin-top: 8px;
  }
  .again {
    display: flex;
    justify-content: center;
    align-items: center;
    gap: 4px;
    margin-top: 28px;
    font-size: 0.875rem;
    color: var(--ink2);
  }
  .again .tlink {
    padding: 0 10px;
  }
  .ic {
    width: 112px;
    height: 112px;
    margin-top: 96px;
  }
  .ic--bad {
    background: var(--blush);
    color: var(--accent);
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
  .sumrow {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    min-height: 52px;
    margin-top: 40px;
    padding: 0 4px;
    border-top: 1px solid var(--line);
    border-bottom: 1px solid var(--line);
    font-size: 0.875rem;
    text-align: left;
  }
  .sumrow b {
    font-weight: 600;
  }
  .muted {
    color: var(--ink2);
  }
  .foot {
    margin-top: auto;
    padding: 32px var(--gutter) 0;
    display: grid;
    gap: 12px;
  }
  .foot .sumrow {
    margin: 0 0 8px;
  }
  .foot--sticky {
    position: sticky;
    bottom: 0;
    padding-top: 16px;
    padding-bottom: 8px;
    background: var(--bg);
    box-shadow: 0 -12px 24px rgba(244, 238, 227, 0.9);
  }
  .fine {
    font-size: 0.8125rem;
    color: var(--ink2);
    text-align: center;
  }
  .bank__h {
    margin: 18px var(--gutter) 0;
    font-size: 2rem;
    line-height: 1.25;
  }
  .bank__p {
    margin: 8px var(--gutter) 0;
    font-size: 0.9375rem;
    line-height: 1.55;
    color: var(--ink2);
  }
  .banks {
    margin: 20px var(--gutter) 0;
    border: 0;
    min-width: 0;
  }
  .bank {
    display: flex;
    align-items: center;
    min-height: 54px;
    font-size: 1rem;
    border-bottom: 1px solid var(--line);
    cursor: pointer;
  }
  .bank:last-of-type {
    border-bottom: 0;
  }
  .bank span {
    flex: 1;
  }
  .bank.is-on {
    font-weight: 600;
  }
  .bank input {
    width: 22px;
    height: 22px;
    margin: 0;
    accent-color: var(--ink);
  }
  .banks + .fine {
    margin: 12px var(--gutter) 0;
  }
</style>
