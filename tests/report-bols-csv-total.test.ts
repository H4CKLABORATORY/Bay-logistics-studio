import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  displayWeight, groupBolsByCustomer, groupBolsByPeriod, rowsToCsv, weightUnitLabel,
  type ReportBolRow,
} from '../src/shared/reports';
import { formatDateForDisplay } from '../src/shared/dates';

const RAW: ReportBolRow[] = [
  { id: 1, date: '2026-11-01', customerName: 'Acme', itemCount: 2, totalQty: 40, weights: ['100'] },
  { id: 2, date: '2026-11-01', customerName: 'Beta', itemCount: 3, totalQty: 25, weights: ['50.5'] },
  { id: 3, date: '2026-11-02', customerName: 'Acme', itemCount: 3, totalQty: 25, weights: ['25.25'] },
];
// By period: 2026-11-01 -> 2 BOLs, 5 items, 65 qty, 150.5 lb;
//             2026-11-02 -> 1 BOL, 3 items, 25 qty, 25.25 lb.
// Totals: 3 BOLs, 8 items, 90 qty, 175.75 lb.

/** Compose the BOLs CSV exactly as the ipc route does after this piece:
 *  by-period rows, blank line, TOTAL block, blank line, By customer rows. */
function bolsCsv(raw: ReportBolRow[]): string {
  const byPeriod = groupBolsByPeriod(raw, 'day');
  const byCustomer = groupBolsByCustomer(raw);
  const bolTotals = byPeriod.reduce((t, r) => ({
    bolCount: t.bolCount + r.bolCount, totalItems: t.totalItems + r.totalItems,
    totalQty: t.totalQty + r.totalQty, totalWeight: t.totalWeight + r.totalWeight,
  }), { bolCount: 0, totalItems: 0, totalQty: 0, totalWeight: 0 });
  return rowsToCsv(['Period', 'BOLs', 'Items', 'Total qty', `Total weight (${weightUnitLabel(undefined)})`],
    byPeriod.map((r) => [formatDateForDisplay(r.period, undefined), r.bolCount, r.totalItems, r.totalQty, Number(displayWeight(r.totalWeight, undefined).toFixed(2))]))
    + '\r\n'
    + rowsToCsv(['Total', '', '', '', ''], [['TOTAL', bolTotals.bolCount, bolTotals.totalItems, bolTotals.totalQty, Number(displayWeight(bolTotals.totalWeight, undefined).toFixed(2))]])
    + '\r\n'
    + rowsToCsv(['Customer', 'BOLs', 'Items', 'Total qty', `Total weight (${weightUnitLabel(undefined)})`],
      byCustomer.map((r) => [r.customer, r.bolCount, r.totalItems, r.totalQty, Number(displayWeight(r.totalWeight, undefined).toFixed(2))]));
}

/** Pieza bay-report-bols-csv-total: the BOLs CSV export now closes its
 *  by-period table with the same TOTAL row its PDF twin gained in
 *  bay-report-bols-pdf-total (and that the movements/inventory CSVs
 *  already had): the column sums of the by-period rows — BOLs, items,
 *  quantity and weight, the totals the Reports page shows as stats.
 *  Before, the BOLs CSV route passed only the by-period and By customer
 *  rows, so the spreadsheet carried no totals at all. The block mirrors
 *  the movements CSV exactly: blank line, 'Total' header block, one
 *  TOTAL row aligned to the five data columns, inserted between the
 *  by-period table and the untouched By customer block. The weight is
 *  converted once from the canonical-lb aggregate, with the CSV's own
 *  2-decimal rounding. */
describe('BOLs CSV TOTAL row (bay-report-bols-csv-total)', () => {
  it('the by-period + customer CSV alone carries no TOTAL row', () => {
    const byPeriod = groupBolsByPeriod(RAW, 'day');
    const byCustomer = groupBolsByCustomer(RAW);
    const csv = rowsToCsv(['Period', 'BOLs', 'Items', 'Total qty', 'Total weight (lb)'],
      byPeriod.map((r) => [r.period, r.bolCount, r.totalItems, r.totalQty, r.totalWeight]))
      + '\r\n'
      + rowsToCsv(['Customer', 'BOLs', 'Items', 'Total qty', 'Total weight (lb)'],
        byCustomer.map((r) => [r.customer, r.bolCount, r.totalItems, r.totalQty, r.totalWeight]));
    expect(csv).not.toContain('TOTAL');
  });

  it('the composed CSV closes the by-period table with a TOTAL row of the column sums', () => {
    const lines = bolsCsv(RAW).trimEnd().split('\r\n');
    // period header, 2 period rows, blank, Total header, TOTAL row,
    // blank, customer header, 2 customer rows
    expect(lines).toHaveLength(10);
    expect(lines[5]).toBe('TOTAL,3,8,90,175.75');
  });

  it('the TOTAL header block mirrors the movements CSV shape', () => {
    const lines = bolsCsv(RAW).trimEnd().split('\r\n');
    expect(lines[3]).toBe('');
    expect(lines[4]).toBe('Total,,,,');
  });

  it('the TOTAL row sums match the by-period rows above it', () => {
    const lines = bolsCsv(RAW).trimEnd().split('\r\n');
    const data = lines.slice(1, 3).map((l) => l.split(',').slice(1).map(Number));
    const total = lines[5].split(',').slice(1).map(Number);
    for (let c = 0; c < 4; c++) expect(total[c]).toBeCloseTo(data[0][c] + data[1][c], 10);
  });

  it('the TOTAL sums also match the By customer block totals', () => {
    const lines = bolsCsv(RAW).trimEnd().split('\r\n');
    const cust = lines.slice(8, 10).map((l) => l.split(',').slice(1).map(Number));
    const total = lines[5].split(',').slice(1).map(Number);
    for (let c = 0; c < 4; c++) expect(total[c]).toBeCloseTo(cust[0][c] + cust[1][c], 10);
  });

  it('an empty range still closes with an all-zero TOTAL row and the customer block follows', () => {
    const lines = bolsCsv([]).trimEnd().split('\r\n');
    expect(lines).toContain('TOTAL,0,0,0,0');
    expect(lines[lines.length - 1]).toContain('Total weight (lb)');
  });

  it('the TOTAL row keeps all five columns aligned', () => {
    const lines = bolsCsv(RAW).trimEnd().split('\r\n');
    expect(lines[5].split(',')).toHaveLength(5);
    expect(lines[0].split(',')).toHaveLength(5);
  });

  it('the By customer block stays after the TOTAL block, unchanged', () => {
    const lines = bolsCsv(RAW).trimEnd().split('\r\n');
    expect(lines[6]).toBe('');
    expect(lines[7]).toBe('Customer,BOLs,Items,Total qty,Total weight (lb)');
    expect(lines[8]).toBe('Acme,2,5,65,125.25');
    expect(lines[9]).toBe('Beta,1,3,25,50.5');
  });
});

describe('reports:export-csv bols wiring (bay-report-bols-csv-total)', () => {
  const ipc = readFileSync(join(__dirname, '..', 'src', 'main', 'ipc.ts'), 'utf8');
  const bolsCsvBlock = ipc.split("kind === 'bols'")[1] ?? '';

  it('the bols CSV route appends the TOTAL block after the by-period rows', () => {
    expect(bolsCsvBlock).toContain("rowsToCsv(['Total', '', '', '', ''], [['TOTAL', bolTotals.bolCount, bolTotals.totalItems, bolTotals.totalQty, Number(displayWeight(bolTotals.totalWeight, settings.units).toFixed(2))]])");
  });

  it('the CSV totals are summed from the by-period rows', () => {
    expect(bolsCsvBlock).toContain('const bolTotals = byPeriod.reduce(');
    expect(bolsCsvBlock).toContain('bolCount: t.bolCount + r.bolCount, totalItems: t.totalItems + r.totalItems');
    expect(bolsCsvBlock).toContain('totalQty: t.totalQty + r.totalQty, totalWeight: t.totalWeight + r.totalWeight');
  });
});
