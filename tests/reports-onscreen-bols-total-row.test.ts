import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  displayWeight, groupBolsByPeriod, type ReportBolRow,
} from '../src/shared/reports';

// bay-reports-onscreen-bols-total-row: the on-screen "BOLs by {day|week}"
// table was the only by-period BOLs table with no TOTAL row — its CSV twin
// closes the by-period block with a TOTAL row (bay-report-bols-csv-total),
// its PDF twin draws a bold TOTAL row under the main table (totalRow), and
// the page itself already computes the same sums for its stat cards. The
// table now closes with a <tfoot> TOTAL row whose five cells are the
// byPeriod column sums (BOLs, items, qty, weight), the weight rendered
// exactly like the page's "Total weight" card: displayWeight(...).toFixed(1)
// with no unit in the cell. Frontier: the table only renders when
// byPeriod.length > 0 (the empty branch stays the "No BOLs in this range."
// card), so the footer never appears over an empty table; the sums come
// from the already-computed byPeriod — nothing is re-grouped.
const RAW: ReportBolRow[] = [
  { id: 1, date: '2026-11-02', customerName: 'Acme', itemCount: 2, totalQty: 40, weights: ['100'] },
  { id: 2, date: '2026-11-02', customerName: 'Beta', itemCount: 3, totalQty: 25, weights: ['50.5'] },
  { id: 3, date: '2026-11-03', customerName: 'Acme', itemCount: 3, totalQty: 25, weights: ['25.2'] },
  { id: 4, date: '2026-11-10', customerName: 'Beta', itemCount: 1, totalQty: 10, weights: ['10'] },
];
// Direct sums over the raw rows: 4 BOLs, 9 items, 100 qty, 185.7 lb.
// Day groups: 2026-11-02, 2026-11-03, 2026-11-10 (3 rows).
// Week groups: 2026-11-02, 2026-11-09 (2 rows).

const rep = readFileSync(new URL('../src/renderer/pages/Reports.tsx', import.meta.url), 'utf8');
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

describe('by-period footer sums (bay-reports-onscreen-bols-total-row)', () => {
  it('the day-group column sums equal the direct sums over the raw rows', () => {
    const byPeriod = groupBolsByPeriod(RAW, 'day');
    expect(byPeriod).toHaveLength(3);
    expect(byPeriod.reduce((s, r) => s + r.bolCount, 0)).toBe(RAW.length);
    expect(byPeriod.reduce((s, r) => s + r.totalItems, 0)).toBe(RAW.reduce((s, r) => s + r.itemCount, 0));
    expect(byPeriod.reduce((s, r) => s + r.totalQty, 0)).toBe(RAW.reduce((s, r) => s + r.totalQty, 0));
    expect(byPeriod.reduce((s, r) => s + r.totalWeight, 0)).toBeCloseTo(185.7, 10);
  });

  it('two BOLs on the same day collapse into one row that feeds the footer sums', () => {
    const byPeriod = groupBolsByPeriod(RAW, 'day');
    const first = byPeriod[0];
    expect(first.period).toBe('2026-11-02');
    expect(first.bolCount).toBe(2);
    expect(first.totalItems).toBe(5);
    expect(first.totalQty).toBe(65);
    expect(first.totalWeight).toBeCloseTo(150.5, 10);
  });

  it('the week-group column sums equal the same raw sums (the footer ignores granularity)', () => {
    const byWeek = groupBolsByPeriod(RAW, 'week');
    expect(byWeek.map((r) => r.period)).toEqual(['2026-11-02', '2026-11-09']);
    expect(byWeek.reduce((s, r) => s + r.bolCount, 0)).toBe(4);
    expect(byWeek.reduce((s, r) => s + r.totalItems, 0)).toBe(9);
    expect(byWeek.reduce((s, r) => s + r.totalQty, 0)).toBe(100);
    expect(byWeek.reduce((s, r) => s + r.totalWeight, 0)).toBeCloseTo(185.7, 10);
  });

  it('an empty range groups to [] and every footer reduction is 0', () => {
    const byPeriod = groupBolsByPeriod([], 'day');
    expect(byPeriod).toEqual([]);
    expect(byPeriod.reduce((s, r) => s + r.bolCount, 0)).toBe(0);
    expect(byPeriod.reduce((s, r) => s + r.totalItems, 0)).toBe(0);
    expect(byPeriod.reduce((s, r) => s + r.totalQty, 0)).toBe(0);
    expect(byPeriod.reduce((s, r) => s + r.totalWeight, 0)).toBe(0);
  });

  it('the footer weight keeps the pounds under imperial, formatted .toFixed(1)', () => {
    const sum = groupBolsByPeriod(RAW, 'day').reduce((s, r) => s + r.totalWeight, 0);
    expect(displayWeight(sum, 'imperial').toFixed(1)).toBe('185.7');
  });

  it('the footer weight converts the same aggregate to kg under metric', () => {
    const sum = groupBolsByPeriod(RAW, 'day').reduce((s, r) => s + r.totalWeight, 0);
    expect(displayWeight(sum, 'metric').toFixed(1)).toBe('84.2');
    expect(displayWeight(sum, undefined).toFixed(1)).toBe('185.7');
  });
});

describe('on-screen by-period TOTAL footer (source checks)', () => {
  it('each footer form is present exactly once in Reports.tsx', () => {
    expect(count(rep, '<tfoot>')).toBe(2);
    expect(count(rep, '<strong>TOTAL</strong>')).toBe(2);
    expect(count(rep, 'byPeriod.reduce((s, r) => s + r.bolCount, 0)')).toBe(1);
    expect(count(rep, 'byPeriod.reduce((s, r) => s + r.totalItems, 0)')).toBe(1);
  });

  it('the period row, the By customer table and the movements/inventory tables stay intact', () => {
    expect(rep).toContain('<tr key={r.period}>');
    expect(rep).toContain('<tr key={r.customer}>');
    expect(count(rep, '<tr key={r.sku}>')).toBe(2);
    // The first of the two <tfoot> elements in the file belongs to the
    // by-period table: it sits after that table's byPeriod body and
    // before the By customer heading. (The second footer belongs to
    // the By customer table — bay-reports-onscreen-customer-total-row.)
    const footIdx = rep.indexOf('<tfoot>');
    expect(footIdx).toBeGreaterThan(rep.indexOf('<tr key={r.period}>'));
    expect(footIdx).toBeLessThan(rep.indexOf('<h2>By customer</h2>'));
    const foot2Idx = rep.indexOf('<tfoot>', footIdx + 1);
    expect(foot2Idx).toBeGreaterThan(rep.indexOf('<h2>By customer</h2>'));
  });
});
