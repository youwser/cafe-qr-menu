<script lang="ts">
  import { page } from '$app/state';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  // Owner sign-in (Supabase Auth email + password; app_metadata.role must be 'owner').
  import { BRAND_FALLBACK, DEMO, isConfigured } from '#lib/config.ts';
  import Icon from '#lib/staff/components/Icon.svelte';
  import { t } from '#lib/i18n/index.svelte.ts';
  import { staff } from '#lib/staff/store.svelte.ts';
  import { StaffError } from '#lib/staff/types.ts';

  let email = $state('');
  let password = $state('');
  let error = $state('');
  let busy = $state(false);
  let reveal = $state(false);
  // The menu (settings.business_name) is only readable once signed in.
  const brand = BRAND_FALLBACK.replace(/\s*\(placeholder\)$/, '');
  const available = isConfigured || DEMO;

  // ---- password reset (Supabase's own email link, which comes back to ?reset=1) -----
  const resetting = $derived(page.url.searchParams.has('reset'));
  let note = $state('');
  let newPassword = $state('');

  async function forgot() {
    if (busy || !available) return;
    note = '';
    error = '';
    if (!email.trim()) return void (error = t('staff.login.resetNeedEmail'));
    busy = true;
    try {
      if (!staff.ready) await staff.init();
      const back = `${location.origin}${resolve('/staff/login')}?reset=1`;
      await staff.api!.requestPasswordReset(email, back);
      note = t('staff.login.resetSent');
    } catch (err) {
      error =
        err instanceof StaffError && err.code === 'network'
          ? t('err.network')
          : t('staff.login.resetFailed');
    } finally {
      busy = false;
    }
  }

  async function savePassword(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    error = '';
    if (newPassword.length < 8) return void (error = t('staff.login.weak'));
    busy = true;
    try {
      await staff.api!.updatePassword(newPassword);
      newPassword = '';
      await goto(resolve('/staff'), { replaceState: true });
    } catch (err) {
      error =
        err instanceof StaffError && err.code === 'network'
          ? t('err.network')
          : t('staff.login.weak');
    } finally {
      busy = false;
    }
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (busy || !available) return;
    busy = true;
    error = '';
    try {
      // submitted while the app was still loading: keep it and sign in once ready
      if (!staff.ready) await staff.init();
      await staff.signIn(email, password);
      password = '';
    } catch (err) {
      error =
        err instanceof StaffError && err.code === 'forbidden'
          ? t('staff.notOwner')
          : err instanceof StaffError && err.code === 'network'
            ? t('err.network')
            : t('staff.signInError');
    } finally {
      busy = false;
    }
  }
</script>

<main class="login">
  <div class="login__art">
    <span class="login__brand">{staff.menu?.businessName || brand}</span>
    <div class="login__cup" aria-hidden="true">
      <svg
        class="steam"
        width="120"
        height="60"
        viewBox="0 0 48 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1"
        stroke-linecap="round"
        ><path d="M18 20c-2-2.5 2-4 0-7" /><path d="M24 21c-2-2.5 2-4 0-7" /><path
          d="M30 20c-2-2.5 2-4 0-7"
        /></svg
      >
      <svg
        class="cup"
        width="190"
        height="190"
        viewBox="0 0 48 48"
        fill="none"
        stroke="currentColor"
        stroke-width=".8"
        stroke-linecap="round"
        stroke-linejoin="round"
        ><path d="M12 20h20v8a10 10 0 0 1-20 0z" /><path d="M32 22h3a3.5 3.5 0 0 1 0 7h-3.5" /><path
          d="M8 40h28"
        /></svg
      >
    </div>
    <p class="login__tag">{t('staff.tagline')}</p>
  </div>

  <div class="login__side">
    {#if resetting && staff.session?.isOwner && !staff.recovering}
      <!-- signed in, but not from the email: an unlocked iPad must not be enough to take
           over the account -->
      <div class="login__form" data-testid="reset-needs-email">
        <h1 class="login__h">{t('staff.login.newTitle')}</h1>
        <p class="login__sub">{t('staff.login.needEmail')}</p>
        <a class="s-btn s-btn--block login__go" href={resolve('/staff')}
          >{t('staff.login.toBoard')}</a
        >
      </div>
    {:else if resetting && staff.session?.isOwner}
      <form class="login__form" onsubmit={savePassword} data-testid="new-password">
        <h1 class="login__h">{t('staff.login.newTitle')}</h1>
        <label class="login__lbl" for="staff-new-pw">{t('staff.login.newPassword')}</label>
        <input
          id="staff-new-pw"
          class="s-input"
          type="password"
          autocomplete="new-password"
          bind:value={newPassword}
        />
        {#if error}<p class="s-err login__msg" role="alert">{error}</p>{/if}
        <button class="s-btn s-btn--block login__go" type="submit" disabled={busy}
          >{t('staff.login.savePassword')}</button
        >
      </form>
    {:else}
      <form class="login__form" onsubmit={submit} data-testid="staff-login">
        {#if resetting && staff.ready}<p class="s-err login__msg" role="alert">
            {t('staff.login.expired')}
          </p>{/if}
        {#if DEMO}<div class="login__eyebrow">
            <span class="demotag" data-testid="demo-tag">{t('demo.tag')}</span>
          </div>{/if}
        <h1 class="login__h">{t('staff.ownerSignIn')}</h1>
        <p class="login__sub">{t('staff.signInSub')}</p>
        {#if !available}<p class="login__note">{t('app.notConfigured')}</p>{/if}
        {#if DEMO}<p class="login__note">{t('demo.loginHint')}</p>{/if}
        {#if staff.sessionEnded}<p class="s-err login__msg" role="alert">
            {t('staff.sessionExpired')}
          </p>{/if}

        <label class="login__lbl" for="staff-email">{t('staff.email')}</label>
        <input
          id="staff-email"
          class="s-input"
          type="email"
          autocomplete="username"
          required
          bind:value={email}
        />
        <label class="login__lbl" for="staff-pw">{t('staff.password')}</label>
        <div class="login__pw">
          <input
            id="staff-pw"
            class="s-input"
            type={reveal ? 'text' : 'password'}
            autocomplete="current-password"
            required
            bind:value={password}
          />
          <button
            type="button"
            class="s-iconbtn"
            aria-label={t('staff.showPassword')}
            aria-pressed={reveal}
            onclick={() => (reveal = !reveal)}
            ><Icon name={reveal ? 'eyeOff' : 'eye'} size={20} stroke={1.7} /></button
          >
        </div>
        {#if error}<p class="s-err login__msg" role="alert">{error}</p>{/if}
        <button
          class="s-btn s-btn--block login__go"
          type="submit"
          disabled={!available || busy}
          aria-busy={busy || (available && !staff.ready)}
          >{available && !staff.ready
            ? t('staff.gettingReady')
            : busy
              ? t('staff.signingIn')
              : t('staff.signIn')}</button
        >
        <button
          type="button"
          class="s-link login__forgot"
          disabled={!available || busy}
          onclick={forgot}>{t('staff.login.forgot')}</button
        >
        {#if note}<p class="login__note" role="status">{note}</p>{/if}
        <p class="login__foot">{t('staff.signInFoot')}</p>
      </form>
    {/if}
  </div>
</main>

<style>
  .login {
    min-height: 100vh;
    min-height: 100dvh;
    display: flex;
  }
  .login__art {
    position: relative;
    width: 460px;
    flex: none;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 40px;
    background: var(--caramel);
  }
  .login__brand {
    position: absolute;
    top: 40px;
    left: 44px;
    font-family: var(--font-head);
    font-weight: 700;
    font-size: 0.9375rem;
    letter-spacing: 0.18em;
    text-transform: uppercase;
  }
  .login__cup {
    position: relative;
    width: 240px;
    height: 240px;
    display: grid;
    place-items: center;
    color: var(--stroke);
  }
  .steam {
    position: absolute;
    top: 6px;
  }
  .steam path {
    animation: steam 3.2s ease-in-out infinite;
  }
  .steam path:nth-child(2) {
    animation-delay: 1s;
  }
  .steam path:nth-child(3) {
    animation-delay: 2s;
  }
  .cup {
    margin-top: 40px;
  }
  .login__tag {
    margin-top: 24px;
    font-size: 0.9375rem;
    color: var(--ink3);
    text-align: center;
  }
  .login__side {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 40px 32px;
  }
  .login__form {
    width: 100%;
    max-width: 400px;
  }
  .login__eyebrow {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .login__h {
    margin-top: 10px;
    font-family: var(--font-head);
    font-size: 2.5rem;
    font-weight: 500;
    line-height: 1.2;
  }
  .login__sub {
    margin-top: 10px;
    font-size: 1rem;
    line-height: 1.6;
    color: var(--ink2);
  }
  .login__note {
    margin-top: 10px;
    font-size: 0.875rem;
    color: var(--ink2);
  }
  .login__msg {
    margin-top: 16px;
  }
  .login__lbl {
    display: block;
    margin-top: 24px;
    font-size: 0.875rem;
    font-weight: 600;
  }
  .login__lbl:first-of-type {
    margin-top: 40px;
  }
  .login .s-input {
    margin-top: 10px;
    min-height: 56px;
    padding: 0 18px;
    font-size: 1.0625rem;
  }
  .login__pw {
    position: relative;
  }
  .login__pw .s-input {
    padding-right: 64px;
  }
  .login__pw .s-iconbtn {
    position: absolute;
    right: 4px;
    bottom: 4px;
    border-radius: 12px;
    color: var(--ink2);
  }
  .login__go {
    margin-top: 36px;
  }
  .login__forgot {
    display: block;
    width: 100%;
    min-height: 48px;
    margin-top: 8px;
  }
  .login__foot {
    margin-top: 22px;
    font-size: 0.875rem;
    color: var(--ink2);
    text-align: center;
  }
  @keyframes steam {
    0% {
      transform: translateY(4px);
      opacity: 0;
    }
    40% {
      opacity: 0.8;
    }
    100% {
      transform: translateY(-12px);
      opacity: 0;
    }
  }
  @media (max-width: 1000px) {
    .login__art {
      width: 38%;
    }
    .login__cup {
      transform: scale(0.8);
    }
  }
  @media (max-width: 700px) {
    .login__art {
      display: none;
    }
  }
</style>
