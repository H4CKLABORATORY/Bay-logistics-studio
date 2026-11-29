import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  groupBolsByPeriod, resolveReportGranularity, type ReportBolRow,
} from '../src/shared/reports';

// bay-report-export-granularity: the Reports page grouped its on-screen
// BOLs table by the day/week selector (groupBolsByPeriod(bols,
// granularity)), but neither export route ever received the choice —
// the renderer API and preload stopped at (kind, from, to) and both
// main-process routes hardcoded groupBolsByPeriod(rows, 'day') with a
// 'BOLs by day' PDF title (probe against the real sources:
// PAGE_HAS_GRANULARITY=true, PAGE_PASSES_GRAN_TO_EXPORT=false,
// API_PASSES_GRAN=false, PRELOAD_PASSES_GRAN=false, HELPER_EXISTS=false,
// IPC_CSV_HARDCODE_DAY=true, IPC_PDF_TITLE_DAY=true). Now the choice
// travels page -> api -> preload -> ipc, the routes resolve it through
// resolveReportGranularity (only the exact 'week' means week; anything
// else, including a missing argument from an older caller, keeps the
// historical daily grouping), and the weekly PDF is titled
// 'BOLs by week' with a 'Week starting' first column, matching the
// on-screen table. The By customer section and the movements /
// inventory exports are untouched.
const bols: ReportBolRow[] = [
  { id: 1, date: '2026-11-02', customerName: 'Acme', itemCount: 2, totalQty: 5, weights: ['10'] },
  { id: 2, date: '2026-11-04', customerName: 'Acme', itemCount: 1, totalQty: 3, weights: ['2.5 lb'] },
  { id: 3, date: '2026-11-09', customerName: '', itemCount: 1, totalQty: 1, weights: ['7 kg'] },
];

describe('resolveReportGranularity (bay-report-export-granularity)', () => {
  it("only the exact string 'week' resolves to week", () => {
    expect(resolveReportGranularity('week')).toBe('week');
  });

  it("'day' and every other value keep the historical daily grouping", () => {
    for (const v of ['day', 'Week', 'weekly', '', 42, null, undefined, {}, ['week']]) {
      expect(resolveReportGranularity(v)).toBe('day');
    }
  });

  it('the resolved granularity drives the same grouping the page shows', () => {
    const weekly = groupBolsByPeriod(bols, resolveReportGranularity('week'));
    expect(weekly.map((r) => r.period)).toEqual(['2026-11-02', '2026-11-09']);
    expect(weekly[0].bolCount).toBe(2);
    expect(weekly[0].totalQty).toBe(8);
    const daily = groupBolsByPeriod(bols, resolveReportGranularity(undefined));
    expect(daily.map((r) => r.period)).toEqual(['2026-11-02', '2026-11-04', '2026-11-09']);
  });
});

describe('export granularity wiring (bay-report-export-granularity)', () => {
  const page = readFileSync('src/renderer/pages/Reports.tsx', 'utf8');
  const api = readFileSync('src/renderer/api.ts', 'utf8');
  const preload = readFileSync('src/main/preload.ts', 'utf8');
  const ipc = readFileSync('src/main/ipc.ts', 'utf8');

  it('the page sends its current granularity choice on both exports', () => {
    expect(page).toContain('api.reportExportCsv(kind, range.from, range.to, granularity)');
    expect(page).toContain('api.reportExportPdf(kind, range.from, range.to, granularity)');
  });

  it('the renderer API and the preload pass the choice through', () => {
    expect(api).toContain('window.api.reportExportCsv(kind, from, to, granularity)');
    expect(api).toContain('window.api.reportExportPdf(kind, from, to, granularity)');
    expect(preload).toContain("'reports:export-csv', kind, from, to, granularity");
    expect(preload).toContain("'reports:export-pdf', kind, from, to, granularity");
  });

  it('both export routes resolve the choice instead of hardcoding day', () => {
    expect(ipc).not.toContain("groupBolsByPeriod(rows, 'day')");
    expect(ipc).toContain('groupBolsByPeriod(rows, resolveReportGranularity(granularity))');
    expect(ipc).toContain('const gran = resolveReportGranularity(granularity);');
    expect(ipc).toContain('groupBolsByPeriod(rows, gran)');
  });

  it("the weekly PDF is titled 'BOLs by week' with a 'Week starting' column", () => {
    expect(ipc).toContain("gran === 'week' ? 'BOLs by week' : 'BOLs by day'");
    expect(ipc).toContain("gran === 'week' ? 'Week starting' : 'Date'");
  });
});
