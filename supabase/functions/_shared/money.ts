/**
 * Money is ALWAYS integer sen (RM 1.00 = 100 sen). Never use floats for amounts.
 * Formatting is the only place sen become a decimal string.
 */
export function assertSen(value: number): asserts value is number {
  if (!Number.isSafeInteger(value)) {
    throw new TypeError(`Expected integer sen, got ${String(value)}`);
  }
}

/** 1250 -> "RM 12.50", -500 -> "-RM 5.00" */
export function formatSen(sen: number, opts: { symbol?: boolean } = {}): string {
  assertSen(sen);
  const sign = sen < 0 ? '-' : '';
  const abs = Math.abs(sen);
  const ringgit = Math.floor(abs / 100);
  const cents = String(abs % 100).padStart(2, '0');
  const grouped = String(ringgit).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${opts.symbol === false ? '' : 'RM '}${grouped}.${cents}`;
}

/** "12.50" -> 1250. Strict: at most 2 decimals, no exponent. For admin input only. */
export function parseRinggitToSen(input: string): number {
  const m = /^\s*(\d{1,7})(?:\.(\d{1,2}))?\s*$/.exec(input);
  if (!m) throw new TypeError(`Invalid ringgit amount: ${input}`);
  const whole = Number(m[1]);
  const frac = Number((m[2] ?? '').padEnd(2, '0'));
  return whole * 100 + frac;
}
