<script lang="ts">
  // Item options sheet: temperature / size / sugar / extras (per the item's flags), a
  // note and quantity, with a live price from the shared pricing mirror. Used to add
  // from the menu and to edit a cart line.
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
  import ProductIcon from './ProductIcon.svelte';
  import Sheet from './Sheet.svelte';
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
  const noteLen = $derived(charLength(note));

  const sugarLabel = (s: Sugar) =>
    s === 100 ? t('opt.sugar100') : s === 50 ? t('opt.sugar50') : t('opt.sugar0');

  function submit() {
    if (line && unit !== null) onsubmit(line);
  }
</script>

<Sheet open={item !== null} {onclose} labelledby="item-sheet-title" testid="item-sheet">
  {#if item && choices}
    <div class="hero">
      <span class="hero__ic"><ProductIcon name={item.icon} /></span>
      <button
        type="button"
        class="iconbtn hero__close"
        data-autofocus
        aria-label={t('app.close')}
        onclick={onclose}><Icon name="close" size={20} /></button
      >
    </div>
    <h2 class="title" id="item-sheet-title">{item.name}</h2>
    {#if item.description}<p class="desc">{item.description}</p>{/if}
    <p class="price base">{formatSen(item.price_sen)}</p>
    {#if item.iced_only}<p class="note">{t('opt.servedIced')}</p>{/if}

    {#if choices.temps.length}
      <fieldset class="fs">
        <legend class="label">{t('opt.temp')}</legend>
        <div class="opts">
          {#each choices.temps as c (c.value)}
            <label class="opt">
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
        <legend class="label">{t('opt.size')}</legend>
        <div class="opts">
          {#each choices.sizes as c (c.value)}
            <label class="opt">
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

    {#if choices.sugars.length}
      <fieldset class="fs">
        <legend class="label">{t('opt.sugar')}</legend>
        <div class="opts">
          {#each choices.sugars as c (c.value)}
            <label class="opt">
              <input type="radio" name="sugar" value={c.value} bind:group={sugar} />
              <span>{t('opt.sugarPct', { n: c.value })}<small>{sugarLabel(c.value)}</small></span>
            </label>
          {/each}
        </div>
      </fieldset>
    {/if}

    {#if choices.extras.length}
      <fieldset class="fs">
        <legend class="label">{t('opt.extras')}</legend>
        <div class="opts opts--2">
          {#each choices.extras as c (c.value)}
            <label class="opt">
              <input type="checkbox" value={c.value} bind:group={extras} />
              <span
                >{tOr(`opt.${c.value}`, c.value)}<small
                  >{t('opt.surcharge', { price: formatSen(c.price_sen) })}</small
                ></span
              >
            </label>
          {/each}
        </div>
      </fieldset>
    {/if}

    <label class="field">
      <span class="field__l">
        <span class="label">{t('opt.notes')}</span>
        <span class="count" aria-hidden="true">{noteLen}/{LIMITS.maxNote}</span>
      </span>
      <input
        type="text"
        bind:value={note}
        maxlength={LIMITS.maxNote}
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
      class="btn btn--primary btn--lg grow"
      disabled={unit === null}
      onclick={submit}
      data-testid="item-add"
    >
      {t(initial ? 'opt.update' : 'opt.add', { price: formatSen((unit ?? 0) * qty) })}
    </button>
  {/snippet}
</Sheet>

<style>
  .hero {
    position: relative;
    height: 120px;
    margin: 0 -20px;
    display: grid;
    place-items: center;
    background: var(--beige);
    color: var(--kraft);
  }
  .hero__ic {
    width: 60px;
    height: 60px;
  }
  .hero__close {
    position: absolute;
    top: 12px;
    right: 12px;
  }
  .title {
    margin-top: 20px;
    font-size: 20px;
    font-weight: 500;
    line-height: 1.3;
  }
  .desc {
    margin-top: 6px;
    color: var(--ink2);
  }
  .base {
    margin-top: 6px;
  }
  .note {
    margin-top: 8px;
  }
  .fs {
    margin-top: 24px;
    border: 0;
  }
  .fs legend {
    width: 100%;
    padding-bottom: 10px;
  }
  .opts {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 1fr;
    gap: 8px;
  }
  .opts--2 {
    grid-auto-flow: row;
    grid-template-columns: 1fr 1fr;
  }
  .opt {
    position: relative;
    display: block;
  }
  .opt input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  .opt span {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    min-height: 56px;
    padding: 6px 4px;
    border: 1px solid var(--line);
    border-radius: var(--r);
    background: var(--surface);
    text-align: center;
    font-size: 15px;
    line-height: 1.3;
  }
  .opt small {
    font-size: 13px;
    color: var(--ink2);
  }
  .opt input:checked + span {
    border-color: var(--ink);
    background: var(--bg);
    box-shadow: inset 0 0 0 1px var(--ink);
    font-weight: 500;
  }
  .opt input:focus-visible + span {
    outline: 2px solid var(--ink);
    outline-offset: 2px;
  }
  .field {
    margin-top: 24px;
  }
  .field__l {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
  }
  .count {
    font-size: 13px;
    color: var(--ink2);
  }
  .grow {
    flex: 1;
  }
</style>
