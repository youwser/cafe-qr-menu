import { describe, expect, it } from 'vitest';
import { buildCatalog } from '#lib/shared.ts';
import { DEMO_CATEGORIES, DEMO_ITEMS, DEMO_OPTIONS } from '#lib/demo/menu-data.ts';
import {
  defaultSelection,
  hasChoices,
  optionsFor,
  quoteTicket,
  toWireLines,
  requestFor,
  clearSavedTicket,
  loadTicket,
  saveTicket,
  TICKET_KEY,
  TICKET_TTL_MS,
  type SavedTicket
} from './ticket.ts';

const catalog = buildCatalog(DEMO_ITEMS, DEMO_OPTIONS, DEMO_CATEGORIES);
const item = (id: string) => DEMO_ITEMS.find((i) => i.id === id)!;

describe('cash ticket', () => {
  it('only drinks with choices open the option panel', () => {
    expect(hasChoices(item('latte'))).toBe(true);
    expect(hasChoices(item('croissant'))).toBe(false);
    expect(hasChoices(item('espresso'))).toBe(true); // extras only
  });

  it('sends only the option groups an item supports', () => {
    const sel = {
      temp: 'iced',
      size: 'large',
      sugar: 50,
      extras: ['vanilla', 'extra_shot']
    } as const;
    const s = { ...sel, extras: [...sel.extras] };
    expect(optionsFor(item('latte'), s)).toEqual({
      temp: 'iced',
      size: 'large',
      sugar: 50,
      extras: ['extra_shot', 'vanilla']
    });
    // Kopi Peng: iced only, no temp choice, no extras
    expect(optionsFor(item('kopipeng'), s)).toEqual({ size: 'large', sugar: 50 });
    expect(optionsFor(item('croissant'), s)).toEqual({});
    expect(optionsFor(item('latte'), defaultSelection())).toEqual({
      temp: 'hot',
      size: 'regular',
      sugar: 100
    });
  });

  it('wire lines never carry prices; totals match the shared pricing', () => {
    const lines = [
      {
        item_id: 'latte',
        qty: 2,
        options: { temp: 'iced' as const, size: 'large' as const },
        note: 'less ice'
      },
      { item_id: 'croissant', qty: 1, options: {}, note: null }
    ];
    const wire = toWireLines(lines);
    expect(wire).toEqual([
      { item_id: 'latte', qty: 2, options: { temp: 'iced', size: 'large' }, note: 'less ice' },
      { item_id: 'croissant', qty: 1 }
    ]);
    expect(JSON.stringify(wire)).not.toMatch(/price|total|sen/);
    const q = quoteTicket(lines, catalog);
    expect(q).toEqual({
      totalSen: 2 * (1200 + 100 + 200) + 800,
      lineTotals: [3000, 800],
      error: null
    });
  });

  it('reports sold-out lines but still shows a total', () => {
    const q = quoteTicket([{ item_id: 'almond', qty: 1, options: {}, note: null }], catalog);
    expect(q.totalSen).toBe(1100);
    expect(q.error?.code).toBe('item_sold_out');
    expect(quoteTicket([], catalog)).toEqual({ totalSen: 0, lineTotals: [], error: null });
  });
});

describe('cash order request id', () => {
  const lines = [{ item_id: 'latte', qty: 1, options: {}, note: null }];
  const ticket = { lines, pickupName: 'Ana', note: null };

  it('is kept for a retry of the same ticket (cash received may differ)', () => {
    const a = requestFor(null, ticket);
    expect(a.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(requestFor(a, structuredClone(ticket))).toBe(a);
  });

  it('is new whenever the lines, name or note change', () => {
    const a = requestFor(null, ticket);
    for (const changed of [
      { ...ticket, lines: [{ ...lines[0]!, qty: 2 }] },
      { ...ticket, pickupName: 'Bo' },
      { ...ticket, note: 'no ice' }
    ]) {
      expect(requestFor(a, changed).id).not.toBe(a.id);
    }
  });
});

describe('the ticket after a refresh', () => {
  const store = () => {
    const m = new Map<string, string>();
    return {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k)
    };
  };
  const ticket: SavedTicket = {
    lines: [{ item_id: 'latte', qty: 2, options: { temp: 'iced' }, note: null }],
    name: 'Mei',
    note: '',
    cashReceived: false,
    request: { id: 'r1', ticket: 't' }
  };
  it('comes back whole, request id included, for half an hour', () => {
    const s = store();
    saveTicket(ticket, 1000, s);
    expect(loadTicket(1000 + TICKET_TTL_MS - 1, s)).toEqual(ticket);
    expect(loadTicket(1000 + TICKET_TTL_MS, s)).toBeNull();
  });
  it('is gone once cleared, and survives nonsense', () => {
    const s = store();
    saveTicket(ticket, 0, s);
    saveTicket({ ...ticket, lines: [], name: '' }, 1, s);
    expect(loadTicket(2, s)).toBeNull();
    s.setItem(TICKET_KEY, '{oops');
    expect(loadTicket(2, s)).toBeNull();
    saveTicket(ticket, 0, s);
    clearSavedTicket(s);
    expect(loadTicket(1, s)).toBeNull();
  });
});
