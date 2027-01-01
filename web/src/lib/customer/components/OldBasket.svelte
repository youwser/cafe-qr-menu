<script lang="ts">
  // The same phone comes back later the same day: the items left from the earlier visit
  // are never slipped into a new order silently. Shown until the customer chooses; Pay
  // waits for the answer (cart page).
  import { cart } from '#lib/customer/cart.svelte.ts';
  import { live } from '#lib/customer/live.svelte.ts';
  import { blocked, settle } from '#lib/customer/tapguard.ts';
  import { timeOfDay } from '#lib/customer/when.ts';
  import { t, tn } from '#lib/i18n/index.svelte.ts';

  let box = $state<HTMLElement>();

  // Browsers reopen a page where it was last scrolled, which would leave the question out
  // of sight. An hour later nobody is mid-scroll: bring it into view, once per question.
  $effect(() => {
    if (!box) return;
    const el = box;
    const show = () => {
      const r = el.getBoundingClientRect();
      if (r.top < 0 || r.bottom > window.innerHeight) el.scrollIntoView({ block: 'center' });
    };
    show();
    const again = setTimeout(show, 150); // after the browser has restored the scroll
    return () => clearTimeout(again);
  });

  function choose(keep: boolean) {
    if (blocked()) return;
    settle(); // the page moves up under the finger
    if (keep) cart.keepOld();
    else cart.startFresh();
    live.announce(t(keep ? 'old.kept' : 'old.cleared'));
  }
</script>

{#if cart.old !== null}
  <div class="old" bind:this={box} role="status" data-testid="old-basket">
    <p>
      <b>{t('old.title', { items: tn('cart.items', cart.count), time: timeOfDay(cart.old) })}</b>
    </p>
    <p>{t('old.why')}</p>
    <div class="old__row">
      <button type="button" class="pbtn pbtn--go" onclick={() => choose(false)}
        >{t('old.fresh')}</button
      >
      <button type="button" class="pbtn pbtn--ghost" onclick={() => choose(true)}
        >{t('old.keep')}</button
      >
    </div>
  </div>
{/if}

<style>
  .old {
    padding: 16px 20px;
    border: 2px solid var(--accent);
    border-radius: 24px;
    background: var(--surface);
    font-size: 0.9375rem;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }
  .old__row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 12px;
  }
  .old__row .pbtn {
    min-height: 48px;
    flex: 1 1 auto;
  }
</style>
