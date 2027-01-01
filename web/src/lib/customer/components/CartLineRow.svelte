<script lang="ts">
  import type { CartLine } from '#lib/cart/cart.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import { formatSen, LIMITS } from '#lib/shared.ts';
  import { optionSummary } from '../labels.ts';
  import type { LineIssueCode } from '../menu.ts';
  import Icon from './Icon.svelte';
  import Stepper from './Stepper.svelte';

  let {
    line,
    name,
    unitSen,
    issue = null,
    flagged = false,
    canEdit,
    onchange,
    onedit,
    onremove
  }: {
    line: CartLine;
    name: string;
    /** null when the line can no longer be priced. */
    unitSen: number | null;
    issue?: LineIssueCode | null;
    /** The server just rejected this line: highlight it. */
    flagged?: boolean;
    canEdit: boolean;
    onchange: (delta: -1 | 1) => void;
    onedit: () => void;
    onremove: () => void;
  } = $props();

  const opts = $derived(optionSummary(line.options));
</script>

<li
  class="line"
  class:has-issue={issue !== null}
  class:flagged
  data-testid="cart-line"
  data-item-id={line.item_id}
  data-issue={issue ?? undefined}
>
  <div class="line__top">
    <div class="line__txt">
      <div class="line__name">{name}</div>
      {#if opts}<div class="line__opts">{opts}</div>{/if}
      {#if line.note}<div class="line__opts line__note">“{line.note}”</div>{/if}
      {#if issue}
        <p class="line__issue" data-testid="line-issue">
          <Icon name="alert" size={18} />{t(`cart.issue.${issue}`)}
        </p>
      {/if}
    </div>
    <div class="line__tot">{unitSen === null ? '—' : formatSen(unitSen * line.qty)}</div>
  </div>

  <div class="line__ctl">
    {#if issue}
      <button type="button" class="pbtn pbtn--ghost rm" onclick={onremove} data-testid="line-remove"
        >{t('cart.removeItem', { name })}</button
      >
      {#if issue === 'invalid' && canEdit}
        <button type="button" class="tlink" onclick={onedit}>{t('cart.edit')}</button>
      {/if}
    {:else}
      {#if canEdit}
        <button
          type="button"
          class="tlink"
          aria-label={t('cart.editItem', { name })}
          onclick={onedit}
          data-testid="line-edit">{t('cart.edit')}</button
        >
      {:else}<span></span>{/if}
      <Stepper
        value={line.qty}
        min={0}
        max={LIMITS.maxQty}
        size="sm"
        label={t('cart.qtyOf', { name })}
        lessLabel={line.qty === 1 ? t('cart.removeItem', { name }) : t('cart.less', { name })}
        moreLabel={t('cart.more', { name })}
        {onchange}
        testid="line-qty"
      />
    {/if}
  </div>
  {#if !issue && line.qty >= LIMITS.maxQty}
    <p class="maxed" role="status" data-testid="line-qty-max">
      {t('opt.qtyMax', { n: LIMITS.maxQty })}
    </p>
  {/if}
</li>

<style>
  .maxed {
    padding-top: 4px;
    font-size: 0.8125rem;
    color: var(--ink2);
    text-align: right;
  }
  .line {
    padding: 16px 0 10px;
    border-bottom: 1px solid var(--line);
  }
  .line.has-issue,
  .line.flagged {
    box-shadow: inset 3px 0 0 var(--accent);
    padding-left: 14px;
  }
  .line__top {
    display: flex;
    gap: 14px;
  }
  .line__txt {
    flex: 1;
    min-width: 0;
  }
  .line__name {
    font-size: 1rem;
    font-weight: 500;
  }
  .line__opts {
    margin-top: 3px;
    font-size: 0.8125rem;
    color: var(--ink2);
  }
  .line__note {
    font-style: italic;
    overflow-wrap: anywhere;
  }
  .line__issue {
    display: flex;
    gap: 6px;
    align-items: flex-start;
    margin-top: 6px;
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--accent);
  }
  .has-issue .line__name,
  .has-issue .line__tot {
    text-decoration: line-through;
    text-decoration-color: var(--ink2);
  }
  .line__tot {
    flex: none;
    font-size: 0.9375rem;
  }
  .line__ctl {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 4px;
  }
  .tlink {
    font-size: 0.8125rem;
  }
  .rm {
    min-height: 44px;
    padding: 0 18px;
    font-size: 0.875rem;
  }
</style>
