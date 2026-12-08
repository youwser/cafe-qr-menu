<script lang="ts">
  // Same choices a customer gets: hot/iced, size, sugar, extras, note, quantity.
  // Surcharges come from the option_prices table (menu.options), never from code.
  import { t, tOr } from '#lib/i18n/index.svelte.ts';
  import {
    formatSen,
    LIMITS,
    SIZES,
    SUGARS,
    TEMPS,
    unitPriceSen,
    type PricingCatalog,
    type PricingOption
  } from '#lib/shared.ts';
  import type { CartLine } from '#lib/cart/cart.ts';
  import { defaultSelection, optionsFor, type OptionSelection } from '../ticket.ts';
  import type { StaffMenuItem } from '../types.ts';
  import Icon from './Icon.svelte';

  let {
    item,
    catalog,
    options,
    onadd,
    oncancel
  }: {
    item: StaffMenuItem;
    catalog: PricingCatalog;
    options: readonly PricingOption[];
    onadd: (line: CartLine) => void;
    oncancel: () => void;
  } = $props();

  let sel = $state<OptionSelection>(defaultSelection());
  let note = $state('');
  let qty = $state(1);

  const surcharge = (code: string, kind: PricingOption['kind']) =>
    options.find((o) => o.code === code && o.kind === kind && o.active)?.price_sen ?? 0;
  const extras = $derived(options.filter((o) => o.kind === 'extra' && o.active));
  const unit = $derived.by(() => {
    try {
      return unitPriceSen(catalog, item.id, optionsFor(item, sel));
    } catch {
      return item.price_sen;
    }
  });
  const sugarKey = (v: number) =>
    v === 100 ? 'opt.sugar100' : v === 50 ? 'opt.sugar50' : 'opt.sugar0';

  function toggleExtra(code: string, on: boolean) {
    sel.extras = on ? [...sel.extras, code] : sel.extras.filter((c) => c !== code);
  }

  function add() {
    const n = note.trim();
    onadd({ item_id: item.id, qty, options: optionsFor(item, sel), note: n ? n : null });
  }
</script>

<section class="optp" aria-labelledby="optp-title" data-testid="option-panel">
  <div class="optp__head">
    <div>
      <h3 id="optp-title">{item.name}</h3>
      <p class="note">{formatSen(item.price_sen)}</p>
    </div>
    <button type="button" class="iconbtn" aria-label={t('app.close')} onclick={oncancel}
      ><Icon name="close" size={20} /></button
    >
  </div>

  <div class="optp__scroll">
    {#if item.iced_only}<p class="note">{t('opt.servedIced')}</p>{/if}

    {#if item.has_temp}
      <fieldset class="fs">
        <legend class="label">{t('opt.temp')}</legend>
        <div class="opts">
          {#each TEMPS as v (v)}
            {@const p = v === 'iced' ? surcharge('iced', 'temp') : 0}
            <label class="opt"
              ><input type="radio" name="temp" value={v} bind:group={sel.temp} /><span
                >{t(v === 'iced' ? 'opt.iced' : 'opt.hot')}{#if p}<small>+{formatSen(p)}</small
                  >{/if}</span
              ></label
            >
          {/each}
        </div>
      </fieldset>
    {/if}

    {#if item.has_size}
      <fieldset class="fs">
        <legend class="label">{t('opt.size')}</legend>
        <div class="opts">
          {#each SIZES as v (v)}
            {@const p = v === 'large' ? surcharge('large', 'size') : 0}
            <label class="opt"
              ><input type="radio" name="size" value={v} bind:group={sel.size} /><span
                >{t(v === 'large' ? 'opt.large' : 'opt.regular')}{#if p}<small
                    >+{formatSen(p)}</small
                  >{/if}</span
              ></label
            >
          {/each}
        </div>
      </fieldset>
    {/if}

    {#if item.has_sugar}
      <fieldset class="fs">
        <legend class="label">{t('opt.sugar')}</legend>
        <div class="opts">
          {#each SUGARS as v (v)}
            <label class="opt"
              ><input type="radio" name="sugar" value={v} bind:group={sel.sugar} /><span
                >{v}%<small>{t(sugarKey(v))}</small></span
              ></label
            >
          {/each}
        </div>
      </fieldset>
    {/if}

    {#if item.has_extras && extras.length}
      <fieldset class="fs">
        <legend class="label">{t('opt.extras')}</legend>
        <div class="opts opts--2">
          {#each extras as x (x.code)}
            <label class="opt"
              ><input
                type="checkbox"
                value={x.code}
                checked={sel.extras.includes(x.code)}
                onchange={(e) => toggleExtra(x.code, e.currentTarget.checked)}
              /><span>{tOr(`opt.${x.code}`, x.code)}<small>+{formatSen(x.price_sen)}</small></span
              ></label
            >
          {/each}
        </div>
      </fieldset>
    {/if}

    <label class="field"
      ><span class="label">{t('opt.notes')}</span><input
        type="text"
        maxlength={LIMITS.maxNote}
        autocomplete="off"
        placeholder={t('opt.notesPlaceholder')}
        bind:value={note}
      /></label
    >
  </div>

  <div class="optp__foot">
    <div class="stepper" role="group" aria-label={t('opt.qty')}>
      <button
        type="button"
        aria-label={t('cash.less', { name: item.name })}
        disabled={qty <= 1}
        onclick={() => (qty = Math.max(1, qty - 1))}><Icon name="minus" size={20} /></button
      >
      <output aria-live="polite" data-testid="opt-qty">{qty}</output>
      <button
        type="button"
        aria-label={t('cash.more', { name: item.name })}
        disabled={qty >= LIMITS.maxQty}
        onclick={() => (qty = Math.min(LIMITS.maxQty, qty + 1))}
        ><Icon name="plus" size={20} /></button
      >
    </div>
    <button type="button" class="btn btn--dark optp__add" data-testid="opt-add" onclick={add}
      >{t('cash.addWithOptions', { price: formatSen(unit * qty) })}</button
    >
  </div>
</section>

<style>
  .optp {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--surface);
  }
  .optp__head {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
    padding: 4px 0 12px;
    border-bottom: 1px solid var(--line);
  }
  .optp__head h3 {
    font-size: 20px;
    font-weight: 500;
  }
  .optp__head .note {
    margin: 0;
  }
  .optp__scroll {
    flex: 1;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-bottom: 12px;
  }
  .fs {
    border: 0;
    margin-top: 18px;
  }
  .fs legend {
    padding-bottom: 8px;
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
  }
  .opt input {
    position: absolute;
    opacity: 0;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    cursor: pointer;
  }
  .opt span {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    min-height: 60px;
    padding: 6px 4px;
    border: 1px solid var(--line);
    border-radius: var(--r);
    text-align: center;
    font-size: 16px;
    line-height: 1.3;
    background: var(--surface);
  }
  .opt span small {
    font-size: 13px;
    color: var(--ink2);
  }
  .opt input:checked + span {
    border-color: var(--ink);
    background: var(--bg);
    font-weight: 500;
    box-shadow: inset 0 0 0 1px var(--ink);
  }
  .opt input:focus-visible + span {
    outline: 2px solid var(--ink);
    outline-offset: 2px;
  }
  .optp__foot {
    display: flex;
    gap: 12px;
    align-items: center;
    padding-top: 12px;
    border-top: 1px solid var(--line);
  }
  .optp__add {
    flex: 1;
    min-height: 56px;
    font-size: 17px;
  }
</style>
