<script lang="ts">
  // Item options page: served (hot/iced) and size side by side, sweetness, extras in a
  // row that expands, a note, and quantity + "Add · RM x" in the bottom bar, with a live
  // price from the shared pricing mirror. Used to add from the menu and to edit a cart
  // line.
  import type { CartLine } from '#lib/cart/cart.ts';
  import type { MenuItem } from '#lib/customer/types.ts';
  import { t, tOr } from '#lib/i18n/index.svelte.ts';
  import {
    charLength,
    formatSen,
    LIMITS,
    type PricingCatalog,
    type PricingOption,
    type Size,
    type Sugar,
    type Temp
  } from '#lib/shared.ts';
  import { defaultOptions, optionChoices, unitPrice } from '../menu.ts';
  import Icon from './Icon.svelte';
  import ItemPic from './ItemPic.svelte';
  import Sheet from './Sheet.svelte';
  import { charLimitUnits, clampInput } from '#lib/customer/textlimit.ts';
  import Stepper from './Stepper.svelte';

  let {
    item,
    catalog,
    options,
    initial = null,
    onclose,
    onsubmit
  }: {
    item: MenuItem | null;
    catalog: PricingCatalog;
    options: readonly PricingOption[];
    /** Editing an existing cart line. */
    initial?: CartLine | null;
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
  let extrasOpen = $state(false);
  $effect.pre(() => {
    if (item) extrasOpen = false;
  });
  const extrasSummary = $derived(
    choices
      ? choices.extras
          .filter((c) => extras.includes(c.value))
          .map(
            (c) =>
              `${tOr(`opt.${c.value}`, c.value)} ${t('opt.surcharge', { price: formatSen(c.price_sen) })}`
          )
          .join(', ')
      : ''
  );
  const noteLen = $derived(charLength(note));

  const sugarLabel = (s: Sugar) =>
    s === 100 ? t('opt.sugar100') : s === 50 ? t('opt.sugar50') : t('opt.sugar0');

  function submit() {
    if (line && unit !== null) onsubmit(line);
  }
</script>

<Sheet open={item !== null} {onclose} labelledby="item-sheet-title" testid="item-sheet">
  {#snippet hero()}
    {#if item}
      <button
        type="button"
        class="close"
        data-autofocus
        aria-label={t('app.close')}
        onclick={onclose}><Icon name="close" size={16} stroke={1.8} /></button
      >
      {#if !item.image_url && item.has_temp && !item.iced_only && item.icon !== 'cup'}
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
      <h2 class="head title" id="item-sheet-title">{item.name}</h2>
      <span class="base">{formatSen(item.price_sen)}</span>
    </div>
    {#if item.description}<p class="desc">{item.description}</p>{/if}
    {#if item.iced_only}<p class="desc">{t('opt.servedIced')}</p>{/if}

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
        <legend class="eyebrow">{t('opt.sweetness')}</legend>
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

    {#if choices.extras.length}
      <button
        type="button"
        class="row extras"
        aria-expanded={extrasOpen}
        aria-controls="item-extras"
        onclick={() => (extrasOpen = !extrasOpen)}
      >
        <span>{t('opt.extras')}</span>
        <span class="row__val"
          >{extrasSummary || t('opt.extrasNone')}<span class="chev"
            ><Icon name="next" size={14} stroke={2} /></span
          ></span
        >
      </button>
      <fieldset class="fs extralist" id="item-extras" hidden={!extrasOpen}>
        <legend class="sr-only">{t('opt.extras')}</legend>
        {#each choices.extras as c (c.value)}
          <label class="check">
            <span class="check__t"
              >{tOr(`opt.${c.value}`, c.value)}<small
                >{t('opt.surcharge', { price: formatSen(c.price_sen) })}</small
              ></span
            >
            <input type="checkbox" value={c.value} bind:group={extras} />
          </label>
        {/each}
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
        placeholder={t('opt.notesPlaceholder')}
        autocomplete="off"
        enterkeyhint="done"
        data-testid="item-note"
      />
    </label>
  {/if}

  {#snippet footer()}
    <Stepper
      value={qty}
      max={LIMITS.maxQty}
      label={t('opt.qty')}
      lessLabel={t('opt.less')}
      moreLabel={t('opt.more')}
      onchange={(d) => (qty = Math.min(LIMITS.maxQty, Math.max(1, qty + d)))}
      testid="item-qty"
    />
    <button
      type="button"
      class="pbtn pbtn--go pbtn--lg grow"
      disabled={unit === null}
      onclick={submit}
      data-testid="item-add"
    >
      {t(initial ? 'opt.update' : 'opt.add', { price: formatSen((unit ?? 0) * qty) })}
    </button>
  {/snippet}
</Sheet>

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
    top: 34px;
  }
  .hero__ic {
    width: 132px;
    height: 132px;
    margin-top: 40px;
    border-radius: var(--radius-lg);
    overflow: hidden;
  }
  /* a photo gets a bigger square than the drawing; same box loaded or failed */
  .hero__ic.has-src {
    width: 160px;
    height: 160px;
    margin-top: 20px;
  }
  .titlerow {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 12px;
  }
  .title {
    font-size: 28px;
    line-height: 1.25;
  }
  .base {
    flex: none;
    font-size: 16px;
    color: var(--ink2);
  }
  .desc {
    margin-top: 10px;
    font-size: 15px;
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
    margin-top: 32px;
  }
  .pair.is-two {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .sugar {
    margin-top: 28px;
  }
  .seg {
    display: flex;
    padding: 4px;
    border-radius: var(--pill);
    background: var(--bg);
  }
  .seg__opt {
    position: relative;
    flex: 1;
    min-width: 0;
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
    font-size: 14px;
    line-height: 1.25;
    text-align: center;
    color: var(--ink2);
    transition:
      background-color 0.15s,
      box-shadow 0.15s;
  }
  .seg__opt small {
    font-size: 13px;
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
  .row {
    width: 100%;
    min-height: 56px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-top: 24px;
    border-top: 1px solid var(--line-soft);
    border-bottom: 1px solid var(--line-soft);
    font-size: 15px;
    text-align: left;
  }
  .row__val {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    font-size: 14px;
    color: var(--ink2);
    text-align: right;
  }
  .chev {
    flex: none;
    transition: transform 0.2s;
  }
  .extras[aria-expanded='true'] .chev {
    transform: rotate(90deg);
  }
  .extralist {
    border-bottom: 1px solid var(--line-soft);
  }
  .check {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 52px;
    cursor: pointer;
  }
  .check + .check {
    border-top: 1px solid var(--line-soft);
  }
  .check__t {
    font-size: 15px;
  }
  .check__t small {
    margin-left: 8px;
    font-size: 14px;
    color: var(--ink2);
  }
  .check input {
    flex: none;
    width: 22px;
    height: 22px;
    margin: 0;
    accent-color: var(--ink);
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
    font-size: 13px;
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
    font-size: 16px;
  }
  .note input::placeholder {
    color: var(--ink2);
    opacity: 1;
  }
  .note input:focus {
    outline: none;
    border-color: var(--ink);
  }
  .grow {
    flex: 1;
    min-width: 0;
    padding: 0 16px;
    text-wrap: balance;
  }
  @media (prefers-reduced-motion: reduce) {
    .seg__opt span,
    .chev {
      transition: none;
    }
  }
</style>
