<script lang="ts">
  // "Pay with": a compact two-way switch that sits in the pay bar, directly above the Pay
  // button, so "Pay RM x with Touch 'n Go" always has its choice in view (Q4). Native
  // radios (arrow keys, screen readers); the visible pill shows the choice.
  import { t } from '#lib/i18n/index.svelte.ts';
  import type { OnlinePaymentMethod } from '#lib/shared.ts';

  let { value = $bindable() }: { value: OnlinePaymentMethod } = $props();

  const METHODS: OnlinePaymentMethod[] = ['tng', 'duitnow'];
</script>

<fieldset class="fs" data-testid="pay-method">
  <legend class="sr-only">{t('cart.payment')}</legend>
  <div class="seg">
    {#each METHODS as m (m)}
      <label class="opt">
        <input type="radio" name="method" value={m} bind:group={value} data-testid={`pay-${m}`} />
        <span>{t(`cart.${m}`)}</span>
      </label>
    {/each}
  </div>
</fieldset>

<style>
  .fs {
    border: 0;
    min-width: 0;
  }
  .seg {
    display: flex;
    padding: 4px;
    border-radius: var(--pill);
    background: var(--oat);
  }
  .opt {
    position: relative;
    flex: 1;
    min-width: 0;
  }
  .opt input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  .opt span {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
    padding: 2px 8px;
    border-radius: var(--pill);
    font-size: 0.875rem;
    line-height: 1.25;
    text-align: center;
    color: var(--ink2);
    transition:
      background-color 0.15s,
      box-shadow 0.15s;
  }
  .opt input:checked + span {
    background: var(--surface);
    box-shadow: 0 2px 8px rgba(58, 46, 38, 0.12);
    font-weight: 600;
    color: var(--ink);
  }
  .opt input:focus-visible + span {
    outline: 2px solid var(--ink);
    outline-offset: 1px;
  }
  @media (prefers-reduced-motion: reduce) {
    .opt span {
      transition: none;
    }
  }
</style>
