<script lang="ts">
  // DEV ONLY mock gateway page. The mock-gateway Edge Function returns 404 unless
  // ALLOW_MOCK_PAYMENTS=true, so this page is inert in production.
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { getMockPayment, submitMockPayment, type MockPaymentInfo } from '#lib/api/public.ts';
  import { isConfigured } from '#lib/config.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import { formatSen } from '#lib/shared.ts';

  const RETURN_PATH = /^\/order\/([0-9a-f]{48})$/; // never redirect anywhere else
  const ref = $derived(page.params.ref ?? '');
  let info = $state<MockPaymentInfo | null>(null);
  let bad = $state(false);
  let busy = $state(false);

  $effect(() => {
    if (!isConfigured || !/^mock_[0-9a-f]{32}$/.test(ref)) {
      bad = true;
      return;
    }
    getMockPayment(ref).then(
      (i) => (info = i),
      () => (bad = true)
    );
  });

  async function submit(result: 'paid' | 'failed') {
    busy = true;
    try {
      const r = await submitMockPayment(ref, result);
      const token = RETURN_PATH.exec(r.returnPath)?.[1];
      if (token) await goto(resolve('/order/[token]', { token }), { replaceState: true });
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head><title>{t('mock.title')}</title></svelte:head>

<main class="cust">
  <div class="topbar"><h1>{t('mock.title')}</h1></div>
  {#if bad}
    <p class="placeholder">{t('mock.badLink')}</p>
  {:else if !info}
    <p class="placeholder">{t('app.loading')}</p>
  {:else}
    <section class="gw">
      <p class="label">{info.businessName}</p>
      <p class="amt">{formatSen(info.amountSen)}</p>
      <p class="note">{t('mock.note')}</p>
      <button class="btn btn--primary btn--block" disabled={busy} onclick={() => submit('paid')}
        >{t('mock.pay')}</button
      >
      <button class="btn btn--block" disabled={busy} onclick={() => submit('failed')}
        >{t('mock.fail')}</button
      >
    </section>
  {/if}
</main>

<style>
  .gw {
    padding: 24px 20px;
    display: grid;
    gap: 12px;
    text-align: center;
  }
  .amt {
    font-size: 32px;
  }
</style>
