import { describe, expect, it } from 'vitest';
import { parsePolicy, PLACEHOLDERS, type Block, type Seg, type Values } from './policy.ts';
import privacyEn from './content/privacy.en.md?raw';
import privacyMs from './content/privacy.ms.md?raw';
import refundEn from './content/refund.en.md?raw';
import refundMs from './content/refund.ms.md?raw';
import termsEn from './content/terms.en.md?raw';
import termsMs from './content/terms.ms.md?raw';

const DOCS = {
  privacy: [privacyEn, privacyMs],
  refund: [refundEn, refundMs],
  terms: [termsEn, termsMs]
} as const;

const lines = (b: Block): Seg[][] => ('segs' in b ? [b.segs] : 'lines' in b ? b.lines : b.items);
const text = (blocks: Block[]) =>
  blocks
    .flatMap(lines)
    .map((l) => l.map((s) => s.text).join(''))
    .join('\n');

const all = Object.fromEntries(PLACEHOLDERS.map((p) => [p, `<${p}>`])) as Values;
const parse = (md: string, values: Values = {}, draft = true) =>
  parsePolicy(md, { values, missing: 'To be provided', draft });

describe('policy markdown', () => {
  for (const [name, [en, ms]] of Object.entries(DOCS)) {
    it(`${name}: both languages have the same shape and no leftover markup`, () => {
      const [a, b] = [parse(en, all), parse(ms, all)];
      expect(a.map((x) => x.type)).toEqual(b.map((x) => x.type));
      expect(a[0]!.type).toBe('h1');
      for (const out of [text(a), text(b)]) {
        expect(out).not.toMatch(/\{\{|\*\*|<!--|not legal advice/);
      }
      // every placeholder the file uses is one the page fills
      for (const md of [en, ms]) {
        for (const [, p] of md.matchAll(/\{\{(\w+)\}\}/g)) expect(PLACEHOLDERS).toContain(p);
      }
    });
  }

  it('fills placeholders, and shows "To be provided" for empty ones', () => {
    expect(text(parse(termsEn, { BUSINESS_NAME: 'Kopi Sdn Bhd', SSM_NO: '  ' }))).toContain(
      'Business name: Kopi Sdn Bhd\nSSM registration no.: To be provided'
    );
  });

  it('shows the effective date only when set', () => {
    expect(text(parse(privacyEn))).not.toContain('Effective:');
    expect(text(parse(privacyEn, { EFFECTIVE_DATE: '1 Feb 2027' }))).toContain(
      'Effective: 1 Feb 2027'
    );
  });

  it('keeps the [OWNER TO CONFIRM] marks only while draft', () => {
    for (const md of [privacyEn, refundEn, refundMs, termsMs]) {
      expect(text(parse(md, all, true))).toContain('[OWNER TO CONFIRM]');
      expect(text(parse(md, all, false))).not.toContain('OWNER TO CONFIRM');
    }
    // the rule itself stays
    expect(text(parse(refundEn, all, false))).toContain('We refund it in full.');
  });

  it('treats a filled value as plain text, never as markup', () => {
    const blocks = parse(termsEn, { BUSINESS_NAME: '**<img src=x>**' });
    const seg = blocks
      .flatMap(lines)
      .flat()
      .find((s) => s.text.includes('<img'))!;
    expect(seg).toEqual({ text: 'Business name: **<img src=x>**' });
  });

  it('keeps or drops {{#NAME}} and {{^NAME}} parts by whether the value is set', () => {
    const md =
      'Pay{{#SSM_NO}} (SSM {{SSM_NO}}){{/SSM_NO}} now.\n{{^ADDRESS}}At the truck.{{/ADDRESS}}';
    expect(text(parse(md))).toBe('Pay now.\nAt the truck.');
    expect(text(parse(md, { SSM_NO: '1', ADDRESS: 'x' }))).toBe('Pay (SSM 1) now.');
  });

  it('reads well with no owner details: "To be provided" only in the seller list', () => {
    for (const [name, pair] of Object.entries(DOCS)) {
      for (const md of pair) {
        const out = parse(md);
        const seller = out.findIndex((b) => b.type === 'h2') + 1;
        const rest = name === 'terms' ? out.filter((_, i) => i !== seller) : out;
        expect(text(rest)).not.toMatch(/To be provided|\(SSM|SSM\)|\{\{|, ,/);
        expect(text(rest)).not.toMatch(/^(Phone|Email|Address|Telefon|E-mel|Alamat):\s*$/m);
      }
    }
    expect(text(parse(privacyEn))).toContain('Contact us at the truck.');
    expect(text(parse(refundEn))).toContain('Contact us at the truck.');
    expect(text(parse(termsEn))).toContain('through our payment provider.');
  });
});

describe('privacy notice: retention', () => {
  it('says names and notes go from every order after 90 days, not only finished ones', () => {
    expect(privacyEn).toContain(
      'Pickup name and notes on every order, paid or not, finished or not: cleared daily once the order is 90 days old.'
    );
    expect(privacyMs).toContain(
      'Semua pesanan, dibayar atau tidak, selesai atau tidak: tugas harian memadam nama dan nota apabila pesanan berumur 90 hari.'
    );
  });
});

describe('privacy notice: what outlasts the usual periods', () => {
  it('says disputed unpaid orders are kept longer, and backups hold names 7 more days', () => {
    expect(privacyEn).toContain('An unpaid order with a payment report attached');
    expect(privacyEn).toContain('for up to 7 days after it is removed');
    expect(privacyMs).toContain('Pesanan belum dibayar yang ada laporan bayaran');
    expect(privacyMs).toContain('sehingga 7 hari selepas nama itu dipadam');
  });
});
