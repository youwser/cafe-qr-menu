<script lang="ts">
  // Cart + checkout: lines (steppers, edit, remove), pickup name, barista note, payment
  // method, total and Pay. Sends ONLY ids/options/qty/notes + name/note/method; the
  // server prices the order and returns the gateway URL. NO phone/email fields.
  import { onMount, tick } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { loadCustomerApi } from '#lib/customer/api.ts';
  import { cart } from '#lib/customer/cart.svelte.ts';
  import { describeCheckoutError, type CheckoutProblem } from '#lib/customer/errors.ts';
  import { live } from '#lib/customer/live.svelte.ts';
  import { cartTotal, reconcileCart, unitPrice } from '#lib/customer/menu.ts';
  import { menuStore } from '#lib/customer/menu.svelte.ts';
  import { checkoutSignature, reusableOrder } from '#lib/customer/persist.ts';
  import { recentOrders } from '#lib/customer/recent.svelte.ts';
  import { onResume } from '#lib/customer/resume.ts';
  import { blocked, settle } from '#lib/customer/tapguard.ts';
  import type { CartLine } from '#lib/cart/cart.ts';
  import { t, tn } from '#lib/i18n/index.svelte.ts';
  import { charLength, cleanText, formatSen, LIMITS } from '#lib/shared.ts';
  import Banner from '#lib/customer/components/Banner.svelte';
  import CartLineRow from '#lib/customer/components/CartLineRow.svelte';
  import Icon from '#lib/customer/components/Icon.svelte';
  import ItemSheet from '#lib/customer/components/ItemSheet.svelte';
  import PaymentMethods from '#lib/customer/components/PaymentMethods.svelte';
  import TopBar from '#lib/customer/components/TopBar.svelte';

  let nameError = $state(false);
  let problem = $state<CheckoutProblem | null>(null);
  let problemItem = $state<string | null>(null); // item id the server rejected
  let submitting = $state(false);
  let editIndex = $state<number | null>(null);
  let nameInput = $state<HTMLInputElement>();
  let noteInput = $state<HTMLTextAreaElement>();
  let problemBox = $state<HTMLElement>();

  const menu = $derived(menuStore.menu);
  const catalog = $derived(menuStore.catalog);
  const issues = $derived(catalog ? reconcileCart(cart.lines, catalog) : []);
  const issueAt = $derived(new Map(issues.map((i) => [i.index, i.code])));
  const total = $derived(catalog ? cartTotal(cart.lines, catalog) : 0);
  const paused = $derived(menuStore.paused);
  function nameOk(): boolean {
    const n = cleanText(cart.pickupName);
    return n !== null && charLength(n) <= LIMITS.maxPickupName;
  }
  const canPay = $derived(
    cart.lines.length > 0 && !!catalog && issues.length === 0 && !paused && !submitting
  );
  const editLine = $derived(editIndex === null ? null : (cart.lines[editIndex] ?? null));
  const editItem = $derived(editLine ? (menuStore.byId.get(editLine.item_id) ?? null) : null);
  const itemName = (id: string) => menuStore.byId.get(id)?.name ?? t('checkout.thisItem');

  // Clear a stale server complaint once the cart no longer has that problem.
  $effect(() => {
    if (problemItem && !cart.lines.some((l) => l.item_id === problemItem)) {
      problemItem = null;
      if (problem?.itemId) problem = null;
    }
  });

  function announceCart() {
    live.announce(
      t('cart.summary', { items: tn('cart.items', cart.count), total: formatSen(total) })
    );
  }

  function change(i: number, delta: -1 | 1) {
    if (blocked()) return;
    const name = itemName(cart.lines[i]!.item_id);
    const removing = cart.lines[i]!.qty + delta <= 0;
    cart.change(i, delta);
    if (removing) settle(); // the next line slides under the finger
    if (removing) live.announce(t('cart.removed', { name }));
    else announceCart();
  }

  function remove(i: number) {
    if (blocked()) return;
    const name = itemName(cart.lines[i]!.item_id);
    cart.remove(i);
    settle();
    live.announce(t('cart.removed', { name }));
  }

  function saveEdit(line: CartLine) {
    if (editIndex === null) return;
    const r = cart.replace(editIndex, line);
    if (!r.ok) {
      live.showToast(t('checkout.limit'), 3000);
      return;
    }
    live.announce(t('menu.updated', { name: itemName(line.item_id) }));
    editIndex = null;
  }

  async function showProblem(p: CheckoutProblem) {
    problem = p;
    problemItem =
      p.itemId ?? (p.lineIndex !== undefined ? cart.lines[p.lineIndex]?.item_id : null) ?? null;
    if (p.field === 'name') nameError = true;
    if (p.refreshMenu) await menuStore.load();
    await tick();
    if (p.field === 'name') nameInput?.focus();
    else if (p.field === 'note') noteInput?.focus();
    else problemBox?.focus();
  }

  /** Only follow gateway URLs that are http(s) (or same-origin paths in the demo). */
  function redirect(url: string) {
    const u = new URL(url, window.location.href);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('bad redirect');
    window.location.assign(u.href);
  }

  async function pay() {
    if (submitting || blocked()) return; // a double tap never sends twice
    const name = cleanText(cart.pickupName);
    if (!nameOk()) {
      nameError = true;
      await tick();
      nameInput?.focus();
      return;
    }
    if (!canPay || !name) return;

    submitting = true;
    problem = null;
    problemItem = null;
    const lines = $state.snapshot(cart.lines).map((l) => ({
      item_id: l.item_id,
      qty: l.qty,
      options: l.options,
      note: l.note
    }));
    const body = { lines, pickup_name: name, note: cleanText(cart.note), method: cart.method };
    const signature = checkoutSignature(body);
    try {
      const api = await loadCustomerApi();

      // Same checkout as an order we already created and can still pay (back button
      // from the gateway, or a retry after a dropped connection): reuse it.
      const prev = reusableOrder(recentOrders.list, signature, Date.now());
      if (prev) {
        const st = await api.getOrderStatus(prev.token).catch(() => null);
        if (st?.status === 'awaiting_payment') {
          redirect(prev.redirectUrl);
          return;
        }
        if (st && st.status !== 'expired') {
          await goto(resolve('/(customer)/order/[token]', { token: prev.token }));
          return;
        }
      }

      const r = await api.createOrder(body);
      recentOrders.add({
        token: r.token,
        createdAt: Date.now(),
        expiresAt: r.expiresAt,
        redirectUrl: r.redirectUrl,
        method: body.method,
        totalSen: r.totalSen,
        signature,
        orderNo: null,
        status: 'awaiting_payment'
      });
      redirect(r.redirectUrl);
      // Stay "submitting" while the browser leaves; pageshow resets it on return.
      setTimeout(() => (submitting = false), 10_000);
    } catch (e) {
      submitting = false;
      await showProblem(describeCheckoutError(e));
    }
  }

  /**
   * Back on the cart after the payment app (browser back / bfcache): if the order for
   * this exact cart is already paid, show its status instead of the cart.
   */
  async function checkPaidOnReturn() {
    const name = cleanText(cart.pickupName);
    if (!name || !cart.lines.length) return;
    const sig = checkoutSignature({
      lines: cart.lines,
      pickup_name: name,
      note: cleanText(cart.note),
      method: cart.method
    });
    const rec = recentOrders.list.find(
      (r) => r.signature === sig && r.status === 'awaiting_payment'
    );
    if (!rec) return;
    try {
      const api = await loadCustomerApi();
      const st = await api.getOrderStatus(rec.token);
      if (st && st.status !== 'awaiting_payment' && st.status !== 'expired') {
        await goto(resolve('/(customer)/order/[token]', { token: rec.token }));
      }
    } catch {
      /* stay on the cart */
    }
  }

  onMount(() => {
    // Always re-check sold-out / paused before paying (the cached menu may be stale).
    void menuStore.load();
    void checkPaidOnReturn();
    const reset = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      submitting = false;
      void checkPaidOnReturn();
    };
    window.addEventListener('pageshow', reset);
    const stop = onResume(() => {
      void menuStore.load();
      cart.reload();
      recentOrders.reload();
    });
    return () => {
      window.removeEventListener('pageshow', reset);
      stop();
    };
  });
</script>

<svelte:head><title>{t('cart.title')}</title></svelte:head>

<main class="cust">
  <TopBar title={t('cart.title')} backHref={resolve('/(customer)')} backLabel={t('cart.menu')} />

  {#if cart.lines.length === 0}
    <div class="empty" data-testid="cart-empty">
      <span class="empty__ic"><Icon name="bag" size={28} /></span>
      <h2>{t('cart.empty')}</h2>
      <p>{t('cart.emptySub')}</p>
      <a class="btn btn--dark" href={resolve('/(customer)')}>{t('cart.browse')}</a>
    </div>
  {:else}
    {#if paused}
      <div class="block">
        <Banner icon="pause" title={t('menu.pausedTitle')} testid="paused-banner">
          {t('menu.paused')}
        </Banner>
      </div>
    {/if}

    {#if problem}
      <div class="block" bind:this={problemBox} tabindex="-1">
        <Banner alert testid="checkout-error">
          {t(problem.key, { name: problemItem ? itemName(problemItem) : '' })}
          {#if problemItem && cart.lines.some((l) => l.item_id === problemItem)}
            <button
              type="button"
              class="btn rm"
              onclick={() => {
                if (blocked()) return;
                settle();
                const id = problemItem!;
                const name = itemName(id);
                cart.removeItem(id);
                live.announce(t('cart.removed', { name }));
              }}
              data-testid="error-remove"
              >{t('cart.removeItem', { name: itemName(problemItem) })}</button
            >
          {/if}
        </Banner>
      </div>
    {:else if issues.length > 0}
      <div class="block">
        <Banner testid="cart-issues">{t('cart.fixItems')}</Banner>
      </div>
    {/if}

    <section class="block" aria-labelledby="items-h">
      <h2 class="label" id="items-h">{t('cart.yourItems')}</h2>
      <ul class="lines">
        {#each cart.lines as line, i (i + '|' + line.item_id)}
          {@const item = menuStore.byId.get(line.item_id)}
          <CartLineRow
            {line}
            name={item?.name ?? line.item_id}
            unitSen={catalog ? unitPrice(catalog, line) : null}
            issue={issueAt.get(i) ?? null}
            flagged={problemItem === line.item_id}
            canEdit={!!item}
            onchange={(d) => change(i, d)}
            onedit={() => (editIndex = i)}
            onremove={() => remove(i)}
          />
        {/each}
      </ul>
      <a class="linkbtn more" href={resolve('/(customer)')}
        ><Icon name="plus" size={18} />{t('cart.addMore')}</a
      >
    </section>

    <section class="block" aria-labelledby="pickup-h">
      <h2 class="label" id="pickup-h">{t('cart.pickup')}</h2>
      <label class="field">
        <span class="field__l">
          <span>{t('cart.pickupName')}</span><span class="req">{t('cart.required')}</span>
        </span>
        <input
          bind:this={nameInput}
          bind:value={cart.pickupName}
          type="text"
          autocomplete="given-name"
          autocapitalize="words"
          enterkeyhint="done"
          maxlength={LIMITS.maxPickupName}
          required
          aria-required="true"
          aria-invalid={nameError ? 'true' : undefined}
          aria-describedby={nameError ? 'name-err name-hint' : 'name-hint'}
          oninput={() => {
            if (nameError && nameOk()) nameError = false;
          }}
          data-testid="pickup-name"
        />
      </label>
      {#if nameError}<p class="err" id="name-err" data-testid="name-error">
          {t('cart.nameError')}
        </p>{/if}
      <p class="hint" id="name-hint">{t('cart.nameHint')}</p>

      <label class="field">
        <span class="field__l">
          <span>{t('cart.baristaNote')}</span>
          <span class="req" aria-hidden="true">{charLength(cart.note)}/{LIMITS.maxNote}</span>
        </span>
        <textarea
          bind:this={noteInput}
          bind:value={cart.note}
          rows="2"
          maxlength={LIMITS.maxNote}
          placeholder={t('cart.notePlaceholder')}
          data-testid="order-note"
        ></textarea>
      </label>
    </section>

    <section class="block">
      <PaymentMethods bind:value={cart.method} />
    </section>

    <section class="block">
      <div class="totals">
        <span>{t('cart.total')}</span>
        <span aria-live="polite" data-testid="cart-total">{formatSen(total)}</span>
      </div>
      <p class="note">{t('cart.priceNote')}</p>
    </section>
  {/if}
</main>

{#if cart.lines.length > 0}
  <div class="bottombar">
    <button
      type="button"
      class="btn btn--primary btn--block btn--lg"
      disabled={!canPay}
      aria-disabled={!canPay}
      onclick={pay}
      data-testid="pay"
    >
      <Icon name="lock" size={18} />
      {submitting ? t('cart.paying') : t('cart.pay', { price: formatSen(total) })}
    </button>
  </div>
{/if}

{#if catalog && menu}
  <ItemSheet
    item={editItem}
    {catalog}
    options={menu.options}
    initial={editLine}
    onclose={() => (editIndex = null)}
    onsubmit={saveEdit}
  />
{/if}

<style>
  .block {
    padding: 24px 20px 0;
  }
  .block:focus {
    outline: none;
  }
  .lines {
    margin-top: 12px;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--r);
  }
  .more {
    margin-top: 8px;
  }
  .field__l {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
  }
  .req {
    font-size: 13px;
    color: var(--ink2);
  }
  .field textarea {
    resize: vertical;
  }
  .field input[aria-invalid='true'] {
    border-color: var(--accent);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .err {
    margin-top: 6px;
    font-size: 15px;
  }
  .hint {
    margin-top: 6px;
    font-size: 14px;
    color: var(--ink2);
  }
  .totals {
    display: flex;
    justify-content: space-between;
    padding: 12px 0;
    border-top: 1px solid var(--line);
    font-size: 18px;
    font-weight: 500;
  }
  .rm {
    margin-top: 10px;
    min-height: 44px;
  }
  .empty {
    padding: 72px 32px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    text-align: center;
  }
  .empty h2 {
    font-size: 18px;
    font-weight: 500;
  }
  .empty p {
    color: var(--ink2);
  }
  .empty .btn {
    margin-top: 12px;
    min-width: 200px;
  }
  .empty__ic {
    width: 64px;
    height: 64px;
    margin-bottom: 8px;
    display: grid;
    place-items: center;
    border-radius: 50%;
    background: var(--beige);
    color: var(--kraft);
  }
</style>
