<script lang="ts">
  // Outside the online ordering hours: say so, and when it opens next (hours.ts).
  import { menuStore } from '#lib/customer/menu.svelte.ts';
  import { dayName, clockText } from '#lib/customer/when.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import Banner from './Banner.svelte';

  /** On the basket: also say it is kept. */
  let { basket = false }: { basket?: boolean } = $props();

  const next = $derived(menuStore.opening.open ? null : menuStore.opening.next);
  const when = $derived.by(() => {
    if (!next) return '';
    const time = clockText(next.time);
    if (next.inDays === 0) return t('closed.today', { time });
    if (next.inDays === 1) return t('closed.tomorrow', { time });
    return t('closed.day', { day: dayName(next.weekday), time });
  });
</script>

<Banner icon="pause" tone="info" title={t('closed.title')} testid="closed-banner">
  {when}
  {#if basket}{t('closed.saved')}{/if}
</Banner>
