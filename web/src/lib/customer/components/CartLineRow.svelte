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
  <div class="line__txt">
    <div class="line__name">{name}</div>
    {#if opts}<div class="line__opts">{opts}</div>{/if}
    {#if line.note}<div class="line__note">“{line.note}”</div>{/if}
    {#if issue}
      <p class="line__issue" data-testid="line-issue">
        <Icon name="alert" size={18} />{t(`cart.issue.${issue}`)}
      </p>
    {/if}
  </div>
  <div class="line__tot">{unitSen === null ? '—' : formatSen(unitSen * line.qty)}</div>

  <div class="line__ctl">
    {#if issue}
      <button type="button" class="btn" onclick={onremove} data-testid="line-remove"
        >{t('cart.removeItem', { name })}</button
      >
      {#if issue === 'invalid' && canEdit}
        <button type="button" class="linkbtn" onclick={onedit}>{t('cart.edit')}</button>
      {/if}
    {:else}
      <span class="line__unit">
        {#if unitSen !== null}{t('cart.each', { price: formatSen(unitSen) })}{/if}
        {#if canEdit}
          <button
            type="button"
            class="linkbtn"
            aria-label={t('cart.editItem', { name })}
            onclick={onedit}
            data-testid="line-edit"><Icon name="edit" size={16} />{t('cart.edit')}</button
          >
        {/if}
      </span>
      <Stepper
        value={line.qty}
        min={0}
        max={LIMITS.maxQty}
        label={t('cart.qtyOf', { name })}
        lessLabel={line.qty === 1 ? t('cart.removeItem', { name }) : t('cart.less', { name })}
        moreLabel={t('cart.more', { name })}
        {onchange}
        testid="line-qty"
      />
    {/if}
  </div>
</li>

<style>
  .line {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 10px 12px;
    padding: 16px;
    border-bottom: 1px solid var(--line);
  }
  .line:last-child {
    border-bottom: 0;
  }
  .line.has-issue,
  .line.flagged {
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .line__txt {
    min-width: 0;
  }
  .line__name {
    font-weight: 500;
  }
  .line__opts,
  .line__note {
    font-size: 15px;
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
    font-size: 15px;
    font-weight: 500;
    color: var(--accent);
  }
  .has-issue .line__name,
  .has-issue .line__tot {
    text-decoration: line-through;
    text-decoration-color: var(--muted);
  }
  .line__tot {
    text-align: right;
    font-weight: 500;
  }
  .line__ctl {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
  }
  .line__unit {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 2px 12px;
    font-size: 14px;
    color: var(--ink2);
  }
  .line__unit .linkbtn {
    font-size: 15px;
  }
</style>
