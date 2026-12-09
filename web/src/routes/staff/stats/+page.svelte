<script lang="ts">
  // Sales for a business day (default today) + CSV export of that day's orders.
  import { t } from '#lib/i18n/index.svelte.ts';
  import { formatSen } from '#lib/shared.ts';
  import Icon from '#lib/staff/components/Icon.svelte';
  import { csvFilename, downloadText, ordersCsv } from '#lib/staff/export.ts';
  import { hourOf } from '#lib/staff/format.ts';
  import { errorMessage, staff } from '#lib/staff/store.svelte.ts';
  import { StaffError, type DayStats } from '#lib/staff/types.ts';

  let date = $state('');
  let stats = $state<DayStats | null>(null);
  let failed = $state(false);
  let exporting = $state(false);
  let seq = 0;

  const day = $derived(date || staff.today);
  const isToday = $derived(day === staff.today);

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

  const top = $derived(stats?.top_items.slice(0, 6) ?? []);
  const maxQty = $derived(Math.max(1, ...top.map((x) => x.qty)));
  const hours = $derived.by(() => {
    const byH = new Map((stats?.by_hour ?? []).map((h) => [h.hour, h.sales_sen]));
    const nowH = hourOf(staff.now, staff.tz);
    const keys = [...byH.keys()];
    const lo = Math.min(8, ...keys, isToday ? nowH : 8);
    const hi = Math.max(18, ...keys, isToday ? nowH : 18);
    const out: { hour: number; sen: number; now: boolean }[] = [];
    for (let h = lo; h <= hi; h++)
      out.push({ hour: h, sen: byH.get(h) ?? 0, now: isToday && h === nowH });
    return out;
  });
  const maxH = $derived(Math.max(1, ...hours.map((h) => h.sen)));
  const pct = (n: number, max: number) => `${Math.round((n * 100) / max)}%`;
</script>

<div class="headrow">
  <div>
    <h1>{isToday ? t('stats.today') : t('stats.title')}</h1>
  </div>
  <div class="tools">
    <label class="datef"
      ><span class="label">{t('stats.date')}</span><input
        type="date"
        value={day}
        max={staff.today}
        data-testid="stats-date"
        onchange={(e) => (date = e.currentTarget.value)}
      /></label
    >
    <button
      type="button"
      class="btn"
      data-testid="export-csv"
      disabled={exporting}
      onclick={exportCsv}><Icon name="download" size={20} />{t('stats.export')}</button
    >
  </div>
</div>

{#if failed}
  <p class="placeholder err">{t('stats.loadError')}</p>
{:else if !stats}
  <p class="placeholder">{t('app.loading')}</p>
{:else}
  <div class="kpis" data-testid="kpis">
    <div class="kpi">
      <div class="label">{t('stats.sales')}</div>
      <div class="kpi__v" data-testid="kpi-sales">{formatSen(stats.gross_sen)}</div>
    </div>
    <div class="kpi">
      <div class="label">{t('stats.orders')}</div>
      <div class="kpi__v" data-testid="kpi-orders">{stats.order_count}</div>
    </div>
    <div class="kpi">
      <div class="label">{t('stats.avg')}</div>
      <div class="kpi__v">{formatSen(stats.avg_sen)}</div>
    </div>
  </div>

  <div class="split panel">
    <div class="split__bar" aria-hidden="true">
      <span style:width={pct(stats.online_sen, Math.max(1, stats.gross_sen))}></span>
    </div>
    <div class="split__legend">
      <div>
        <span class="sw sw--online"></span><b>{t('stats.online')}</b>
        {formatSen(stats.online_sen)}
        <span class="note"
          >{t('stats.split', {
            tng: formatSen(stats.tng_sen),
            fpx: formatSen(stats.fpx_sen)
          })}</span
        >
      </div>
      <div>
        <span class="sw sw--cash"></span><b>{t('stats.cash')}</b>
        {formatSen(stats.cash_sen)}
      </div>
    </div>
    {#if stats.cash_pending_count}
      <p class="err">
        {t('stats.cashPending', {
          n: stats.cash_pending_count,
          total: formatSen(stats.cash_pending_sen)
        })}
      </p>
    {/if}
    {#if stats.cancelled_count}
      <p class="note">
        {t('stats.cancelled', { n: stats.cancelled_count, total: formatSen(stats.cancelled_sen) })}
      </p>
    {/if}
  </div>

  <div class="statgrid">
    <section class="panel">
      <h2 class="label">{t('stats.best')}</h2>
      {#each top as x (x.name)}
        <div class="hbar">
          <span class="hbar__n">{x.name}</span>
          <span class="hbar__q">{x.qty}</span>
          <div class="hbar__t"><div class="hbar__f" style:width={pct(x.qty, maxQty)}></div></div>
        </div>
      {:else}
        <p class="note">{t('stats.noSales')}</p>
      {/each}
      {#if top.length}<p class="note">{t('stats.bestUnit')}</p>{/if}
    </section>
    <section class="panel">
      <h2 class="label">{t('stats.byHour')}</h2>
      <div
        class="vbars"
        role="img"
        aria-label="{t('stats.byHour')}: {hours
          .filter((h) => h.sen)
          .map((h) => `${String(h.hour).padStart(2, '0')}:00 ${formatSen(h.sen)}`)
          .join(', ')}"
      >
        {#each hours as h (h.hour)}
          <div class="vbar">
            <div class="vbar__f" class:is-now={h.now} style:height={pct(h.sen, maxH)}></div>
          </div>
        {/each}
      </div>
      <div class="vlabels" aria-hidden="true">
        {#each hours as h (h.hour)}<span>{h.hour}</span>{/each}
      </div>
    </section>
  </div>
{/if}

<style>
  .headrow {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    gap: 12px;
    flex-wrap: wrap;
    margin-bottom: 16px;
  }
  h1 {
    font-size: 22px;
    font-weight: 500;
  }
  .tools {
    display: flex;
    align-items: flex-end;
    gap: 12px;
  }
  .datef {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .datef input {
    min-height: 48px;
    padding: 0 12px;
    border: 1px solid var(--line);
    border-radius: var(--r);
    background: var(--surface);
    font-size: 16px;
  }
  .kpis {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--r);
  }
  .kpi {
    padding: 16px;
    border-right: 1px solid var(--line);
    min-width: 0;
  }
  .kpi:last-child {
    border-right: 0;
  }
  .kpi__v {
    font-size: 26px;
    font-weight: 500;
    line-height: 1.2;
    margin-top: 6px;
  }
  .panel {
    margin-top: 16px;
  }
  .panel h2 {
    margin-bottom: 16px;
  }
  .split__bar {
    height: 12px;
    background: var(--beige);
    border-radius: 2px;
    overflow: hidden;
  }
  .split__bar span {
    display: block;
    height: 100%;
    background: var(--ink);
  }
  .split__legend {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 32px;
    margin-top: 12px;
  }
  .split__legend b {
    font-weight: 500;
  }
  .sw {
    display: inline-block;
    width: 12px;
    height: 12px;
    border-radius: 2px;
    margin-right: 6px;
    vertical-align: -1px;
  }
  .sw--online {
    background: var(--ink);
  }
  .sw--cash {
    background: var(--beige);
    border: 1px solid var(--line);
  }
  .split .err,
  .split .note {
    margin-top: 8px;
  }
  .statgrid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
    gap: 0 16px;
  }
  .hbar {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 40px;
    gap: 4px 12px;
    align-items: center;
    margin-bottom: 14px;
  }
  .hbar__n {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .hbar__q {
    text-align: right;
    font-weight: 500;
    grid-row: span 2;
  }
  .hbar__t {
    height: 8px;
    background: var(--beige);
    border-radius: 1px;
  }
  .hbar__f {
    height: 100%;
    background: var(--kraft);
    border-radius: 1px;
  }
  .vbars {
    display: flex;
    align-items: flex-end;
    gap: 6px;
    height: 160px;
    border-bottom: 1px solid var(--ink);
  }
  .vbar {
    flex: 1;
    height: 100%;
    display: flex;
    align-items: flex-end;
    justify-content: center;
  }
  .vbar__f {
    width: 100%;
    max-width: 28px;
    background: var(--kraft);
    border-radius: 1px 1px 0 0;
  }
  .vbar__f.is-now {
    background: var(--ink);
  }
  .vlabels {
    display: flex;
    gap: 6px;
    margin-top: 6px;
  }
  .vlabels span {
    flex: 1;
    text-align: center;
    font-size: 13px;
    color: var(--ink2);
  }
</style>
