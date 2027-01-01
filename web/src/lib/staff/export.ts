/**
 * Daily orders CSV for the owner (backup + bookkeeping). One row per order line.
 * Money columns are integer sen formatted with formatSen (no float math); text
 * columns are protected against spreadsheet formula injection by toCsv().
 */
import '#lib/i18n/en-staff.ts';
import { t } from '#lib/i18n/index.svelte.ts';
import { formatSen } from '#lib/shared.ts';
import { toCsv, type CsvValue } from '#lib/util/csv.ts';
import { clockTime, DEFAULT_TZ, methodShort, optionSummary } from './format.ts';
import type { BoardOrder } from './types.ts';

const rm = (sen: number) => formatSen(sen, { symbol: false });

export function ordersCsv(orders: readonly BoardOrder[], tz = DEFAULT_TZ): string {
  const header = [
    t('csv.date'),
    t('csv.orderNo'),
    t('csv.paidAt'),
    t('csv.status'),
    t('csv.method'),
    t('csv.payment'),
    t('csv.name'),
    t('csv.orderNote'),
    t('csv.item'),
    t('csv.options'),
    t('csv.lineNote'),
    t('csv.qty'),
    t('csv.unit'),
    t('csv.lineTotal'),
    t('csv.orderTotal'),
    t('csv.refundedQty'),
    t('csv.orderRefund')
  ];
  const sorted = [...orders].sort(
    (a, b) => a.paid_at.localeCompare(b.paid_at) || a.order_no.localeCompare(b.order_no)
  );
  const rows: CsvValue[][] = [];
  for (const o of sorted) {
    const common: CsvValue[] = [
      o.business_date,
      o.order_no,
      clockTime(o.paid_at, tz),
      t(`status.${o.status}`),
      methodShort(o.payment_method),
      o.cash_pending ? t('board.unpaid') : t('board.paid'),
      o.pickup_name ?? '',
      o.note ?? ''
    ];
    for (const l of o.items) {
      rows.push([
        ...common,
        l.name,
        optionSummary(l.options, { full: true }),
        l.note ?? '',
        l.qty,
        rm(l.unit_price_sen),
        rm(l.line_total_sen),
        rm(o.total_sen),
        l.refunded_qty ?? 0,
        rm(o.refund_sen ?? 0)
      ]);
    }
  }
  return toCsv(header, rows);
}

export function csvFilename(date: string): string {
  return `orders-${date}.csv`;
}

/** Trigger a file download in the browser. UTF-8 BOM so Excel shows non-ASCII names. */
export function downloadText(filename: string, text: string, mime = 'text/csv'): void {
  const blob = new Blob(['﻿', text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
