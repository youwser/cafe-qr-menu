<script lang="ts">
  // Cart + checkout: lines (steppers, edit, remove), pickup name, barista note, payment
  // method, total and Pay. Sends ONLY ids/options/qty/notes + name/note/method; the
  // server prices the order and returns the gateway URL. NO phone/email fields.
  import { onMount, tick, untrack } from 'svelte';
  import { afterNavigate, goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { BRAND_FALLBACK, shopName, TURNSTILE_SITE_KEY } from '#lib/config.ts';
  import { loadCustomerApi } from '#lib/customer/api.ts';
  import {
    checkOrder,
    refreshOrders,
    settleBasket,
    watchUnpaid,
    withTimeout
  } from '#lib/customer/basket.svelte.ts';
  import { basketKey, paidRepeat, sameBasketOrders } from '#lib/customer/paid.ts';
  import ClosedBanner from '#lib/customer/components/ClosedBanner.svelte';
  import OldBasket from '#lib/customer/components/OldBasket.svelte';
  import PaidNotice from '#lib/customer/components/PaidNotice.svelte';
  import { cart } from '#lib/customer/cart.svelte.ts';
  import { describeCheckoutError, type CheckoutProblem } from '#lib/customer/errors.ts';
  import { ApiError, type CreateOrderBody } from '#lib/api/public.ts';
  import type { CustomerApi } from '#lib/customer/types.ts';
  import type { Turnstile } from '#lib/turnstile.ts';
  import { addedMessage } from '#lib/customer/labels.ts';
  import { buzz, live } from '#lib/customer/live.svelte.ts';
  import {
    payableTotal,
    defaultOptions,
    needsOptions,
    QUICK_PICKS,
    reconcileCart,
    unitPrice
  } from '#lib/customer/menu.ts';
  import { CART_POLL_MS, menuStore } from '#lib/customer/menu.svelte.ts';
  import { itemName } from '#lib/customer/names.ts';
  import { attemptId, clearAttempt, oneAtATime } from '#lib/customer/checkout-id.ts';
  import { browserStorage, checkoutSignature, reusableOrder } from '#lib/customer/persist.ts';
  import { recentOrders } from '#lib/customer/recent.svelte.ts';
  import { canLeaveFor } from '#lib/customer/reach.ts';
  import { onResume } from '#lib/customer/resume.ts';
  import { blocked, settle } from '#lib/customer/tapguard.ts';
  import type { MenuItem } from '#lib/customer/types.ts';
  import type { CartLine } from '#lib/cart/cart.ts';
  import { t, tn } from '#lib/i18n/index.svelte.ts';
  import { charLength, cleanText, formatSen, LIMITS } from '#lib/shared.ts';
  import Banner from '#lib/customer/components/Banner.svelte';
  import CartLineRow from '#lib/customer/components/CartLineRow.svelte';
  import DockedToast from '#lib/customer/components/DockedToast.svelte';
  import Hint from '#lib/customer/components/Hint.svelte';
  import Icon from '#lib/customer/components/Icon.svelte';
  import OrderPill from '#lib/customer/components/OrderPill.svelte';
  import MenuFreshness from '#lib/customer/components/MenuFreshness.svelte';
  import { firstVisit } from '#lib/customer/hints.ts';
  import { charLimitUnits, clampInput } from '#lib/customer/textlimit.ts';
  import ItemSheet from '#lib/customer/components/ItemSheet.svelte';
  import PaymentMethods from '#lib/customer/components/PaymentMethods.svelte';
  import SellerInfo from '#lib/customer/components/SellerInfo.svelte';
  import Steps from '#lib/customer/components/Steps.svelte';
  import TopBar from '#lib/customer/components/TopBar.svelte';

  let nameError = $state(false);
  let problem = $state<CheckoutProblem | null>(null);
  let problemItem = $state<string | null>(null); // item id the server rejected
  let submitting = $state(false);
  /** Where Cloudflare Turnstile may show a box, only if it needs the customer (RT-02). */
  let robotBox = $state<HTMLElement>();
  let robot: Turnstile | null = null;
  let editIndex = $state<number | null>(null);
  let nameInput = $state<HTMLInputElement>();
  let noteInput = $state<HTMLTextAreaElement>();
  let nameBlock = $state<HTMLElement>();
  let problemBox = $state<HTMLElement>();
  let priceBox = $state<HTMLElement>();
  let repeatBox = $state<HTMLElement>();
  let oldBox = $state<HTMLElement>();
  let payBar = $state<HTMLElement>();
  /** The pay bar is too tall to pin (zoomed text): it scrolls with the page instead. */
  let barStatic = $state(false);
  /** The scrolling pay panel is on screen (the slim pinned bar then steps aside). */
  let panelInView = $state(false);
  /** The browser's own offline flag (online / offline events). */
  let online = $state(true);
  /** The server's total the customer was last shown after it differed from ours. */
  let confirmedSen: number | null = null;
  /** First checkout on this phone: the name hint is a highlighted, dismissible tip. */
  let nameTip = $state(cart.lines.length > 0 && firstVisit('cart'));

  const menu = $derived(menuStore.menu);
  const catalog = $derived(menuStore.catalog);
  const issues = $derived(catalog ? reconcileCart(cart.lines, catalog) : []);
  const issueAt = $derived(new Map(issues.map((i) => [i.index, i.code])));
  const total = $derived(catalog ? payableTotal(cart.lines, catalog) : 0);
  const paused = $derived(menuStore.paused);
  // outside the online hours: like paused, nothing to fill in and no Pay
  const closed = $derived(menuStore.closed);
  // who the money goes to, said before the redirect
  const payTo = $derived({
    business: menu?.settings?.business_name ?? BRAND_FALLBACK,
    gateway: menu?.settings?.payment_gateway ?? t('cart.gatewayUnnamed')
  });
  function nameOk(): boolean {
    const n = cleanText(cart.pickupName);
    return n !== null && charLength(n) <= LIMITS.maxPickupName;
  }
  // a failed refresh of the cached menu: nothing is paid until a fresh menu loads (QC4-2)
  const canPay = $derived(
    cart.lines.length > 0 &&
      !!catalog &&
      issues.length === 0 &&
      !paused &&
      !closed &&
      !submitting &&
      !menuStore.refreshFailed
  );
  // the price notice says the current total; it goes once the order is empty
  $effect(() => {
    if (cart.lines.length === 0 && menuStore.priceChange !== null) menuStore.priceChange = null;
  });
  const otherMethod = $derived(cart.method === 'tng' ? 'duitnow' : 'tng');
  function swapMethod() {
    if (blocked()) return;
    cart.method = otherMethod;
    live.announce(t(`cart.${cart.method}`));
  }
  const editLine = $derived(editIndex === null ? null : (cart.lines[editIndex] ?? null));
  const editItem = $derived(editLine ? (menuStore.byId.get(editLine.item_id) ?? null) : null);
  // paid already: this basket matches a recent PAID order (paid.ts). "Order the same
  // again" is a deliberate tap, remembered for this basket only.
  let repeatOk = $state<string | null>(null);
  const repeat = $derived.by(() => {
    const paidOrder = paidRepeat(recentOrders.list, cart.lines, Date.now());
    return paidOrder && repeatOk !== basketKey(cart.lines) ? paidOrder : null;
  });
  /** The newest order on this phone that can still be paid. */
  const unpaidOrder = $derived(
    recentOrders.list.find(
      (r) => r.status === 'awaiting_payment' && Date.parse(r.expiresAt) > Date.now()
    ) ?? null
  );
  // "Quick picks" on the empty order: items that need no choices, favourites first.
  const quickPicks = $derived.by(() => {
    const ok = (i: MenuItem | undefined): i is MenuItem => !!i && !i.sold_out && !needsOptions(i);
    const fav = QUICK_PICKS.map((id) => menuStore.byId.get(id)).filter(ok);
    const rest = (menu?.items ?? []).filter((i) => ok(i) && !fav.includes(i));
    return [...fav, ...rest].slice(0, 2);
  });

  function pick(item: MenuItem) {
    if (paused || blocked()) return;
    const r = cart.add({ item_id: item.id, qty: 1, options: defaultOptions(item), note: null });
    if (!r.ok) return;
    const msg = addedMessage(itemName(item), 1, {});
    live.showToast(msg);
    buzz();
    live.announce(msg);
  }

  const nameById = (id: string) => {
    const item = menuStore.byId.get(id);
    return item ? itemName(item) : t('checkout.thisItem');
  };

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

  /** A line left the order: say so, with Undo (minus at 1 is easy to tap by mistake). */
  function removed(i: number, line: CartLine) {
    const name = nameById(line.item_id);
    const msg = t('cart.removed', { name });
    settle(); // the next line slides under the finger
    live.showToast(msg, undefined, {
      label: t('cart.undo'),
      run: () => {
        if (cart.restore(i, line)) announceCart();
      }
    });
    live.announce(msg);
  }

  function change(i: number, delta: -1 | 1) {
    if (blocked()) return;
    const line = $state.snapshot(cart.lines[i]!);
    const removing = line.qty + delta <= 0;
    cart.change(i, delta);
    if (removing) removed(i, line);
    else announceCart();
  }

  function remove(i: number) {
    if (blocked()) return;
    const line = $state.snapshot(cart.lines[i]!);
    cart.remove(i);
    removed(i, line);
  }

  /**
   * Missing name: bring the whole field (label, box, message) into view above the pay
   * bar and put the cursor in it, so the message is read, not just a red box.
   */
  async function showNameError() {
    nameError = true;
    await tick();
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    nameBlock?.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
    nameInput?.focus({ preventScroll: true });
  }

  // Measure the pay bar (without a toast docked on it) into --bar-h: the page reserves
  // exactly that much at the bottom, and focused fields scroll clear of it. A bar taller
  // than 40 % of the screen is not pinned at all.
  $effect(() => {
    const el = payBar;
    if (!el) return;
    const root = document.documentElement;
    const measure = () => {
      const toast = el.querySelector<HTMLElement>('[data-testid="toast"]');
      const h = Math.ceil(el.offsetHeight - (toast?.offsetHeight ?? 0));
      root.style.setProperty('--bar-h', `${h}px`);
      // a little hysteresis so the bar does not flip between the two at the limit
      const limit = window.innerHeight * (barStatic ? 0.38 : 0.4);
      barStatic = h > limit;
    };
    untrack(measure); // barStatic is read in measure(): not a dependency of this effect
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
      root.style.removeProperty('--bar-h');
    };
  });

  // While the pay panel scrolls with the page, watch whether it is on screen.
  $effect(() => {
    const el = payBar;
    if (!el || !barStatic) return;
    const io = new IntersectionObserver(([e]) => (panelInView = !!e?.isIntersecting));
    io.observe(el);
    return () => {
      io.disconnect();
      panelInView = false;
    };
  });

  /**
   * The slim pinned "Pay RM x ↓" bar: pays at once when there is nothing left to fill
   * in, otherwise brings the full pay panel (method, total, Pay) into view.
   */
  function slimPay() {
    if (canPay && nameOk()) {
      void pay();
      return;
    }
    if (blocked()) return;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    payBar?.scrollIntoView({ block: 'end', behavior: reduce ? 'auto' : 'smooth' });
    payBar?.querySelector<HTMLElement>('[data-testid="pay"]')?.focus({ preventScroll: true });
  }

  function saveEdit(line: CartLine) {
    if (editIndex === null) return;
    const r = cart.replace(editIndex, line);
    if (!r.ok) {
      live.showToast(t('checkout.limit'), 3000);
      return;
    }
    live.announce(t('menu.updated', { name: nameById(line.item_id) }));
    editIndex = null;
  }

  async function showProblem(p: CheckoutProblem) {
    problem = p;
    problemItem =
      p.itemId ?? (p.lineIndex !== undefined ? cart.lines[p.lineIndex]?.item_id : null) ?? null;
    if (p.refreshMenu) await menuStore.load();
    await tick();
    if (p.field === 'name') await showNameError();
    else if (p.field === 'note') noteInput?.focus();
    else problemBox?.focus();
  }

  /** Only follow gateway URLs that are http(s) (or same-origin paths in the demo). */
  function redirect(url: string) {
    const u = new URL(url, window.location.href);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('bad redirect');
    window.location.assign(u.href);
  }

  /** No network: say so in the app. `unsure`: an earlier try may have taken money. */
  async function showOffline(unsure: boolean) {
    submitting = false;
    const p = describeCheckoutError(new ApiError(0, 'network'));
    await showProblem(unsure ? { ...p, key: 'checkout.networkUnsure' } : p);
  }

  async function pay() {
    if (submitting || blocked()) return; // a double tap never sends twice
    const name = cleanText(cart.pickupName);
    if (!nameOk()) {
      await showNameError();
      return;
    }
    if (!canPay || !name) return;
    if (cart.old !== null) {
      await bringUp(oldBox); // items from an earlier visit: they choose first
      return;
    }
    if (repeat) {
      await showRepeat();
      return;
    }

    submitting = true;
    problem = null;
    problemItem = null;
    await oneAtATime(() => checkout(name));
  }

  async function checkout(name: string) {
    const seenTotal = total;
    // another tab may have paid or changed this basket since the page was drawn
    recentOrders.reload();
    cart.sync();
    if (navigator.onLine === false) {
      await showOffline(sameBasketOrders(recentOrders.list, cart.lines, Date.now()).length > 0);
      return;
    }
    // Never pay from the cached menu (stale-while-revalidate): wait for the fresh one,
    // then stop if it changed anything (the lines show what is sold out; paused shows).
    if (menuStore.stale) {
      await menuStore.load();
      if (menuStore.stale) {
        await showOffline(false);
        return;
      }
      if (issues.length || menuStore.paused || menuStore.closed) {
        submitting = false;
        return;
      }
      // the fresh menu changed what they would pay: stop and say so first
      if (total !== seenTotal) {
        submitting = false;
        await tick();
        priceBox?.focus();
        return;
      }
    }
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

      // Never a second payment without asking about the first (H1): every recent order
      // with this basket is checked with the server. No answer means no payment.
      for (const rec of sameBasketOrders(recentOrders.list, cart.lines, Date.now())) {
        let st;
        try {
          st = await checkOrder(api, rec, true);
        } catch {
          await showOffline(true);
          return;
        }
        if (st?.status === 'cancelled') {
          await goto(resolve('/(customer)/order/[token]', { token: rec.token }));
          return;
        }
      }
      const taken = settleBasket();
      if (taken.length) {
        submitting = false;
        await leaveIfPaid(taken);
        return;
      }
      if (repeat) {
        submitting = false;
        await showRepeat();
        return;
      }

      // Same checkout as an unpaid order we can still pay (back button from the gateway,
      // or a retry after a dropped connection): reuse it.
      const prev = reusableOrder(recentOrders.list, signature, Date.now());
      if (prev) {
        const st = await withTimeout(api.getOrderStatus(prev.token)).catch(() => undefined);
        if (st === undefined || !(await canLeaveFor(prev.redirectUrl, window.location.href))) {
          await showOffline(true);
          return;
        }
        // an order at an older price is left to expire: a new one is made below
        if (st?.status === 'awaiting_payment' && st.total_sen === seenTotal) {
          redirect(prev.redirectUrl);
          return;
        }
      }

      // Same id for every try of this checkout until a reply arrives (Q9): if a reply is
      // lost and Pay is tapped again, the server returns the order it already made.
      const request_id = attemptId(browserStorage(), signature, Date.now());
      const r = await placeOrder(api, { ...body, request_id });
      // The server's price is not the one on the button: show it and ask again. The
      // unpaid order expires by itself; the next tap makes one at the new price.
      if (r.totalSen !== seenTotal && r.totalSen !== confirmedSen) {
        confirmedSen = r.totalSen;
        clearAttempt(browserStorage());
        await menuStore.load();
        menuStore.priceChange = r.totalSen;
        submitting = false;
        await tick();
        priceBox?.focus();
        return;
      }
      // Keep the request id until the payment page can be reached: a retry then gets
      // this same order.
      if (!(await canLeaveFor(r.redirectUrl, window.location.href))) {
        await showOffline(false);
        return;
      }
      menuStore.priceChange = null;
      recentOrders.add({
        token: r.token,
        createdAt: Date.now(),
        expiresAt: r.expiresAt,
        redirectUrl: r.redirectUrl,
        ...(r.returnRef ? { returnRef: r.returnRef } : {}),
        method: body.method,
        totalSen: r.totalSen,
        signature,
        orderNo: null,
        status: 'awaiting_payment'
      });
      clearAttempt(browserStorage()); // only once the order itself is remembered
      redirect(r.redirectUrl);
      // Stay "submitting" while the browser leaves; pageshow resets it on return.
      setTimeout(() => (submitting = false), 10_000);
    } catch (e) {
      submitting = false;
      const p = describeCheckoutError(e);
      // that checkout can no longer be paid: the next tap starts a new one
      if (p.newAttempt) clearAttempt(browserStorage());
      await showProblem(p);
    }
  }

  /**
   * create-order, with a fresh robot-check token per request when Turnstile is on
   * (RT-02; the module is only loaded then), and a short automatic wait while another
   * copy of this checkout is still preparing its payment page (SR-01).
   */
  async function placeOrder(api: CustomerApi, body: CreateOrderBody) {
    for (let attempt = 0; ; attempt++) {
      let turnstile_token: string | undefined;
      if (TURNSTILE_SITE_KEY && !api.demo) {
        const { browserHost, createTurnstile } = await import('#lib/turnstile.ts');
        robot ??= createTurnstile(TURNSTILE_SITE_KEY, browserHost());
        turnstile_token = (await robot.token(robotBox ?? document.body)) ?? undefined;
      }
      try {
        return await api.createOrder(turnstile_token ? { ...body, turnstile_token } : body);
      } catch (e) {
        if (e instanceof ApiError && e.code === 'payment_pending' && attempt < 2) {
          await new Promise((r) => setTimeout(r, 2_000));
          continue;
        }
        throw e;
      }
    }
  }

  /** A paid order emptied the basket: its page is the answer. Else the notice says so. */
  async function leaveIfPaid(taken: { token: string }[]) {
    const last = taken.at(-1);
    if (last && !cart.lines.length) {
      await goto(resolve('/(customer)/order/[token]', { token: last.token }));
    }
  }

  /** Pay on a basket that is already paid for: bring the warning into view. */
  async function showRepeat() {
    await tick();
    await bringUp(repeatBox);
  }

  async function bringUp(box: HTMLElement | undefined) {
    await tick();
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    box?.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    box?.focus({ preventScroll: true });
  }

  /** Back on the cart (from the payment app, or opened again): ask about open orders. */
  async function checkPaidOnReturn() {
    await leaveIfPaid(await refreshOrders());
  }

  /**
   * Back from the status page of an order just paid lands here with the cart emptied:
   * nothing to do on an empty cart, so go on to the menu (it shows the order pill).
   * Only for Back/Forward: an empty cart opened on purpose stays (with the pill too).
   */
  function leaveIfOrderPlaced() {
    cart.sync();
    recentOrders.reload();
    if (cart.lines.length === 0 && recentOrders.pill) {
      void goto(resolve('/(customer)'), { replaceState: true });
    }
  }

  afterNavigate((nav) => {
    const entry = performance.getEntriesByType('navigation')[0] as
      PerformanceNavigationTiming | undefined;
    const traversed =
      nav.type === 'popstate' || (nav.type === 'enter' && entry?.type === 'back_forward');
    if (traversed) leaveIfOrderPlaced();
  });

  onMount(() => {
    online = navigator.onLine;
    const onOnline = () => {
      online = true;
      // "No connection" is old news now
      if (problem?.key === 'checkout.network' || problem?.key === 'checkout.networkUnsure') {
        problem = null;
      }
      void menuStore.load();
      void checkPaidOnReturn();
    };
    const onOffline = () => (online = false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    // Always re-check sold-out / paused before paying (the cached menu may be stale).
    void menuStore.load();
    void checkPaidOnReturn();
    const reset = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      submitting = false;
      leaveIfOrderPlaced();
      void checkPaidOnReturn();
    };
    window.addEventListener('pageshow', reset);
    const stop = onResume(() => {
      void menuStore.load();
      cart.sync();
      void checkPaidOnReturn();
    });
    const stopWatch = watchUnpaid();
    const stopLive = menuStore.liveWhileVisible(CART_POLL_MS);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      stopLive();
      stopWatch();
      window.removeEventListener('pageshow', reset);
      stop();
    };
  });
</script>

<svelte:head
  ><title>{t('cart.title')} · {shopName(menu?.settings?.business_name)}</title></svelte:head
>

<main class="cust" class:has-pay={cart.lines.length > 0} class:bar-static={barStatic}>
  <TopBar
    backHref={resolve('/(customer)')}
    backLabel={t('menu.backToMenu')}
    aside={t('app.takeaway')}
  />
  {#if cart.lines.length}<Steps current={1} />{/if}
  <h1 class="head title">{t('cart.title')}</h1>
  {#if !repeat}<div class="paidslot"><PaidNotice /></div>{/if}

  {#if cart.lines.length === 0}
    <!-- an order already on its way: the way back to it (e.g. after Back from its page) -->
    {#if recentOrders.pill}<div class="block"><OrderPill /></div>{/if}
    <div class="empty" data-testid="cart-empty">
      <div class="empty__art" aria-hidden="true">
        <span class="empty__shadow"></span>
        <svg
          class="float"
          width="96"
          height="96"
          viewBox="0 0 48 48"
          fill="none"
          stroke="currentColor"
          stroke-width="1.1"
          stroke-linecap="round"
          stroke-linejoin="round"
          ><path d="M14 13h20l-3 27H17z" /><path d="M12.5 13h23" /><path d="M15 9h18" /></svg
        >
        <svg
          class="float float--2"
          width="84"
          height="84"
          viewBox="0 0 48 48"
          fill="none"
          stroke="currentColor"
          stroke-width="1.2"
          stroke-linecap="round"
          stroke-linejoin="round"
          ><path d="M6 30c2-8 9-13 18-13s16 5 18 13c-6 3-12 4-18 4S12 33 6 30z" /><path
            d="M17 19l3 13"
          /><path d="M24 17v16" /><path d="M31 19l-3 13" /></svg
        >
      </div>
      <h2 class="head">{t('cart.emptyTitle')}</h2>
      <p>{t('cart.emptySub')}</p>
      <a class="pbtn pbtn--go" href={resolve('/(customer)')} data-testid="empty-back"
        >{t('cart.browse')}</a
      >
    </div>
    {#if closed}<div class="block"><ClosedBanner basket /></div>{/if}
    {#if quickPicks.length && !paused}
      <section class="block picks" aria-labelledby="picks-h">
        <h2 class="eyebrow" id="picks-h">{t('cart.quickPicks')}</h2>
        <ul>
          {#each quickPicks as p (p.id)}
            <li class="pick">
              <span class="pick__t"><b>{itemName(p)}</b><span>{formatSen(p.price_sen)}</span></span>
              <button
                type="button"
                class="cbtn cbtn--line"
                aria-label={t('menu.add', { name: itemName(p) })}
                onclick={() => pick(p)}><Icon name="plus" size={16} stroke={1.8} /></button
              >
            </li>
          {/each}
        </ul>
      </section>
    {/if}
  {:else}
    {#if cart.old !== null}
      <div class="block" bind:this={oldBox} tabindex="-1"><OldBasket /></div>
    {/if}
    {#if repeat}
      <div class="block">
        <div class="repeat" bind:this={repeatBox} tabindex="-1" data-testid="repeat-order">
          <p><b>{t('paid.title', { no: `#${repeat.orderNo ?? ''}` })}</b></p>
          <p>{t('repeat.why')}</p>
          <a
            class="pbtn pbtn--go pbtn--block"
            href={resolve('/(customer)/order/[token]', { token: repeat.token })}>{t('paid.view')}</a
          >
          <button
            type="button"
            class="pbtn pbtn--ghost pbtn--block"
            onclick={() => {
              if (blocked()) return;
              settle();
              repeatOk = basketKey(cart.lines);
            }}>{t('order.sameAgain')}</button
          >
        </div>
      </div>
    {/if}
    {#if !paused && closed}
      <div class="block"><ClosedBanner basket /></div>
    {/if}
    {#if paused}
      <div class="block">
        <!-- nothing to fill in while paused: the name and payment method are hidden -->
        <Banner icon="pause" tone="info" title={t('menu.pausedTitle')} testid="paused-banner">
          {t('cart.pausedWhy')}
        </Banner>
      </div>
    {/if}

    {#if !online || menuStore.unreachable}
      <div class="block">
        <Banner alert icon="alert" testid="cart-offline">
          {online ? t('cart.unreachable') : t('cart.offline')}
        </Banner>
      </div>
    {/if}

    <MenuFreshness><p>{t('cart.staleWhy')}</p></MenuFreshness>

    {#if menuStore.priceChange !== null}
      <div class="block" bind:this={priceBox} tabindex="-1">
        <Banner
          alert
          icon="alert"
          title={t('cart.priceChanged', { total: formatSen(total) })}
          testid="price-changed"
        >
          {t('cart.priceChangedWhy')}
        </Banner>
      </div>
    {/if}

    {#if problem}
      <div class="block" bind:this={problemBox} tabindex="-1">
        <Banner alert testid="checkout-error">
          {t(
            problem.key === 'checkout.openOrders' && !unpaidOrder
              ? 'checkout.sharedNetwork'
              : problem.key,
            { name: problemItem ? nameById(problemItem) : '' }
          )}
          {#if problem.key === 'checkout.openOrders' && unpaidOrder}
            <a
              class="pbtn pbtn--ghost rm"
              href={resolve('/(customer)/order/[token]', { token: unpaidOrder.token })}
              >{t('checkout.openOrderLink')}</a
            >
          {/if}
          {#if problem.key === 'checkout.network' || problem.key === 'checkout.networkUnsure'}
            <button type="button" class="pbtn pbtn--ghost rm" aria-busy={submitting} onclick={pay}
              >{t('checkout.retry')}</button
            >
          {/if}
          {#if problemItem && cart.lines.some((l) => l.item_id === problemItem)}
            <button
              type="button"
              class="pbtn pbtn--ghost rm"
              onclick={() => {
                if (blocked()) return;
                settle();
                const id = problemItem!;
                const name = nameById(id);
                cart.removeItem(id);
                live.announce(t('cart.removed', { name }));
              }}
              data-testid="error-remove"
              >{t('cart.removeItem', { name: nameById(problemItem) })}</button
            >
          {/if}
        </Banner>
      </div>
    {:else if issues.length > 0}
      <div class="block">
        <Banner testid="cart-issues">{t('cart.fixItems')}</Banner>
      </div>
    {/if}

    <section class="block lines-block" aria-labelledby="items-h">
      <h2 class="sr-only" id="items-h">{t('cart.yourItems')}</h2>
      <ul>
        {#each cart.lines as line, i (i + '|' + line.item_id)}
          {@const item = menuStore.byId.get(line.item_id)}
          <CartLineRow
            {line}
            name={item ? itemName(item) : line.item_id}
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
      <a class="tlink more" href={resolve('/(customer)')}
        ><Icon name="plus" size={14} stroke={2} />{t('cart.addMore')}</a
      >
      <!-- said with the order, above the pinned Pay (the bar stays total + Pay: QC6) -->
      {#if !paused && !closed}
        <p class="cashnote" data-testid="cash-note">{t('cart.cash')}</p>
      {/if}
    </section>

    <!-- the name follows the items, so the order is what you see first; Pay without a
         name scrolls here -->
    {#if !paused && !closed}
      <section class="block pickup" aria-labelledby="pickup-h" bind:this={nameBlock}>
        <h2 class="sr-only" id="pickup-h">{t('cart.pickup')}</h2>
        <label class="fld">
          <span class="fld__l">
            <span class="eyebrow">{t('cart.pickupName')}</span><span class="req"
              >{t('cart.required')}</span
            >
          </span>
          <input
            bind:this={nameInput}
            bind:value={cart.pickupName}
            type="text"
            autocomplete="given-name"
            autocapitalize="words"
            enterkeyhint="done"
            maxlength={charLimitUnits(LIMITS.maxPickupName)}
            required
            aria-required="true"
            aria-invalid={nameError ? 'true' : undefined}
            aria-describedby={[nameError && 'name-err', nameTip && 'name-hint', 'name-use']
              .filter(Boolean)
              .join(' ')}
            oninput={(e) => {
              cart.pickupName = clampInput(e.currentTarget, LIMITS.maxPickupName);
              if (nameError && nameOk()) nameError = false;
            }}
            data-testid="pickup-name"
          />
        </label>
        {#if nameError}<p class="err" id="name-err" data-testid="name-error">
            {t('cart.nameError')}
          </p>{/if}
        {#if nameTip}
          <div class="nametip">
            <Hint
              id="name-hint"
              text={t('hint.cart')}
              testid="hint-cart"
              ondismiss={() => (nameTip = false)}
            />
          </div>
        {/if}
        <p class="hint use" id="name-use" data-testid="name-use">
          {t('cart.nameUse')} ·
          <a href={resolve('/(customer)/legal/privacy')}>{t('legal.privacy')}</a>
        </p>
      </section>
    {/if}

    <div class="block">
      <label class="fld">
        <span class="fld__l">
          <span class="eyebrow">{t('cart.baristaNote')}</span>
          <span class="req" aria-hidden="true">{charLength(cart.note)}/{LIMITS.maxNote}</span>
        </span>
        <textarea
          bind:this={noteInput}
          bind:value={cart.note}
          rows="2"
          maxlength={charLimitUnits(LIMITS.maxNote)}
          oninput={(e) => (cart.note = clampInput(e.currentTarget, LIMITS.maxNote))}
          placeholder={t('cart.notePlaceholder')}
          data-testid="order-note"
        ></textarea>
      </label>
    </div>

    <p class="block hint">{t('cart.priceNote')}</p>

    {#if !paused && !closed}
      <!-- how to pay: directly above the pinned total and Pay, which names the choice -->
      <div class="block checkout">
        <PaymentMethods bind:value={cart.method} />
        <p class="payto" data-testid="pay-to">
          {t('cart.payTo', { price: formatSen(total), ...payTo })}
        </p>
        <p class="payto" data-testid="pay-next">{t('cart.next')}</p>
        <p class="agree" data-testid="pay-agree">
          {t('legal.agreeBefore')}
          <a href={resolve('/(customer)/legal/terms')}>{t('legal.agreeTerms')}</a>
          {t('legal.agreeAnd')}
          <a href={resolve('/(customer)/legal/refund')}>{t('legal.agreeRefund')}</a>
        </p>
      </div>
    {/if}
  {/if}

  {#if menu}
    <footer class="block" data-testid="site-foot">
      <SellerInfo name={menu.settings?.business_name} phone={menu.settings?.contact_phone} />
    </footer>
  {/if}
</main>

{#if cart.lines.length > 0}
  <div
    class="bottombar paybar"
    class:is-static={barStatic}
    bind:this={payBar}
    data-testid="bottom-bar"
  >
    <DockedToast />
    <div class="totals">
      <span>{t('cart.total')}</span>
      {#if !paused && !closed}
        <!-- the choice itself is further down the page: change it from here (L6) -->
        <button type="button" class="swap" onclick={swapMethod} data-testid="pay-switch"
          >{t('cart.switchTo', { method: t(`cart.payWith.${otherMethod}`) })}</button
        >
      {/if}
      <span class="head totals__n" aria-live="polite" data-testid="cart-total"
        >{formatSen(total)}</span
      >
    </div>
    {#if cart.method === 'duitnow' && !paused && !closed}
      <p class="qrhint" data-testid="duitnow-hint">{t('cart.duitnowSub')}</p>
    {/if}
    <button
      type="button"
      class="pbtn pbtn--go pbtn--lg pbtn--block"
      disabled={!canPay}
      aria-disabled={!canPay}
      aria-busy={submitting}
      onclick={pay}
      data-testid="pay"
    >
      {#if submitting}
        <span class="busy-spin" aria-hidden="true"></span>{t('app.working')}
      {:else if paused}
        <Icon name="pause" size={16} stroke={2} />
        {t('cart.payPaused')}
      {:else if closed}
        <Icon name="pause" size={16} stroke={2} />
        {t('closed.pay')}
      {:else}
        <Icon name="lock" size={16} stroke={2} />
        {t('cart.pay', { price: formatSen(total), method: t(`cart.payWith.${cart.method}`) })}
      {/if}
    </button>
    {#if TURNSTILE_SITE_KEY}
      <div class="robot" bind:this={robotBox} data-testid="robot-check"></div>
    {/if}
  </div>
  {#if barStatic && !paused && !closed}
    <!-- the full panel scrolls with the page: one slim pinned line says where Pay is -->
    <div class="payslim" data-testid="pay-slim" hidden={panelInView}>
      <button
        type="button"
        class="pbtn pbtn--go pbtn--block payslim__btn"
        disabled={!canPay}
        aria-busy={submitting}
        onclick={slimPay}
        data-testid="pay-slim-go"
        ><span class="payslim__t" data-testid="pay-slim-label"
          >{t('cart.paySlim', { price: formatSen(total) })}
          <span aria-hidden="true">↓</span></span
        ></button
      >
    </div>
  {/if}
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
  /* --bar-h: the pay bar's measured height (script). The page ends above it and focused
     or scrolled-to fields stop clear of it; the fallbacks cover the first frame. */
  .cust.has-pay {
    padding-bottom: calc(var(--bar-h, 260px) + 16px);
  }
  :global(html:has(.cust.has-pay)) {
    scroll-padding-bottom: calc(var(--bar-h, 260px) + 16px);
  }
  /* too tall to pin (large text / zoom): the bar follows the page instead */
  .cust.has-pay.bar-static {
    min-height: 0;
    padding-bottom: 0;
  }
  :global(html:has(.cust.has-pay.bar-static)) {
    /* clear of the slim pinned bar (44 px button + 2 × 6 px) */
    scroll-padding-bottom: calc(56px + var(--safe-b) + 16px);
  }
  .payslim {
    position: fixed;
    z-index: 20;
    bottom: 0;
    left: 50%;
    transform: translateX(-50%);
    width: min(100%, var(--col));
    padding: 6px 16px calc(6px + var(--safe-b));
    background: var(--bg);
    box-shadow: 0 -1px 0 var(--line);
  }
  .payslim[hidden] {
    display: none;
  }
  .payslim__btn {
    min-height: 44px;
    padding: 0 12px;
    box-shadow: none;
  }
  .payslim__t {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .paybar.is-static {
    position: static;
    transform: none;
    margin: 0 auto;
    padding-top: 28px;
    background: none;
  }
  .title {
    margin: 18px var(--gutter) 0;
    font-size: min(2rem, 14vw);
    line-height: 1.25;
  }
  .block {
    padding: 22px var(--gutter) 0;
  }
  .paidslot :global(.paid) {
    margin: 16px var(--gutter) 0;
  }
  .repeat {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 16px 20px;
    border: 2px solid var(--accent);
    border-radius: 24px;
    background: var(--surface);
    font-size: 0.9375rem;
    line-height: 1.5;
  }
  .repeat .pbtn {
    min-height: 48px;
  }
  .cashnote {
    font-size: 0.875rem;
    line-height: 1.4;
    color: var(--ink);
  }
  .block:focus {
    outline: none;
  }
  .lines-block {
    padding-top: 10px;
  }
  .more {
    min-height: 48px;
    font-weight: 500;
  }
  .fld {
    display: block;
  }
  .fld__l {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
  }
  .req {
    font-size: 0.8125rem;
    color: var(--ink2);
  }
  .fld input,
  .fld textarea {
    display: block;
    width: 100%;
    margin-top: 10px;
    border: 1px solid var(--control-2);
    border-radius: 16px;
    background: var(--surface);
    font-size: 1.0625rem;
  }
  .fld input {
    height: 54px;
    padding: 0 18px;
  }
  .fld textarea {
    min-height: 54px;
    padding: 14px 18px;
    font-size: 1rem;
    resize: vertical;
  }
  .fld input::placeholder,
  .fld textarea::placeholder {
    color: var(--ink2);
    opacity: 1;
  }
  .fld input:focus,
  .fld textarea:focus {
    border-color: var(--ink);
  }
  .fld input[aria-invalid='true'] {
    border-color: var(--accent);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .fld input[aria-invalid='true']:focus-visible {
    outline-color: var(--accent);
  }
  .err {
    margin-top: 6px;
    font-size: 0.9375rem;
  }
  .hint {
    margin-top: 8px;
    font-size: 0.875rem;
    color: var(--ink2);
  }
  .nametip {
    margin-top: 10px;
  }
  .rm {
    margin-top: 10px;
    min-height: 44px;
    font-size: 0.875rem;
  }
  .paybar {
    padding-top: 10px;
    background: var(--bg);
  }
  .checkout .payto {
    margin-top: 8px;
  }
  .payto {
    font-size: 0.8125rem;
    line-height: 1.4;
    color: var(--ink2);
    text-align: center;
    overflow-wrap: anywhere;
  }
  .agree {
    margin: 4px -18px 0;
    font-size: 0.8125rem;
    line-height: 1.385;
    color: var(--ink2);
    text-align: center;
  }
  /* 44 px touch targets in an 18 px line */
  .agree a,
  .use a {
    display: inline-block;
    /* 45, not 44: mid slide-in the box can measure 43.99998 */
    min-width: 45px;
    padding: 13px 0;
    font-weight: 600;
    color: var(--label);
  }
  .agree a {
    margin: 0;
  }
  .use {
    margin-top: 0;
  }
  .totals {
    display: flex;
    flex-wrap: wrap;
    column-gap: 8px;
    justify-content: space-between;
    align-items: baseline;
    padding-bottom: 4px;
    font-size: 0.9375rem;
    color: var(--ink2);
  }
  /* a 44 px target that does not make the pinned bar taller */
  .swap {
    min-height: 44px;
    min-width: 45px;
    align-self: baseline;
    margin: -12px 0 -10px;
    padding: 0 8px;
    text-decoration: underline;
    text-underline-offset: 3px;
    color: var(--ink);
  }
  /* zoomed text: no room beside the total without a taller bar */
  @media (max-width: 300px) {
    .swap {
      display: none;
    }
  }
  .qrhint {
    margin: -2px 0 8px;
    font-size: 0.875rem;
    line-height: 1.35;
    color: var(--ink2);
  }
  .totals__n {
    margin-left: auto;
    white-space: nowrap;
    font-size: 1.625rem;
    color: var(--ink);
  }
  .paybar :global(.pbtn) {
    border-radius: 29px;
  }
  /* 200 % zoom (about 180 px wide): give the words the width */
  @media (max-width: 240px) {
    .block {
      padding-left: 12px;
      padding-right: 12px;
    }
    .paybar {
      padding-left: 8px;
      padding-right: 8px;
    }
    .paybar :global(.pbtn) {
      gap: 4px;
      padding: 8px;
      font-size: 0.9375rem;
      border-radius: 20px;
    }
    /* the tip takes the full width; its close button drops below */
    .nametip :global(.hint) {
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 0;
      padding: 8px 2px 0 10px;
    }
    .nametip :global(.hint p) {
      flex-basis: 100%;
    }
    .nametip :global(.hint__dot) {
      display: none;
    }
    .fld .eyebrow {
      letter-spacing: 0.04em;
    }
  }
  .empty {
    padding: 0 32px;
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
  }
  .empty__art {
    position: relative;
    width: 200px;
    height: 150px;
    margin-top: 44px;
    color: var(--stroke);
  }
  .empty__shadow {
    position: absolute;
    left: 20px;
    right: 20px;
    bottom: 6px;
    height: 14px;
    border-radius: 50%;
    background: var(--line);
  }
  .float {
    position: absolute;
    left: 22px;
    bottom: 16px;
    animation: float 4.2s ease-in-out infinite;
  }
  .float--2 {
    left: auto;
    right: 18px;
    bottom: 14px;
    animation-delay: 1.2s;
  }
  @keyframes float {
    0%,
    100% {
      transform: translateY(0);
    }
    50% {
      transform: translateY(-5px);
    }
  }
  .empty h2 {
    margin-top: 30px;
    font-size: 1.375rem;
  }
  .empty p {
    max-width: 280px;
    margin-top: 10px;
    font-size: 0.9375rem;
    line-height: 1.6;
    color: var(--ink2);
  }
  .empty .pbtn {
    margin-top: 28px;
    min-width: 220px;
  }
  .picks {
    padding-top: 48px;
  }
  .pick {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 14px 0;
    border-bottom: 1px solid var(--line);
  }
  .pick:last-child {
    border-bottom: 0;
  }
  .pick__t {
    flex: 1;
    min-width: 0;
  }
  .pick__t b {
    display: block;
    font-size: 1rem;
    font-weight: 500;
  }
  .pick__t span {
    display: block;
    margin-top: 3px;
    font-size: 0.8125rem;
    color: var(--ink2);
  }
  /* Cloudflare Turnstile (RT-02): empty unless Cloudflare asks the customer to tick */
  .robot {
    display: flex;
    justify-content: center;
    margin-top: 8px;
  }
  .robot:empty {
    display: none;
  }
</style>
