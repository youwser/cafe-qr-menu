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

/**
 * Positive integer sen -> plain decimal string for gateways ("12.50"): no symbol, no
 * grouping. Pure string formatting (no division, no floats).
 */
export function senToDecimalString(sen: number): string {
  assertSen(sen);
  if (sen <= 0) throw new TypeError(`Expected a positive amount in sen, got ${String(sen)}`);
  const digits = String(sen).padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

const DECIMAL_AMOUNT = /^(\d{1,9})(?:\.(\d{1,2}))?$/;

/**
 * Gateway amount ("12.50", "12.5", "12", or a JSON number like 12.5) -> integer sen,
 * exactly. Rejects more than 2 decimals, signs, exponents, separators and whitespace.
 * A JSON number is accepted only if its shortest decimal form passes the same check
 * (12.5 -> "12.5"; 12.505 or 1e21 are refused), so no float arithmetic is involved.
 */
export function parseDecimalAmountToSen(value: unknown): number {
  let text: string;
  if (typeof value === 'string') text = value;
  else if (typeof value === 'number' && Number.isFinite(value)) text = String(value);
  else throw new TypeError('Invalid gateway amount');
  const m = DECIMAL_AMOUNT.exec(text);
  if (!m) throw new TypeError('Invalid gateway amount');
  const sen = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  assertSen(sen);
  return sen;
}
