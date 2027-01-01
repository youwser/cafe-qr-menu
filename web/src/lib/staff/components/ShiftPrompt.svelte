<script lang="ts">
  // "Start your shift": shown over the board while the shift is off (after sign-in or a
  // reload, when sound and wake lock need a fresh tap). "Not now" hides it until the
  // next sign-in or reload; the top bar's "Shift off" pill still starts the shift in one tap.
  import { t } from '#lib/i18n/index.svelte.ts';
  import { closedByHours } from '../hours.ts';
  import { staff } from '../store.svelte.ts';
  import Icon from './Icon.svelte';

  let { open, ondismiss }: { open: boolean; ondismiss: () => void } = $props();

  let dlg = $state<HTMLDialogElement | null>(null);
  let starting = $state(false);
  const paused = $derived(!!staff.menu?.onlinePaused);
  const closed = $derived(
    !paused && closedByHours(staff.menu?.shop.online_hours, staff.now, staff.tz)
  );

  /** Still switched off, maybe since yesterday. */
  const soldOut = $derived(
    (staff.menu?.items ?? []).filter((i) => i.active && i.sold_out).map((i) => i.name)
  );

  $effect(() => {
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  });

  // startShift() must run inside the tap (audio unlock needs a user gesture).
  async function start(e: MouseEvent) {
    if (starting || !staff.acceptTap(e)) return;
    starting = true;
    try {
      await staff.startShift();
    } finally {
      starting = false;
    }
  }
</script>

<dialog
  bind:this={dlg}
  class="s-dialog shift"
  aria-labelledby="shift-title"
  aria-describedby="shift-lead"
  data-testid="shift-prompt"
  oncancel={(e) => {
    e.preventDefault();
    ondismiss();
  }}
>
  <div class="shift__badge" aria-hidden="true">
    <span class="shift__glow"></span>
    <span class="shift__bell"><Icon name="bell" size={44} stroke={1.3} /></span>
  </div>
  <h2 id="shift-title" class="s-dialog__title shift__title">{t('shift.title')}</h2>
  <p id="shift-lead" class="shift__lead">{t('shift.lead')}</p>

  {#if paused || closed}
    <div class="shift__warn" data-testid="shift-online-warning">
      <b>{paused ? t('staff.shift.paused') : t('staff.shift.closed')}</b>
      {#if paused}
        <button
          type="button"
          class="s-btn s-btn--ghost"
          onclick={(e) => {
            if (staff.acceptTap(e)) void staff.setOnlinePaused(false, { toast: true });
          }}>{t('staff.shift.turnOn')}</button
        >
      {/if}
    </div>
  {/if}

  {#if soldOut.length}
    <p class="shift__out" data-testid="shift-sold-out">
      {t('staff.shift.soldOut', {
        names:
          soldOut.slice(0, 3).join(', ') + (soldOut.length > 3 ? ` +${soldOut.length - 3}` : '')
      })}
    </p>
  {/if}

  <ul class="shift__list">
    <li>
      <span class="shift__ic"><Icon name="speaker" size={24} stroke={1.6} /></span>
      <span><b>{t('shift.sound')}</b><span>{t('shift.soundSub')}</span></span>
    </li>
    <li>
      <span class="shift__ic"><Icon name="sun" size={24} stroke={1.6} /></span>
      <span><b>{t('shift.awake')}</b><span>{t('shift.awakeSub')}</span></span>
    </li>
  </ul>

  <button
    type="button"
    class="s-btn s-btn--block shift__go"
    disabled={starting}
    data-testid="shift-prompt-start"
    onclick={start}>{t('shift.start')}</button
  >
  <button
    type="button"
    class="shift__later"
    onclick={(e) => {
      staff.acceptTap(e); // the second tap must not land on the board under it
      ondismiss();
    }}>{t('shift.notNow')}</button
  >
</dialog>

<style>
  .shift__out {
    margin-top: 12px;
    font-size: 1rem;
    line-height: 1.5;
  }
  .shift__warn {
    margin-top: 16px;
    padding: 12px 16px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    border-radius: var(--radius-sm);
    background: var(--caramel);
    font-size: 1.0625rem;
  }
  .shift {
    width: min(540px, calc(100% - 32px));
    padding: 44px 48px 36px;
    animation-duration: 0.55s;
  }
  .shift__badge {
    position: relative;
    width: 88px;
    height: 88px;
    border-radius: 50%;
    background: var(--caramel);
    display: grid;
    place-items: center;
    color: var(--stroke);
  }
  .shift__glow {
    position: absolute;
    inset: -8px;
    border-radius: 50%;
    border: 1.5px solid #e6cfa8;
    animation: glow 3s ease-in-out infinite;
  }
  .shift__bell {
    transform-origin: 50% 20%;
    animation: ring 3.2s ease-in-out infinite;
  }
  .shift__title {
    margin-top: 28px;
  }
  .shift__lead {
    margin-top: 10px;
    font-size: 1rem;
    line-height: 1.6;
    color: var(--ink2);
  }
  .shift__list {
    margin-top: 28px;
  }
  .shift__list li {
    display: flex;
    gap: 16px;
    align-items: flex-start;
    padding: 16px 0;
    border-top: 1px solid var(--line-soft);
    font-size: 0.9375rem;
    line-height: 1.5;
  }
  .shift__list li:last-child {
    border-bottom: 1px solid var(--line-soft);
  }
  .shift__list b,
  .shift__list b + span {
    display: block;
  }
  .shift__list b {
    font-weight: 600;
  }
  .shift__list b + span {
    color: var(--ink2);
  }
  .shift__ic {
    color: var(--stroke);
  }
  .shift__go {
    margin-top: 32px;
  }
  .shift__later {
    display: block;
    width: 100%;
    margin-top: 6px;
    min-height: 48px;
    border-radius: var(--pill);
    font-size: 0.9375rem;
    font-weight: 600;
    color: var(--label);
  }
  .shift__later:active {
    background: var(--oat);
  }
  @keyframes ring {
    0%,
    40%,
    100% {
      transform: rotate(0);
    }
    10% {
      transform: rotate(12deg);
    }
    20% {
      transform: rotate(-10deg);
    }
    30% {
      transform: rotate(6deg);
    }
  }
  @keyframes glow {
    0%,
    100% {
      opacity: 0.35;
    }
    50% {
      opacity: 1;
    }
  }
</style>
