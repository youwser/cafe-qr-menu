<script lang="ts">
  // Add or change one menu item. The price is typed in RM and parsed as a string.
  import { untrack } from 'svelte';
  import { formatSen } from '#lib/shared.ts';
  import { t, tOr } from '#lib/i18n/index.svelte.ts';
  import { parsePriceInput, priceInputValue, unusualPrice } from '../menu-edit.ts';
  import { staff } from '../store.svelte.ts';
  import type { MenuItemDraft, StaffMenuItem } from '../types.ts';
  import ConfirmDialog from './ConfirmDialog.svelte';
  import FormDialog from './FormDialog.svelte';

  let { item, onclose }: { item: StaffMenuItem | null; onclose: () => void } = $props();

  // the form keeps what she typed: a live menu refresh must not overwrite it
  const start = untrack(() => item);
  let name = $state(start?.name ?? '');
  let description = $state(start?.description ?? '');
  let price = $state(start ? priceInputValue(start.price_sen) : '');
  let allergens = $state(start?.allergens ?? '');
  let category = $state(start?.category_id ?? untrack(() => staff.menu?.categories[0]?.id ?? ''));
  let flags = $state({
    active: start?.active ?? true,
    has_temp: start?.has_temp ?? false,
    iced_only: start?.iced_only ?? false,
    has_size: start?.has_size ?? false,
    has_sugar: start?.has_sugar ?? false,
    has_extras: start?.has_extras ?? false
  });
  let busy = $state(false);
  let error = $state('');
  let confirming = $state<number | null>(null);

  const renamed = $derived(
    !!start && (name.trim() !== start.name || description.trim() !== start.description)
  );
  const CHOICES = [
    ['has_temp', 'staff.menu.hasTemp'],
    ['iced_only', 'staff.menu.icedOnly'],
    ['has_size', 'staff.menu.hasSize'],
    ['has_sugar', 'staff.menu.hasSugar'],
    ['has_extras', 'staff.menu.hasExtras']
  ] as const;

  function submit() {
    error = '';
    if (!name.trim()) return void (error = t('staff.menu.nameBad'));
    const same = name.trim().toLowerCase();
    if (
      flags.active &&
      staff.menu?.items.some(
        (i) => i.active && i.id !== start?.id && i.name.trim().toLowerCase() === same
      )
    )
      return void (error = t('staff.menu.nameTaken'));
    const sen = parsePriceInput(price);
    if (sen === null || sen <= 0) return void (error = t('staff.menu.priceBad'));
    if (unusualPrice(start?.price_sen ?? null, sen)) confirming = sen;
    else void save(sen);
  }

  async function save(sen: number) {
    if (busy) return;
    busy = true;
    const draft: MenuItemDraft = {
      ...(start ? { id: start.id, sort: start.sort, icon: start.icon } : {}),
      category_id: category,
      name: name.trim(),
      description: description.trim(),
      price_sen: sen,
      allergens: allergens.trim() || null,
      ...flags,
      // one of the two: a choice of hot or iced, or always iced
      has_temp: flags.has_temp && !flags.iced_only
    };
    const ok = await staff.save((api) => api.saveMenuItem(draft));
    busy = false;
    if (ok) onclose();
  }
</script>

<FormDialog
  title={start ? t('staff.menu.edit', { name: start.name }) : t('staff.menu.newItem')}
  {busy}
  {error}
  onsave={submit}
  {onclose}
>
  <label class="field"
    >{t('staff.menu.name')}<input class="s-input" maxlength="60" bind:value={name} /></label
  >
  <label class="field"
    >{t('staff.menu.price')}<input
      class="s-input"
      inputmode="decimal"
      autocomplete="off"
      bind:value={price}
    /></label
  >
  <label class="field"
    >{t('staff.menu.category')}<select class="s-input" bind:value={category}>
      {#each staff.menu?.categories ?? [] as c (c.id)}
        <option value={c.id}>{tOr(`cat.${c.id}`, c.name)}</option>
      {/each}
    </select></label
  >
  <label class="field"
    >{t('staff.menu.description')}<input
      class="s-input"
      maxlength="160"
      bind:value={description}
    /></label
  >
  <label class="field"
    >{t('staff.menu.allergens')}<input
      class="s-input"
      maxlength="120"
      bind:value={allergens}
    /></label
  >
  {#if renamed}<p class="warnnote" data-testid="translation-warning">
      {t('staff.menu.translation')}
    </p>{/if}
  <p><b>{t('staff.menu.options')}</b></p>
  <div class="ticks">
    {#each CHOICES as [key, label] (key)}
      <label class="tick"><input type="checkbox" bind:checked={flags[key]} />{t(label)}</label>
    {/each}
  </div>
  <label class="tick"
    ><input type="checkbox" bind:checked={flags.active} />{t('staff.menu.active')}</label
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
      {start
        ? t('staff.menu.unusualBody', {
            name: name.trim(),
            before: formatSen(start.price_sen),
            after: formatSen(confirming)
          })
        : t('staff.menu.unusualNew', { name: name.trim(), after: formatSen(confirming) })}
    </p>
  {/if}
</ConfirmDialog>
