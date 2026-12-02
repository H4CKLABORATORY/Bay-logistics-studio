import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { formatDateForDisplay } from '../src/shared/dates';
import { groupBolsByPeriod, type ReportBolRow } from '../src/shared/reports';
import { DEFAULT_SETTINGS } from '../src/shared/types';

// bay-report-dateformat-consumer: dateFormat was consumed by the Dashboard
// BOL table, the BOL list and the Settings last-backup line
// (bay-dateformat-consumer), but the Reports page and its CSV/PDF exports
// rendered every period and range date raw ISO — probe against the real
// sources: PAGE_USES_FORMAT=false, IPC_USES_FORMAT=false,
// RAW_PERIOD_CELL=true. Now the Reports period column, the movements range
// heading, the bols CSV period column and the bols/movements PDF rows and
// subtitles pass through formatDateForDisplay. Frontier (inherited from
// the formatter): the default 'YYYY-MM-DD', an unknown format or a
// non-calendar value renders byte for byte as before; grouping keys stay
// raw ISO — only the displayed text changes.
const rows: ReportBolRow[] = [
  { id: 1, date: '2026-11-26', customerName: 'Acme', itemCount: 2, totalQty: 3, weights: ['100'] },
  { id: 2, date: '2026-11-26', customerName: 'Acme', itemCount: 1, totalQty: 1, weights: ['50'] },
  { id: 3, date: '2026-11-24', customerName: 'Acme', itemCount: 4, totalQty: 5, weights: ['200'] },
];

describe('report period dates (bay-report-dateformat-consumer)', () => {
  it('grouped periods are real calendar dates the formatter reorders', () => {
    const periods = groupBolsByPeriod(rows, 'day').map((r) => r.period);
    expect(periods).toEqual(['2026-11-24', '2026-11-26']);
    expect(periods.map((p) => formatDateForDisplay(p, 'MM/DD/YYYY'))).toEqual(['11/24/2026', '11/26/2026']);
    expect(periods.map((p) => formatDateForDisplay(p, 'DD/MM/YYYY'))).toEqual(['24/11/2026', '26/11/2026']);
  });

  it('week periods (week-starting dates) format the same way', () => {
    const periods = groupBolsByPeriod(rows, 'week').map((r) => r.period);
    expect(periods.length).toBeGreaterThan(0);
    for (const p of periods) {
      expect(formatDateForDisplay(p, 'MM/DD/YYYY')).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    }
  });

  it('the default format leaves every period byte for byte unchanged', () => {
    for (const r of groupBolsByPeriod(rows, 'day')) {
      expect(formatDateForDisplay(r.period, DEFAULT_SETTINGS.dateFormat)).toBe(r.period);
    }
    expect(formatDateForDisplay('2026-11-01', undefined)).toBe('2026-11-01');
  });

  it('the Reports page consumes the formatter for period and range (source check)', () => {
    const page = readFileSync(new URL('../src/renderer/pages/Reports.tsx', import.meta.url), 'utf8');
    expect(page).toContain("import { formatDateForDisplay } from '../../shared/dates';");
    expect(page).toContain('<td>{formatDateForDisplay(r.period, settings?.dateFormat)}</td>');
    expect(page).toContain('formatDateForDisplay(range.from, settings?.dateFormat)');
    expect(page).toContain('formatDateForDisplay(range.to, settings?.dateFormat)');
    expect(page).not.toContain('<td>{r.period}</td>');
  });

  it('the CSV and PDF export routes consume the formatter (source check)', () => {
    const ipc = readFileSync(new URL('../src/main/ipc.ts', import.meta.url), 'utf8');
    expect(ipc).toContain("import { formatDateForDisplay } from '../shared/dates';");
    // CSV bols period column and PDF bols period rows.
    expect(ipc).toContain('[formatDateForDisplay(r.period, settings.dateFormat), r.bolCount');
    expect(ipc).toContain('[formatDateForDisplay(r.period, settings.dateFormat), String(r.bolCount)');
    // PDF subtitles: bols and movements ranges.
    expect(ipc).toContain('${formatDateForDisplay(from, settings.dateFormat)} → ${formatDateForDisplay(to, settings.dateFormat)} · ${rows.length} BOLs, ${bolTotals.totalItems} items, ${bolTotals.totalQty} units,');
    expect(ipc).toContain("'Movements summary', `${formatDateForDisplay(from, settings.dateFormat)} → ${formatDateForDisplay(to, settings.dateFormat)} · ${summary.length} SKUs, ${moveTotals.entries} entries,");
  });
});
