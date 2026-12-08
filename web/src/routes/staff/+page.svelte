<script lang="ts">
  // Order board — PLACEHOLDER with the Realtime subscription stubbed in.
  // Feature agents: load paid orders (select orders + order_items, RLS-limited to the
  // owner), group by BOARD_COLUMNS, call advance_order(id, from) / cancel_order(id),
  // manual cash order via create_cash_order(lines, name, note), and the
  // set_online_paused toggle. Refetch on every realtime event and on reconnect.
  import { onMount } from 'svelte';
  import { subscribeToOrders } from '#lib/api/staff.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import { BOARD_COLUMNS } from '#lib/status.ts';

  let lastChange = $state<string | null>(null);

  onMount(() => {
    let unsubscribe: (() => void) | undefined;
    subscribeToOrders((id) => (lastChange = id)).then((u) => (unsubscribe = u));
    return () => unsubscribe?.();
  });
</script>

<h1>{t('staff.orders')}</h1>
<div class="cols">
  {#each BOARD_COLUMNS as col (col.key)}
    <section class="panel"><h2 class="label">{t(col.label)}</h2></section>
  {/each}
</div>
<p class="placeholder">{t('staff.boardPlaceholder')} {lastChange ? `(${lastChange})` : ''}</p>

<style>
  .cols {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 12px;
    margin-top: 16px;
  }
</style>
