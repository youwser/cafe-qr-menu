<script lang="ts">
  import { t } from '#lib/i18n/index.svelte.ts';
  import type { OnlinePaymentMethod } from '#lib/shared.ts';
  import Icon, { type IconName } from './Icon.svelte';

  let { value = $bindable() }: { value: OnlinePaymentMethod } = $props();

  const METHODS: { id: OnlinePaymentMethod; icon: IconName }[] = [
    { id: 'tng', icon: 'phone' },
    { id: 'fpx', icon: 'bank' }
  ];
</script>

<fieldset class="fs">
  <legend class="label">{t('cart.payment')}</legend>
  <div class="paylist">
    {#each METHODS as m (m.id)}
      <label class="pay">
        <input
          type="radio"
          name="method"
          value={m.id}
          bind:group={value}
          data-testid={`pay-${m.id}`}
        />
        <span class="pay__box">
          <span class="pay__ic"><Icon name={m.icon} size={26} /></span>
          <span class="pay__t">
            <b>{t(`cart.${m.id}`)}</b>
            <small>{t(`cart.${m.id}Sub`)}</small>
          </span>
          <span class="radio" aria-hidden="true"></span>
        </span>
      </label>
    {/each}
  </div>
</fieldset>

<style>
  .fs {
    border: 0;
  }
  legend {
    padding-bottom: 12px;
  }
  .paylist {
    display: grid;
    gap: 8px;
  }
  .pay {
    position: relative;
    display: block;
  }
  .pay input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  .pay__box {
    display: flex;
    gap: 14px;
    align-items: center;
    min-height: 68px;
    padding: 12px 16px;
    border: 1px solid var(--line);
    border-radius: var(--r);
    background: var(--surface);
  }
  .pay__ic {
    width: 36px;
    height: 36px;
    display: grid;
    place-items: center;
  }
  .pay__t {
    flex: 1;
    line-height: 1.35;
  }
  .pay__t b {
    display: block;
    font-weight: 500;
  }
  .pay__t small {
    font-size: 14px;
    color: var(--ink2);
  }
  .radio {
    flex: none;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    border: 1px solid var(--muted-icon);
    display: grid;
    place-items: center;
  }
  .pay input:checked + .pay__box {
    border-color: var(--ink);
    box-shadow: inset 0 0 0 1px var(--ink);
  }
  .pay input:checked + .pay__box .radio {
    border-color: var(--ink);
  }
  .pay input:checked + .pay__box .radio::after {
    content: '';
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--ink);
  }
  .pay input:focus-visible + .pay__box {
    outline: 2px solid var(--ink);
    outline-offset: 2px;
  }
</style>
