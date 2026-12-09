<script lang="ts">
  // Cart + checkout — PLACEHOLDER.
  // Feature agents: lines from $lib/cart, prices via $shared/pricing.ts (display only),
  // pickup name (<=30) + barista note (<=80), TNG/FPX choice, then createOrder() and
  // window.location.assign(redirectUrl). NO phone number field (no personal data).
  import { resolve } from '$app/paths';
  import { t } from '#lib/i18n/index.svelte.ts';
</script>

<svelte:head><title>{t('cart.title')}</title></svelte:head>

<main class="cust">
  <div class="topbar">
    <a class="btn" href={resolve('/')}>{t('app.back')}</a>
    <h1>{t('cart.title')}</h1>
  </div>
  <p class="placeholder">{t('cart.placeholder')}</p>
</main>
