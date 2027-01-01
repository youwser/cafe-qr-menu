<script lang="ts">
  // Customer menu: wordmark row, search pill, "your order" pill, sticky category tabs
  // with scroll-spy, the "This week" card, hairline item lists (quick add / options
  // page) and the floating cart bar. While searching, results are grouped by category
  // and the tabs and featured card step aside. A failed load shows the offline screen,
  // which retries by itself when the connection comes back.
  import { onMount, tick } from 'svelte';
  import { preloadCode } from '$app/navigation';
  import { BRAND_FALLBACK, shopName } from '#lib/config.ts';
  import { refreshOrders, watchUnpaid } from '#lib/customer/basket.svelte.ts';
  import ClosedBanner from '#lib/customer/components/ClosedBanner.svelte';
  import PaidNotice from '#lib/customer/components/PaidNotice.svelte';
  import { cart } from '#lib/customer/cart.svelte.ts';
  import { addedMessage } from '#lib/customer/labels.ts';
  import { buzz, live } from '#lib/customer/live.svelte.ts';
  import {
    defaultOptions,
    matchesQuery,
    needsOptions,
    payableTotal,
    searchRank
  } from '#lib/customer/menu.ts';
  import { menuStore } from '#lib/customer/menu.svelte.ts';
  import { itemName, nameIn, type NameI18n } from '#lib/customer/names.ts';
  import { recentOrders } from '#lib/customer/recent.svelte.ts';
  import { onResume } from '#lib/customer/resume.ts';
  import { blocked, settle } from '#lib/customer/tapguard.ts';
  import type { MenuItem } from '#lib/customer/types.ts';
  import type { CartLine } from '#lib/cart/cart.ts';
  import { locale, t, tn, tOr } from '#lib/i18n/index.svelte.ts';
  import { pluralKey } from '#lib/i18n/translate.ts';
  import { formatSen } from '#lib/shared.ts';
  import Banner from '#lib/customer/components/Banner.svelte';
  import AboutSheet from '#lib/customer/components/AboutSheet.svelte';
  import BrandHeader from '#lib/customer/components/BrandHeader.svelte';
  import LegalLinks from '#lib/customer/components/LegalLinks.svelte';
  import SellerInfo from '#lib/customer/components/SellerInfo.svelte';
  import CartBar from '#lib/customer/components/CartBar.svelte';
  import FeaturedCard from '#lib/customer/components/FeaturedCard.svelte';
  import Hint from '#lib/customer/components/Hint.svelte';
  import { firstVisit } from '#lib/customer/hints.ts';
  import OfflineState from '#lib/customer/components/OfflineState.svelte';
  import CategoryTabs from '#lib/customer/components/CategoryTabs.svelte';
  import ItemRow from '#lib/customer/components/ItemRow.svelte';
  import ItemSheet from '#lib/customer/components/ItemSheet.svelte';
  import OrderPill from '#lib/customer/components/OrderPill.svelte';
  import PopularRow from '#lib/customer/components/PopularRow.svelte';
  import MenuSkeleton from '#lib/customer/components/MenuSkeleton.svelte';
  import MenuFreshness from '#lib/customer/components/MenuFreshness.svelte';
  import SearchBox from '#lib/customer/components/SearchBox.svelte';

  let q = $state('');
  let sheetItem = $state<MenuItem | null>(null);
  let activeCat = $state<string | null>(null);
  let online = $state(true);
  /** First visit on this phone: one-line tip above the menu (shown once). */
  let menuTip = $state(firstVisit('menu'));
  let aboutOpen = $state(false);

  /** The owner features a drink by putting it in this category ("This week" card). */
  const FEATURED_CATEGORY = 'special';

  const menu = $derived(menuStore.menu);
  const brand = $derived(menu?.settings?.business_name ?? BRAND_FALLBACK);
  // business info for the About sheet: only fields that are set (Q7)
  const info = $derived.by(() => {
    const s = menu?.settings;
    return {
      halal_status: s?.halal_status ?? null,
      halal_cert_no: s?.halal_cert_no ?? null,
      opening_hours: s?.opening_hours ?? null,
      location: s?.location ?? null,
      location_url: s?.location_url ?? null,
      contact_phone: s?.contact_phone ?? null
    };
  });
  const hasInfo = $derived(Object.entries(info).some(([k, v]) => k !== 'halal_status' && !!v));
  const catLabel = (c: { id: string; name: string; name_i18n?: NameI18n }) => {
    const own = nameIn(locale(), c.name, c.name_i18n);
    return own !== c.name ? own : tOr(`cat.${c.id}`, c.name);
  };

  const matching = $derived(
    (menu?.categories ?? [])
      .map((c) => ({
        id: c.id,
        label: catLabel(c),
        items: (menu?.items ?? []).filter(
          (i) => i.category_id === c.id && matchesQuery(i, q, catLabel(c))
        )
      }))
      .filter((s) => s.items.length > 0)
  );
  // searching: the drink they named comes first, and so does its category
  const sections = $derived.by(() => {
    if (!q.trim()) return matching;
    return matching
      .map((s) => {
        const ranked = s.items.map((item) => ({ item, rank: searchRank(item, q) }));
        ranked.sort((a, b) => a.rank - b.rank);
        return { ...s, items: ranked.map((r) => r.item), best: ranked[0]!.rank };
      })
      .sort((a, b) => a.best - b.best);
  });

  const searching = $derived(q.trim().length > 0);
  const featured = $derived(
    searching
      ? undefined
      : menu?.items.find((i) => i.category_id === FEATURED_CATEGORY && !i.sold_out)
  );

  /** "Popular" row: the owner's starred items that can be ordered now, in menu order. */
  const popularRow = $derived(
    searching ? [] : (menu?.items ?? []).filter((i) => i.featured && !i.sold_out)
  );

  const resultCount = $derived(sections.reduce((n, s) => n + s.items.length, 0));
  // "Popular today" chips on the no-results card (static picks; shown if on the menu).
  const POPULAR = ['spanish', 'kopipeng', 'tehtarik', 'croissant'];
  const popular = $derived(
    POPULAR.map((id) => menuStore.byId.get(id)).filter((i): i is MenuItem => !!i && !i.sold_out)
  );

  const total = $derived(menuStore.catalog ? payableTotal(cart.lines, menuStore.catalog) : 0);
  /** The cached menu is on screen: browse only until the fresh one lands (QC4-2). */
  const hold = $derived(menuStore.stale);
  const pill = $derived(recentOrders.pill);

  // ---- scroll-spy --------------------------------------------------------------
  let spyLockUntil = 0;
  function spy() {
    if (Date.now() < spyLockUntil || !sections.length) return;
    const line = Math.max(80, window.innerHeight * 0.3);
    let cur = sections[0]!.id;
    for (const s of sections) {
      const el = document.getElementById(`sec-${s.id}`);
      if (el && el.getBoundingClientRect().top <= line) cur = s.id;
    }
    // at the very bottom the last (short) section wins
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) {
      cur = sections.at(-1)!.id;
    }
    activeCat = cur;
  }

  $effect(() => {
    // keep the active tab valid when search filters sections
    if (!sections.some((s) => s.id === activeCat)) activeCat = sections[0]?.id ?? null;
  });

  function pickCat(id: string) {
    activeCat = id;
    spyLockUntil = Date.now() + 800;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    document
      .getElementById(`sec-${id}`)
      ?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }

  // ---- add to cart ---------------------------------------------------------------
  /**
   * The toast docks on the cart bar and the bar grows upwards for a moment (Q6): if the
   * row just tapped would end up under it, move the page up so the row stays in view.
   */
  async function keepRowClear(itemId: string) {
    await tick();
    const row = document.querySelector(`li[data-item-id="${CSS.escape(itemId)}"]`);
    if (!row) return;
    const dock = document.querySelector('[data-testid="bottom-bar"] [data-testid="toast"]');
    const bar = document.querySelector('[data-testid="cart-bar"]');
    const top = (dock ?? bar)?.getBoundingClientRect().top;
    if (top === undefined) return;
    const r = row.getBoundingClientRect();
    const over = r.bottom - (top - 8);
    // only a row the customer can see right now (not one far below or under the bar)
    if (over > 0 && r.top < top && r.top - over >= 0) {
      settle(); // the rows move under the finger
      window.scrollBy({ top: over, behavior: 'instant' });
    }
  }

  function addLine(line: CartLine, name: string) {
    const first = cart.count === 0;
    const r = cart.add(line);
    // The cart bar slides in at the bottom: if the tapped "+" is where it lands,
    // swallow the second tap of a double tap.
    const tapped = document.activeElement?.getBoundingClientRect();
    if (first && tapped && tapped.bottom > window.innerHeight - 100) settle();
    if (!r.ok) {
      live.showToast(t('checkout.limit'), 3000);
      live.announce(t('checkout.limit'));
      return false;
    }
    const msg = addedMessage(name, line.qty, line.options);
    live.showToast(msg);
    buzz();
    live.announce(`${msg}. ${tn('cart.items', cart.count)}, ${formatSen(total)}`);
    return true;
  }

  function open(item: MenuItem) {
    if (blocked()) return;
    if (item.sold_out) {
      live.showToast(t('menu.isSoldOut', { name: itemName(item) }));
      return;
    }
    sheetItem = item;
  }

  function quickAdd(item: MenuItem, opts: { fromRow?: boolean } = { fromRow: true }): boolean {
    if (item.sold_out || menuStore.paused || hold || blocked()) return false;
    const ok = addLine(
      { item_id: item.id, qty: 1, options: defaultOptions(item), note: null },
      itemName(item)
    );
    // only the menu row can end up under the cart bar (the Popular strip is at the top)
    if (ok && opts.fromRow) void keepRowClear(item.id);
    return ok;
  }

  /** "−" on a menu row: one less of the most recently added line of that item. */
  function less(item: MenuItem) {
    if (blocked()) return;
    let i = -1;
    cart.lines.forEach((l, n) => {
      if (l.item_id === item.id) i = n;
    });
    if (i < 0) return;
    const removing = cart.lines[i]!.qty === 1;
    cart.change(i, -1);
    if (removing) settle(); // the pill turns back into "+" under the finger
    const msg = t('menu.removedOne', { name: itemName(item) });
    live.showToast(msg);
    void keepRowClear(item.id);
    live.announce(
      cart.count ? `${msg}. ${tn('cart.items', cart.count)}, ${formatSen(total)}` : msg
    );
  }

  async function submitSheet(line: CartLine) {
    const item = sheetItem;
    if (!item || menuStore.paused || hold) return;
    if (addLine(line, itemName(item))) sheetItem = null;
    await tick();
  }

  // ---- offline: the pages a tap is likely to open next are fetched ahead ------------
  // ("View order" on a weak signal must not end on an error page). Only once there is
  // something to view, so a first visit downloads nothing extra.
  $effect(() => {
    if (cart.count > 0) void preloadCode('/(customer)/cart').catch(() => {});
  });
  $effect(() => {
    if (pill) void preloadCode('/(customer)/order/[token]').catch(() => {});
  });

  onMount(() => {
    void menuStore.ensureFresh();
    void refreshOrders();
    const stopWatch = watchUnpaid();
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(spy);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    online = navigator.onLine;
    const onOnline = () => {
      online = true;
      if (menuStore.failed) void menuStore.load(); // "we'll reconnect automatically"
      void refreshOrders();
    };
    const onOffline = () => (online = false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    const stopResume = onResume(() => {
      void menuStore.load();
      cart.sync();
      void refreshOrders();
    });
    const stopLive = menuStore.liveWhileVisible();
    return () => {
      stopLive();
      stopWatch();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      cancelAnimationFrame(raf);
      stopResume();
    };
  });
</script>

<svelte:head><title>{shopName(brand)}</title></svelte:head>

<main class="cust">
  <BrandHeader
    name={brand}
    paused={menu && !menuStore.failed ? menuStore.paused : null}
    offline={(menuStore.failed || menuStore.stale) && !online}
    closed={menuStore.closed}
    onabout={hasInfo && !menuStore.failed ? () => (aboutOpen = true) : undefined}
  />

  {#if menuStore.notConfigured}
    <p class="placeholder" data-testid="not-configured">{t('app.notConfigured')}</p>
  {:else if menuStore.failed}
    <OfflineState
      {online}
      count={cart.count}
      totalSen={menuStore.catalog ? total : null}
      onretry={() => menuStore.load()}
    />
  {:else if !menu}
    <MenuSkeleton />
  {:else}
    {#if menuStore.paused}
      <div class="pad">
        <Banner icon="pause" tone="info" title={t('menu.pausedTitle')} testid="paused-banner">
          {t('menu.paused')}
        </Banner>
      </div>
    {/if}

    {#if !menuStore.paused && menuStore.closed}
      <div class="pad"><ClosedBanner /></div>
    {/if}
    <div class="paidslot"><PaidNotice /></div>
    {#if cart.old !== null}
      <!-- rare, so not part of the first load; if it cannot load, the cart page still asks -->
      {#await import('#lib/customer/components/OldBasket.svelte') then m}
        <div class="pad"><m.default /></div>
      {:catch}<!-- offline -->{/await}
    {/if}

    <MenuFreshness />

    <SearchBox bind:value={q} />

    {#if pill && !searching}<div class="pillrow"><OrderPill /></div>{/if}

    {#if searching && resultCount > 0}
      <p class="results" aria-live="polite" data-testid="result-count">
        {t(pluralKey('menu.results', resultCount), { n: resultCount, q: q.trim() })}
      </p>
    {/if}

    {#if popularRow.length}
      <PopularRow
        items={popularRow}
        browse={menuStore.paused}
        {hold}
        onopen={open}
        onadd={(i) => quickAdd(i, { fromRow: false })}
      />
    {/if}

    <!-- after the Popular row (whose Add uses the defaults shown on each card): the tip
         is about the menu list below -->
    {#if menuTip && !searching && !menuStore.paused}
      <div class="tip">
        <Hint text={t('hint.menu')} testid="hint-menu" ondismiss={() => (menuTip = false)} />
      </div>
    {/if}

    {#if !searching}
      <CategoryTabs cats={sections} active={activeCat} onpick={pickCat} />
    {/if}

    {#if featured}
      <FeaturedCard
        item={featured}
        browse={menuStore.paused}
        {hold}
        quickAdd={!needsOptions(featured)}
        onopen={open}
        onadd={quickAdd}
      />
    {/if}

    {#each sections as sec (sec.id)}
      <section
        class="msec"
        class:is-search={searching}
        id={`sec-${sec.id}`}
        aria-labelledby={`h-${sec.id}`}
      >
        <div class="msec__h">
          <h2 class={searching ? 'eyebrow' : 'head msec__t'} id={`h-${sec.id}`}>{sec.label}</h2>
          {#if !searching}<span class="msec__n">{sec.items.length}</span>{/if}
        </div>
        <ul>
          {#each sec.items as item (item.id)}
            <ItemRow
              {item}
              {q}
              inCart={cart.qtyOf(item.id)}
              browse={menuStore.paused}
              {hold}
              quickAdd={!needsOptions(item)}
              onopen={open}
              onadd={quickAdd}
              onless={less}
            />
          {/each}
        </ul>
      </section>
    {:else}
      {#if !searching}
        <!-- nothing on the menu at all (every item switched off): not a search miss -->
        <div class="noresults up" data-testid="menu-empty" role="status">
          <h2 class="head">{t('menu.emptyTitle')}</h2>
          <p>{t('menu.empty')}</p>
        </div>
      {:else}
        <div class="noresults up" data-testid="no-results" aria-live="polite">
          <span class="disc noresults__disc">
            <svg
              class="sway"
              width="92"
              height="92"
              viewBox="0 0 48 48"
              fill="none"
              stroke="currentColor"
              stroke-width="1.1"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
              ><path d="M14 16h20l-3 24H17z" /><path d="M12.5 16h23" /><path d="M26 16l4-10" /><path
                d="M21 27c0-2.2 1.8-3.5 3.2-3.5s3 1.1 3 2.8c0 2.4-3.2 2.4-3.2 4.7"
              /><path d="M24 34.5v.2" /></svg
            >
          </span>
          <h2 class="head">{t('menu.noResults', { q: q.trim() })}</h2>
          <p>{t('menu.noResultsSub')}</p>
          <button type="button" class="pbtn pbtn--go" onclick={() => (q = '')}
            >{t('menu.clearSearch')}</button
          >
          {#if popular.length}
            <h2 class="eyebrow popular">{t('menu.popular')}</h2>
            <ul class="chips">
              {#each popular as p (p.id)}
                <li>
                  <button
                    type="button"
                    class="chip"
                    onclick={() => {
                      q = '';
                      open(p);
                    }}>{itemName(p)}</button
                  >
                </li>
              {/each}
            </ul>
          {/if}
        </div>
      {/if}
    {/each}

    {#if !searching && sections.length}
      <p class="foot">{t('menu.footer')}</p>
      <p class="foot foot--more" data-testid="allergen-note">{t('menu.allergens')}</p>
    {/if}
    {#if !searching}
      <footer class="foot" data-testid="site-foot">
        <SellerInfo name={menu.settings?.business_name} phone={menu.settings?.contact_phone} />
        <LegalLinks />
      </footer>
    {/if}
  {/if}
</main>

<!-- no menu to price the order with: the offline screen's "Order saved" card stands in -->
{#if !menuStore.failed}
  <CartBar count={cart.count} totalSen={total} paused={!!menu && menuStore.paused} />
{/if}

{#if hasInfo}
  <AboutSheet
    open={aboutOpen}
    name={brand.replace(/\s*\(.*\)\s*$/, '') || brand}
    {info}
    seller={menu?.settings?.business_name ?? null}
    sample={menuStore.demo}
    onclose={() => (aboutOpen = false)}
  />
{/if}

{#if menuStore.catalog && menu}
  <ItemSheet
    item={sheetItem}
    catalog={menuStore.catalog}
    options={menu.options}
    paused={menuStore.paused}
    {hold}
    onclose={() => (sheetItem = null)}
    onsubmit={submitSheet}
  />
{/if}

<style>
  .paidslot :global(.paid) {
    margin: 16px var(--gutter) 0;
  }
  .pad {
    padding: 24px var(--gutter) 0;
  }
  .tip {
    padding: 14px var(--gutter) 0;
  }
  .pillrow {
    margin: 16px var(--gutter) 0;
  }
  .results {
    margin: 30px var(--gutter) 0;
    font-size: 0.875rem;
    color: var(--ink2);
  }
  .msec {
    padding: 40px var(--gutter) 0;
    scroll-margin-top: 36px; /* + html scroll-padding-top: clear of the sticky tabs */
  }
  .msec.is-search {
    padding-top: 30px;
    animation: k-up 0.45s ease-out both;
  }
  .msec__h {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
    padding-bottom: 8px;
  }
  .msec__t {
    font-size: 1.1875rem;
    line-height: 1.3;
  }
  .msec__n {
    font-size: 0.8125rem;
    color: var(--ink2);
  }
  .noresults {
    padding: 0 32px;
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
  }
  .noresults__disc {
    width: 152px;
    height: 152px;
    margin-top: 56px;
  }
  .sway {
    transform-origin: 50% 90%;
    animation: sway 4s ease-in-out infinite;
  }
  @keyframes sway {
    0%,
    100% {
      transform: rotate(-4deg);
    }
    50% {
      transform: rotate(4deg);
    }
  }
  .noresults h2.head {
    margin-top: 36px;
    font-size: 1.5rem;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  .noresults p {
    max-width: 290px;
    margin-top: 10px;
    font-size: 0.9375rem;
    line-height: 1.6;
    color: var(--ink2);
  }
  .noresults .pbtn {
    margin-top: 28px;
    min-width: 200px;
  }
  .popular {
    align-self: stretch;
    margin: 52px -8px 0;
    text-align: left;
  }
  .chips {
    align-self: stretch;
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin: 14px -8px 0;
  }
  .chip {
    min-height: 44px;
    padding: 0 18px;
    border: 1px solid var(--control);
    border-radius: var(--pill);
    background: var(--surface);
    font-size: 0.875rem;
  }
  .foot.foot--more {
    padding-top: 0;
    margin-top: 4px;
  }
  .foot {
    padding: 28px var(--gutter) 0;
    font-size: 0.875rem;
    color: var(--ink2);
  }
</style>
