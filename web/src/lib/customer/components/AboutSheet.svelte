<script lang="ts">
  // "About" sheet from the menu header (Q7): halal status, opening hours, location and
  // contact, straight from public.settings. A field that is NULL is simply not shown
  // (no empty headings); with nothing set the header offers no About button at all.
  // Demo builds show sample values, labelled as such.
  import { ghostExit } from '#lib/motion.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import type { Settings } from '#lib/api/public.ts';
  import Icon from './Icon.svelte';
  import LegalLinks from './LegalLinks.svelte';
  import SellerInfo from './SellerInfo.svelte';

  let {
    open,
    name,
    seller,
    info,
    sample = false,
    onclose
  }: {
    open: boolean;
    name: string;
    /** Full business name from settings, for the seller block. */
    seller: string | null;
    info: Pick<
      Settings,
      | 'halal_status'
      | 'halal_cert_no'
      | 'opening_hours'
      | 'location'
      | 'location_url'
      | 'contact_phone'
    >;
    sample?: boolean;
    onclose: () => void;
  } = $props();

  let dialog = $state<HTMLDialogElement>();
  let opener: HTMLElement | null = null;

  const digits = $derived((info.contact_phone ?? '').replace(/[^\d+]/g, ''));
  // https only (the database enforces it too)
  const mapUrl = $derived(
    info.location_url && /^https:\/\//.test(info.location_url) ? info.location_url : null
  );

  $effect(() => {
    const d = dialog;
    if (!d) return;
    if (open && !d.open) {
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      d.showModal();
      document.documentElement.classList.add('is-locked');
    } else if (!open && d.open) close();
  });

  /** Close with a short exit (a still copy fades down; the page is usable at once). */
  function close() {
    ghostExit(dialog, { y: 24 });
    dialog?.close();
  }

  function closed() {
    document.documentElement.classList.remove('is-locked');
    opener?.focus({ preventScroll: true });
    opener = null;
    if (open) onclose();
  }
</script>

<dialog
  bind:this={dialog}
  class="about"
  aria-labelledby="about-title"
  onclose={closed}
  oncancel={() => ghostExit(dialog, { y: 24 })}
  onclick={(e) => {
    if (e.target === dialog) close();
  }}
  data-testid="about-sheet"
>
  {#if open}
    <div class="about__in">
      <div class="about__top">
        <h2 class="head about__h" id="about-title">{t('about.title', { name })}</h2>
        <button type="button" class="cbtn cbtn--line" aria-label={t('app.close')} onclick={close}
          ><Icon name="close" size={16} stroke={1.8} /></button
        >
      </div>
      {#if sample}<p class="sampletag" data-testid="about-sample">
          {t('about.sample')}
        </p>{/if}

      <!-- a halal statement needs a certificate number behind it -->
      {#if info.halal_cert_no}
        <section class="sec" data-testid="about-halal">
          <h3 class="eyebrow">{t('about.halal')}</h3>
          {#if info.halal_status}<p>{info.halal_status}</p>{/if}
          <p>{t('about.halalCert', { no: info.halal_cert_no })}</p>
        </section>
      {/if}
      {#if info.opening_hours}
        <section class="sec" data-testid="about-hours">
          <h3 class="eyebrow">{t('about.hours')}</h3>
          <p class="lines">{info.opening_hours}</p>
        </section>
      {/if}
      {#if info.location || mapUrl}
        <section class="sec" data-testid="about-location">
          <h3 class="eyebrow">{t('about.location')}</h3>
          {#if info.location}<p>{info.location}</p>{/if}
          {#if mapUrl}
            <!-- external https map link (owner-set, checked above), not an app route -->
            <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
            <a class="tlink" href={mapUrl} target="_blank" rel="noopener noreferrer"
              ><Icon name="pin" size={18} />{t('about.maps')}</a
            >
          {/if}
        </section>
      {/if}
      {#if digits.length >= 6}
        <section class="sec" data-testid="about-contact">
          <h3 class="eyebrow">{t('about.contact')}</h3>
          <p>{info.contact_phone}</p>
          <div class="acts">
            <a class="pbtn pbtn--ghost" href={`tel:${digits}`}
              ><Icon name="call" size={18} />{t('about.call')}</a
            >
            <a
              class="pbtn pbtn--ghost"
              href={`https://wa.me/${digits.replace(/^\+/, '')}`}
              target="_blank"
              rel="noopener noreferrer"><Icon name="chat" size={18} />{t('about.whatsapp')}</a
            >
          </div>
        </section>
      {/if}
      <p class="sec">{t('menu.allergens')}</p>
      <div class="sec">
        <SellerInfo name={seller} phone={info.contact_phone} />
        <LegalLinks onfollow={close} />
      </div>
    </div>
  {/if}
</dialog>

<style>
  .about {
    position: fixed;
    inset: auto 0 0;
    margin: 0 auto;
    width: min(100%, var(--col));
    max-width: 100%;
    max-height: 88dvh;
    padding: 0;
    border: 0;
    border-radius: 28px 28px 0 0;
    background: var(--surface);
    color: var(--ink);
    overflow-y: auto;
    overscroll-behavior: contain;
    box-shadow: 0 -10px 40px rgba(58, 46, 38, 0.12);
  }
  .about[open] {
    animation: about-up 0.24s ease-out both;
  }
  .about::backdrop {
    background: var(--scrim);
  }
  .about__in {
    padding: 22px var(--gutter) calc(28px + var(--safe-b));
  }
  .about__top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .about__h {
    font-size: 1.375rem;
    line-height: 1.3;
    overflow-wrap: anywhere;
    min-width: 0;
  }
  /* demo only: quiet label, not the red of a next step */
  .sampletag {
    display: inline-flex;
    margin-top: 10px;
    padding: 2px 10px;
    border: 1px solid var(--control);
    border-radius: var(--pill);
    font-size: 0.8125rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--label);
  }
  .sec {
    margin-top: 22px;
    padding-top: 18px;
    border-top: 1px solid var(--line-soft);
  }
  .sec p {
    margin-top: 6px;
    font-size: 0.9375rem;
    line-height: 1.55;
    overflow-wrap: anywhere;
  }
  .lines {
    white-space: pre-line;
  }
  .sec .tlink {
    margin-top: 4px;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 12px;
  }
  .acts .pbtn {
    min-height: 48px;
    padding: 0 20px;
  }
  @keyframes about-up {
    from {
      transform: translateY(24px);
      opacity: 0.5;
    }
  }
</style>
