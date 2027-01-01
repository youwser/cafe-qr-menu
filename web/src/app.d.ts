// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
  namespace App {
    interface PageState {
      /** An item sheet is open in this history entry (Back closes it). */
      sheet?: number;
      /** The entry under the staff pages: reaching it by Back steps forward again. */
      staffBase?: boolean;
    }
  }
}

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  /** Cloudflare Turnstile public site key (optional, RT-02). */
  readonly VITE_TURNSTILE_SITE_KEY?: string;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- global augmentation
interface ImportMeta {
  readonly env: ImportMetaEnv;
}

export {};
