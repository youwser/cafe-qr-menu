/**
 * CSV export helper for the owner's daily report. RFC 4180 quoting plus protection
 * against spreadsheet formula injection (pickup names/notes are user input).
 */
export type CsvValue = string | number | boolean | null | undefined;

export function csvCell(value: CsvValue): string {
  if (value === null || value === undefined) return '';
  let s = String(value);
  // Leading = + - @ TAB CR LF, and their full-width forms (U+FF1D U+FF0B U+FF0D U+FF20),
  // which some spreadsheet locales normalise to ASCII (security review SEC-09).
  if (typeof value === 'string' && /^[=+\-@\t\r\n\uFF1D\uFF0B\uFF0D\uFF20]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: readonly string[], rows: readonly (readonly CsvValue[])[]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
