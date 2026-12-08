// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
  namespace App {}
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
