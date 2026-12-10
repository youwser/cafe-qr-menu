<script lang="ts">
  // "Pay with": one soft card, a hairline between the two methods, native radios.
  import { t } from '#lib/i18n/index.svelte.ts';
  import type { OnlinePaymentMethod } from '#lib/shared.ts';

  let { value = $bindable() }: { value: OnlinePaymentMethod } = $props();

  const METHODS: OnlinePaymentMethod[] = ['tng', 'fpx'];
</script>

<fieldset class="fs">
  <legend class="eyebrow">{t('cart.payment')}</legend>
  <div class="card">
    {#each METHODS as m (m)}
      <label class="pay">
        <span class="pay__t">
          <b>{t(`cart.${m}`)}</b>
          <small>{t(`cart.${m}Sub`)}</small>
        </span>
        <input type="radio" name="method" value={m} bind:group={value} data-testid={`pay-${m}`} />
      </label>
    {/each}
  </div>
</fieldset>

<style>
  .fs {
    border: 0;
    min-width: 0;
  }
  legend {
    padding-bottom: 10px;
  }
  .card {
    border-radius: var(--radius);
    background: var(--surface);
    box-shadow: var(--shadow-soft);
  }
  .pay {
    display: flex;
    align-items: center;
    gap: 14px;
    min-height: 64px;
    padding: 8px 18px;
    cursor: pointer;
  }
  .pay + .pay {
    border-top: 1px solid var(--line-soft);
  }
  .pay__t {
    flex: 1;
    line-height: 1.4;
  }
  b {
    display: block;
    font-size: 15px;
    font-weight: 500;
  }
  small {
    display: block;
    font-size: 13px;
    color: var(--ink2);
  }
  input {
    flex: none;
    width: 22px;
    height: 22px;
    margin: 0;
    accent-color: var(--ink);
  }
</style>
