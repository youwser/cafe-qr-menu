<script lang="ts">
  // Owner sign-in (Supabase Auth email + password; app_metadata.role must be 'owner').
  import { DEMO, isConfigured } from '#lib/config.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import { staff } from '#lib/staff/store.svelte.ts';
  import { StaffError } from '#lib/staff/types.ts';

  let email = $state('');
  let password = $state('');
  let error = $state('');
  let busy = $state(false);
  const available = isConfigured || DEMO;

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (busy || !staff.api) return;
    busy = true;
    error = '';
    try {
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
  <form class="panel" onsubmit={submit} data-testid="staff-login">
    <div class="login__h">
      <h1>{t('staff.signIn')}</h1>
      {#if DEMO}<span class="demotag" data-testid="demo-tag">{t('demo.tag')}</span>{/if}
    </div>
    {#if !available}<p class="note">{t('app.notConfigured')}</p>{/if}
    {#if DEMO}<p class="note">{t('demo.loginHint')}</p>{/if}
    {#if staff.sessionEnded}<p class="err" role="alert">{t('staff.sessionExpired')}</p>{/if}
    <label class="field"
      >{t('staff.email')}<input
        type="email"
        autocomplete="username"
        required
        bind:value={email}
      /></label
    >
    <label class="field"
      >{t('staff.password')}<input
        type="password"
        autocomplete="current-password"
        required
        bind:value={password}
      /></label
    >
    {#if error}<p class="err" role="alert">{error}</p>{/if}
    <button
      class="btn btn--dark btn--block"
      type="submit"
      disabled={!available || busy || !staff.ready}
      >{busy ? t('staff.signingIn') : t('staff.signIn')}</button
    >
  </form>
</main>

<style>
  .login {
    max-width: 440px;
    margin: 64px auto;
    padding: 0 16px;
  }
  .login__h {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .login h1 {
    font-size: 22px;
    font-weight: 500;
  }
  .login .note {
    margin-top: 8px;
  }
  .login .btn {
    margin-top: 20px;
    min-height: 56px;
  }
  .err {
    margin-top: 12px;
  }
</style>
