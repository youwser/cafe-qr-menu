<script lang="ts">
  // Menu manager: prominent "Pause online orders" switch + sold-out switch per item.
  import { t, tOr } from '#lib/i18n/index.svelte.ts';
  import { formatSen } from '#lib/shared.ts';
  import Icon from '#lib/staff/components/Icon.svelte';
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
</script>

<div class="headrow">
  <div>
    <h1>{t('staff.menu')}</h1>
    <p class="note">{t('menuMgr.hint')}</p>
  </div>
  {#if menu}<span class="note">{t('menuMgr.counts', { out, n: total })}</span>{/if}
</div>

{#if !menu}
  <p class="placeholder">{t('app.loading')}</p>
{:else}
  <section
    class="pause"
    class:is-paused={menu.onlinePaused}
    aria-labelledby="pause-h"
    data-testid="pause-panel"
    data-paused={menu.onlinePaused}
  >
    <span class="pause__ic"><Icon name={menu.onlinePaused ? 'pause' : 'check'} size={26} /></span>
    <div class="pause__t">
      <h2 id="pause-h">
        {menu.onlinePaused ? t('menuMgr.onlinePaused') : t('menuMgr.onlineOpen')}
      </h2>
      <p>{menu.onlinePaused ? t('menuMgr.onlinePausedSub') : t('menuMgr.onlineOpenSub')}</p>
    </div>
    <!-- checked = online ordering open -->
    <Switch
      checked={!menu.onlinePaused}
      label={t('menuMgr.pause')}
      onLabel={t('menuMgr.open')}
      offLabel={t('menuMgr.paused')}
      testid="pause-switch"
      onchange={(open) => staff.setOnlinePaused(!open)}
    />
  </section>

  <div class="mgrgrid">
    {#each groups as g (g.id)}
      {#if g.items.length}
        <section class="mgr">
          <div class="mgr__cat">
            <h2 class="label">{tOr(`cat.${g.id}`, g.name)}</h2>
            <span class="note">{g.items.length}</span>
          </div>
          {#each g.items as item (item.id)}
            <div
              class="mrow"
              class:is-out={item.sold_out}
              data-testid="menu-row"
              data-item-id={item.id}
            >
              <div class="mrow__t">
                <b>{item.name}</b>
                <span class="note">{formatSen(item.price_sen)}</span>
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

<style>
  .headrow {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    margin-bottom: 16px;
  }
  h1 {
    font-size: 22px;
    font-weight: 500;
  }
  .pause {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 16px 16px 16px 20px;
    border: 2px solid var(--ink);
    border-radius: var(--r);
    background: var(--surface);
  }
  .pause.is-paused {
    border-color: var(--accent);
    background: #fbf1f2;
  }
  .pause__ic {
    width: 48px;
    height: 48px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: var(--ink);
    color: #fff;
    flex: none;
  }
  .pause.is-paused .pause__ic {
    background: var(--accent);
  }
  .pause__t {
    flex: 1;
    min-width: 0;
  }
  .pause__t h2 {
    font-size: 19px;
    font-weight: 500;
  }
  .pause.is-paused .pause__t h2 {
    color: var(--accent);
  }
  .pause__t p {
    color: var(--ink2);
    font-size: 15px;
  }
  .mgrgrid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
    gap: 16px;
    align-items: start;
    margin-top: 16px;
  }
  .mgr {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--r);
  }
  .mgr__cat {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 12px 16px 8px;
    border-bottom: 1px solid var(--line);
    background: var(--bg);
  }
  .mrow {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 4px 8px 4px 16px;
    border-bottom: 1px solid var(--line);
  }
  .mrow:last-child {
    border-bottom: 0;
  }
  .mrow__t {
    flex: 1;
    min-width: 0;
    line-height: 1.35;
  }
  .mrow__t b {
    font-weight: 500;
    display: block;
  }
  /* Sold out: muted but still readable (AA); the switch says "Sold out". No opacity. */
  .mrow.is-out {
    background: var(--bg);
  }
  .mrow.is-out .mrow__t b {
    color: var(--ink2);
  }
</style>
