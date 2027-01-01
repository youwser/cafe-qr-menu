<script lang="ts">
  // Give back one item and keep the rest of the order (wrong, missing or sold out).
  import { formatSen } from '#lib/shared.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import { optionSummary } from '../format.ts';
  import { staff } from '../store.svelte.ts';
  import type { BoardOrder } from '../types.ts';
  import ConfirmDialog from './ConfirmDialog.svelte';

  let { order, onclose }: { order: BoardOrder; onclose: () => void } = $props();

  const left = (l: BoardOrder['items'][number]) => l.qty - (l.refunded_qty ?? 0);
  const lines = $derived(order.items.filter((l) => left(l) > 0));
  let picked = $state<number | null>(null);
  let qty = $state(1);
  let busy = $state(false);
  let missing = $state(false);
  const line = $derived(lines.find((l) => l.line_no === picked));
  const back = $derived(line ? line.unit_price_sen * Math.min(qty, left(line)) : 0);

  async function confirm(e?: MouseEvent) {
    if (busy || !staff.acceptTap(e)) return;
    if (!line) return void (missing = true);
    busy = true;
    const ok = await staff.refundItem(order, line, Math.min(qty, left(line)));
    busy = false;
    if (ok) onclose();
  }
</script>

<ConfirmDialog
  open
  eyebrow="#{order.order_no} {order.pickup_name ?? ''}"
  title={t('staff.refundItem.title')}
  confirmLabel={line
    ? t('staff.refundItem.yes', { price: formatSen(back) })
    : t('staff.refundItem.yesNone')}
  cancelLabel={t('staff.refundItem.no')}
  {busy}
  onconfirm={confirm}
  oncancel={(e) => {
    staff.acceptTap(e);
    onclose();
  }}
>
  <fieldset class="pick" data-testid="refund-lines">
    <legend>{t('staff.refundItem.which')}</legend>
    {#each lines as l (l.line_no)}
      <label class="row" class:is-on={picked === l.line_no}>
        <input
          type="radio"
          name="refund-line"
          value={l.line_no}
          bind:group={picked}
          onchange={() => {
            qty = 1;
            missing = false;
          }}
        />
        <span class="row__n">
          {left(l)}× {l.name}
          {#if optionSummary(l.options)}<small>{optionSummary(l.options)}</small>{/if}
        </span>
        <b>{formatSen(l.unit_price_sen)}</b>
      </label>
    {/each}
  </fieldset>
  {#if line && left(line) > 1}
    <div class="many">
      <span>{t('staff.refundItem.howMany')}</span>
      <button
        type="button"
        class="step"
        aria-label={t('staff.refundItem.less')}
        disabled={qty <= 1}
        onclick={() => (qty -= 1)}>−</button
      >
      <b data-testid="refund-qty">{qty}</b>
      <button
        type="button"
        class="step"
        aria-label={t('staff.refundItem.more')}
        disabled={qty >= left(line)}
        onclick={() => (qty += 1)}>+</button
      >
    </div>
  {/if}
  {#if missing && !line}<p class="s-err" role="alert">{t('staff.refundItem.pick')}</p>{/if}
  <p class="how" data-testid="refund-how">{t(`staff.refundItem.how.${order.payment_method}`)}</p>
</ConfirmDialog>

<style>
  .pick {
    border: 0;
    min-width: 0;
    text-align: left;
  }
  .pick legend {
    margin-bottom: 8px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 48px;
    padding: 6px 12px;
    border: 1px solid transparent;
    border-radius: 14px;
  }
  .row.is-on {
    border-color: var(--ink);
    background: var(--oat);
  }
  .row input {
    width: 22px;
    height: 22px;
    flex: none;
    accent-color: var(--ink);
  }
  .row__n {
    flex: 1;
    min-width: 0;
  }
  .row small {
    display: block;
    color: var(--ink2);
  }
  .many {
    display: flex;
    align-items: center;
    gap: 14px;
    margin-top: 12px;
    text-align: left;
  }
  .many span {
    flex: 1;
  }
  .step {
    width: 48px;
    height: 48px;
    border: 1px solid var(--control);
    border-radius: 50%;
    font-size: 1.375rem;
  }
  .step:disabled {
    opacity: 0.4;
  }
  .how {
    margin-top: 14px;
    font-size: 0.9375rem;
    color: var(--ink2);
  }
</style>
