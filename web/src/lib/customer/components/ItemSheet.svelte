<script lang="ts">
  import { allergenText, withExtras } from '#lib/customer/allergens.ts';
  import { itemDescription, itemName } from '#lib/customer/names.ts';
  // Item options page: served (hot/iced) and size side by side, sugar, extras as chips
  // you can see without scrolling (Q3: all of it fits a 390×844 phone), a note, and
  // quantity + "Add · RM x" in the bottom bar, with a live price from the shared pricing
  // mirror. Used to add from the menu and to edit a cart line.
  // Narrow bar (zoomed text, small phones): the quantity gets its own row with the
  // price, above a full-width button. If that bar would take over 40 % of the screen
  // (200 % zoom) it scrolls with the options and a one-line "Add · RM x" stays pinned. While online ordering is paused the page is for
  // reading only: the bar says so instead of offering Add.
  import type { CartLine } from '#lib/cart/cart.ts';
  import type { MenuOption } from '#lib/api/public.ts';
  import type { MenuItem } from '#lib/customer/types.ts';
  import { t, tOr } from '#lib/i18n/index.svelte.ts';
  import {
    charLength,
    formatSen,
    LIMITS,
    type PricingCatalog,
    type Size,
    type Sugar,
    type Temp
  } from '#lib/shared.ts';
  import { defaultOptions, optionChoices, unitPrice } from '../menu.ts';
  import Icon from './Icon.svelte';
  import ItemPic from './ItemPic.svelte';
  import { HAS_STEAM, iconName } from '../icons.ts';
  import Sheet from './Sheet.svelte';
  import { charLimitUnits, clampInput } from '#lib/customer/textlimit.ts';
  import Stepper from './Stepper.svelte';

  let {
    item,
    catalog,
    options,
    initial = null,
    paused = false,
    hold = false,
    onclose,
    onsubmit
  }: {
    item: MenuItem | null;
    catalog: PricingCatalog;
    options: readonly MenuOption[];
    /** Editing an existing cart line. */
    initial?: CartLine | null;
    /** Online ordering paused: browse only. */
    paused?: boolean;
    /** The cached menu is being refreshed: Add waits (disabled) for the fresh one. */
    hold?: boolean;
    onclose: () => void;
    onsubmit: (line: CartLine) => void;
  } = $props();

  let temp = $state<Temp | undefined>();
  let size = $state<Size | undefined>();
  let sugar = $state<Sugar | undefined>();
  let extras = $state<string[]>([]);
  let note = $state('');
  let qty = $state(1);

  // Reset the form whenever a different item / line is opened.
  $effect.pre(() => {
    if (!item) return;
    const o = initial?.options ?? defaultOptions(item);
    const d = defaultOptions(item);
    temp = o.temp ?? d.temp;
    size = o.size ?? d.size;
    sugar = o.sugar ?? d.sugar;
    extras = [...(o.extras ?? [])];
    note = initial?.note ?? '';
    qty = initial?.qty ?? 1;
    choicesSeen = false;
  });

  const choices = $derived(item ? optionChoices(item, options) : null);

  const line = $derived.by((): CartLine | null => {
    if (!item) return null;
    const opts: CartLine['options'] = {};
    if (temp) opts.temp = temp;
    if (size) opts.size = size;
    if (sugar !== undefined) opts.sugar = sugar;
    if (extras.length) opts.extras = [...extras];
    const n = note.replace(/\s+/g, ' ').trim();
    return { item_id: item.id, qty, options: opts, note: n || null };
  });

  const unit = $derived(line ? unitPrice(catalog, line) : null);
  const noteLen = $derived(charLength(note));
  /** An example that fits what is chosen: no "less ice" on a hot drink or a pastry. */
  const noteHint = $derived(
    temp === 'hot'
      ? t('opt.notesPlaceholderHot')
      : temp === 'iced' || item?.iced_only
        ? t('opt.notesPlaceholder')
        : undefined
  );
  /** "Contains": the item and whatever extras are ticked. */
  const contains = $derived(
    withExtras(
      item?.allergens,
      extras.map((code) => options.find((o) => o.code === code && o.kind === 'extra')?.allergens)
    )
  );

  /** The required choices have been on screen since this item was opened. */
  let choicesSeen = $state(false);
  let choicesEl = $state<HTMLElement>();
  const hasChoices = $derived(
    !!choices && (choices.temps.length || choices.sizes.length || choices.sugars.length) > 0
  );
  // while they are below the fold, the pinned bar points to them instead of offering Add
  $effect(() => {
    const el = choicesEl?.querySelector('.seg__opt');
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e && e.intersectionRatio >= 0.9) choicesSeen = true;
      },
      { root: el.closest('.sheet__scroll'), threshold: 0.9 }
    );
    io.observe(el);
    return () => io.disconnect();
  });
  function showChoices() {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    choicesEl?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
    choicesEl?.querySelector<HTMLInputElement>('input:checked')?.focus({ preventScroll: true });
  }

  const sugarLabel = (s: Sugar) => t(`opt.sugar${s}`);
  const lineTotal = $derived(formatSen((unit ?? 0) * qty));

  /** Width of the bottom bar's content box. Below ~340 px of usable width (292 + the
   *  bar's margins) the stepper and the button no longer fit side by side. */
  let barW = $state(0);
  const narrow = $derived(barW > 0 && barW < 292);
  /** Beside the stepper on a 360–375 px phone, "Add to order · RM x" would break. */
  const short = $derived(!narrow && barW > 0 && barW < 340);

  function submit() {
    if (line && unit !== null && !hold) onsubmit(line);
  }
</script>

<Sheet
  open={item !== null}
  {onclose}
  labelledby="item-sheet-title"
  testid="item-sheet"
  heroHeight={item?.image_url ? 230 : 190}
  slim={paused ? undefined : addSlim}
>
  {#snippet hero()}
    {#if item}
      <button
        type="button"
        class="close"
        data-autofocus
        aria-label={t('app.close')}
        onclick={onclose}><Icon name="close" size={16} stroke={1.8} /></button
      >
      {#if !item.image_url && item.has_temp && !item.iced_only && !HAS_STEAM.has(iconName(item.icon))}
        <svg
          class="steam hero__steam"
          width="96"
          height="48"
          viewBox="0 0 48 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.1"
          stroke-linecap="round"
          aria-hidden="true"
          ><path d="M18 20c-2-2.5 2-4 0-7" /><path d="M24 21c-2-2.5 2-4 0-7" /><path
            d="M30 20c-2-2.5 2-4 0-7"
          /></svg
        >
      {/if}
      <span class="hero__ic" class:has-src={!!item.image_url}
        >{#key item.id}<ItemPic src={item.image_url} icon={item.icon} eager />{/key}</span
      >
    {/if}
  {/snippet}

  {#if item && choices}
    <div class="titlerow">
      <h2 class="head title" id="item-sheet-title">{itemName(item)}</h2>
      <span class="base">{formatSen(item.price_sen)}</span>
    </div>
    {#if item.description}<p class="desc">{itemDescription(item)}</p>{/if}
    {#if item.iced_only}<p class="desc">{t('opt.servedIced')}</p>{/if}
    <div aria-live="polite">
      {#if contains}<p class="desc" data-testid="item-allergens">
          {t('opt.contains', { list: allergenText(contains) })}
        </p>{/if}
    </div>
    <p class="desc">{t('menu.allergens')}</p>

    <div bind:this={choicesEl}>
      {#if choices.temps.length || choices.sizes.length}
        <div class="pair" class:is-two={choices.temps.length > 0 && choices.sizes.length > 0}>
          {#if choices.temps.length}
            <fieldset class="fs">
              <legend class="eyebrow">{t('opt.served')}</legend>
              <div class="seg">
                {#each choices.temps as c (c.value)}
                  <label class="seg__opt">
                    <input type="radio" name="temp" value={c.value} bind:group={temp} />
                    <span
                      >{t(`opt.${c.value}`)}{#if c.price_sen}<small
                          >{t('opt.surcharge', { price: formatSen(c.price_sen) })}</small
                        >{/if}</span
                    >
                  </label>
                {/each}
              </div>
            </fieldset>
          {/if}
          {#if choices.sizes.length}
            <fieldset class="fs">
              <legend class="eyebrow">{t('opt.size')}</legend>
              <div class="seg">
                {#each choices.sizes as c (c.value)}
                  <label class="seg__opt">
                    <input type="radio" name="size" value={c.value} bind:group={size} />
                    <span
                      >{t(`opt.${c.value}`)}{#if c.price_sen}<small
                          >{t('opt.surcharge', { price: formatSen(c.price_sen) })}</small
                        >{/if}</span
                    >
                  </label>
                {/each}
              </div>
            </fieldset>
          {/if}
        </div>
      {/if}

      {#if choices.sugars.length}
        <fieldset class="fs sugar">
          <legend class="eyebrow">{t('opt.sugar')}</legend>
          <div class="seg">
            {#each choices.sugars as c (c.value)}
              <label class="seg__opt">
                <input type="radio" name="sugar" value={c.value} bind:group={sugar} />
                <span>{sugarLabel(c.value)}</span>
              </label>
            {/each}
          </div>
        </fieldset>
      {/if}
    </div>

    {#if choices.extras.length}
      <fieldset class="fs extras">
        <legend class="eyebrow">{t('opt.extras')}</legend>
        <div class="chips">
          {#each choices.extras as c (c.value)}
            <label class="chip">
              <input type="checkbox" value={c.value} bind:group={extras} />
              <span
                ><span class="chip__ic"
                  >{#if extras.includes(c.value)}<Icon
                      name="check"
                      size={14}
                      stroke={2.2}
                    />{:else}<Icon name="plus" size={14} stroke={2} />{/if}</span
                ><span class="chip__t"
                  >{tOr(`opt.${c.value}`, c.value)}
                  <small>{t('opt.surcharge', { price: formatSen(c.price_sen) })}</small></span
                ></span
              >
            </label>
          {/each}
        </div>
      </fieldset>
    {/if}

    <label class="note">
      <span class="note__l">
        <span class="eyebrow">{t('opt.notes')}</span>
        <span class="count" aria-hidden="true">{noteLen}/{LIMITS.maxNote}</span>
      </span>
      <input
        type="text"
        bind:value={note}
        maxlength={charLimitUnits(LIMITS.maxNote)}
        oninput={(e) => (note = clampInput(e.currentTarget, LIMITS.maxNote))}
        placeholder={noteHint}
        autocomplete="off"
        enterkeyhint="done"
        data-testid="item-note"
      />
    </label>
  {/if}

  {#snippet footer()}
    {#if paused}
      <p class="paused" role="status" data-testid="sheet-paused">
        <Icon name="pause" size={18} stroke={1.8} />{t('menu.pausedTitle')}
      </p>
    {:else}
      <div class="addbar" class:is-narrow={narrow} bind:clientWidth={barW}>
        {#if qty >= LIMITS.maxQty}
          <p class="maxed" role="status" data-testid="qty-max">
            {t('opt.qtyMax', { n: LIMITS.maxQty })}
          </p>
        {/if}
        <div class="addbar__qty">
          <Stepper
            value={qty}
            max={LIMITS.maxQty}
            label={t('opt.qty')}
            lessLabel={t('opt.less')}
            moreLabel={t('opt.more')}
            onchange={(d) => (qty = Math.min(LIMITS.maxQty, Math.max(1, qty + d)))}
            testid="item-qty"
          />
          {#if narrow}
            <span class="addbar__total" aria-live="polite" data-testid="item-total"
              >{lineTotal}</span
            >
          {/if}
        </div>
        <button
          type="button"
          class="pbtn pbtn--go pbtn--lg addbar__btn"
          disabled={unit === null || hold}
          onclick={submit}
          data-testid="item-add"
        >
          {t(initial ? 'opt.updateLabel' : short ? 'opt.addShort' : 'opt.addLabel')}
          {#if !narrow}<span class="addbar__price" data-testid="item-add-price"
              >·&nbsp;{lineTotal}</span
            >{/if}
        </button>
      </div>
    {/if}
  {/snippet}
</Sheet>

{#snippet addSlim()}
  {#if hasChoices && !choicesSeen}
    <button
      type="button"
      class="pbtn pbtn--go pbtn--block slim"
      onclick={showChoices}
      data-testid="item-choose-cue"
      ><span class="cue">{t('opt.chooseCue')} <span aria-hidden="true">↓</span></span></button
    >
  {:else}
    <button
      type="button"
      class="pbtn pbtn--go pbtn--block slim"
      disabled={unit === null || hold}
      onclick={submit}
      data-testid="item-add-slim"
      ><span class="slim__t" data-testid="item-add-slim-label"
        >{t(initial ? 'opt.updateLabel' : 'opt.addShort')} · {lineTotal}</span
      ></button
    >
  {/if}
{/snippet}

<style>
  .close {
    position: absolute;
    top: 20px;
    left: 20px;
    width: 44px;
    height: 44px;
    display: grid;
    place-items: center;
    border-radius: 50%;
    background: rgba(255, 253, 248, 0.7);
    color: var(--ink);
  }
  .hero__steam {
    position: absolute;
    top: 14px;
  }
  .hero__ic {
    width: 112px;
    height: 112px;
    margin-top: 28px;
    border-radius: var(--radius-lg);
    overflow: hidden;
  }
  /* a photo gets a bigger square than the drawing; same box loaded or failed */
  .hero__ic.has-src {
    width: 160px;
    height: 160px;
    margin-top: 20px;
  }
  /* the price drops under a long name / large text instead of being pushed off */
  .titlerow {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: baseline;
    gap: 2px 12px;
  }
  .title {
    min-width: 0;
    font-size: 1.75rem;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }
  .base {
    flex: none;
    font-size: 1rem;
    color: var(--ink2);
  }
  .desc {
    margin-top: 10px;
    font-size: 0.9375rem;
    line-height: 1.6;
    color: var(--ink2);
  }
  .fs {
    border: 0;
    min-width: 0;
  }
  .fs legend {
    padding-bottom: 10px;
  }
  .pair {
    display: grid;
    gap: 14px;
    margin-top: 26px;
  }
  /* side by side while both fit; stacked with large text */
  .pair.is-two {
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr));
  }
  .sugar {
    margin-top: 22px;
  }
  /* options share the row; one that cannot fit its word wraps onto a second row
     (large text) instead of spilling out of its pill */
  .seg {
    display: flex;
    flex-wrap: wrap;
    padding: 4px;
    border-radius: 26px;
    background: var(--bg);
  }
  .seg__opt {
    position: relative;
    flex: 1 1 0;
    min-width: min-content;
    max-width: 100%;
  }
  .seg__opt input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  .seg__opt span {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    min-height: 44px;
    padding: 2px 6px;
    border-radius: var(--pill);
    font-size: 0.875rem;
    line-height: 1.25;
    text-align: center;
    color: var(--ink2);
    transition:
      background-color 0.15s,
      box-shadow 0.15s;
  }
  .seg__opt small {
    font-size: 0.8125rem;
  }
  .seg__opt input:checked + span {
    background: var(--surface);
    box-shadow: 0 2px 8px rgba(58, 46, 38, 0.1);
    font-weight: 600;
    color: var(--ink);
  }
  .seg__opt input:focus-visible + span {
    outline: 2px solid var(--ink);
    outline-offset: 1px;
  }
  .extras {
    margin-top: 22px;
  }
  /* two (or more) chips side by side: name over price, never one chip per row */
  .chips {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 128px), 1fr));
    gap: 8px;
  }
  .chip {
    position: relative;
    cursor: pointer;
  }
  .chip input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  .chip > span {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 100%;
    min-height: 52px;
    padding: 6px 12px 6px 11px;
    border: 1px solid var(--control);
    border-radius: var(--pill);
    background: var(--surface);
    font-size: 0.875rem;
    line-height: 1.25;
    transition:
      background-color 0.15s,
      border-color 0.15s;
  }
  /* "+" to add, a tick once chosen (same 14 px slot: nothing moves) */
  .chip__ic {
    flex: none;
    display: inline-grid;
  }
  .chip__t {
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .chip small {
    display: block;
    font-size: 0.8125rem;
    color: var(--ink2);
  }
  .chip input:checked + span {
    border-color: var(--ink);
    background: var(--ink);
    color: var(--surface);
    font-weight: 600;
  }
  .chip input:checked + span small {
    color: var(--surface);
  }
  .chip input:focus-visible + span {
    outline: 2px solid var(--ink);
    outline-offset: 2px;
  }
  .note {
    display: block;
    margin-top: 24px;
  }
  .note__l {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
  }
  .count {
    font-size: 0.8125rem;
    color: var(--ink2);
  }
  .note input {
    display: block;
    width: 100%;
    height: 52px;
    margin-top: 10px;
    padding: 0 18px;
    border: 1px solid var(--control-2);
    border-radius: 16px;
    background: var(--surface);
    font-size: 1rem;
  }
  .note input::placeholder {
    color: var(--ink2);
    opacity: 1;
  }
  .note input:focus {
    border-color: var(--ink);
  }
  .addbar {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
  }
  .maxed {
    flex: 1 0 100%;
    font-size: 0.8125rem;
    color: var(--ink2);
    text-align: center;
  }
  .addbar__qty {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
  }
  .addbar__btn {
    flex: 1;
    min-width: 0;
    flex-wrap: wrap;
    gap: 0 0.3em;
    padding: 0 16px;
    text-wrap: balance;
  }
  /* "·" and the price never part: they wrap together or not at all */
  .addbar__price {
    white-space: nowrap;
  }
  .addbar.is-narrow {
    flex-wrap: nowrap;
    flex-direction: column;
    align-items: stretch;
  }
  .addbar.is-narrow .addbar__btn {
    flex: none;
    width: 100%;
  }
  .addbar__total {
    font-weight: 600;
    font-size: 1.0625rem;
    white-space: nowrap;
  }
  .slim {
    min-height: 44px;
    padding: 0 12px;
    box-shadow: none;
  }
  /* wraps rather than cuts on a very narrow screen */
  .cue {
    font-size: min(1rem, 8vw);
    line-height: 1.2;
    text-wrap: balance;
  }
  .slim__t {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .paused {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    min-height: 58px;
    padding: 8px 16px;
    border-radius: var(--pill);
    background: var(--caramel);
    font-size: 0.9375rem;
    font-weight: 500;
    text-align: center;
  }
  /* a short sideways phone: the hero is a thin strip (Sheet.svelte), no picture */
  @media (max-height: 420px) {
    .hero__ic,
    .hero__steam {
      display: none;
    }
    .close {
      top: 8px;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .seg__opt span,
    .chip > span {
      transition: none;
    }
  }
</style>
