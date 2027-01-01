<script lang="ts">
  // Price and allergens of one extra (or the iced / large surcharge).
  import { untrack } from 'svelte';
  import { formatSen } from '#lib/shared.ts';
  import { t, tOr } from '#lib/i18n/index.svelte.ts';
  import { parsePriceInput, priceInputValue, unusualPrice } from '../menu-edit.ts';
  import { staff } from '../store.svelte.ts';
  import type { StaffOption } from '../types.ts';
  import ConfirmDialog from './ConfirmDialog.svelte';
  import FormDialog from './FormDialog.svelte';

  let { option, onclose }: { option: StaffOption; onclose: () => void } = $props();

  const start = untrack(() => option);
  const name = tOr(`opt.${start.code}`, start.code);
  let price = $state(priceInputValue(start.price_sen));
  let allergens = $state(start.allergens ?? '');
  let active = $state(start.active);
  let busy = $state(false);
  let error = $state('');
  let confirming = $state<number | null>(null);

  function submit() {
    error = '';
    const sen = parsePriceInput(price);
    if (sen === null) return void (error = t('staff.menu.priceBad'));
    if (unusualPrice(start.price_sen, sen)) confirming = sen;
    else void save(sen);
  }

  async function save(sen: number) {
    busy = true;
    const ok = await staff.save((api) =>
      api.saveOptionPrice(start.code, sen, allergens.trim() || null, active)
    );
    busy = false;
    if (ok) onclose();
  }
</script>

<FormDialog title={t('staff.menu.edit', { name })} {busy} {error} onsave={submit} {onclose}>
  <label class="field"
    >{t('staff.menu.price')}<input
      class="s-input"
      inputmode="decimal"
      autocomplete="off"
      bind:value={price}
    /></label
  >
  <label class="field"
    >{t('staff.menu.allergens')}<input
      class="s-input"
      maxlength="120"
      bind:value={allergens}
    /></label
  >
  <label class="tick"
    ><input type="checkbox" bind:checked={active} />{t('staff.menu.offered')}</label
  >
</FormDialog>

<ConfirmDialog
  open={confirming !== null}
  primaryConfirm
  title={t('staff.menu.unusualTitle')}
  confirmLabel={t('staff.menu.unusualYes')}
  cancelLabel={t('staff.menu.unusualNo')}
  onconfirm={(e) => {
    if (confirming === null || !staff.acceptTap(e)) return;
    const sen = confirming;
    confirming = null;
    void save(sen);
  }}
  oncancel={(e) => {
    staff.acceptTap(e);
    confirming = null;
  }}
>
  {#if confirming !== null}
    <p data-testid="unusual-price">
      {t('staff.menu.unusualBody', {
        name,
        before: formatSen(start.price_sen),
        after: formatSen(confirming)
      })}
    </p>
  {/if}
</ConfirmDialog>
