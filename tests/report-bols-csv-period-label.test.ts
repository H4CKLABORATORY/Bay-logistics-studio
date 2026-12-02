import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  displayWeight, groupBolsByPeriod, resolveReportGranularity, rowsToCsv, weightUnitLabel,
  type ReportBolRow,
} from '../src/shared/reports';
import { formatDateForDisplay } from '../src/shared/dates';

// RAW verbatim de report-export-granularity.test.ts (misma familia):
// 2026-11-02 Acme 2 items qty 5 peso '10'; 2026-11-04 Acme 1 item qty 3
// peso '2.5 lb'; 2026-11-09 sin cliente 1 item qty 1 peso '7 kg'.
// By day: 3 filas. By week: 2026-11-02 (2 BOLs, 3 items, 8 qty, 12.5 lb)
// y 2026-11-09 (1 BOL, 1 item, 1 qty, 7 kg = 15.43 lb).
const RAW: ReportBolRow[] = [
  { id: 1, date: '2026-11-02', customerName: 'Acme', itemCount: 2, totalQty: 5, weights: ['10'] },
  { id: 2, date: '2026-11-04', customerName: 'Acme', itemCount: 1, totalQty: 3, weights: ['2.5 lb'] },
  { id: 3, date: '2026-11-09', customerName: '', itemCount: 1, totalQty: 1, weights: ['7 kg'] },
];

/** Compose the BOLs by-period CSV table exactly as the ipc route does
 *  after this piece: the first column is named after the resolved
 *  granularity ('Date' by day, 'Week starting' by week). */
function bolsCsvByPeriod(raw: ReportBolRow[], granularity?: unknown): string {
  const gran = resolveReportGranularity(granularity);
  const byPeriod = groupBolsByPeriod(raw, gran);
  return rowsToCsv([gran === 'week' ? 'Week starting' : 'Date', 'BOLs', 'Items', 'Total qty', `Total weight (${weightUnitLabel(undefined)})`],
    byPeriod.map((r) => [formatDateForDisplay(r.period, undefined), r.bolCount, r.totalItems, r.totalQty, Number(displayWeight(r.totalWeight, undefined).toFixed(2))]));
}

/** Pieza bay-report-bols-csv-period-label: the bols branch of
 *  reports:export-csv already grouped with the chosen granularity
 *  (groupBolsByPeriod(rows, resolveReportGranularity(granularity))),
 *  but its first column was always titled 'Period', while the on-screen
 *  table (Reports.tsx: 'Date' / 'Week starting') and the PDF of the same
 *  family (gran === 'week' ? 'Week starting' : 'Date') name the column
 *  after the granularity. Whoever opened a weekly CSV could not tell
 *  from the header that each 'Period' is the Monday of its week, and a
 *  daily CSV did not say 'Date' like its sisters. Only the header's
 *  first element changes; grouping, rows, both TOTAL blocks, the By
 *  customer block, the file name and the PDF route are untouched. */
describe('BOLs CSV period label (bay-report-bols-csv-period-label)', () => {
  it("with resolved granularity 'day' the header starts 'Date,...' and the rows are the 3 days", () => {
    const lines = bolsCsvByPeriod(RAW, 'day').trimEnd().split('\r\n');
    expect(lines[0]).toBe('Date,BOLs,Items,Total qty,Total weight (lb)');
    expect(lines).toHaveLength(4);
    expect(lines[1]).toBe('2026-11-02,1,2,5,10');
    expect(lines[2]).toBe('2026-11-04,1,1,3,2.5');
    expect(lines[3]).toBe('2026-11-09,1,1,1,15.43');
  });

  it("with resolved granularity 'week' the header starts 'Week starting,...' and the rows are the 2 weeks", () => {
    const lines = bolsCsvByPeriod(RAW, 'week').trimEnd().split('\r\n');
    expect(lines[0]).toBe('Week starting,BOLs,Items,Total qty,Total weight (lb)');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe('2026-11-02,2,3,8,12.5');
    expect(lines[2]).toBe('2026-11-09,1,1,1,15.43');
  });

  it('the first week row aggregates both November 2-4 BOLs (bolCount 2)', () => {
    const weekly = groupBolsByPeriod(RAW, resolveReportGranularity('week'));
    expect(weekly.map((r) => r.period)).toEqual(['2026-11-02', '2026-11-09']);
    expect(weekly[0].bolCount).toBe(2);
  });

  it("a missing or unknown granularity resolves to 'day' and the header says 'Date'", () => {
    for (const v of [undefined, null, '', 'Week', 'weekly', 42]) {
      expect(resolveReportGranularity(v)).toBe('day');
      expect(bolsCsvByPeriod(RAW, v).split('\r\n')[0]).toBe('Date,BOLs,Items,Total qty,Total weight (lb)');
    }
  });
});

describe('reports:export-csv bols period-label wiring (bay-report-bols-csv-period-label)', () => {
  const ipc = readFileSync(join(__dirname, '..', 'src', 'main', 'ipc.ts'), 'utf8');
  const csvRoute = ipc.slice(ipc.indexOf('reports:export-csv'), ipc.indexOf('reports:export-pdf'));
  const csvBols = csvRoute.split("kind === 'bols'")[1].split('logistics-studio-report-bols-')[0];
  const pdfRoute = ipc.slice(ipc.indexOf('reports:export-pdf'));

  it('the header ternary is present exactly once in the bols CSV branch', () => {
    const seg = "resolveReportGranularity(granularity) === 'week' ? 'Week starting' : 'Date'";
    expect(csvBols.split(seg).length - 1).toBe(1);
    expect(csvBols).toContain("rowsToCsv([resolveReportGranularity(granularity) === 'week' ? 'Week starting' : 'Date', 'BOLs', 'Items', 'Total qty'");
  });

  it("the old fixed 'Period' header is absent from the bols CSV branch", () => {
    expect(csvBols).not.toContain("['Period',");
  });

  it('the grouping line stays intact', () => {
    expect(csvBols).toContain('groupBolsByPeriod(rows, resolveReportGranularity(granularity))');
  });

  it('both TOTAL blocks stay intact', () => {
    const seg = "rowsToCsv(['Total', '', '', '', ''], [['TOTAL', bolTotals.bolCount, bolTotals.totalItems, bolTotals.totalQty, Number(displayWeight(bolTotals.totalWeight, settings.units).toFixed(2))]])";
    expect(csvBols.split(seg).length - 1).toBe(2);
  });

  it('the By customer block stays intact', () => {
    expect(csvBols).toContain("rowsToCsv(['Customer', 'BOLs', 'Items', 'Total qty', `Total weight (${weightUnitLabel(settings.units)})`]");
  });

  it("the PDF route keeps its own 'Week starting' / 'Date' ternary", () => {
    expect(pdfRoute).toContain("gran === 'week' ? 'Week starting' : 'Date'");
  });
});
