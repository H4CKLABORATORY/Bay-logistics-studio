import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { generateReportPdf, resolveReportPage } from '../src/main/reportPdf';

/** Pieza bay-report-pdf-paper-consumer: the Reports PDF export now
 *  honours the print paperSize / orientation settings, exactly as the
 *  BOL PDF already did. Before, generateReportPdf hardcoded Letter
 *  portrait (612x792) and the reports:export-pdf IPC route never
 *  passed the settings it already loaded, so an A4 or landscape
 *  choice changed the BOL PDF and the printout but never the report.
 *  Only values the print gate itself accepts survive; anything else
 *  resolves to the previous Letter portrait page. */
describe('resolveReportPage', () => {
  it('defaults to Letter portrait', () => {
    expect(resolveReportPage(undefined, undefined)).toEqual({ width: 612, height: 792 });
    expect(resolveReportPage()).toEqual({ width: 612, height: 792 });
  });
  it('returns A4 portrait dimensions', () => {
    expect(resolveReportPage('A4', 'portrait')).toEqual({ width: 595.28, height: 841.89 });
  });
  it('swaps dimensions in landscape', () => {
    expect(resolveReportPage('Letter', 'landscape')).toEqual({ width: 792, height: 612 });
    expect(resolveReportPage('A4', 'landscape')).toEqual({ width: 841.89, height: 595.28 });
  });
  it('falls back per-field for values the print gate rejects', () => {
    expect(resolveReportPage('Legal' as never, 'sideways' as never)).toEqual({ width: 612, height: 792 });
    expect(resolveReportPage('A4', 'sideways' as never)).toEqual({ width: 595.28, height: 841.89 });
    expect(resolveReportPage(null as never, null as never)).toEqual({ width: 612, height: 792 });
  });
});

describe('generateReportPdf page size', () => {
  const gen = (opts?: { paperSize?: 'Letter' | 'A4'; orientation?: 'portrait' | 'landscape' }) =>
    generateReportPdf('BOLs by day', '2026-11-01 -> 2026-11-26', ['Date', 'BOLs'], [['2026-11-02', '2']], 'Brand', opts);
  it('keeps Letter portrait when no options are given', async () => {
    const doc = await PDFDocument.load(await gen());
    expect(doc.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
  });
  it('uses A4 when the setting says A4', async () => {
    const doc = await PDFDocument.load(await gen({ paperSize: 'A4' }));
    expect(doc.getPage(0).getSize()).toEqual({ width: 595.28, height: 841.89 });
  });
  it('uses landscape when the setting says landscape', async () => {
    const doc = await PDFDocument.load(await gen({ orientation: 'landscape' }));
    const s = doc.getPage(0).getSize();
    expect(s).toEqual({ width: 792, height: 612 });
  });
  it('still paginates many rows on the chosen page', async () => {
    const rows = Array.from({ length: 80 }, (_, i) => [`2026-11-${String((i % 28) + 1).padStart(2, '0')}`, String(i)]);
    const bytes = await generateReportPdf('Movements summary', 'range', ['Date', 'N'], rows, 'Brand', { paperSize: 'A4', orientation: 'landscape' });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThan(1);
    expect(doc.getPage(0).getSize()).toEqual({ width: 841.89, height: 595.28 });
  });
});
