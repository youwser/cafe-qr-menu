export const TURNSTILE_ORIGIN: string;
export function buildPolicy(o: {
  hashes: string[];
  supabaseUrl?: string;
  turnstileSiteKey?: string;
  demo?: boolean;
}): string;
