<script lang="ts">
  // Payments help: problems with money, refunds owed, and unpaid online orders she can
  // check when a customer says "I paid". Rare things live here, not on the board.
  import { formatSen } from '#lib/shared.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import ConfirmDialog from '#lib/staff/components/ConfirmDialog.svelte';
  import StaffHeader from '#lib/staff/components/StaffHeader.svelte';
  import { clock12, methodShort } from '#lib/staff/format.ts';
  import { staff } from '#lib/staff/store.svelte.ts';
  import type { PaymentIssue } from '#lib/staff/types.ts';

  let sorting = $state<PaymentIssue | null>(null);
  /** The last "Check payment" answer, shown until the next one. */
  let answer = $state<{ name: string; text: string } | null>(null);

  $effect(() => {
    if (staff.api && staff.session) void staff.refreshPayments();
  });

  // refunds still owed, plus the ones just ticked off (they stay in place with Undo)
  const refunds = $derived.by(() => {
    const done = staff.refundedRecent;
    const owed = staff.refunds.filter((r) => !done[r.order_id]);
    return [...owed, ...Object.values(done)]
      .sort(
        (a, b) =>
          a.business_date.localeCompare(b.business_date) || a.order_no.localeCompare(b.order_no)
      )
      .map((r) => ({ ...r, done: !!done[r.order_id] }));
  });

  const money = (sen: number | null) => (sen === null ? '?' : formatSen(sen));

  async function check(e: MouseEvent, id: string, name: string) {
    if (!staff.acceptTap(e)) return;
    answer = null;
    const state = await staff.checkPayment(id);
    if (state) answer = { name, text: t(`staff.pay.result.${state}`) };
  }
</script>

<StaffHeader title={t('staff.pay.title')} />

<section class="block" aria-labelledby="issues-h" data-testid="pay-issues">
  <h2 class="s-eyebrow" id="issues-h">{t('staff.pay.issues')}</h2>
  {#each staff.issues as i (i.id)}
    <article class="item item--alert" data-testid="pay-issue" data-kind={i.kind}>
      <div class="item__t">
        <h3>{t(`staff.issue.${i.kind}`)}</h3>
        <p class="who">
          {[
            i.order_no ? t('staff.pay.order', { ref: `#${i.order_no}` }) : '',
            i.pickup_name,
            i.amount_sen === null ? '' : money(i.amount_sen),
            clock12(i.created_at, staff.tz)
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        <p>
          {t(`staff.issue.${i.kind}.do`, {
            amount: money(i.amount_sen),
            expected: money(i.expected_sen)
          })}
        </p>
        {#if i.gateway_ref}<p class="ref">{t('staff.pay.ref', { ref: i.gateway_ref })}</p>{/if}
      </div>
      <button
        type="button"
        class="s-btn s-btn--ghost"
        onclick={(e) => {
          if (staff.acceptTap(e)) sorting = i;
        }}>{t('staff.pay.sorted')}</button
      >
    </article>
  {:else}
    <p class="none">{t('staff.pay.noIssues')}</p>
  {/each}
</section>

<section class="block" aria-labelledby="refunds-h" data-testid="pay-refunds">
  <h2 class="s-eyebrow" id="refunds-h">{t('staff.pay.refunds')}</h2>
  {#each refunds as r (r.order_id)}
    <article class="item" data-testid="refund-row" data-order-no={r.order_no}>
      <div class="item__t">
        <h3>{money(r.refund_sen)} · #{r.order_no} {r.pickup_name}</h3>
        <p>
          {methodShort(r.payment_method)} · {r.business_date} ·
          {t(`staff.pay.refundHow.${r.payment_method}`)}
        </p>
        {#if r.items?.length}
          <p data-testid="refund-items">
            {t('staff.pay.refundFor', {
              items: r.items.map((i) => `${i.qty}× ${i.name}`).join(', ')
            })}
          </p>
        {/if}
      </div>
      {#if r.done}
        <!-- Undo sits left of the words: a second tap where "Refunded" was does nothing -->
        <div class="done">
          <button
            type="button"
            class="s-link"
            disabled={!!staff.busy[r.order_id]}
            onclick={(e) => {
              if (staff.acceptTap(e)) void staff.undoRefunded(r);
            }}>{t('staff.pay.undo')}</button
          >
          <b>{t('staff.pay.refundedDone')}</b>
        </div>
      {:else}
        <button
          type="button"
          class="s-btn s-btn--ghost"
          disabled={!!staff.busy[r.order_id]}
          onclick={(e) => {
            if (staff.acceptTap(e)) void staff.markRefunded(r);
          }}>{t('staff.pay.refunded')}</button
        >
      {/if}
    </article>
  {:else}
    <p class="none">{t('staff.pay.noRefunds')}</p>
  {/each}
</section>

<section class="block" aria-labelledby="unpaid-h" data-testid="pay-unpaid">
  <h2 class="s-eyebrow" id="unpaid-h">{t('staff.pay.unpaid')}</h2>
  <p class="help">{t('staff.pay.unpaidHelp')}</p>
  {#if answer}
    <p class="answer" role="status" data-testid="check-answer">
      <b>{answer.name}:</b>
      {answer.text}
    </p>
  {/if}
  {#each staff.unpaid as u (u.order_id)}
    <article class="item" data-testid="unpaid-row">
      <div class="item__t">
        <h3>{u.pickup_name} · {money(u.total_sen)}</h3>
        <p>{u.items.map((l) => `${l.qty}× ${l.name}`).join(', ')}</p>
        <p class="ref">
          {methodShort(u.payment_method)} · {clock12(u.created_at, staff.tz)}
          {#if u.status === 'expired'}· {t('staff.pay.expired')}{/if}
        </p>
      </div>
      <button
        type="button"
        class="s-btn"
        disabled={!!staff.busy[u.order_id]}
        onclick={(e) => check(e, u.order_id, u.pickup_name ?? '')}
        >{staff.busy[u.order_id] ? t('staff.pay.checking') : t('staff.pay.check')}</button
      >
    </article>
  {:else}
    <p class="none">{t('staff.pay.noUnpaid')}</p>
  {/each}
</section>

<ConfirmDialog
  open={!!sorting}
  title={t('staff.pay.sortedTitle')}
  confirmLabel={t('staff.pay.sortedYes')}
  cancelLabel={t('staff.pay.keep')}
  onconfirm={(e) => {
    if (!sorting || !staff.acceptTap(e)) return;
    void staff.resolveIssue(sorting.id);
    sorting = null;
  }}
  oncancel={(e) => {
    staff.acceptTap(e);
    sorting = null;
  }}
>
  <p>{t('staff.pay.sortedBody')}</p>
</ConfirmDialog>

<style>
  .block {
    margin-top: 28px;
    max-width: 820px;
  }
  .item {
    margin-top: 12px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px 20px;
    padding: 16px 20px;
    border-radius: var(--radius);
    background: var(--surface);
    box-shadow: var(--shadow-soft);
    font-size: 1.0625rem;
    line-height: 1.45;
  }
  .item--alert {
    border-left: 6px solid var(--accent);
  }
  .item__t {
    flex: 1;
    min-width: 260px;
  }
  .item h3 {
    font-size: 1.25rem;
    font-weight: 600;
  }
  .who,
  .ref {
    color: var(--ink2);
    font-size: 1rem;
  }
  .ref {
    overflow-wrap: anywhere;
  }
  .help,
  .none {
    margin-top: 8px;
    font-size: 1.0625rem;
    line-height: 1.5;
  }
  .none {
    color: var(--ink2);
  }
  .answer {
    margin-top: 12px;
    padding: 12px 16px;
    border-radius: var(--radius-sm);
    background: var(--caramel);
    font-size: 1.125rem;
  }
  .done {
    display: flex;
    align-items: center;
    gap: 24px;
  }
</style>
