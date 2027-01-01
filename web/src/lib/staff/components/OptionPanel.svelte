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
  import { charLimitUnits, clampInput } from '#lib/customer/textlimit.ts';
  import { defaultSelection, optionsFor, type OptionSelection } from '../ticket.ts';
  import type { StaffMenuItem } from '../types.ts';
  import Icon from './Icon.svelte';
  import NoteCount from './NoteCount.svelte';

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
  const noteHint = $derived(
    item.iced_only || (item.has_temp && sel.temp === 'iced')
      ? t('opt.notesPlaceholder')
      : item.has_temp
        ? t('opt.notesPlaceholderHot')
        : undefined
  );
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
    <h3 id="optp-title">{item.name}</h3>
    <span class="optp__price">{formatSen(item.price_sen)}</span>
    {#if item.iced_only}<span class="optp__price">· {t('opt.servedIced')}</span>{/if}
    <button
      type="button"
      class="s-iconbtn optp__x"
      aria-label={t('cash.closeOptions')}
      onclick={oncancel}><Icon name="close" size={16} stroke={1.8} /></button
    >
  </div>

  <div class="optp__scroll">
    <div class="optp__grid">
      {#if item.has_temp}
        <fieldset class="fs">
          <legend class="s-eyebrow">{t('cash.served')}</legend>
          <div class="seg">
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
          <legend class="s-eyebrow">{t('opt.size')}</legend>
          <div class="seg">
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
        <fieldset class="fs fs--row">
          <legend class="s-eyebrow">{t('opt.sugar')}</legend>
          <div class="seg">
            {#each SUGARS as v (v)}
              <label class="opt"
                ><input type="radio" name="sugar" value={v} bind:group={sel.sugar} /><span
                  >{t(`opt.sugar${v}`)}</span
                ></label
              >
            {/each}
          </div>
        </fieldset>
      {/if}
    </div>

    {#if item.has_extras && extras.length}
      <fieldset class="fs fs--extras">
        <legend class="s-eyebrow">{t('opt.extras')}</legend>
        <div class="chips">
          {#each extras as x (x.code)}
            <label class="chip"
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
  </div>

  <div class="optp__foot">
    <div class="optp__note">
      <input
        aria-label={t('opt.notes')}
        class="s-input"
        type="text"
        maxlength={charLimitUnits(LIMITS.maxNote)}
        oninput={(e) => (note = clampInput(e.currentTarget, LIMITS.maxNote))}
        autocomplete="off"
        placeholder={noteHint}
        bind:value={note}
      />
      <NoteCount value={note} />
    </div>
    <div class="qty" role="group" aria-label={t('opt.qty')}>
      <button
        type="button"
        aria-label={t('cash.less', { name: item.name })}
        disabled={qty <= 1}
        onclick={() => (qty = Math.max(1, qty - 1))}><Icon name="minus" size={18} /></button
      >
      <output aria-live="polite" data-testid="opt-qty">{qty}</output>
      <button
        type="button"
        aria-label={t('cash.more', { name: item.name })}
        disabled={qty >= LIMITS.maxQty}
        onclick={() => (qty = Math.min(LIMITS.maxQty, qty + 1))}
        ><Icon name="plus" size={18} /></button
      >
    </div>
    <button type="button" class="s-btn optp__add" data-testid="opt-add" onclick={add}
      >{t('cash.addWithOptions', { price: formatSen(unit * qty) })}</button
    >
  </div>
</section>

<style>
  .optp {
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: 18px 24px 24px;
    border-radius: 24px;
    background: var(--surface);
    box-shadow: 0 12px 36px rgba(58, 46, 38, 0.08);
    animation: rise 0.45s var(--spring) both;
  }
  .optp__head {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .optp__head h3 {
    font-family: var(--font-head);
    font-size: 1.375rem;
    font-weight: 500;
  }
  .optp__price {
    font-size: 0.9375rem;
    color: var(--ink2);
  }
  .optp__x {
    margin-left: auto;
    margin-right: -10px;
  }
  .optp__scroll {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .optp__grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(156px, 1fr));
    gap: 12px;
  }
  .fs {
    border: 0;
    margin-top: 10px;
    min-width: 0;
  }
  .fs legend {
    padding: 0;
    margin-bottom: 8px;
  }
  /* "Normal sugar / Less sugar / No sugar" need a whole row */
  .fs--row {
    grid-column: 1 / -1;
  }
  .seg {
    display: flex;
    padding: 4px;
    border-radius: var(--pill);
    background: var(--bg);
  }
  .opt,
  .chip {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
  }
  .opt input,
  .chip input {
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
    align-items: center;
    justify-content: center;
    gap: 4px;
    min-height: 48px;
    min-width: 48px;
    padding: 0 4px;
    border-radius: var(--pill);
    font-size: 0.875rem;
    color: var(--ink3);
    text-align: center;
    white-space: nowrap;
    transition:
      background 0.18s ease,
      box-shadow 0.18s ease;
  }
  .opt small,
  .chip small {
    font-size: 0.8125rem;
    font-weight: 400;
    color: var(--ink2);
  }
  .opt input:checked + span {
    background: var(--surface);
    color: var(--ink);
    font-weight: 600;
    box-shadow: var(--shadow-seg);
  }
  .opt input:focus-visible + span,
  .chip input:focus-visible + span {
    outline: 2px solid var(--ink);
    outline-offset: 2px;
  }
  .chips {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
    gap: 8px;
  }
  .chip span {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    min-height: 48px;
    padding: 4px 10px;
    line-height: 1.2;
    border: 1px solid var(--control);
    border-radius: var(--pill);
    font-size: 0.875rem;
    white-space: nowrap;
  }
  .chip input:checked + span {
    border-color: var(--ink);
    background: var(--ink);
    color: var(--surface);
    font-weight: 600;
  }
  .chip input:checked + span small {
    color: var(--caramel);
  }
  .optp__foot {
    margin-top: 16px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
  }
  .optp__note {
    flex: 1 1 140px;
    min-width: 0;
  }
  .optp__note input {
    min-height: 48px;
    border-radius: var(--pill);
    padding: 0 18px;
  }
  .qty {
    display: flex;
    align-items: center;
    padding: 0;
    border-radius: var(--pill);
    background: var(--bg);
    flex: none;
  }
  .qty button {
    width: 48px;
    height: 48px;
    display: grid;
    place-items: center;
    border-radius: 50%;
  }
  .qty button:disabled {
    color: var(--disabled);
    cursor: not-allowed;
  }
  .qty output {
    min-width: 24px;
    text-align: center;
    font-weight: 600;
  }
  .optp__add {
    flex: 1 1 auto;
  }
  @keyframes rise {
    from {
      transform: translateY(16px);
      opacity: 0;
    }
    to {
      transform: none;
      opacity: 1;
    }
  }
</style>
