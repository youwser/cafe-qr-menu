<script lang="ts">
  // Customer menu — PLACEHOLDER. Proves data + pricing + i18n wiring only.
  // Feature agents: build the full menu UI (search, sticky categories, item sheet).
  import { onMount } from 'svelte';
  import { fetchMenu, type Menu } from '#lib/api/public.ts';
  import { BRAND_FALLBACK, isConfigured } from '#lib/config.ts';
  import { t, tOr } from '#lib/i18n/index.svelte.ts';
  import { formatSen } from '#lib/shared.ts';

  let menu = $state<Menu | null>(null);
  let failed = $state(false);

  const brand = $derived(menu?.settings?.business_name ?? BRAND_FALLBACK);
  const sections = $derived(
    (menu?.categories ?? []).map((c) => ({
      ...c,
      items: (menu?.items ?? []).filter((i) => i.category_id === c.id)
    }))
  );

  async function load() {
    failed = false;
    try {
      menu = await fetchMenu();
    } catch {
      failed = true;
    }
  }

  onMount(() => {
    if (isConfigured) void load();
  });
</script>

<svelte:head><title>{brand}</title></svelte:head>

<main class="cust">
  <header class="hdr">
    <h1 class="brand">{brand}</h1>
    <p class="tag">{t('app.takeaway')}</p>
  </header>

  {#if !isConfigured}
    <p class="placeholder" data-testid="not-configured">{t('app.notConfigured')}</p>
  {:else if failed}
    <div class="placeholder">
      <p>{t('menu.loadError')}</p>
      <button class="btn" onclick={load}>{t('app.retry')}</button>
    </div>
  {:else if !menu}
    <p class="placeholder">{t('app.loading')}</p>
  {:else}
    {#if menu.settings?.online_paused}
      <p class="placeholder err">{t('menu.paused')}</p>
    {/if}
    {#each sections as sec (sec.id)}
      <section class="msec">
        <h2 class="label">{tOr(`cat.${sec.id}`, sec.name)}</h2>
        <ul>
          {#each sec.items as item (item.id)}
            <li class="item" class:out={item.sold_out}>
              <span>{item.name}</span>
              <span class="price">
                {item.sold_out ? t('menu.soldOut') : formatSen(item.price_sen)}
              </span>
            </li>
          {/each}
        </ul>
      </section>
    {/each}
    <p class="placeholder">{t('menu.footer')}</p>
  {/if}
</main>

<style>
  .hdr {
    padding: 24px 20px 16px;
  }
  .brand {
    font-size: 24px;
    font-weight: 500;
    letter-spacing: 0.05em;
    line-height: 1.2;
  }
  .tag {
    display: inline-block;
    margin-top: 10px;
    font-size: 14px;
    border: 1px solid var(--line);
    border-radius: var(--r);
    padding: 3px 10px;
    background: var(--surface);
  }
  .msec {
    padding: 24px 20px 4px;
  }
  .msec h2 {
    padding-bottom: 12px;
    border-bottom: 1px solid var(--line);
  }
  .item {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 0;
    border-bottom: 1px solid var(--line);
  }
  .item.out {
    opacity: 0.45;
  }
</style>
