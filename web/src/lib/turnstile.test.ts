import { describe, expect, it } from 'vitest';
import {
  TURNSTILE_SCRIPT_URL,
  createTurnstile,
  type TurnstileApi,
  type TurnstileHost,
  type TurnstileRenderOptions
} from './turnstile.ts';

/** A fake page: records <script> tags and lets the test "load" the Turnstile API. */
function fakeHost(behaviour: (o: TurnstileRenderOptions) => void) {
  const scripts: { src: string; async: boolean; listeners: Record<string, () => void> }[] = [];
  const rendered: TurnstileRenderOptions[] = [];
  const removed: string[] = [];
  const api: TurnstileApi = {
    render(_el, o) {
      rendered.push(o);
      return `w${rendered.length}`;
    },
    execute(id) {
      const o = rendered[Number(String(id).slice(1)) - 1]!;
      queueMicrotask(() => behaviour(o));
    },
    remove(id) {
      removed.push(String(id));
    }
  };
  const host: TurnstileHost = {
    win: {},
    appendScript(src) {
      const s = { src, async: true, listeners: {} as Record<string, () => void> };
      scripts.push(s);
      return {
        addEventListener: (ev: string, fn: () => void) => {
          s.listeners[ev] = fn;
        }
      };
    }
  };
  const load = (i = 0) => {
    host.win.turnstile = api;
    scripts[i]!.listeners.load!();
  };
  return { host, scripts, rendered, removed, load };
}

const box = {} as HTMLElement;

describe('Turnstile widget (RT-02, web)', () => {
  it('no site key: nothing is loaded and no token is sent', async () => {
    const f = fakeHost(() => {});
    const ts = createTurnstile('', f.host);
    expect(ts.enabled).toBe(false);
    expect(await ts.token(box)).toBeNull();
    expect(f.scripts).toHaveLength(0);
  });

  it('with a key: loads the script once, lazily, and returns a fresh token per call', async () => {
    let n = 0;
    const f = fakeHost((o) => o.callback?.(`tok-${++n}`));
    const ts = createTurnstile('0x4AAAAAAAsitekey', f.host);
    expect(ts.enabled).toBe(true);
    expect(f.scripts).toHaveLength(0); // nothing until checkout asks for a token

    const first = ts.token(box);
    expect(f.scripts).toHaveLength(1);
    expect(f.scripts[0]!.src).toBe(TURNSTILE_SCRIPT_URL);
    expect(TURNSTILE_SCRIPT_URL).toMatch(
      /^https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js\?render=explicit/
    );
    f.load();
    expect(await first).toBe('tok-1');
    expect(await ts.token(box)).toBe('tok-2');
    expect(f.scripts).toHaveLength(1);

    const o = f.rendered[0]!;
    expect(o.sitekey).toBe('0x4AAAAAAAsitekey');
    expect(o.action).toBe('checkout');
    expect(o.execution).toBe('execute');
    expect(o.appearance).toBe('interaction-only');
    // every widget is removed once it has produced its token
    expect(f.removed).toEqual(['w1', 'w2']);
  });

  it('widget error or expiry rejects (the cart then shows a friendly retry)', async () => {
    const f = fakeHost((o) => o['error-callback']?.('300030'));
    const ts = createTurnstile('key', f.host);
    const p = ts.token(box);
    f.load();
    await expect(p).rejects.toThrow('captcha_failed');
  });

  it('script that fails to load rejects; the next try loads it again', async () => {
    const f = fakeHost((o) => o.callback?.('ok'));
    const ts = createTurnstile('key', f.host);
    const p = ts.token(box);
    f.scripts[0]!.listeners.error!();
    await expect(p).rejects.toThrow('captcha_failed');
    const again = ts.token(box);
    expect(f.scripts).toHaveLength(2);
    f.load(1);
    expect(await again).toBe('ok');
  });

  it('a widget that never answers times out', async () => {
    const f = fakeHost(() => {});
    const ts = createTurnstile('key', f.host, { timeoutMs: 20 });
    const p = ts.token(box);
    f.load();
    await expect(p).rejects.toThrow('captcha_failed');
  });
});
