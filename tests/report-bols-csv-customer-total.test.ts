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
// By customer: Acme -> 2 BOLs, 5 items, 65 qty, 125.25 lb;
//              Beta -> 1 BOL, 3 items, 25 qty, 50.5 lb.
// Totals (same rows, either grouping): 3 BOLs, 8 items, 90 qty, 175.75 lb.

/** Compose the BOLs CSV exactly as the ipc route does after this piece:
 *  by-period rows, blank, TOTAL block, blank, By customer rows, blank,
 *  TOTAL block. */
function bolsCsv(raw: ReportBolRow[]): string {
  const byPeriod = groupBolsByPeriod(raw, 'day');
  const byCustomer = groupBolsByCustomer(raw);
  const bolTotals = byPeriod.reduce((t, r) => ({
    bolCount: t.bolCount + r.bolCount, totalItems: t.totalItems + r.totalItems,
    totalQty: t.totalQty + r.totalQty, totalWeight: t.totalWeight + r.totalWeight,
  }), { bolCount: 0, totalItems: 0, totalQty: 0, totalWeight: 0 });
  const totalBlock = rowsToCsv(['Total', '', '', '', ''], [['TOTAL', bolTotals.bolCount, bolTotals.totalItems, bolTotals.totalQty, Number(displayWeight(bolTotals.totalWeight, undefined).toFixed(2))]]);
  return rowsToCsv(['Period', 'BOLs', 'Items', 'Total qty', `Total weight (${weightUnitLabel(undefined)})`],
    byPeriod.map((r) => [formatDateForDisplay(r.period, undefined), r.bolCount, r.totalItems, r.totalQty, Number(displayWeight(r.totalWeight, undefined).toFixed(2))]))
    + '\r\n'
    + totalBlock
    + '\r\n'
    + rowsToCsv(['Customer', 'BOLs', 'Items', 'Total qty', `Total weight (${weightUnitLabel(undefined)})`],
      byCustomer.map((r) => [r.customer, r.bolCount, r.totalItems, r.totalQty, Number(displayWeight(r.totalWeight, undefined).toFixed(2))]))
    + '\r\n'
    + totalBlock;
}

/** Pieza bay-report-bols-csv-customer-total: the BOLs CSV export now closes
 *  its By customer block with the same TOTAL row its by-period block gained
 *  in bay-report-bols-csv-total (and that the movements/inventory CSVs
 *  already close with): the column sums of the customer rows — BOLs, items,
 *  quantity and weight, the totals the Reports page shows as stats. Before,
 *  the By customer block was the only table in any report CSV with no TOTAL
 *  row, so a reader summing the spreadsheet's last block had no check
 *  figure. The block mirrors the by-period one exactly: blank line, 'Total'
 *  header block, one TOTAL row aligned to the five data columns, appended
 *  after the untouched customer rows. The totals come from the bolTotals
 *  the route already computes (by-period sums over the same rows, so they
 *  equal the customer sums), and the weight is converted once from the
 *  canonical-lb aggregate with the CSV's own 2-decimal rounding. */
describe('BOLs CSV By customer TOTAL row (bay-report-bols-csv-customer-total)', () => {
  it('the By customer rows alone carry no TOTAL row', () => {
    const byCustomer = groupBolsByCustomer(RAW);
    const csv = rowsToCsv(['Customer', 'BOLs', 'Items', 'Total qty', 'Total weight (lb)'],
      byCustomer.map((r) => [r.customer, r.bolCount, r.totalItems, r.totalQty, r.totalWeight]));
    expect(csv).not.toContain('TOTAL');
  });

  it('the composed CSV closes the By customer block with a TOTAL row of the column sums', () => {
    const lines = bolsCsv(RAW).trimEnd().split('\r\n');
    // period header, 2 period rows, blank, Total header, TOTAL row, blank,
    // customer header, 2 customer rows, blank, Total header, TOTAL row
    expect(lines).toHaveLength(13);
    expect(lines[12]).toBe('TOTAL,3,8,90,175.75');
  });

  it('the customer TOTAL header block mirrors the by-period one', () => {
    const lines = bolsCsv(RAW).trimEnd().split('\r\n');
    expect(lines[10]).toBe('');
    expect(lines[11]).toBe('Total,,,,');
    expect(lines[11]).toBe(lines[4]);
  });

  it('the customer TOTAL sums match the customer rows above it', () => {
    const lines = bolsCsv(RAW).trimEnd().split('\r\n');
    const data = lines.slice(8, 10).map((l) => l.split(',').slice(1).map(Number));
    const total = lines[12].split(',').slice(1).map(Number);
    for (let c = 0; c < 4; c++) expect(total[c]).toBeCloseTo(data[0][c] + data[1][c], 10);
  });

  it('the customer TOTAL row equals the by-period TOTAL row', () => {
    const lines = bolsCsv(RAW).trimEnd().split('\r\n');
    expect(lines[12]).toBe(lines[5]);
  });

  it('an empty range still closes the customer block with an all-zero TOTAL row', () => {
    const lines = bolsCsv([]).trimEnd().split('\r\n');
    expect(lines[lines.length - 1]).toBe('TOTAL,0,0,0,0');
    expect(lines[lines.length - 2]).toBe('Total,,,,');
  });

  it('the customer TOTAL row keeps all five columns aligned', () => {
    const lines = bolsCsv(RAW).trimEnd().split('\r\n');
    expect(lines[12].split(',')).toHaveLength(5);
    expect(lines[7].split(',')).toHaveLength(5);
  });

  it('the customer rows stay before the TOTAL block, unchanged', () => {
    const lines = bolsCsv(RAW).trimEnd().split('\r\n');
    expect(lines[7]).toBe('Customer,BOLs,Items,Total qty,Total weight (lb)');
    expect(lines[8]).toBe('Acme,2,5,65,125.25');
    expect(lines[9]).toBe('Beta,1,3,25,50.5');
  });
});

describe('reports:export-csv bols wiring (bay-report-bols-csv-customer-total)', () => {
  const ipc = readFileSync(join(__dirname, '..', 'src', 'main', 'ipc.ts'), 'utf8');
  const csvSeg = ipc.split("handle('reports:export-csv'")[1].split("handle('reports:export-pdf'")[0];
  const bolsCsvBlock = csvSeg.split("kind === 'bols'")[1].split("kind === 'movements'")[0];

  it('the bols CSV route appends a TOTAL block after the By customer rows', () => {
    const custIdx = bolsCsvBlock.indexOf("['Customer', 'BOLs'");
    const totalIdx = bolsCsvBlock.lastIndexOf("[['TOTAL', bolTotals.bolCount");
    expect(custIdx).toBeGreaterThanOrEqual(0);
    expect(totalIdx).toBeGreaterThan(custIdx);
    expect(bolsCsvBlock.split("[['TOTAL', bolTotals.").length - 1).toBe(2);
  });

  it('the customer TOTAL reuses bolTotals, never a re-sum over byCustomer', () => {
    expect(bolsCsvBlock).not.toContain('byCustomer.reduce');
    expect(bolsCsvBlock).toContain('const bolTotals = byPeriod.reduce(');
  });

  it('the by-period TOTAL block and the movements/inventory CSV totals stay intact', () => {
    const periodTotalIdx = bolsCsvBlock.indexOf("[['TOTAL', bolTotals.bolCount");
    const custIdx = bolsCsvBlock.indexOf("['Customer', 'BOLs'");
    expect(periodTotalIdx).toBeGreaterThanOrEqual(0);
    expect(periodTotalIdx).toBeLessThan(custIdx);
    expect(csvSeg).toContain("[['TOTAL', '', moveTotals.entries");
    expect(csvSeg).toContain("[['TOTAL', '', summary.totalUnits, summary.locationsUsed]]");
  });
});
