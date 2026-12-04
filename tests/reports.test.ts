import { describe, expect, it } from 'vitest';
import { generateReportPdf, safePdfText } from '../src/main/reportPdf';
import {
  csvEscape, defaultRange, groupBolsByCustomer, groupBolsByPeriod,
  isValidDateRange, parseWeight, rowsToCsv, summarizeInventory, weightToLb, LB_PER_KG,
  summarizeMovements, weekStart,
  type ReportBolRow, type ReportMovementRow,
} from '../src/shared/reports';

const bols: ReportBolRow[] = [
  { id: 1, date: '2026-11-02', customerName: 'Acme', itemCount: 2, totalQty: 5, weights: ['10', '2.5 lb'] },
  { id: 2, date: '2026-11-02', customerName: 'Acme', itemCount: 1, totalQty: 3, weights: [''] },
  { id: 3, date: '2026-11-04', customerName: '', itemCount: 1, totalQty: 1, weights: ['7 kg'] },
];

describe('safePdfText / generateReportPdf (WinAnsi)', () => {
  it('replaces arrows, middots, dashes and ellipsis that Helvetica cannot encode', () => {
    expect(safePdfText('2026-10-08 → 2026-11-06 · test')).toBe('2026-10-08 -> 2026-11-06 - test');
    expect(safePdfText('a…b — c–d')).toBe('a...b - c-d');
    expect(safePdfText('plain ASCII')).toBe('plain ASCII');
  });
  it('generates a valid PDF even with arrow/middot subtitles', async () => {
    const bytes = await generateReportPdf('BOLs by day', '2026-10-08 → 2026-11-06 · 3 BOLs',
      ['Date', 'BOLs'], [['2026-11-02', '2']]);
    expect(bytes.length).toBeGreaterThan(500);
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-');
  });
  it('generates a valid empty PDF', async () => {
    const bytes = await generateReportPdf('Inventory overview', 'As of 2026-11-07',
      ['SKU', 'Item'], []);
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-');
  });
});

describe('parseWeight', () => {
  it('parses plain, suffixed and empty weights', () => {
    expect(parseWeight('10')).toBe(10);
    expect(parseWeight('2.5 lb')).toBe(2.5);
    expect(parseWeight('7 kg')).toBe(7);
    expect(parseWeight('')).toBe(0);
    expect(parseWeight('n/a')).toBe(0);
    expect(parseWeight(undefined)).toBe(0);
  });
  it('reads US comma thousands separators as one number', () => {
    expect(parseWeight('1,200 lb')).toBe(1200);
    expect(parseWeight('1,200,300 lb')).toBe(1200300);
    expect(parseWeight('1,200.5 lb')).toBe(1200.5);
    // A comma NOT followed by exactly three digits is not a thousands
    // separator: legacy behaviour is kept ('12,5' still reads as 12).
    expect(parseWeight('12,5 lb')).toBe(12);
  });
});

describe('weekStart', () => {
  it('returns the Monday of the week (2026-11-04 is a Wednesday)', () => {
    expect(weekStart('2026-11-04')).toBe('2026-11-02');
    expect(weekStart('2026-11-02')).toBe('2026-11-02'); // Monday stays
    expect(weekStart('2026-11-08')).toBe('2026-11-02'); // Sunday still that week
  });
  it('returns impossible calendar dates unchanged instead of rolling them into another week', () => {
    // The Date parser rolls each of these over to a real date in a
    // different week (2026-02-30 -> Mar 2); they must keep their own key.
    expect(weekStart('2026-02-30')).toBe('2026-02-30');
    expect(weekStart('2026-13-01')).toBe('2026-13-01');
    expect(weekStart('2023-02-29')).toBe('2023-02-29'); // non-leap year
    expect(weekStart('2026-04-31')).toBe('2026-04-31');
    expect(weekStart('2024-02-29')).toBe('2024-02-26'); // real leap date still maps
    expect(weekStart('garbage')).toBe('garbage');
  });
});

describe('weightToLb', () => {
  it('converts kg to lb and leaves lb / bare numbers as pounds', () => {
    expect(weightToLb('7 kg')).toBeCloseTo(7 * LB_PER_KG, 10);
    expect(weightToLb('7 KG')).toBeCloseTo(7 * LB_PER_KG, 10);
    expect(weightToLb('2.5 lb')).toBe(2.5);
    expect(weightToLb('2.5 lbs')).toBe(2.5);
    expect(weightToLb('10')).toBe(10);
    expect(weightToLb('')).toBe(0);
    expect(weightToLb('n/a')).toBe(0);
    expect(weightToLb(undefined)).toBe(0);
  });
  it('converts kg weights written with comma thousands separators', () => {
    expect(weightToLb('2,500 kg')).toBeCloseTo(2500 * LB_PER_KG, 10);
    expect(weightToLb('1,200 lb')).toBe(1200);
  });
});

describe('groupBolsByPeriod', () => {
  it('groups by day with counts, items, qty and weight summed in lb', () => {
    const out = groupBolsByPeriod(bols, 'day');
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ period: '2026-11-02', bolCount: 2, totalItems: 3, totalQty: 8 });
    expect(out[0].totalWeight).toBeCloseTo(12.5, 10);
    expect(out[1]).toMatchObject({ period: '2026-11-04', bolCount: 1, totalItems: 1, totalQty: 1 });
    // '7 kg' must count as ~15.43 lb, not 7 - kg and lb never sum raw.
    expect(out[1].totalWeight).toBeCloseTo(7 * LB_PER_KG, 10);
  });
  it('groups by week into one bucket for the same week', () => {
    const out = groupBolsByPeriod(bols, 'week');
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ period: '2026-11-02', bolCount: 3, totalItems: 4, totalQty: 9 });
    expect(out[0].totalWeight).toBeCloseTo(12.5 + 7 * LB_PER_KG, 10);
  });
  it('weekly grouping keeps an impossible date in its own bucket, not a real week', () => {
    const rows: ReportBolRow[] = [
      { id: 1, date: '2026-03-02', customerName: 'A', itemCount: 1, totalQty: 1, weights: [] },
      { id: 2, date: '2026-02-30', customerName: 'A', itemCount: 1, totalQty: 1, weights: [] },
    ];
    const out = groupBolsByPeriod(rows, 'week');
    expect(out).toHaveLength(2);
    expect(out.find((e) => e.period === '2026-03-02')?.bolCount).toBe(1);
    expect(out.find((e) => e.period === '2026-02-30')?.bolCount).toBe(1);
  });
  it('returns [] for no rows', () => {
    expect(groupBolsByPeriod([], 'day')).toEqual([]);
  });
});

describe('groupBolsByCustomer', () => {
  it('groups by customer, blank name becomes "(no customer)"', () => {
    const out = groupBolsByCustomer(bols);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ customer: 'Acme', bolCount: 2, totalItems: 3, totalQty: 8 });
    expect(out[0].totalWeight).toBeCloseTo(12.5, 10);
    expect(out[1]).toMatchObject({ customer: '(no customer)', bolCount: 1, totalItems: 1, totalQty: 1 });
    expect(out[1].totalWeight).toBeCloseTo(7 * LB_PER_KG, 10);
  });
});

describe('summarizeMovements', () => {
  it('counts and sums entries/exits/moves per SKU', () => {
    const rows: ReportMovementRow[] = [
      { type: 'entry', sku: 'A-1', name: 'Widget', quantity: 5, date: '2026-11-02' },
      { type: 'entry', sku: 'A-1', name: 'Widget', quantity: 2, date: '2026-11-03' },
      { type: 'exit', sku: 'A-1', name: 'Widget', quantity: 3, date: '2026-11-03' },
      { type: 'move', sku: 'B-2', name: 'Gadget', quantity: 4, date: '2026-11-03' },
    ];
    expect(summarizeMovements(rows)).toEqual([
      { sku: 'A-1', name: 'Widget', entries: 2, exits: 1, moves: 0, entryQty: 7, exitQty: 3, moveQty: 0 },
      { sku: 'B-2', name: 'Gadget', entries: 0, exits: 0, moves: 1, entryQty: 0, exitQty: 0, moveQty: 4 },
    ]);
  });
});

describe('summarizeInventory', () => {
  it('totals units, SKUs and locations used', () => {
    const out = summarizeInventory([
      { sku: 'A-1', name: 'Widget', totalQty: 10, locationsUsed: 2 },
      { sku: 'B-2', name: 'Gadget', totalQty: 0, locationsUsed: 0 },
    ], 3, 5);
    expect(out.totalUnits).toBe(10);
    expect(out.distinctSkus).toBe(2);
    expect(out.locationsUsed).toBe(2);
    expect(out.palletCount).toBe(3);
    expect(out.boxCount).toBe(5);
    expect(out.rows[0].sku).toBe('A-1'); // sorted by qty desc
  });
  it('counts a location shared by two SKUs once, not twice', () => {
    const out = summarizeInventory([
      { sku: 'A-1', name: 'Widget', totalQty: 10, locationsUsed: 2, locationIds: [1, 2] },
      { sku: 'B-2', name: 'Gadget', totalQty: 4, locationsUsed: 2, locationIds: [2, 3] },
    ], 0, 0);
    expect(out.locationsUsed).toBe(3); // union {1,2,3}; the old sum gave 4
  });
  it('rows with empty locationIds contribute no locations', () => {
    const out = summarizeInventory([
      { sku: 'A-1', name: 'Widget', totalQty: 0, locationsUsed: 0, locationIds: [] },
    ], 0, 0);
    expect(out.locationsUsed).toBe(0);
  });
});

describe('CSV helpers', () => {
  it('quotes fields containing commas, quotes or newlines', () => {
    expect(csvEscape('plain')).toBe('plain');
    expect(csvEscape('a,b')).toBe('"a,b"');
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""');
    expect(rowsToCsv(['a', 'b'], [[1, 'x,y'], [2, 'z']])).toBe('a,b\r\n1,"x,y"\r\n2,z\r\n');
  });
  it('neutralises spreadsheet formulas in text cells (=, +, -, @, also behind blanks)', () => {
    expect(csvEscape('=2+5')).toBe("'=2+5");
    expect(csvEscape('+2+5')).toBe("'+2+5");
    expect(csvEscape('-2+5')).toBe("'-2+5");
    expect(csvEscape('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(csvEscape('  =2+5')).toBe("'  =2+5");
    expect(csvEscape('\t=2+5')).toBe("'\t=2+5");
    expect(rowsToCsv(['Customer', 'BOLs'], [['=Acme', 3]])).toBe("Customer,BOLs\r\n'=Acme,3\r\n");
  });
  it('does not touch numbers or ordinary text with - or @ mid-string', () => {
    expect(csvEscape(-5)).toBe('-5');
    expect(csvEscape(0)).toBe('0');
    expect(csvEscape('Acme - Road')).toBe('Acme - Road');
    expect(csvEscape('acme@example.com')).toBe('acme@example.com');
  });
});

describe('isValidDateRange / defaultRange', () => {
  it('accepts a valid range and rejects bad or reversed ranges', () => {
    expect(isValidDateRange('2026-10-01', '2026-10-31')).toBe(true);
    expect(isValidDateRange('2026-10-31', '2026-10-01')).toBe(false);
    expect(isValidDateRange('2026-10-1', '2026-10-31')).toBe(false);
    expect(isValidDateRange('', '2026-10-31')).toBe(false);
  });
  it('rejects impossible calendar dates on either end of the range', () => {
    expect(isValidDateRange('2026-02-30', '2026-03-01')).toBe(false);
    expect(isValidDateRange('2026-02-01', '2026-02-30')).toBe(false);
    expect(isValidDateRange('2026-13-01', '2026-13-31')).toBe(false);
    expect(isValidDateRange('2023-02-29', '2023-03-01')).toBe(false);
    expect(isValidDateRange('2024-02-29', '2024-03-01')).toBe(true);
  });
  it('defaultRange(30) ends today and spans 30 days', () => {
    const r = defaultRange(30);
    const today = new Date().toISOString().slice(0, 10);
    expect(r.to).toBe(today);
    const span = (new Date(r.to).getTime() - new Date(r.from).getTime()) / 86400000;
    expect(span).toBe(29);
  });
});
