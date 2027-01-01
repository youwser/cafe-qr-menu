/**
 * Cloudflare Turnstile on checkout (red team RT-02), web side.
 *
 * Only when VITE_TURNSTILE_SITE_KEY is set (a PUBLIC site key; the secret lives only in
 * the Edge Function env as TURNSTILE_SECRET). Nothing is loaded until the customer taps
 * Pay: then Cloudflare's script is added once, and each create-order request gets a
 * fresh token from an invisible widget (managed: it only shows a box if Cloudflare
 * needs the customer to tick it). Without a key: no script, no token, no extra bytes
 * on the menu (this module is imported dynamically from the cart only when a key is set;
 * it lives outside src/lib/customer so the build keeps it out of the customer chunk).
 *
 * Failures reject with ApiError 'captcha_failed', which the cart shows as a friendly
 * "tap Retry" message. The server fails closed if the token is missing or invalid.
 */
import { ApiError } from '#lib/api/public.ts';

export const TURNSTILE_SCRIPT_URL =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

export interface TurnstileRenderOptions {
  sitekey: string;
  action: string;
  execution: 'render' | 'execute';
  appearance: 'always' | 'execute' | 'interaction-only';
  callback?: (token: string) => void;
  'error-callback'?: (code?: string) => void;
  'expired-callback'?: () => void;
  'timeout-callback'?: () => void;
}

export interface TurnstileApi {
  render(el: HTMLElement, opts: TurnstileRenderOptions): string | undefined;
  execute(id: string): void;
  remove(id: string): void;
}

/** The bits of the page this module touches (a fake one in tests). */
export interface TurnstileHost {
  win: { turnstile?: TurnstileApi };
  appendScript(src: string): { addEventListener(ev: 'load' | 'error', fn: () => void): void };
}

export interface Turnstile {
  readonly enabled: boolean;
  /** A fresh token, or null when Turnstile is off. Rejects with ApiError 'captcha_failed'. */
  token(container: HTMLElement): Promise<string | null>;
}

const fail = () => new ApiError(0, 'captcha_failed');

export function browserHost(): TurnstileHost {
  return {
    win: window as unknown as TurnstileHost['win'],
    appendScript(src) {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.defer = true;
      document.head.appendChild(s);
      return s;
    }
  };
}

export function createTurnstile(
  siteKey: string,
  host: TurnstileHost,
  opts: { timeoutMs?: number } = {}
): Turnstile {
  let api: Promise<TurnstileApi> | null = null;

  const load = (): Promise<TurnstileApi> => {
    if (host.win.turnstile) return Promise.resolve(host.win.turnstile);
    api ??= new Promise<TurnstileApi>((resolve, reject) => {
      const s = host.appendScript(TURNSTILE_SCRIPT_URL);
      s.addEventListener('load', () =>
        host.win.turnstile ? resolve(host.win.turnstile) : reject(fail())
      );
      s.addEventListener('error', () => reject(fail()));
    }).catch((e: unknown) => {
      api = null; // let the next tap try again
      throw e;
    });
    return api;
  };

  return {
    enabled: siteKey !== '',
    async token(container) {
      if (!siteKey) return null;
      const ts = await load();
      return new Promise<string>((resolve, reject) => {
        // set after render(); a callback fired during render() simply skips remove()
        const widget: { id?: string | undefined } = {};
        const done = (fn: () => void) => {
          clearTimeout(timer);
          if (widget.id !== undefined) ts.remove(widget.id);
          fn();
        };
        const timer = setTimeout(() => done(() => reject(fail())), opts.timeoutMs ?? 60_000);
        const id = ts.render(container, {
          sitekey: siteKey,
          action: 'checkout',
          execution: 'execute',
          appearance: 'interaction-only',
          callback: (t) => done(() => resolve(t)),
          'error-callback': () => done(() => reject(fail())),
          'expired-callback': () => done(() => reject(fail())),
          'timeout-callback': () => done(() => reject(fail()))
        });
        widget.id = id;
        if (id === undefined) done(() => reject(fail()));
        else ts.execute(id);
      });
    }
  };
}
