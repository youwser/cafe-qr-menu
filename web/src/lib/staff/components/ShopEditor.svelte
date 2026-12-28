<script lang="ts">
  // Shop name, where the truck is, how to reach it. Only changed fields are sent.
  import { untrack } from 'svelte';
  import { t } from '#lib/i18n/index.svelte.ts';
  import { staff } from '../store.svelte.ts';
  import type { ShopPatch } from '../types.ts';
  import FormDialog from './FormDialog.svelte';

  let { onclose }: { onclose: () => void } = $props();

  const menu = untrack(() => staff.menu!);
  const before = {
    business_name: menu.businessName,
    location: menu.shop.location ?? '',
    location_url: menu.shop.location_url ?? '',
    contact_phone: menu.shop.contact_phone ?? '',
    opening_hours: menu.shop.opening_hours ?? ''
  };
  let form = $state({ ...before });
  let busy = $state(false);
  let error = $state('');

  async function submit() {
    error = '';
    if (!form.business_name.trim()) return void (error = t('staff.menu.nameBad'));
    const patch: ShopPatch = {};
    for (const key of Object.keys(before) as (keyof typeof before)[]) {
      const value = form[key].trim();
      if (value === before[key]) continue;
      if (key === 'business_name') patch.business_name = value;
      else patch[key] = value || null;
    }
    busy = true;
    const ok = await staff.save((api) => api.saveShopSettings(patch));
    busy = false;
    if (ok) onclose();
  }
</script>

<FormDialog title={t('staff.menu.shop')} {busy} {error} onsave={submit} {onclose}>
  <label class="field"
    >{t('staff.shop.name')}<input
      class="s-input"
      maxlength="60"
      bind:value={form.business_name}
    /></label
  >
  <label class="field"
    >{t('staff.shop.location')}<input
      class="s-input"
      maxlength="200"
      bind:value={form.location}
    /></label
  >
  <label class="field"
    >{t('staff.shop.mapLink')}<input
      class="s-input"
      type="url"
      maxlength="500"
      bind:value={form.location_url}
    /></label
  >
  <label class="field"
    >{t('staff.shop.phone')}<input
      class="s-input"
      type="tel"
      maxlength="23"
      bind:value={form.contact_phone}
    /></label
  >
  <label class="field"
    >{t('staff.shop.hoursText')}<textarea
      class="s-input"
      rows="3"
      maxlength="240"
      bind:value={form.opening_hours}
    ></textarea></label
  >
</FormDialog>
