<script lang="ts">
  // Staff shell (iPad): auth gate, header (shift, connection, clock), side nav, banners.
  // Owns the live connection so the chime and board keep working on every staff page.
  import { onDestroy, onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { DEMO, isConfigured } from '#lib/config.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import Icon from '#lib/staff/components/Icon.svelte';
  import Toast from '#lib/staff/components/Toast.svelte';
  import { clockTime } from '#lib/staff/format.ts';
  import { staff } from '#lib/staff/store.svelte.ts';

  let { children } = $props();

  // Demo-only controls: loaded only in `--mode demo` builds (dead code otherwise).
  const demoBar =
    import.meta.env.MODE === 'demo' ? import('#lib/staff/components/DemoBar.svelte') : null;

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
    } else if (authed && isLogin) {
      const raw = page.url.searchParams.get('next') ?? '';
      // Only same-app /staff paths are accepted (no open redirect).
      const next = raw.startsWith('/staff') && !raw.startsWith('//') ? raw : resolve('/staff');
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- validated /staff path or resolve()
      void goto(next, { replaceState: true });
    }
  });

  $effect(() => {
    if (authed && !isLogin) staff.startLive();
    else if (!authed) staff.reset();
  });

  const nav = [
    { path: '/staff', label: 'staff.orders', icon: 'list' },
    { path: '/staff/stats', label: 'staff.stats', icon: 'chart' },
    { path: '/staff/menu', label: 'staff.menu', icon: 'menu' }
  ] as const;

  async function logout(e: MouseEvent) {
    if (!staff.acceptTap(e)) return; // e.g. second tap of a double tap on a sheet's ×
    await staff.signOut();
  }
</script>

<svelte:head>
  <meta name="robots" content="noindex" />
  <title>{DEMO ? `${t('demo.tag')} · ` : ''}{t('staff.title')}</title>
</svelte:head>

{#if isLogin}
  {@render children()}
{:else if !authed}
  <p class="placeholder">{t('app.loading')}</p>
{:else}
  <div class="staff">
    <header class="shdr">
      <div class="shdr__brand">
        <span class="brand">{staff.menu?.businessName || '…'}</span>
        {#if DEMO}<span class="demotag">{t('demo.tag')}</span>{/if}
      </div>
      <div class="shdr__r">
        <span
          class="conn conn--{staff.connection}"
          data-testid="conn-state"
          data-state={staff.connection}
          >{t(
            staff.connection === 'live'
              ? 'conn.live'
              : staff.connection === 'offline'
                ? 'conn.offline'
                : 'conn.connecting'
          )}</span
        >
        <span class="clock">{clockTime(staff.now, staff.tz)}</span>
        {#if staff.shiftStarted}
          <span class="shift-on" data-testid="shift-on"
            ><Icon name="bell" size={18} />{t('shift.on')}</span
          >
        {:else}
          <button
            type="button"
            class="btn btn--dark"
            data-testid="start-shift"
            onclick={() => staff.startShift()}
            ><Icon name="bell" size={18} />{t('shift.start')}</button
          >
        {/if}
        <button type="button" class="iconbtn" aria-label={t('staff.signOut')} onclick={logout}
          ><Icon name="logout" size={20} /></button
        >
      </div>
    </header>
    {#if demoBar}{#await demoBar then m}<m.default />{/await}{/if}

    {#if staff.reconnecting}
      <div class="banner banner--warn" role="status" data-testid="reconnecting">
        <Icon name="alert" size={20} /><span>{t('conn.reconnecting')}</span>
      </div>
    {/if}
    {#if !staff.shiftStarted}
      <div class="banner" data-testid="shift-reminder">
        <Icon name="bell" size={20} /><span>{t('shift.reminder')}</span>
        <button type="button" class="btn" onclick={() => staff.startShift()}
          >{t('shift.start')}</button
        >
      </div>
    {:else if staff.wake === 'unsupported' || staff.wake === 'denied' || !staff.soundOk}
      <div class="banner" role="status" data-testid="shift-warning">
        <Icon name="alert" size={20} /><span
          >{!staff.soundOk
            ? t('shift.soundOff')
            : staff.wake === 'unsupported'
              ? t('shift.wakeUnsupported')
              : t('shift.wakeDenied')}</span
        >
        {#if !staff.soundOk}
          <button type="button" class="btn" onclick={() => staff.startShift()}
            >{t('shift.start')}</button
          >
        {/if}
      </div>
    {/if}

    <div class="slayout">
      <nav class="snav" aria-label={t('staff.title')}>
        {#each nav as n (n.path)}
          <a
            href={resolve(n.path)}
            aria-current={page.url.pathname === resolve(n.path) ? 'page' : undefined}
            ><Icon name={n.icon} />{t(n.label)}{#if n.icon === 'list' && staff.counts.new}<span
                class="dot"
                aria-label="{staff.counts.new} {t('staff.col.new')}">{staff.counts.new}</span
              >{/if}</a
          >
        {/each}
      </nav>
      <main class="smain">{@render children()}</main>
    </div>
  </div>
  <Toast />
{/if}

<style>
  /* staff screens are read at arm's length: no text under 13px */
  .staff :global(.label) {
    font-size: 13px;
  }
  .staff {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
  }
  .shdr {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
    padding: 8px 16px 8px 20px;
    border-bottom: 1px solid var(--line);
    background: var(--surface);
  }
  .shdr__brand {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .brand {
    font-size: 19px;
    font-weight: 500;
    letter-spacing: 0.05em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .shdr__r {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .clock {
    font-size: 16px;
    color: var(--ink2);
    min-width: 44px;
  }
  .conn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 14px;
    color: var(--ink2);
  }
  .conn::before {
    content: '';
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--kraft);
  }
  .conn--live::before {
    background: #2e6b3a;
  }
  .conn--offline {
    color: var(--accent);
    font-weight: 500;
  }
  .conn--offline::before {
    background: var(--accent);
  }
  .shift-on {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 48px;
    padding: 0 12px;
    border: 1px solid var(--line);
    border-radius: var(--r);
    font-size: 15px;
  }
  .banner {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 20px;
    background: var(--surface);
    border-bottom: 1px solid var(--line);
    font-size: 15px;
  }
  .banner span {
    flex: 1;
  }
  .banner--warn {
    background: var(--accent);
    color: #fff;
    font-weight: 500;
    min-height: 56px;
  }
  .slayout {
    flex: 1;
    display: grid;
    grid-template-columns: 172px minmax(0, 1fr);
  }
  .snav {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 16px 10px;
    border-right: 1px solid var(--line);
    background: var(--surface);
  }
  .snav a {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 56px;
    padding: 0 12px;
    border-radius: var(--r);
    color: var(--ink2);
    text-decoration: none;
  }
  .snav a[aria-current='page'] {
    background: var(--bg);
    box-shadow: inset 0 0 0 1px var(--line);
    color: var(--ink);
    font-weight: 500;
  }
  .dot {
    margin-left: auto;
    min-width: 22px;
    height: 22px;
    padding: 0 6px;
    border-radius: 11px;
    background: var(--accent);
    color: #fff;
    font-size: 13px;
    font-weight: 600;
    display: inline-grid;
    place-items: center;
  }
  .smain {
    padding: 20px 20px 96px;
    min-width: 0;
  }
  @media (max-width: 860px) {
    .slayout {
      grid-template-columns: 1fr;
      /* nav keeps its height; spare space goes to main (else the tab bar grows while
         the board is short or loading, then jumps when orders arrive) */
      grid-template-rows: auto 1fr;
    }
    .snav {
      flex-direction: row;
      padding: 0;
      border-right: 0;
      border-bottom: 1px solid var(--line);
    }
    .snav a {
      flex: 1;
      justify-content: center;
      border-radius: 0;
      border-bottom: 2px solid transparent;
    }
    .snav a[aria-current='page'] {
      box-shadow: none;
      background: none;
      border-bottom-color: var(--ink);
    }
    .dot {
      margin-left: 0;
    }
  }
</style>
