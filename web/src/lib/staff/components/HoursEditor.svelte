<script lang="ts">
  // Online ordering hours per weekday (the server refuses orders outside them).
  import { untrack } from 'svelte';
  import { t } from '#lib/i18n/index.svelte.ts';
  import { hoursProblem, WEEKDAYS } from '../hours.ts';
  import { staff } from '../store.svelte.ts';
  import type { OnlineHours } from '../types.ts';
  import FormDialog from './FormDialog.svelte';

  let { onclose }: { onclose: () => void } = $props();

  const start = untrack(() => staff.menu?.shop.online_hours ?? null);
  let always = $state(start === null);
  let days = $state(
    WEEKDAYS.map((key) => ({
      key,
      open: start ? !!start[key] : true,
      from: start?.[key]?.open ?? '08:00',
      to: start?.[key]?.close ?? '14:00'
    }))
  );
  let busy = $state(false);
  let error = $state('');

  async function submit() {
    error = '';
    const hours: OnlineHours | null = always
      ? null
      : Object.fromEntries(days.map((d) => [d.key, d.open ? { open: d.from, close: d.to } : null]));
    const bad = hours && hoursProblem(hours);
    if (bad)
      return void (error = t('staff.hours.bad', { day: t(`staff.day.${bad}` as 'staff.day.1') }));
    busy = true;
    const ok = await staff.save((api) => api.saveShopSettings({ online_hours: hours }));
    busy = false;
    if (ok) onclose();
  }
</script>

<FormDialog title={t('staff.menu.hours')} {busy} {error} onsave={submit} {onclose}>
  <label class="tick"
    ><input type="checkbox" bind:checked={always} />{t('staff.hours.always')}</label
  >
  {#if !always}
    {#each days as d (d.key)}
      {@const day = t(`staff.day.${d.key}` as 'staff.day.1')}
      <div class="dayrow" data-testid="hours-day-{d.key}">
        <label class="tick"
          ><input
            type="checkbox"
            bind:checked={d.open}
            aria-label="{day} {t('staff.hours.open')}"
          />{day}</label
        >
        {#if d.open}
          <input
            class="s-input"
            type="time"
            aria-label="{day} {t('staff.hours.from')}"
            bind:value={d.from}
          />
          <span>–</span>
          <input
            class="s-input"
            type="time"
            aria-label="{day} {t('staff.hours.to')}"
            bind:value={d.to}
          />
        {:else}
          <span>{t('staff.hours.closed')}</span>
        {/if}
      </div>
    {/each}
    {#if days.every((d) => !d.open)}<p class="warnnote" role="status">
        {t('menuMgr.neverOpen')}
      </p>{/if}
  {/if}
</FormDialog>

<style>
  .dayrow {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
  }
  .dayrow .tick {
    min-width: 160px;
  }
  .dayrow .s-input {
    width: auto;
    min-height: 48px;
    padding: 0 10px;
  }
</style>
