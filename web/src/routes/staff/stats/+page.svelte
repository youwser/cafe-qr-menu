<script lang="ts">
  // Sales for a business day (default today) + CSV export of that day's orders.
  import { t, tn } from '#lib/i18n/index.svelte.ts';
  import { formatSen } from '#lib/shared.ts';
  import { resolve } from '$app/paths';
  import ConfirmDialog from '#lib/staff/components/ConfirmDialog.svelte';
  import FormDialog from '#lib/staff/components/FormDialog.svelte';
  import Icon from '#lib/staff/components/Icon.svelte';
  import StaffHeader from '#lib/staff/components/StaffHeader.svelte';
  import { csvFilename, downloadText, ordersCsv } from '#lib/staff/export.ts';
  import { hourLabel } from '#lib/staff/format.ts';
  import { errorMessage, staff } from '#lib/staff/store.svelte.ts';
  import { StaffError, type BoardOrder, type DayStats } from '#lib/staff/types.ts';

  let date = $state('');
  let stats = $state<DayStats | null>(null);
  let failed = $state(false);
  let exporting = $state(false);
  let seq = 0;

  const day = $derived(date || staff.today);
  const isToday = $derived(day === staff.today);

  // ---- end of day ---------------------------------------------------------------
  let ending = $state(false);
  let confirmingPaid = $state<BoardOrder | null>(null);
  // cancelled but not yet refunded cash is still physically in the box
  const owedCash = $derived(
    staff.refunds
      .filter((r) => r.payment_method === 'cash' && r.business_date === day)
      .reduce((n, r) => n + r.refund_sen, 0)
  );
  // unpaid cash of any day (plus the ones just marked, so Undo is at hand)
  const toCollect = $derived(
    staff.orders.filter(
      (o) => o.status !== 'cancelled' && (o.cash_pending || !!staff.paidRecent[o.id])
    )
  );
  const stillOpen = $derived(
    staff.orders.filter((o) => ['received', 'preparing', 'ready'].includes(o.status)).length
  );
  const unpaidCount = $derived(toCollect.filter((o) => o.cash_pending).length);

  async function load(d: string) {
    if (!staff.api) return;
    const my = ++seq;
    failed = false;
    try {
      const s = await staff.api.getStats(d);
      if (my === seq) stats = s;
    } catch (e) {
      if (my !== seq) return;
      failed = true;
      if (e instanceof StaffError && e.code === 'auth') await staff.signOut();
    }
  }

  // Reload when the day changes, and when orders change (live) for today.
  $effect(() => {
    void staff.orders;
    void staff.refunds;
    void load(day);
  });

  async function exportCsv() {
    if (!staff.api || exporting) return;
    exporting = true;
    try {
      const orders = await staff.api.fetchOrdersForDate(day);
      if (!orders.length) {
        staff.showToast(t('stats.exportEmpty'));
        return;
      }
      downloadText(csvFilename(day), ordersCsv(orders, staff.tz));
      staff.showToast(t('stats.exported', { n: orders.length }));
    } catch (e) {
      staff.showToast(errorMessage(e instanceof StaffError ? e : new StaffError('unknown'), null), {
        kind: 'error'
      });
    } finally {
      exporting = false;
    }
  }

  const top = $derived(stats?.top_items.slice(0, 5) ?? []);
  const maxQty = $derived(Math.max(1, ...top.map((x) => x.qty)));
  const hours = $derived.by(() => {
    const byH = new Map((stats?.by_hour ?? []).map((h) => [h.hour, h.sales_sen]));
    const keys = [...byH.keys()];
    const lo = Math.min(8, ...keys);
    const hi = Math.max(17, ...keys);
    const out: { hour: number; sen: number }[] = [];
    for (let h = lo; h <= hi; h++) out.push({ hour: h, sen: byH.get(h) ?? 0 });
    return out;
  });
  const maxH = $derived(Math.max(1, ...hours.map((h) => h.sen)));
  const busiest = $derived(
    hours.reduce<{ hour: number; sen: number } | null>(
      (b, h) => (h.sen > 0 && (!b || h.sen > b.sen) ? h : b),
      null
    )
  );
  const onlinePct = $derived(
    stats ? Math.round((stats.online_sen * 100) / Math.max(1, stats.gross_sen)) : 0
  );
  const pct = (n: number, max: number) => `${Math.round((n * 100) / max)}%`;

  // Order counts and unpaid order numbers come from the live board (today only).
  const todays = $derived(
    isToday ? staff.orders.filter((o) => o.business_date === day && o.status !== 'cancelled') : []
  );
  const onlineN = $derived(todays.filter((o) => o.payment_method !== 'cash').length);
  const cashN = $derived(todays.filter((o) => o.payment_method === 'cash').length);
  const pendingNos = $derived(
    todays
      .filter((o) => o.cash_pending)
      .map((o) => o.order_no)
      .join(', ')
  );

  // Business-day strings (YYYY-MM-DD) handled as UTC calendar dates.
  const asDate = (d: string) => new Date(`${d}T12:00:00Z`);
  const shiftDay = (d: string, n: number) =>
    new Date(asDate(d).getTime() + n * 86_400_000).toISOString().slice(0, 10);
  const fmt = (d: string, o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }).format(asDate(d));
  const short = $derived(fmt(day, { weekday: 'short', day: 'numeric', month: 'short' }));
  const long = $derived(fmt(day, { weekday: 'long', day: 'numeric', month: 'long' }));

  function openPicker(e: MouseEvent & { currentTarget: HTMLInputElement }) {
    try {
      e.currentTarget.showPicker();
    } catch {
      /* not supported: the native control handles the tap */
    }
  }
</script>

<StaffHeader title={t('stats.title')}>
  {#snippet after()}
    <div class="daynav">
      <button
        type="button"
        class="s-iconbtn"
        aria-label={t('stats.prevDay')}
        onclick={() => (date = shiftDay(day, -1))}><Icon name="back" size={16} stroke={2} /></button
      >
      <label class="daynav__pick">
        <Icon name="calendar" size={16} stroke={1.8} />
        <span aria-hidden="true">{isToday ? t('stats.todayDate', { date: short }) : short}</span>
        <input
          type="date"
          value={day}
          max={staff.today}
          aria-label={t('stats.chooseDate', { date: long })}
          data-testid="stats-date"
          onclick={openPicker}
          onchange={(e) => (date = e.currentTarget.value)}
        />
      </label>
      <button
        type="button"
        class="s-iconbtn"
        aria-label={t('stats.nextDay')}
        disabled={isToday}
        onclick={() => (date = shiftDay(day, 1))}><Icon name="next" size={16} stroke={2} /></button
      >
    </div>
  {/snippet}
  <button
    type="button"
    class="s-btn s-btn--ghost"
    data-testid="export-csv"
    disabled={exporting}
    onclick={exportCsv}><Icon name="download" size={18} stroke={1.8} />{t('stats.export')}</button
  >
</StaffHeader>

{#if failed}
  <p class="s-err sload">{t('stats.loadError')}</p>
{:else if !stats}
  <p class="sload">{t('app.loading')}</p>
{:else}
  <div class="sgrid">
    <section aria-labelledby="sales-h">
      <h2 class="s-eyebrow" id="sales-h">{isToday ? t('stats.daySales') : t('stats.dateSales')}</h2>
      <p class="gross" data-testid="kpi-sales">{formatSen(stats.gross_sen)}</p>

      <div class="kpis" data-testid="kpis">
        <div>
          <div class="kpi__l">{t('stats.orders')}</div>
          <div class="kpi__v" data-testid="kpi-orders">{stats.order_count}</div>
        </div>
        <div>
          <div class="kpi__l">{t('stats.avg')}</div>
          <div class="kpi__v">{formatSen(stats.avg_sen)}</div>
        </div>
        <div class:is-owed={stats.cash_pending_count > 0}>
          <div class="kpi__l">{t('stats.outstanding')}</div>
          <div class="kpi__v">{formatSen(stats.cash_pending_sen)}</div>
          {#if stats.cash_pending_count}
            <div class="kpi__s">
              {[tn('stats.outstandingOrders', stats.cash_pending_count), pendingNos]
                .filter(Boolean)
                .join(' · ')}
            </div>
          {/if}
        </div>
      </div>

      <h2 class="s-eyebrow split__h">{t('stats.onlineVsCash')}</h2>
      <div
        class="split"
        role="img"
        aria-label="{t('stats.online')} {formatSen(stats.online_sen)}, {onlinePct}%. {t(
          'stats.cash'
        )} {formatSen(stats.cash_sen)}, {stats.gross_sen ? 100 - onlinePct : 0}%."
      >
        {#if stats.online_sen}<span class="split__on" style:width="{onlinePct}%"></span>{/if}
        {#if stats.cash_sen}<span class="split__cash"></span>{/if}
        {#if !stats.gross_sen}<span class="split__none"></span>{/if}
      </div>
      <div class="legend">
        <span class="legend__i"
          ><i class="sw sw--on"></i>{t('stats.online')}<b>{formatSen(stats.online_sen)}</b
          >{#if isToday}<span class="s-muted">{`· ${onlineN}`}</span>{/if}</span
        >
        <span class="legend__i"
          ><i class="sw sw--cash"></i>{t('stats.cash')}<b>{formatSen(stats.cash_sen)}</b
          >{#if isToday}<span class="s-muted">{`· ${cashN}`}</span>{/if}</span
        >
      </div>
      <p class="minor">
        {t('stats.split', { tng: formatSen(stats.tng_sen), duitnow: formatSen(stats.duitnow_sen) })}
        {#if stats.cancelled_count}
          <br />{t('stats.cancelled', {
            n: stats.cancelled_count,
            total: formatSen(stats.cancelled_sen)
          })}
        {/if}
      </p>
    </section>

    <section aria-labelledby="best-h">
      <h2 class="s-eyebrow" id="best-h">{t('stats.best')}</h2>
      <div class="best">
        {#each top as x (x.name)}
          <div>
            <div class="best__row"><span>{x.name}</span><b>{x.qty}</b></div>
            <div class="best__t"><div class="best__f" style:width={pct(x.qty, maxQty)}></div></div>
          </div>
        {:else}
          <p class="s-muted">{t('stats.noSales')}</p>
        {/each}
      </div>
      {#if top.length}<p class="minor">{t('stats.bestUnit')}</p>{/if}
    </section>
  </div>

  <section class="eod" aria-labelledby="eod-h" data-testid="end-of-day">
    <h2 class="s-eyebrow" id="eod-h">{t('staff.eod.title')}</h2>
    <dl class="eod__list">
      <div>
        <dt>{t('staff.eod.received')}</dt>
        <dd data-testid="eod-received">{formatSen(stats.cash_received_sen)}</dd>
      </div>
      <div>
        <dt>{t('staff.eod.pending')}</dt>
        <dd data-testid="eod-pending">{formatSen(stats.cash_pending_sen)}</dd>
      </div>
      {#if owedCash}
        <div>
          <dt>{t('staff.eod.owedCash')}</dt>
          <dd>{formatSen(owedCash)}</dd>
        </div>
      {/if}
      <div class="eod__box">
        <dt>{t('staff.eod.box')}</dt>
        <dd data-testid="eod-box">{formatSen(stats.cash_received_sen + owedCash)}</dd>
      </div>
    </dl>
    <p class="minor">{t('staff.eod.boxHelp')}</p>
    <dl class="eod__list">
      <div>
        <dt>{t('staff.eod.refunded')}</dt>
        <dd data-testid="eod-refunded">{formatSen(stats.refunded_sen)}</dd>
      </div>
      <div>
        <dt>{t('staff.eod.owed')}</dt>
        <dd data-testid="eod-owed">
          {formatSen(stats.refund_owed_sen)}
          {#if stats.refund_owed_sen}<a href={resolve('/staff/payments')}>{t('staff.pay.title')}</a
            >{/if}
        </dd>
      </div>
    </dl>
    <p class="minor">{t('staff.eod.payout')}</p>

    {#if isToday && toCollect.length}
      <h3 class="eod__h">{t('staff.eod.unpaidList')}</h3>
      {#each toCollect as o (o.id)}
        <div class="eod__row" data-testid="collect-row" data-order-no={o.order_no}>
          <span
            >#{o.order_no}
            {o.pickup_name} · {formatSen(o.total_sen)}
            {#if o.business_date !== staff.today}· {o.business_date}{/if}</span
          >
          {#if o.cash_pending}
            <button
              type="button"
              class="s-btn s-btn--ghost"
              disabled={!!staff.busy[o.id]}
              onclick={(e) => {
                if (staff.acceptTap(e)) confirmingPaid = o;
              }}>{t('board.markPaid')}</button
            >
          {:else}
            <button
              type="button"
              class="s-link"
              disabled={!!staff.busy[o.id]}
              onclick={(e) => {
                if (staff.acceptTap(e)) void staff.undoMarkPaid(o);
              }}>{t('staff.paid.undo')}</button
            >
          {/if}
        </div>
      {/each}
    {/if}
    {#if isToday}
      <button
        type="button"
        class="s-btn eod__end"
        data-testid="end-day"
        onclick={(e) => {
          if (staff.acceptTap(e)) ending = true;
        }}>{t('staff.eod.button')}</button
      >
    {/if}
  </section>

  <section class="hours" aria-labelledby="hours-h">
    <div class="hours__h">
      <h2 class="s-eyebrow" id="hours-h">{t('stats.byHour')}</h2>
      {#if busiest}<span class="s-muted"
          >{t('stats.busiest', {
            hour: hourLabel(busiest.hour),
            total: formatSen(busiest.sen)
          })}</span
        >{/if}
    </div>
    <div
      class="vbars"
      style:--n={hours.length}
      role="img"
      aria-label="{t('stats.byHour')}: {hours
        .filter((h) => h.sen)
        .map((h) => `${hourLabel(h.hour)} ${formatSen(h.sen)}`)
        .join(', ') || t('stats.noSales')}"
    >
      {#each hours as h (h.hour)}
        <span
          class="vbar"
          class:is-top={busiest?.hour === h.hour}
          style:height={h.sen ? pct(h.sen, maxH) : '0'}
        ></span>
      {/each}
    </div>
    <div class="vlabels" style:--n={hours.length} aria-hidden="true">
      {#each hours as h, i (h.hour)}
        <span class:is-top={busiest?.hour === h.hour}
          >{i === 0 || h.hour === 12 ? hourLabel(h.hour) : h.hour % 12 || 12}</span
        >
      {/each}
    </div>
  </section>
{/if}

<ConfirmDialog
  open={!!confirmingPaid}
  primaryConfirm
  title={t('staff.paid.title', { no: confirmingPaid?.order_no ?? '' })}
  confirmLabel={t('staff.paid.yes', { price: formatSen(confirmingPaid?.total_sen ?? 0) })}
  cancelLabel={t('staff.paid.no')}
  onconfirm={(e) => {
    if (!confirmingPaid || !staff.acceptTap(e)) return;
    const o = confirmingPaid;
    confirmingPaid = null;
    void staff.markPaid(o);
  }}
  oncancel={(e) => {
    staff.acceptTap(e);
    confirmingPaid = null;
  }}
>
  <p>{t('staff.paid.body', { price: formatSen(confirmingPaid?.total_sen ?? 0) })}</p>
</ConfirmDialog>

{#if ending}
  {@const paused = !!staff.menu?.onlinePaused}
  <FormDialog
    title={t('staff.eod.dialog')}
    doneOnly={paused ? t('staff.eod.close') : t('staff.eod.leave')}
    onsave={() => (ending = false)}
    onclose={() => (ending = false)}
  >
    <p>{t('staff.eod.open', { n: stillOpen })}</p>
    <p>{t('staff.eod.unpaid', { n: unpaidCount })}</p>
    <p>{t('staff.eod.refunds', { n: staff.refunds.length })}</p>
    {#if paused}
      <p class="warnnote" data-testid="eod-paused">{t('staff.eod.alreadyPaused')}</p>
    {:else}
      <p class="warnnote">{t('staff.eod.pauseAsk')}</p>
      <button
        type="button"
        class="s-btn"
        data-testid="eod-pause"
        onclick={(e) => {
          if (staff.acceptTap(e)) void staff.setOnlinePaused(true, { toast: true });
        }}>{t('staff.eod.pause')}</button
      >
    {/if}
  </FormDialog>
{/if}

<style>
  .eod {
    margin-top: 32px;
    padding-top: 24px;
    border-top: 1px solid var(--line);
    max-width: 640px;
    font-size: 1.0625rem;
  }
  .eod__list {
    margin-top: 10px;
  }
  .eod__list div {
    display: flex;
    justify-content: space-between;
    gap: 16px;
    padding: 8px 0;
    border-bottom: 1px solid var(--line-soft);
  }
  .eod__list dd {
    font-weight: 600;
  }
  .eod__list a {
    margin-left: 12px;
  }
  .eod__box {
    font-size: 1.25rem;
    font-weight: 700;
  }
  .eod__h {
    margin-top: 20px;
    font-size: 1.125rem;
  }
  .eod__row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 16px;
    min-height: 56px;
    border-bottom: 1px solid var(--line-soft);
  }
  .eod__end {
    margin-top: 20px;
  }
  .daynav {
    display: flex;
    align-items: center;
    border-radius: var(--pill);
    background: var(--surface);
    box-shadow: var(--shadow-soft);
  }
  .daynav .s-iconbtn:disabled {
    color: var(--disabled);
    background: transparent;
    cursor: not-allowed;
  }
  .daynav__pick {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 48px;
    padding: 0 8px;
    font-size: 0.9375rem;
    font-weight: 600;
    white-space: nowrap;
    color: var(--ink);
  }
  .daynav__pick :global(svg) {
    color: var(--label);
  }
  .daynav__pick input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    cursor: pointer;
  }
  .daynav__pick:focus-within {
    outline: 2px solid var(--ink);
    outline-offset: 2px;
    border-radius: 12px;
  }
  .sload {
    margin-top: 32px;
    color: var(--ink2);
  }
  .sgrid {
    margin-top: 32px;
    display: grid;
    grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
    gap: 40px 64px;
    align-items: start;
  }
  .gross {
    margin-top: 8px;
    font-family: var(--font-head);
    font-size: 4rem;
    font-weight: 500;
    line-height: 1.1;
    letter-spacing: 0.01em;
  }
  .kpis {
    margin-top: 28px;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 20px;
  }
  .kpi__l {
    font-size: 0.8125rem;
    color: var(--ink2);
  }
  .kpi__v {
    margin-top: 4px;
    font-size: 1.5rem;
    font-weight: 500;
  }
  .kpi__s {
    font-size: 0.8125rem;
    color: var(--ink2);
  }
  .is-owed .kpi__l,
  .is-owed .kpi__v {
    color: var(--accent);
  }
  .split__h {
    margin-top: 28px;
  }
  .split {
    margin-top: 12px;
    display: flex;
    gap: 4px;
    height: 14px;
  }
  .split span {
    border-radius: 4px;
    animation: fill 1s cubic-bezier(0.2, 1, 0.4, 1) both;
    transform-origin: left;
  }
  .split span:first-child {
    border-top-left-radius: var(--pill);
    border-bottom-left-radius: var(--pill);
  }
  .split span:last-child {
    border-top-right-radius: var(--pill);
    border-bottom-right-radius: var(--pill);
  }
  .split__on {
    background: var(--ink);
  }
  .split__cash {
    flex: 1;
    background: var(--chart-cash);
  }
  .split__none {
    flex: 1;
    background: var(--oat);
  }
  .legend {
    margin-top: 12px;
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 8px 24px;
    font-size: 0.875rem;
  }
  .legend__i {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .legend b {
    font-weight: 600;
  }
  .sw {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 3px;
  }
  .sw--on {
    background: var(--ink);
  }
  .sw--cash {
    background: var(--chart-cash);
  }
  .minor {
    margin-top: 12px;
    font-size: 0.8125rem;
    line-height: 1.6;
    color: var(--ink2);
  }
  .best {
    margin-top: 10px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .best__row {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    font-size: 0.9375rem;
  }
  .best__row span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .best__row b {
    font-weight: 600;
  }
  .best__t {
    margin-top: 7px;
    height: 8px;
    border-radius: var(--pill);
    background: var(--oat);
  }
  .best__f {
    height: 8px;
    border-radius: var(--pill);
    background: var(--stroke);
    animation: fill 1s cubic-bezier(0.2, 1, 0.4, 1) both;
    transform-origin: left;
  }
  .hours {
    margin-top: 32px;
    padding-top: 24px;
    border-top: 1px solid var(--line);
  }
  .hours__h {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 12px;
    flex-wrap: wrap;
  }
  .hours__h span {
    font-size: 0.8125rem;
  }
  .vbars,
  .vlabels {
    display: grid;
    grid-template-columns: repeat(var(--n), minmax(0, 1fr));
    gap: 18px;
  }
  .vbars {
    margin-top: 14px;
    height: 150px;
    align-items: end;
    border-bottom: 1px solid var(--control);
  }
  .vbar {
    border-radius: 10px 10px 0 0;
    background: var(--chart);
    animation: grow 0.9s cubic-bezier(0.2, 1, 0.4, 1) both;
    transform-origin: bottom;
  }
  .vbar.is-top {
    background: var(--ink);
  }
  .vlabels {
    margin-top: 8px;
    text-align: center;
  }
  .vlabels span {
    font-size: 0.8125rem;
    color: var(--ink2);
    white-space: nowrap;
  }
  .vlabels .is-top {
    color: var(--ink);
    font-weight: 600;
  }
  @keyframes grow {
    from {
      transform: scaleY(0);
    }
    to {
      transform: scaleY(1);
    }
  }
  @keyframes fill {
    from {
      transform: scaleX(0);
    }
    to {
      transform: scaleX(1);
    }
  }
  @media (max-width: 900px) {
    .sgrid {
      grid-template-columns: minmax(0, 1fr);
    }
    .vbars,
    .vlabels {
      gap: 8px;
    }
  }
  @media (max-width: 640px) {
    .gross {
      font-size: 2.75rem;
    }
    .kpis {
      grid-template-columns: 1fr 1fr;
    }
    .vlabels span {
      font-size: 0.8125rem;
      overflow: hidden;
    }
  }
</style>
