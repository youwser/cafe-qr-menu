<script lang="ts">
  // Top bar of every staff page: title, optional live state + clock (board), page
  // controls, then the banners that must be seen wherever the owner is
  // (reconnecting on every page; shift warnings on the board).
  import type { Snippet } from 'svelte';
  import { t } from '#lib/i18n/index.svelte.ts';
  import { clock12 } from '../format.ts';
  import { staff } from '../store.svelte.ts';
  import Icon from './Icon.svelte';

  let {
    title,
    board = false,
    lead,
    after,
    below,
    children
  }: {
    title: string;
    /** Board page: live dot, clock and shift warnings. */
    board?: boolean;
    /** Before the title (e.g. a back button). */
    lead?: Snippet;
    /** Right after the title (e.g. the date picker on Sales). */
    after?: Snippet;
    /** Hangs under the fixed bar without taking room (e.g. "new orders below"). */
    below?: Snippet;
    /** Right-aligned controls. */
    children?: Snippet;
  } = $props();

  // said on every staff page; before Start shift only once the prompt is out of the way
  const soundOff = $derived(
    staff.shiftStarted ? !staff.soundOk : board && staff.shiftPromptDismissed
  );
  const warn = $derived(
    board && staff.shiftStarted
      ? staff.wake === 'unsupported'
        ? t('shift.wakeUnsupported')
        : staff.wake === 'denied'
          ? t('shift.wakeDenied')
          : ''
      : ''
  );
</script>

<!-- stays on screen when the page scrolls: title, live state, offline and sound bars -->
<div class="shead-stick" data-testid="sticky-head">
  <header class="shead">
    {@render lead?.()}
    <h1 class="s-h1">{title}</h1>
    {#if board}
      <span
        class="conn conn--{staff.connection}"
        data-testid="conn-state"
        data-state={staff.connection}
        ><span
          class="s-dot"
          class:s-dot--live={staff.connection === 'live'}
          class:s-dot--fade={staff.connection !== 'live'}
        ></span>{t(
          staff.connection === 'live'
            ? 'conn.live'
            : staff.connection === 'offline'
              ? 'conn.offline'
              : 'conn.connecting'
        )}</span
      >
      <span class="clock">{clock12(staff.now, staff.tz)}</span>
    {/if}
    {@render after?.()}
    {#if children}<div class="shead__acts">{@render children()}</div>{/if}
  </header>

  {#if staff.reconnecting}
    <div class="s-banner sbanner sbanner--offline" role="alert" data-testid="reconnecting">
      <span class="s-spin" aria-hidden="true"></span>
      <span class="sbanner__t"><b>{t('staff.offline.bar')}</b> {t('conn.reconnecting')}</span>
      {#if staff.lastSync}
        <span class="sbanner__aside"
          >{t('conn.lastUpdate', { time: clock12(staff.lastSync, staff.tz) })}</span
        >
      {/if}
    </div>
  {/if}
  {#if soundOff}
    <div
      class="s-banner sbanner sbanner--sound"
      role="status"
      data-testid={staff.shiftStarted ? 'shift-warning' : 'sound-off'}
    >
      <span class="sbanner__ic"><Icon name="alert" size={20} /></span>
      <span class="sbanner__t"><b>{t('staff.sound.off')}</b></span>
      <button
        type="button"
        class="s-btn sbanner__btn"
        onclick={(e) => {
          if (staff.acceptTap(e)) void staff.startShift();
        }}>{t('staff.sound.on')}</button
      >
    </div>
  {:else if warn}
    <div class="s-banner sbanner" role="status" data-testid="shift-warning">
      <span class="sbanner__ic"><Icon name="alert" size={20} /></span>
      <span class="sbanner__t">{warn}</span>
    </div>
  {/if}
  {@render below?.()}
</div>

<style>
  .shead-stick {
    position: sticky;
    top: 0;
    z-index: 10;
    margin: -28px -36px 0;
    padding: 20px 36px 8px;
    background: var(--bg);
  }
  @media (max-width: 640px) {
    .shead-stick {
      margin: -20px -16px 0;
      padding: 12px 16px 8px;
    }
  }
  .sbanner--offline {
    background: var(--accent);
    color: #fff;
  }
  .sbanner--offline .sbanner__aside {
    color: #fff;
  }
  .sbanner--sound {
    background: var(--caramel);
  }
  .shead {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 12px 20px;
    min-height: 56px;
  }
  .conn {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 0.875rem;
    color: var(--ink2);
  }
  .conn--live {
    color: var(--moss-2);
  }
  .clock {
    font-size: 0.9375rem;
    color: var(--ink2);
    white-space: nowrap;
  }
  .shead__acts {
    margin-left: auto;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 12px 16px;
  }
  .sbanner {
    margin-top: 10px;
    padding-top: 6px;
    padding-bottom: 6px;
    flex-wrap: wrap;
  }
  .sbanner__t {
    flex: 1;
    min-width: 200px;
  }
  .sbanner__aside {
    font-size: 0.8125rem;
    font-weight: 400;
    color: var(--ink3);
  }
  .sbanner__ic {
    color: var(--stroke);
  }
  .sbanner__btn {
    min-height: 48px;
  }
</style>
