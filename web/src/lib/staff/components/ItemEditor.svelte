<script lang="ts">
  // Add or change one menu item. The price is typed in RM and parsed as a string.
  import { untrack } from 'svelte';
  import { formatSen } from '#lib/shared.ts';
  import { t, tOr } from '#lib/i18n/index.svelte.ts';
  import { parsePriceInput, priceInputValue, unusualPrice } from '../menu-edit.ts';
  import { staff } from '../store.svelte.ts';
  import type { MenuItemDraft, StaffMenuItem } from '../types.ts';
  import { shrinkPhoto, toDataUrl } from '../photo.ts';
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
  // the photo is sent only when she taps Save
  let photo = $state<Blob | null>(null);
  let preview = $state(start?.image_url ?? '');
  let reading = $state(false);
  async function pickPhoto(e: Event & { currentTarget: HTMLInputElement }) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = ''; // the same file can be chosen again
    if (!file) return;
    error = '';
    reading = true;
    try {
      const small = await shrinkPhoto(file);
      preview = await toDataUrl(small);
      photo = small;
    } catch {
      error = t('staff.menu.photoBad');
    }
    reading = false;
  }
  function dropPreview() {
    photo = null;
    preview = '';
  }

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
    const old = start?.image_url ?? null;
    const ok = await staff.save(async (api) => {
      if (photo) draft.image_url = await api.uploadMenuPhoto(photo);
      else if (!preview && old) draft.image_url = null;
      await api.saveMenuItem(draft);
      if (old && draft.image_url !== undefined) void api.removeMenuPhoto(old).catch(() => {});
    });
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
  <div class="field">
    <b>{t('staff.menu.photo')}</b>
    <div class="photo">
      {#if preview}<img class="photo__pic" src={preview} alt="" data-testid="photo-preview" />{/if}
      <label class="s-btn s-btn--ghost photo__btn"
        ><input
          class="sr-only"
          type="file"
          accept="image/*"
          disabled={reading || busy}
          onchange={pickPhoto}
          data-testid="photo-input"
        />{preview ? t('staff.menu.photoChange') : t('staff.menu.photoAdd')}</label
      >
      {#if preview}<button type="button" class="s-link" onclick={dropPreview}
          >{t('staff.menu.photoRemove')}</button
        >{/if}
    </div>
    <small class="photo__help">{t('staff.menu.photoHelp')}</small>
  </div>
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

<style>
  .photo {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 14px;
    margin-top: 6px;
  }
  .photo__pic {
    width: 88px;
    height: 88px;
    object-fit: cover;
    border-radius: 16px;
  }
  .photo__btn:focus-within {
    outline: 2px solid var(--ink);
    outline-offset: 2px;
  }
  .photo__help {
    display: block;
    margin-top: 6px;
    color: var(--ink2);
  }
</style>
