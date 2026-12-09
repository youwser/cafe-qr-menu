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
  import Banner from '#lib/customer/components/Banner.svelte';
  import Icon from '#lib/customer/components/Icon.svelte';

  const REF = /^mock_[0-9a-f]{32}$/;
  const RETURN_PATH = /^\/order\/([0-9a-f]{48})$/; // never redirect anywhere else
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
  const returnToken = $derived(RETURN_PATH.exec(page.url.searchParams.get('return') ?? '')?.[1]);
  const method = $derived(returnToken ? (recentOrders.get(returnToken)?.method ?? null) : null);

  let info = $state<MockPaymentInfo | null>(null);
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
    const token = RETURN_PATH.exec(path)?.[1];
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
  <div class="gw__head">
    <h1>
      <Icon name="lock" size={18} />{t('mock.secure')} <span class="mocktag">{t('mock.tag')}</span>
    </h1>
  </div>

  {#if bad}
    <p class="placeholder">{t('mock.badLink')}</p>
  {:else if !info}
    <p class="center" aria-busy="true">{t('app.loading')}</p>
  {:else}
    <div class="amt">
      <span class="label">{t('mock.payTo', { name: info.businessName })}</span>
      <strong data-testid="mock-amount">{formatSen(info.amountSen)}</strong>
      {#if method}<span class="via">{t(`method.${method}`)}{bank ? ` · ${bank}` : ''}</span>{/if}
    </div>

    {#if info.status !== 'awaiting_payment'}
      <Banner icon={info.status === 'expired' ? 'alert' : 'check'} tone="info">
        {info.status === 'expired' ? t('mock.expired') : t('mock.alreadyPaid')}
      </Banner>
      <button
        type="button"
        class="btn btn--block act"
        bind:this={focusEl}
        onclick={() => backToOrder(info!.returnPath)}>{t('mock.viewOrder')}</button
      >
    {:else if step === 'opening' || step === 'redirecting' || step === 'processing'}
      <div class="spin" aria-hidden="true"></div>
      <p class="center" role="status" data-testid="mock-progress">
        {step === 'opening'
          ? t('mock.opening')
          : step === 'redirecting'
            ? t('mock.redirecting', { bank })
            : t('mock.processing')}
      </p>
    {:else if step === 'bank'}
      <fieldset class="fs">
        <legend class="label">{t('mock.chooseBank')}</legend>
        <div class="banks">
          {#each BANKS as b (b)}
            <label class="bank">
              <input type="radio" name="bank" value={b} bind:group={bank} />
              <span class="bank__box"
                ><Icon name="bank" size={22} /><span class="grow">{b}</span><span
                  class="radio"
                  aria-hidden="true"
                ></span></span
              >
            </label>
          {/each}
        </div>
      </fieldset>
      <p class="note">{t('mock.note')}</p>
    {:else if step === 'app'}
      <div class="app" data-testid="mock-app">
        <Icon name={method === 'fpx' ? 'bank' : 'phone'} size={28} />
        <div>
          <b>{method === 'fpx' ? bank : t('mock.tngApp')}</b>
          <span>{method === 'fpx' ? t('mock.bankLogin', { bank }) : t('mock.confirmInApp')}</span>
        </div>
      </div>
      <p class="note">{t('mock.note')}</p>
    {:else if step === 'fail'}
      <Banner alert testid="mock-failed">{t('mock.failMsg')}</Banner>
    {/if}
  {/if}
</main>

{#if info && info.status === 'awaiting_payment'}
  <div class="bottombar foot">
    {#if step === 'bank'}
      <button
        type="button"
        class="btn btn--primary btn--lg btn--block"
        disabled={!bank}
        onclick={toBank}
        data-testid="mock-to-bank"
        >{bank ? t('mock.toBank', { bank }) : t('mock.toBankNone')}</button
      >
    {:else if step === 'app'}
      <button
        type="button"
        class="btn btn--primary btn--lg btn--block"
        bind:this={focusEl}
        onclick={() => submit('paid')}
        data-testid="mock-pay">{t('mock.pay')}</button
      >
      <button type="button" class="linkbtn" onclick={() => submit('failed')} data-testid="mock-fail"
        >{t('mock.fail')}</button
      >
    {:else if step === 'fail'}
      <div class="row">
        <a class="btn btn--lg" href={resolve('/(customer)/cart')} data-testid="mock-cancel"
          >{t('mock.cancel')}</a
        >
        <button
          type="button"
          class="btn btn--primary btn--lg"
          bind:this={focusEl}
          onclick={() => !blocked() && startFlow()}
          data-testid="mock-retry">{t('mock.tryAgain')}</button
        >
      </div>
    {/if}
  </div>
{/if}

<style>
  .gw {
    padding-left: 20px;
    padding-right: 20px;
  }
  .gw__head {
    margin: 0 -20px;
    padding: 16px 20px;
    border-bottom: 1px solid var(--line);
  }
  h1 {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 18px;
    font-weight: 500;
  }
  .mocktag {
    padding: 1px 6px;
    border: 1px solid var(--line);
    border-radius: 2px;
    font-size: 13px;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--ink2);
  }
  .amt {
    display: grid;
    gap: 2px;
    padding: 24px 0 20px;
    text-align: center;
  }
  .amt strong {
    font-size: 32px;
    font-weight: 400;
    letter-spacing: 0.02em;
  }
  .via {
    color: var(--ink2);
  }
  .center {
    text-align: center;
    padding-bottom: 24px;
  }
  .spin {
    width: 48px;
    height: 48px;
    margin: 24px auto 16px;
    border-radius: 50%;
    border: 2px solid var(--beige);
    border-top-color: var(--ink);
    animation: rot 1s linear infinite;
  }
  @keyframes rot {
    to {
      transform: rotate(360deg);
    }
  }
  .app {
    display: flex;
    gap: 14px;
    align-items: center;
    padding: 16px;
    border: 1px solid var(--ink);
    border-radius: var(--r);
    background: var(--surface);
  }
  .app b {
    display: block;
    font-weight: 600;
  }
  .fs {
    border: 0;
  }
  legend {
    padding-bottom: 10px;
  }
  .banks {
    display: grid;
    gap: 8px;
  }
  .bank {
    position: relative;
    display: block;
  }
  .bank input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  .bank__box {
    display: flex;
    gap: 14px;
    align-items: center;
    min-height: 52px;
    padding: 8px 14px;
    border: 1px solid var(--line);
    border-radius: var(--r);
    background: var(--surface);
  }
  .grow {
    flex: 1;
    font-weight: 500;
  }
  .radio {
    width: 20px;
    height: 20px;
    border-radius: 50%;
    border: 1px solid var(--muted-icon);
    display: grid;
    place-items: center;
  }
  .bank input:checked + .bank__box {
    border-color: var(--ink);
    box-shadow: inset 0 0 0 1px var(--ink);
  }
  .bank input:checked + .bank__box .radio::after {
    content: '';
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--ink);
  }
  .bank input:focus-visible + .bank__box {
    outline: 2px solid var(--ink);
    outline-offset: 2px;
  }
  .note {
    margin-top: 12px;
  }
  .act {
    margin-top: 16px;
  }
  .foot {
    display: grid;
    gap: 4px;
    justify-items: center;
  }
  .row {
    display: grid;
    grid-template-columns: 1fr 1.4fr;
    gap: 12px;
    width: 100%;
  }
</style>
