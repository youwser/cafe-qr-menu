<script lang="ts">
  import { formatSen } from '#lib/shared.ts';
  import { t, tn } from '#lib/i18n/index.svelte.ts';
  import { ageLabel, clockTime, methodShort, minutesSince, optionSummary } from '../format.ts';
  import { staff } from '../store.svelte.ts';
  import type { BoardOrder } from '../types.ts';
  import Icon from './Icon.svelte';

  let { order, oncancel }: { order: BoardOrder; oncancel: (o: BoardOrder) => void } = $props();

  const open = $derived(['received', 'preparing', 'ready'].includes(order.status));
  const busy = $derived(!!staff.busy[order.id]);
  const qty = $derived(order.items.reduce((n, l) => n + l.qty, 0));
  const fresh = $derived(order.status === 'received' && minutesSince(order.paid_at, staff.now) < 3);
  const late = $derived(open && minutesSince(order.paid_at, staff.now) >= 15);
  const icedOnly = (itemId: string | null) =>
    !!staff.menu?.items.find((i) => i.id === itemId)?.iced_only;
  const advanceKey = $derived(
    order.status === 'received'
      ? 'board.advance.received'
      : order.status === 'preparing'
        ? 'board.advance.preparing'
        : 'board.advance.ready'
  );
</script>

<article
  class="ocard"
  class:is-cancelled={order.status === 'cancelled'}
  aria-labelledby="h-{order.id}"
  data-testid="order-card"
  data-order-no={order.order_no}
>
  <header class="ocard__h">
    <div class="ocard__who">
      <h3 class="ono" id="h-{order.id}">
        #{order.order_no}
        {#if fresh}<span class="newtag">{t('board.newTag')}</span>{/if}
      </h3>
      <p class="oname">{order.pickup_name}</p>
      <p class="ometa" class:is-late={late}>{ageLabel(order.paid_at, staff.now)}</p>
    </div>
    <span class="badge" class:badge--unpaid={order.cash_pending} data-testid="pay-badge"
      >{order.cash_pending ? t('board.unpaid') : t('board.paid')}<small
        >{methodShort(order.payment_method)}</small
      ></span
    >
  </header>

  <ul class="olines">
    {#each order.items as l (l.line_no)}
      {@const sub = optionSummary(l.options, { icedOnly: icedOnly(l.item_id) })}
      <li>
        <span class="q">{l.qty}×</span>
        <span
          >{l.name}
          {#if sub || l.note}
            <small
              >{sub}{#if sub && l.note}&nbsp;·
              {/if}{#if l.note}<i>“{l.note}”</i>{/if}</small
            >
          {/if}
        </span>
      </li>
    {/each}
  </ul>
  {#if order.note}<p class="onote">{t('board.note', { note: order.note })}</p>{/if}
  <div class="ofoot">
    <span>{tn('board.items', qty)}</span>
    <b>{formatSen(order.total_sen)}</b>
  </div>

  {#if open}
    <div class="oact">
      {#if order.cash_pending}
        <button type="button" class="btn" disabled={busy} onclick={() => staff.markPaid(order)}
          >{t('board.markPaid')}</button
        >
      {/if}
      <button
        type="button"
        class="btn btn--dark btn--go"
        disabled={busy}
        data-testid="advance"
        onclick={() => staff.advance(order)}>{t(advanceKey)}<Icon name="next" size={18} /></button
      >
    </div>
    <div class="ocancel">
      <button type="button" class="linkbtn" disabled={busy} onclick={() => oncancel(order)}
        >{t('board.cancel')}</button
      >
    </div>
  {:else}
    <div class="odone">
      {#if order.status === 'cancelled'}
        <Icon name="close" size={18} />{t('board.cancelledAt', {
          time: clockTime(order.status_updated_at, staff.tz)
        })}
      {:else}
        <Icon name="check" size={18} />{t('board.completedAt', {
          time: clockTime(order.status_updated_at, staff.tz)
        })}
      {/if}
      {#if order.cash_pending && order.status !== 'cancelled'}
        <button
          type="button"
          class="btn odone__pay"
          disabled={busy}
          onclick={() => staff.markPaid(order)}>{t('board.markPaid')}</button
        >
      {/if}
    </div>
  {/if}
</article>

<style>
  .ocard {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--r);
    display: flex;
    flex-direction: column;
  }
  .ocard.is-cancelled {
    opacity: 0.7;
  }
  .ocard__h {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
    padding: 14px 16px 12px;
    border-bottom: 1px solid var(--line);
  }
  .ocard__who {
    min-width: 0;
  }
  .ono {
    font-size: 26px;
    font-weight: 500;
    letter-spacing: 0.04em;
    line-height: 1.15;
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .oname {
    font-size: 18px;
    font-weight: 500;
    margin-top: 2px;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  .newtag {
    font-size: 11px;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--accent);
    border: 1px solid var(--accent);
    padding: 0 5px;
    border-radius: 2px;
    font-weight: 600;
  }
  .ometa {
    font-size: 14px;
    color: var(--ink2);
    margin-top: 2px;
  }
  .ometa.is-late {
    color: var(--accent);
    font-weight: 500;
  }
  .badge {
    font-size: 13px;
    font-weight: 500;
    letter-spacing: 0.04em;
    padding: 3px 8px;
    border-radius: 2px;
    white-space: nowrap;
    border: 1px solid var(--ink);
    text-align: center;
    line-height: 1.35;
  }
  .badge small {
    display: block;
    font-size: 12px;
    font-weight: 400;
  }
  .badge--unpaid {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }
  .olines {
    padding: 10px 16px;
    flex: 1;
  }
  .olines li {
    display: flex;
    gap: 10px;
    padding: 3px 0;
    font-size: 16px;
  }
  .olines .q {
    font-weight: 600;
    min-width: 30px;
  }
  .olines small {
    display: block;
    font-size: 14px;
    color: var(--ink2);
  }
  .onote {
    margin: 0 16px 10px;
    padding: 8px 12px;
    background: var(--bg);
    border-radius: var(--r);
    font-size: 15px;
  }
  .ofoot {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 0 16px 10px;
    font-size: 15px;
    color: var(--ink2);
  }
  .ofoot b {
    color: var(--ink);
    font-weight: 500;
  }
  .oact {
    display: flex;
    gap: 8px;
    padding: 12px 16px 4px;
    border-top: 1px solid var(--line);
  }
  .oact .btn {
    flex: 1;
    min-height: 56px;
  }
  .oact .btn--go {
    flex: 1.6;
    font-size: 17px;
  }
  .ocancel {
    padding: 0 16px 8px;
  }
  .linkbtn {
    min-height: 48px;
    padding: 0 4px;
    color: var(--ink2);
    font-size: 15px;
    text-decoration: underline;
    text-underline-offset: 4px;
    text-decoration-color: var(--kraft);
  }
  .odone {
    padding: 8px 16px;
    border-top: 1px solid var(--line);
    color: var(--ink2);
    font-size: 15px;
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 64px;
  }
  .odone__pay {
    margin-left: auto;
  }
</style>
