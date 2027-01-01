<script lang="ts">
  import { useEnglish } from '#lib/i18n/index.svelte.ts';
  // Staff shell (iPad): auth gate, left rail (brand, Orders / Sales / Menu, sign out).
  // Each page draws its own top bar with StaffHeader (live state, clock, banners).
  // Owns the live connection so the chime and board keep working on every staff page.
  import { onDestroy, onMount, tick } from 'svelte';
  import { afterNavigate, beforeNavigate, goto, pushState, replaceState } from '$app/navigation';
  import { clearGhosts } from '#lib/motion.ts';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { BRAND_FALLBACK, DEMO, isConfigured } from '#lib/config.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import Icon from '#lib/staff/components/Icon.svelte';
  import Toast from '#lib/staff/components/Toast.svelte';
  import { staff } from '#lib/staff/store.svelte.ts';
  import '#lib/staff/staff.css';

  let { children } = $props();
  /** The page scrolls in here, above the toast strip (the toast never covers a control). */
  let scroller = $state<HTMLElement | null>(null);

  beforeNavigate(() => clearGhosts());

  afterNavigate((nav) => {
    // a new staff page starts at its top (the scroller outlives the page)
    if (nav.from?.url.pathname !== nav.to?.url.pathname) scroller?.scrollTo({ top: 0 });
  });

  // Demo-only controls: loaded only in `--mode demo` builds (dead code otherwise).
  const demoBar =
    import.meta.env.MODE === 'demo' ? import('#lib/staff/components/DemoBar.svelte') : null;

  // one owner, one shared iPad: the staff screens are English only
  useEnglish(true);
  onDestroy(() => useEnglish(false));

  const available = isConfigured || DEMO;
  const loginPath = resolve('/staff/login');
  const isLogin = $derived(page.url.pathname === loginPath);
  const authed = $derived(!!staff.session?.isOwner);

  onMount(() => {
    if (available) void staff.init();
  });
  onDestroy(() => staff.stopLive());

  // Gate: no (or expired) owner session -> login. Signed in on /staff/login -> board.
  $effect(() => {
    if (!available) {
      if (!isLogin) void goto(resolve('/staff/login'), { replaceState: true });
      return;
    }
    if (!staff.ready) return;
    if (!authed && !isLogin) {
      const next = page.url.pathname + page.url.search;
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- loginPath comes from resolve(); only a query string is appended
      void goto(`${loginPath}?next=${encodeURIComponent(next)}`, { replaceState: true });
    } else if (authed && isLogin && !page.url.searchParams.has('reset')) {
      const raw = page.url.searchParams.get('next') ?? '';
      // Only same-app /staff paths are accepted (no open redirect).
      const next = raw.startsWith('/staff') && !raw.startsWith('//') ? raw : resolve('/staff');
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- validated /staff path or resolve()
      void goto(next, { replaceState: true });
    }
  });

  // Back must never leave the app (a single history entry drops the owner on a blank
  // page). The entry below the staff pages is marked; landing on it steps forward again.
  // Back between staff pages and Back closing a sheet work as usual.
  let armed = false;
  $effect(() => {
    if (!authed || isLogin) {
      armed = false;
      return;
    }
    const atBase = !!page.state.staffBase;
    void tick().then(() => {
      if (atBase) pushState('', {});
      else if (!armed) replaceState('', { ...page.state, staffBase: true });
      armed = true;
    });
  });

  $effect(() => {
    if (authed && !isLogin) staff.startLive();
    else if (!authed) staff.reset();
  });

  const nav = [
    { path: '/staff', label: 'staff.orders', icon: 'receipt' },
    { path: '/staff/stats', label: 'staff.stats', icon: 'chart' },
    { path: '/staff/menu', label: 'staff.menu', icon: 'cup' },
    { path: '/staff/payments', label: 'staff.pay.title', icon: 'cash' }
  ] as const;

  async function logout(e: MouseEvent) {
    if (!staff.acceptTap(e)) return; // e.g. second tap of a double tap on a sheet's ×
    await staff.signOut();
  }
</script>

<svelte:head>
  <meta name="robots" content="noindex,nofollow" />
  <title
    >{DEMO ? `${t('demo.tag')} · ` : ''}{BRAND_FALLBACK.replace(/\s*\(.*\)$/, '')} — {t(
      'staff.owner'
    )}</title
  >
  <!-- Staff only (customer pages stay font-download free). display=swap: text shows at once. -->
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
  <link
    rel="stylesheet"
    href="https://fonts.googleapis.com/css2?family=Zen+Kaku+Gothic+New:wght@500;700&family=Noto+Sans:wght@400;500;600&display=swap"
  />
</svelte:head>

<div class="staff-root">
  {#if isLogin}
    {@render children()}
  {:else if !authed}
    <p class="sloading">{t('app.loading')}</p>
  {:else}
    <div class="staff">
      <nav class="rail" aria-label={t('staff.title')}>
        <!-- 88px rail: a trailing "(…)" note on the name is dropped here (full name on hover) -->
        <span class="rail__brand" title={staff.menu?.businessName}
          >{(staff.menu?.businessName || '…').replace(/\s*\(.*\)$/, '')}</span
        >
        {#if DEMO}<span class="demotag rail__demo">{t('demo.tag')}</span>{/if}
        <div class="rail__links">
          {#each nav as n (n.path)}
            <a
              href={resolve(n.path)}
              aria-current={page.url.pathname === resolve(n.path) ? 'page' : undefined}
              ><Icon name={n.icon} size={24} stroke={1.6} />{t(
                n.label
              )}{#if n.icon === 'receipt' && staff.counts.new}<span class="rail__dot"
                  ><span class="sr-only">{t('staff.newOrders', { n: staff.counts.new })}</span
                  ></span
                >{/if}{#if n.icon === 'cup' && staff.menu?.onlinePaused}<span
                  class="rail__dot rail__dot--paused"
                  data-testid="menu-paused-dot"
                  ><span class="sr-only">{t('staff.menuPaused')}</span></span
                >{/if}{#if n.icon === 'cash' && staff.attention}<span
                  class="rail__count"
                  data-testid="rail-pay-count">{staff.attention}</span
                >{/if}</a
            >
          {/each}
        </div>
        <button type="button" class="rail__out" aria-label={t('staff.signOut')} onclick={logout}
          ><Icon name="logout" size={22} stroke={1.6} /></button
        >
      </nav>
      <div class="scol">
        <div class="sscroll" bind:this={scroller} data-testid="board-scroll">
          {#if demoBar}{#await demoBar then m}<m.default />{/await}{/if}
          <main class="smain">{@render children()}</main>
        </div>
        <Toast />
      </div>
    </div>
  {/if}
</div>

<style>
  .sloading {
    padding: 40px;
    color: var(--ink2);
  }
  /* One screen tall: the column scrolls inside, and the toast strip (when there is a
     toast) takes its own row under it instead of floating over the cards. */
  .staff {
    display: grid;
    grid-template-columns: var(--rail) minmax(0, 1fr);
    height: 100vh;
    height: 100dvh;
  }
  .rail {
    position: sticky;
    top: 0;
    height: 100vh;
    height: 100dvh;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 30px 0 24px;
    background: var(--surface);
    border-right: 1px solid var(--line);
    overflow-y: auto;
  }
  .rail__brand {
    width: 88px;
    font-family: var(--font-head);
    font-weight: 700;
    font-size: 0.9375rem;
    line-height: 1.4;
    letter-spacing: 0.18em;
    padding-left: 0.18em;
    text-align: center;
    text-transform: uppercase;
    overflow-wrap: anywhere;
  }
  .rail__demo {
    margin-top: 10px;
  }
  .rail__links {
    margin-top: 36px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .rail__links a {
    position: relative;
    width: 80px;
    height: 76px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    border-radius: var(--radius);
    color: var(--ink2);
    font-size: 0.8125rem;
    text-decoration: none;
    transition: background 0.18s ease;
  }
  .rail__links a:active {
    background: var(--oat);
  }
  .rail__links a[aria-current='page'] {
    background: var(--bg);
    color: var(--ink);
    font-weight: 600;
  }
  .rail__dot {
    position: absolute;
    top: 12px;
    right: 18px;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
  }
  .rail__count {
    position: absolute;
    top: 6px;
    right: 8px;
    min-width: 22px;
    height: 22px;
    padding: 0 6px;
    display: grid;
    place-items: center;
    border-radius: var(--pill);
    background: var(--accent);
    color: #fff;
    font-weight: 700;
    font-size: 0.8125rem;
  }
  /* online orders paused: a bigger amber ring, not the red "new orders" dot */
  .rail__dot--paused {
    top: 9px;
    right: 15px;
    width: 12px;
    height: 12px;
    border: 3px solid var(--amber);
    background: var(--surface);
  }
  .rail__out {
    margin-top: auto;
    width: 56px;
    height: 56px;
    flex: none;
    display: grid;
    place-items: center;
    border-radius: 50%;
    color: var(--ink2);
  }
  .rail__out:active {
    background: var(--oat);
  }
  .scol {
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .sscroll {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .smain {
    flex: 1;
    min-width: 0;
    padding: 28px 36px 48px;
  }
  /* iPad portrait keeps the rail; only very narrow windows (Split View, 200% text)
     move the nav to a bar across the top. */
  @media (max-width: 640px) {
    .staff {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr);
    }
    .rail {
      position: static;
      height: auto;
      flex-direction: row;
      gap: 8px;
      padding: 8px 12px;
      border-right: 0;
      border-bottom: 1px solid var(--line);
    }
    .rail__brand,
    .rail__demo {
      display: none;
    }
    .rail__links {
      margin-top: 0;
      flex: 1;
      flex-direction: row;
    }
    .rail__links a {
      flex: 1;
      width: auto;
      height: 64px;
    }
    .rail__out {
      margin-top: 0;
    }
    .smain {
      padding: 20px 16px 96px;
    }
  }
</style>
