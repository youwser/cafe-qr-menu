<script lang="ts">
  // Staff shell (iPad). Owner sign-in guard + navigation.
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import { currentSession, isOwner, signIn, signOut } from '#lib/api/staff.ts';
  import { isConfigured } from '#lib/config.ts';
  import { t } from '#lib/i18n/index.svelte.ts';

  let { children } = $props();
  let auth = $state<'loading' | 'signed-out' | 'not-owner' | 'owner'>('loading');
  let email = $state('');
  let password = $state('');
  let error = $state('');

  onMount(async () => {
    if (!isConfigured) {
      auth = 'signed-out';
      return;
    }
    const s = await currentSession().catch(() => null);
    auth = !s ? 'signed-out' : isOwner(s) ? 'owner' : 'not-owner';
  });

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    error = '';
    try {
      const s = await signIn(email, password);
      auth = isOwner(s) ? 'owner' : 'not-owner';
    } catch {
      error = t('staff.signInError');
    }
  }

  async function logout() {
    await signOut();
    auth = 'signed-out';
  }
</script>

<svelte:head>
  <meta name="robots" content="noindex" />
  <title>{t('staff.title')}</title>
</svelte:head>

{#if auth === 'owner'}
  <div class="staff">
    <nav class="snav">
      <a href={resolve('/staff')}>{t('staff.orders')}</a>
      <a href={resolve('/staff/stats')}>{t('staff.stats')}</a>
      <a href={resolve('/staff/menu')}>{t('staff.menu')}</a>
      <button class="btn" onclick={logout}>{t('staff.signOut')}</button>
    </nav>
    <main class="smain">{@render children()}</main>
  </div>
{:else if auth === 'loading'}
  <p class="placeholder">{t('app.loading')}</p>
{:else}
  <main class="login">
    <form class="panel" onsubmit={submit} data-testid="staff-login">
      <h1>{t('staff.signIn')}</h1>
      {#if !isConfigured}<p class="note">{t('app.notConfigured')}</p>{/if}
      {#if auth === 'not-owner'}<p class="err">{t('staff.notOwner')}</p>{/if}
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
      <button class="btn btn--dark btn--block" type="submit" disabled={!isConfigured}
        >{t('staff.signIn')}</button
      >
    </form>
  </main>
{/if}

<style>
  .login {
    max-width: 420px;
    margin: 64px auto;
    padding: 0 16px;
  }
  .login h1 {
    font-size: 20px;
    font-weight: 500;
  }
  .login .btn {
    margin-top: 20px;
  }
  .snav {
    display: flex;
    gap: 16px;
    align-items: center;
    padding: 8px 20px;
    border-bottom: 1px solid var(--line);
    background: var(--surface);
  }
  .snav a {
    min-height: var(--tap);
    display: inline-flex;
    align-items: center;
  }
  .snav button {
    margin-left: auto;
  }
  .smain {
    padding: 20px;
  }
</style>
