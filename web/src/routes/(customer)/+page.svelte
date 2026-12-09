<script lang="ts">
  // Customer menu: header, search, "your order" pill, sticky category tabs with
  // scroll-spy, item rows (quick add / options sheet) and the cart bar.
  import { onMount, tick } from 'svelte';
  import { resolve } from '$app/paths';
  import { BRAND_FALLBACK } from '#lib/config.ts';
  import { loadCustomerApi } from '#lib/customer/api.ts';
  import { cart } from '#lib/customer/cart.svelte.ts';
  import { live } from '#lib/customer/live.svelte.ts';
  import { cartTotal, defaultOptions, matchesQuery, needsOptions } from '#lib/customer/menu.ts';
  import { menuStore } from '#lib/customer/menu.svelte.ts';
  import { recentOrders } from '#lib/customer/recent.svelte.ts';
  import { onResume } from '#lib/customer/resume.ts';
  import { blocked, settle } from '#lib/customer/tapguard.ts';
  import type { MenuItem } from '#lib/customer/types.ts';
  import type { CartLine } from '#lib/cart/cart.ts';
  import { t, tn, tOr } from '#lib/i18n/index.svelte.ts';
  import { pluralKey } from '#lib/i18n/translate.ts';
  import { formatSen } from '#lib/shared.ts';
  import { isTerminal } from '#lib/status.ts';
  import Banner from '#lib/customer/components/Banner.svelte';
  import BrandHeader from '#lib/customer/components/BrandHeader.svelte';
  import CartBar from '#lib/customer/components/CartBar.svelte';
  import CategoryTabs from '#lib/customer/components/CategoryTabs.svelte';
  import Icon from '#lib/customer/components/Icon.svelte';
  import ItemRow from '#lib/customer/components/ItemRow.svelte';
  import ItemSheet from '#lib/customer/components/ItemSheet.svelte';
  import SearchBox from '#lib/customer/components/SearchBox.svelte';

  let q = $state('');
  let sheetItem = $state<MenuItem | null>(null);
  let activeCat = $state<string | null>(null);

  const menu = $derived(menuStore.menu);
  const brand = $derived(menu?.settings?.business_name ?? BRAND_FALLBACK);
  const catLabel = (c: { id: string; name: string }) => tOr(`cat.${c.id}`, c.name);

  const sections = $derived(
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

  const resultCount = $derived(sections.reduce((n, s) => n + s.items.length, 0));
  // "Popular today" chips on the no-results card (static picks; shown if on the menu).
  const POPULAR = ['spanish', 'kopipeng', 'tehtarik', 'croissant'];
  const popular = $derived(
    POPULAR.map((id) => menuStore.byId.get(id)).filter((i): i is MenuItem => !!i && !i.sold_out)
  );

  const total = $derived(menuStore.catalog ? cartTotal(cart.lines, menuStore.catalog) : 0);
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
    const msg = t('menu.added', { n: line.qty, name });
    live.showToast(msg);
    live.announce(`${msg}. ${tn('cart.items', cart.count)}, ${formatSen(total)}`);
    return true;
  }

  function open(item: MenuItem) {
    if (blocked()) return;
    if (item.sold_out) {
      live.showToast(t('menu.isSoldOut', { name: item.name }));
      return;
    }
    sheetItem = item;
  }

  function quickAdd(item: MenuItem) {
    if (item.sold_out || blocked()) return;
    addLine({ item_id: item.id, qty: 1, options: defaultOptions(item), note: null }, item.name);
  }

  async function submitSheet(line: CartLine) {
    const item = sheetItem;
    if (!item) return;
    if (addLine(line, item.name)) sheetItem = null;
    await tick();
  }

  // ---- "your order" pill -----------------------------------------------------------
  async function refreshPill() {
    const latest = recentOrders.list.find((r) => !isTerminal(r.status));
    if (!latest) return;
    try {
      const api = await loadCustomerApi();
      const o = await api.getOrderStatus(latest.token);
      if (o) recentOrders.update(latest.token, { orderNo: o.order_no, status: o.status });
    } catch {
      /* keep the last known status */
    }
  }

  onMount(() => {
    void menuStore.ensureFresh();
    void refreshPill();
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(spy);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    const stopResume = onResume(() => {
      void menuStore.load();
      void refreshPill();
      recentOrders.reload();
      cart.reload();
    });
    return () => {
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(raf);
      stopResume();
    };
  });
</script>

<svelte:head><title>{brand}</title></svelte:head>

<main class="cust">
  <BrandHeader name={brand} paused={menu ? menuStore.paused : null} />

  {#if menuStore.notConfigured}
    <p class="placeholder" data-testid="not-configured">{t('app.notConfigured')}</p>
  {:else if menuStore.failed}
    <div class="state">
      <p>{t('menu.loadError')}</p>
      <button class="btn" onclick={() => menuStore.load()}>{t('app.retry')}</button>
    </div>
  {:else if !menu}
    <p class="state" aria-busy="true">{t('app.loading')}</p>
  {:else}
    {#if menuStore.paused}
      <div class="pad">
        <Banner icon="pause" title={t('menu.pausedTitle')} testid="paused-banner">
          {t('menu.paused')}
        </Banner>
      </div>
    {/if}

    <SearchBox bind:value={q} />

    {#if pill}
      <a
        class="pill"
        href={resolve('/(customer)/order/[token]', { token: pill.token })}
        data-testid="order-pill"
      >
        <span>{t('menu.pill', { no: `#${pill.orderNo}`, status: t(`status.${pill.status}`) })}</span
        >
        <Icon name="next" size={20} />
      </a>
    {/if}

    {#if q.trim() && resultCount > 0}
      <p class="results" aria-live="polite" data-testid="result-count">
        {t(pluralKey('menu.results', resultCount), { n: resultCount, q: q.trim() })}
      </p>
    {/if}

    <CategoryTabs cats={sections} active={activeCat} onpick={pickCat} />

    {#each sections as sec (sec.id)}
      <section class="msec" id={`sec-${sec.id}`} aria-labelledby={`h-${sec.id}`}>
        <div class="msec__h">
          <h2 class="label" id={`h-${sec.id}`}>{sec.label}</h2>
          <span class="msec__n">{sec.items.length}</span>
        </div>
        <ul>
          {#each sec.items as item (item.id)}
            <ItemRow
              {item}
              inCart={cart.qtyOf(item.id)}
              quickAdd={!needsOptions(item)}
              onopen={open}
              onadd={quickAdd}
            />
          {/each}
        </ul>
      </section>
    {:else}
      <div class="noresults" data-testid="no-results" aria-live="polite">
        <span class="noresults__ic"><Icon name="search" size={24} /></span>
        <b>{t('menu.noResults', { q: q.trim() })}</b>
        <p>{t('menu.noResultsSub')}</p>
        <button type="button" class="btn" onclick={() => (q = '')}
          ><Icon name="close" size={18} />{t('menu.clearSearch')}</button
        >
        {#if popular.length}
          <h2 class="label popular">{t('menu.popular')}</h2>
          <ul class="chips">
            {#each popular as p (p.id)}
              <li>
                <button
                  type="button"
                  class="chip"
                  onclick={() => {
                    q = '';
                    open(p);
                  }}>{p.name}</button
                >
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    {/each}

    <p class="foot">{t('menu.footer')}</p>
  {/if}
</main>

<CartBar count={cart.count} totalSen={total} />

{#if menuStore.catalog && menu}
  <ItemSheet
    item={sheetItem}
    catalog={menuStore.catalog}
    options={menu.options}
    onclose={() => (sheetItem = null)}
    onsubmit={submitSheet}
  />
{/if}

<style>
  .pad {
    padding: 0 20px 16px;
  }
  .state {
    margin: 24px 20px;
    display: grid;
    gap: 12px;
    justify-items: start;
    color: var(--ink2);
  }
  .pill {
    margin: 0 20px 16px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 52px;
    padding: 8px 14px;
    border: 1px solid var(--ink);
    border-radius: var(--r);
    background: var(--surface);
    text-decoration: none;
    font-weight: 500;
  }
  .msec {
    padding: 28px 20px 4px;
    scroll-margin-top: -7px; /* + html scroll-padding-top 60px = under the 53px tabs */
  }
  .msec__h {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
    padding-bottom: 12px;
    border-bottom: 1px solid var(--line);
  }
  .msec__n {
    font-size: 13px;
    color: var(--ink2);
  }
  .noresults {
    padding: 56px 24px;
    text-align: center;
    color: var(--ink2);
    display: grid;
    gap: 8px;
    justify-items: center;
  }
  .noresults__ic {
    width: 64px;
    height: 64px;
    display: grid;
    place-items: center;
    border-radius: 50%;
    background: var(--beige);
    color: var(--ink2);
  }
  .popular {
    justify-self: stretch;
    margin-top: 24px;
    text-align: left;
  }
  .chips {
    justify-self: stretch;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .chip {
    min-height: 44px;
    padding: 0 16px;
    border: 1px solid var(--line);
    border-radius: 22px;
    background: var(--surface);
    font-size: 15px;
  }
  .results {
    margin: -4px 20px 12px;
    font-size: 14px;
    color: var(--muted);
  }
  .noresults b {
    color: var(--ink);
    font-weight: 500;
  }
  .noresults .btn {
    margin-top: 8px;
  }
  .foot {
    padding: 24px 20px 0;
    font-size: 14px;
    color: var(--ink2);
  }
</style>
