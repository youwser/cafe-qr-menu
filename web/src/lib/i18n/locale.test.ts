import { describe, expect, it } from 'vitest';
import { LOCALE_KEY, detectLocale, htmlLang, storeLocale } from './locale.ts';

function store(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k)
  };
}
const broken = {
  getItem: (): string | null => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('blocked');
  },
  removeItem: () => {}
};

describe('detectLocale', () => {
  it('uses the browser language only when it is Malay or Chinese', () => {
    expect(detectLocale(null, 'ms-MY')).toBe('ms');
    expect(detectLocale(null, 'ms')).toBe('ms');
    expect(detectLocale(null, 'zh-CN')).toBe('zh');
    expect(detectLocale(null, 'zh-Hant-TW')).toBe('zh');
    expect(detectLocale(null, 'en-MY')).toBe('en');
    expect(detectLocale(null, 'ta-MY')).toBe('en');
    expect(detectLocale(null, undefined)).toBe('en');
  });
  it('a remembered choice wins', () => {
    expect(detectLocale(store({ [LOCALE_KEY]: 'en' }), 'zh-CN')).toBe('en');
    expect(detectLocale(store({ [LOCALE_KEY]: 'zh' }), 'en-US')).toBe('zh');
    expect(detectLocale(store({ [LOCALE_KEY]: 'xx' }), 'ms')).toBe('ms');
  });
  it('keeps a Bahasa choice made on the old policy-page switch', () => {
    expect(detectLocale(store({ 'kopi-legal-lang': 'ms' }), 'en-US')).toBe('ms');
  });
  it('survives storage that throws', () => {
    expect(detectLocale(broken, 'ms')).toBe('ms');
    expect(() => storeLocale(broken, 'zh')).not.toThrow();
  });
  it('remembers the choice', () => {
    const s = store();
    storeLocale(s, 'zh');
    expect(detectLocale(s, 'en')).toBe('zh');
  });
  it('html lang says which Chinese script', () => {
    expect([htmlLang('en'), htmlLang('ms'), htmlLang('zh')]).toEqual(['en', 'ms', 'zh-Hans']);
  });
});
