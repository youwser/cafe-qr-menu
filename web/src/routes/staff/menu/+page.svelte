<script lang="ts">
  // Menu manager: prominent "Online ordering" switch (pause) + availability switch per item.
  import { t, tOr } from '#lib/i18n/index.svelte.ts';
  import { formatSen } from '#lib/shared.ts';
  import ConfirmDialog from '#lib/staff/components/ConfirmDialog.svelte';
  import Icon from '#lib/staff/components/Icon.svelte';
  import StaffHeader from '#lib/staff/components/StaffHeader.svelte';
  import Switch from '#lib/staff/components/Switch.svelte';
  import { staff } from '#lib/staff/store.svelte.ts';

  const menu = $derived(staff.menu);
  const groups = $derived(
    (menu?.categories ?? []).map((c) => ({
      ...c,
      items: (menu?.items ?? []).filter((i) => i.category_id === c.id && i.active)
    }))
  );
  const total = $derived((menu?.items ?? []).filter((i) => i.active).length);
  const out = $derived((menu?.items ?? []).filter((i) => i.active && i.sold_out).length);

  // Pausing turns customers away, so it asks first; turning back on is one tap.
  let confirmPause = $state(false);
  function onOnline(open: boolean) {
    if (open) void staff.setOnlinePaused(false, { toast: true });
    else confirmPause = true;
  }
</script>

<StaffHeader title={t('staff.menu')}>
  {#if menu}<span class="counts">{t('menuMgr.counts', { out, n: total })}</span>{/if}
</StaffHeader>

{#if !menu}
  <p class="loading">{t('app.loading')}</p>
{:else}
  <section
    class="pause"
    class:is-paused={menu.onlinePaused}
    aria-labelledby="pause-h"
    data-testid="pause-panel"
    data-paused={menu.onlinePaused}
  >
    <div class="pause__row">
      <span class="pause__ic"
        ><Icon
          name={menu.onlinePaused ? 'pause' : 'qr'}
          size={menu.onlinePaused ? 24 : 28}
          stroke={menu.onlinePaused ? 2 : 1.5}
        /></span
      >
      <div class="pause__t">
        <h2 id="pause-h">{t('menuMgr.online')}</h2>
        {#if menu.onlinePaused}
          <p class="pause__state"><span class="s-dot s-dot--fade"></span>{t('menuMgr.paused')}</p>
        {:else}
          <p>{t('menuMgr.onlineOpenSub')}</p>
        {/if}
      </div>
      <!-- checked = online ordering open -->
      <Switch
        size="big"
        checked={!menu.onlinePaused}
        label={t('menuMgr.online')}
        onLabel={t('menuMgr.open')}
        offLabel={t('menuMgr.paused')}
        testid="pause-switch"
        onchange={onOnline}
      />
    </div>
    {#if menu.onlinePaused}<p class="pause__more">{t('menuMgr.onlinePausedSub')}</p>{/if}
  </section>
  {#if menu.onlinePaused}<p class="pause__foot">{t('menuMgr.pausedFoot')}</p>{/if}

  <div class="mgrgrid">
    {#each groups as g (g.id)}
      {#if g.items.length}
        <section class="mgr" aria-labelledby="cat-{g.id}">
          <h2 class="s-eyebrow" id="cat-{g.id}">{tOr(`cat.${g.id}`, g.name)}</h2>
          {#each g.items as item (item.id)}
            <div
              class="mrow"
              class:is-out={item.sold_out}
              data-testid="menu-row"
              data-item-id={item.id}
            >
              <div class="mrow__t">
                <b>{item.name}</b>
                <span>{formatSen(item.price_sen)}</span>
              </div>
              <Switch
                checked={!item.sold_out}
                label="{item.name}: {t('menuMgr.available')}"
                onLabel={t('menuMgr.available')}
                offLabel={t('menuMgr.soldOut')}
                testid="soldout-{item.id}"
                onchange={(available) => staff.setSoldOut(item.id, !available)}
              />
            </div>
          {/each}
        </section>
      {/if}
    {/each}
  </div>
{/if}

<ConfirmDialog
  open={confirmPause}
  title={t('menuMgr.pauseTitle')}
  confirmLabel={t('menuMgr.pauseConfirm')}
  cancelLabel={t('menuMgr.pauseKeep')}
  onconfirm={(e) => {
    if (!staff.acceptTap(e)) return;
    confirmPause = false;
    void staff.setOnlinePaused(true, { toast: true });
  }}
  oncancel={(e) => {
    staff.acceptTap(e);
    confirmPause = false;
  }}
>
  <p>{t('menuMgr.pauseBody')}</p>
</ConfirmDialog>

<style>
  .counts {
    font-size: 0.875rem;
    color: var(--ink2);
  }
  .loading {
    margin-top: 24px;
    color: var(--ink2);
  }
  .pause {
    margin-top: 24px;
    padding: 22px 28px;
    border-radius: var(--radius-lg);
    background: var(--surface);
    box-shadow: var(--shadow-soft);
    transition: background 0.25s ease;
  }
  .pause.is-paused {
    background: var(--caramel);
    box-shadow: none;
  }
  .pause__row {
    display: flex;
    align-items: center;
    gap: 20px;
  }
  .pause__ic {
    width: 56px;
    height: 56px;
    flex: none;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: var(--sage);
    color: var(--moss-2);
  }
  .pause.is-paused .pause__ic {
    background: var(--surface);
    color: var(--stroke);
  }
  .pause__t {
    flex: 1;
    min-width: 0;
  }
  .pause__t h2 {
    font-family: var(--font-head);
    font-size: 1.5rem;
    font-weight: 500;
    line-height: 1.3;
  }
  .pause__t p {
    margin-top: 4px;
    font-size: 0.9375rem;
    color: var(--ink2);
  }
  .pause__t .pause__state {
    display: flex;
    align-items: center;
    gap: 8px;
    font-weight: 600;
    color: var(--ink3);
  }
  .pause__state .s-dot {
    background: var(--label);
    border: 0;
  }
  .pause__more {
    margin-top: 20px;
    padding-top: 16px;
    border-top: 1px solid var(--caramel-line);
    font-size: 0.9375rem;
    line-height: 1.55;
  }
  .pause__foot {
    margin: 18px 4px 0;
    font-size: 0.8125rem;
    color: var(--ink2);
  }
  .mgrgrid {
    margin-top: 36px;
    columns: 2 300px;
    column-gap: 56px;
  }
  .mgr {
    break-inside: avoid;
    padding-bottom: 32px;
  }
  .mgr h2 {
    margin-bottom: 6px;
  }
  .mrow {
    display: flex;
    align-items: center;
    gap: 16px;
    min-height: 64px;
    border-bottom: 1px solid var(--line);
  }
  .mrow:last-child {
    border-bottom: 0;
  }
  .mrow__t {
    flex: 1;
    min-width: 0;
    line-height: 1.4;
  }
  .mrow__t b {
    display: block;
    font-size: 1rem;
    font-weight: 500;
  }
  .mrow__t span {
    display: block;
    font-size: 0.8125rem;
    color: var(--ink2);
  }
  /* Sold out: muted name but still AA; the switch says "Sold out". No opacity. */
  .mrow.is-out .mrow__t b {
    color: var(--ink2);
  }
  @media (max-width: 640px) {
    .pause {
      padding: 18px;
    }
    .pause__row {
      flex-wrap: wrap;
      gap: 14px;
    }
  }
</style>
