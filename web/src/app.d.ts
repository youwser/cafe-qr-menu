// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
  namespace App {
    interface PageState {
      /** An item sheet is open in this history entry (Back closes it). */
      sheet?: number;
    }
  }
}

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- global augmentation
interface ImportMeta {
  readonly env: ImportMetaEnv;
}

export {};
