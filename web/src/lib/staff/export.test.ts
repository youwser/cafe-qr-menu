import { describe, expect, it } from 'vitest';
import { csvFilename, ordersCsv } from './export.ts';
import type { BoardOrder } from './types.ts';

const order = (over: Partial<BoardOrder> = {}): BoardOrder => ({
  id: 'o1',
  order_no: 'A001',
  business_date: '2030-01-02',
  status: 'collected',
  payment_method: 'tng',
  total_sen: 2650,
  pickup_name: 'Aisyah',
  note: null,
  created_at: '2030-01-02T01:00:00Z',
  paid_at: '2030-01-02T01:00:00Z',
  status_updated_at: '2030-01-02T01:10:00Z',
  cash_pending: false,
  items: [
    {
      line_no: 1,
      item_id: 'latte',
      name: 'Latte',
      unit_price_sen: 1300,
      qty: 1,
      options: { temp: 'iced', size: 'regular', sugar: 100 },
      note: null,
      line_total_sen: 1300
    },
    {
      line_no: 2,
      item_id: 'kaya',
      name: 'Kaya Butter Toast',
      unit_price_sen: 675,
      qty: 2,
      options: {},
      note: 'extra crispy',
      line_total_sen: 1350
    }
  ],
  ...over
});

describe('ordersCsv', () => {
  it('one row per line, money as exact ringgit strings, local time', () => {
    const csv = ordersCsv([order()]);
    const rows = csv.trimEnd().split('\r\n');
    expect(rows[0]).toBe(
      'Business date,Order no,Time,Status,Payment method,Payment,Pickup name,Order note,Item,Options,Item note,Qty,Unit price (RM),Line total (RM),Order total (RM),Qty refunded,Order refund (RM)'
    );
    expect(rows[1]).toBe(
      '2030-01-02,A001,09:00,Collected,TNG,Paid,Aisyah,,Latte,Iced · Regular · Normal sugar,,1,13.00,13.00,26.50,0,0.00'
    );
    expect(rows[2]).toBe(
      '2030-01-02,A001,09:00,Collected,TNG,Paid,Aisyah,,Kaya Butter Toast,,extra crispy,2,6.75,13.50,26.50,0,0.00'
    );
  });

  it('sorts by time, marks unpaid cash, and neutralises spreadsheet formulas', () => {
    const csv = ordersCsv([
      order({ id: 'b', order_no: 'A002', paid_at: '2030-01-02T02:00:00Z' }),
      order({
        id: 'a',
        order_no: 'A003',
        paid_at: '2030-01-02T01:30:00Z',
        payment_method: 'cash',
        cash_pending: true,
        pickup_name: '=HYPERLINK("http://x")',
        note: 'a, "quoted" note'
      })
    ]);
    const rows = csv.trimEnd().split('\r\n');
    expect(rows[1]).toContain('A003,09:30,Collected,Cash,Not paid,"\'=HYPERLINK(""http://x"")"');
    expect(rows[1]).toContain('"a, ""quoted"" note"');
    expect(rows[3]).toContain('A002');
  });

  it('filename', () => {
    expect(csvFilename('2030-01-02')).toBe('orders-2030-01-02.csv');
  });
});
