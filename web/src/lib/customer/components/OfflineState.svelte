<script lang="ts">
  // The menu could not load. Offline: "You're offline", a "looking for a connection"
  // indicator (the page retries by itself on the browser's online event) and a reminder
  // that the order on this phone is saved and nothing was charged. Online but failed
  // (server trouble): the same screen without the offline wording.
  import { t, tn } from '#lib/i18n/index.svelte.ts';
  import { formatSen } from '#lib/shared.ts';
  import Icon from './Icon.svelte';

  let {
    online,
    count,
    totalSen,
    onretry
  }: {
    online: boolean;
    count: number;
    /** null when there is no menu to price the saved cart with */
    totalSen: number | null;
    onretry: () => Promise<void> | void;
  } = $props();

  let busy = $state(false);
  async function retry() {
    if (busy) return;
    busy = true;
    try {
      await onretry();
    } finally {
      busy = false;
    }
  }
</script>

<section class="off" data-testid="menu-error">
  <span class="disc off__disc">
    <svg
      width="96"
      height="96"
      viewBox="0 0 48 48"
      fill="none"
      stroke="currentColor"
      stroke-width="1.3"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      ><path class="w3" d="M8 19a23 23 0 0 1 32 0" /><path
        class="w2"
        d="M13.5 24.5a15 15 0 0 1 21 0"
      /><path class="w1" d="M19 30a7 7 0 0 1 10 0" /><circle cx="24" cy="36" r="1.6" /></svg
    >
  </span>
  {#if !online}<h2 class="head">{t('offline.title')}</h2>{/if}
  <p class="msg">{t('menu.loadError')}</p>

  {#if !online}
    <p class="looking" role="status">
      <span class="dots" aria-hidden="true"><span></span><span></span><span></span></span>
      {t('offline.looking')}
    </p>
  {/if}

  <button type="button" class="pbtn pbtn--go retry" aria-busy={busy} onclick={retry}
    >{#if busy}<span class="busy-spin" aria-hidden="true"></span>{t('app.working')}{:else}{t(
        'app.retry'
      )}{/if}</button
  >

  {#if count > 0}
    <div class="saved">
      <span class="saved__ic"><Icon name="check" size={22} stroke={1.8} /></span>
      <span class="saved__t">
        <b>{t('offline.saved')}</b>
        <span
          >{t('offline.savedSub', {
            items:
              totalSen === null
                ? tn('cart.items', count)
                : `${tn('cart.items', count)} · ${formatSen(totalSen)}`
          })}</span
        >
      </span>
    </div>
  {/if}
</section>

<style>
  .off {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 0 var(--gutter);
    text-align: center;
  }
  .off__disc {
    width: 168px;
    height: 168px;
    margin-top: 72px;
  }
  h2 {
    margin-top: 44px;
    font-size: 1.75rem;
    line-height: 1.3;
  }
  .msg {
    max-width: 290px;
    margin-top: 12px;
    font-size: 0.9375rem;
    line-height: 1.6;
    color: var(--ink2);
  }
  .off__disc + .msg {
    margin-top: 44px;
  }
  .looking {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-top: 28px;
    font-size: 0.875rem;
    color: var(--ink2);
  }
  .dots {
    display: flex;
    gap: 5px;
  }
  .dots span {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--label);
    animation: dots 1.4s ease-in-out infinite;
  }
  .dots span:nth-child(2) {
    animation-delay: 0.2s;
  }
  .dots span:nth-child(3) {
    animation-delay: 0.4s;
  }
  @keyframes dots {
    0%,
    80%,
    100% {
      transform: scale(0.6);
      opacity: 0.4;
    }
    40% {
      transform: scale(1);
      opacity: 1;
    }
  }
  .w1,
  .w2,
  .w3 {
    animation: wave 2.4s ease-in-out infinite;
  }
  .w2 {
    animation-delay: 0.4s;
  }
  .w3 {
    animation-delay: 0.8s;
  }
  @keyframes wave {
    0%,
    100% {
      opacity: 0.25;
    }
    50% {
      opacity: 1;
    }
  }
  .retry {
    margin-top: 28px;
    min-width: 160px;
    min-height: 52px;
  }
  .saved {
    align-self: stretch;
    display: flex;
    align-items: center;
    gap: 14px;
    margin-top: 40px;
    padding: 18px 20px;
    border-radius: 24px;
    background: var(--surface);
    box-shadow: var(--shadow-soft);
    text-align: left;
    font-size: 0.875rem;
    line-height: 1.45;
  }
  .saved__ic {
    color: var(--moss);
  }
  .saved__t b {
    display: block;
    font-weight: 600;
  }
  .saved__t span {
    color: var(--ink2);
  }
</style>
