import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import { generateReportPdf } from '../src/main/reportPdf';
import {
  groupBolsByCustomer, groupBolsByPeriod, type ReportBolRow,
} from '../src/shared/reports';

/** All literal text strings drawn in the PDF, in stream order. */
function pdfTexts(bytes: Uint8Array): string {
  const buf = Buffer.from(bytes);
  let idx = 0; const parts: string[] = [];
  const sm = Buffer.from('stream'); const em = Buffer.from('endstream');
  for (;;) {
    const s = buf.indexOf(sm, idx); if (s === -1) break;
    let start = s + sm.length;
    if (buf[start] === 0x0d && buf[start + 1] === 0x0a) start += 2;
    else if (buf[start] === 0x0a || buf[start] === 0x0d) start += 1;
    const e = buf.indexOf(em, start); if (e === -1) break;
    try { parts.push(inflateSync(buf.subarray(start, e)).toString('latin1')); }
    catch { parts.push(buf.subarray(start, e).toString('latin1')); }
    idx = e + em.length;
  }
  const texts: string[] = [];
  const all = parts.join('\n');
  for (const m of all.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) {
    texts.push(Buffer.from(m[1], 'hex').toString('latin1'));
  }
  for (const m of all.matchAll(/\((?:\\.|[^\\()])*\)\s*Tj/g)) {
    texts.push(m[0].slice(1, m[0].lastIndexOf(')')));
  }
  return texts.join('|');
}

const HEADERS = ['Date', 'BOLs', 'Items', 'Total qty', 'Total weight (lb)'];
const ROWS = [
  ['2026-11-01', '2', '5', '40', '100.0'],
  ['2026-11-02', '1', '3', '25', '50.5'],
];
// Column sums of ROWS: BOLs 3, items 8, qty 65, weight 150.5.
const TOTAL_ROW = ['TOTAL', '3', '8', '65', '150.5'];
const SECTION = {
  heading: 'By customer',
  headers: ['Customer', 'BOLs', 'Items', 'Total qty', 'Total weight (lb)'],
  rows: [['Acme', '3', '8', '65', '150.5']],
};
const SECTION_WITH_TOTAL = { ...SECTION, totalRow: TOTAL_ROW };

const RAW: ReportBolRow[] = [
  { id: 1, date: '2026-11-01', customerName: 'Acme', itemCount: 2, totalQty: 40, weights: ['100'] },
  { id: 2, date: '2026-11-01', customerName: 'Beta', itemCount: 3, totalQty: 25, weights: ['50.5'] },
  { id: 3, date: '2026-11-02', customerName: 'Acme', itemCount: 3, totalQty: 25, weights: ['25.25'] },
];
// Totals (same raw rows, either grouping): 3 BOLs, 8 items, 90 qty, 175.75 lb.

const countTotal = (texts: string) => texts.split('TOTAL').length - 1;

/** Pieza bay-report-bols-pdf-customer-total: the BOLs PDF's By customer
 *  section now closes with its own TOTAL row. The generator's sections
 *  gained an optional per-section totalRow (drawn bold, exactly like
 *  the main table's TOTAL row, with its own page-break handling), and
 *  the reports:export-pdf bols route passes the same bolTotals its
 *  main totalRow already used — groupBolsByCustomer and
 *  groupBolsByPeriod sum the same raw rows, so the two TOTAL rows
 *  always agree. Before, the section was the only table in the BOLs
 *  PDF with no check figure (its CSV twin gained one in
 *  bay-report-bols-csv-customer-total). The row stays furniture: the
 *  footer row count still counts data rows (main + section) only. */
describe('generateReportPdf section totalRow (bay-report-bols-pdf-customer-total)', () => {
  const gen = (opts?: Parameters<typeof generateReportPdf>[5]) =>
    generateReportPdf('BOLs by day', '2026-11-01 - 2026-11-29 - 3 BOLs',
      HEADERS, ROWS, 'Brand', opts);

  it('a section without totalRow is drawn and no TOTAL appears anywhere', async () => {
    const texts = pdfTexts(await gen({ sections: [SECTION] }));
    expect(texts).toContain('By customer');
    expect(texts).toContain('Acme');
    expect(texts).not.toContain('TOTAL');
  });

  it('a section totalRow draws TOTAL and its sums, exactly once', async () => {
    const texts = pdfTexts(await gen({ sections: [SECTION_WITH_TOTAL] }));
    expect(texts).toContain('TOTAL');
    expect(texts).toContain('65');
    expect(texts).toContain('150.5');
    expect(countTotal(texts)).toBe(1);
  });

  it('the section TOTAL is drawn after the section rows', async () => {
    const texts = pdfTexts(await gen({ sections: [SECTION_WITH_TOTAL] }));
    expect(texts.indexOf('Acme')).toBeGreaterThanOrEqual(0);
    expect(texts.indexOf('Acme')).toBeLessThan(texts.indexOf('TOTAL'));
  });

  it('main and section totalRows coexist: TOTAL appears twice', async () => {
    const texts = pdfTexts(await gen({ totalRow: TOTAL_ROW, sections: [SECTION_WITH_TOTAL] }));
    expect(countTotal(texts)).toBe(2);
  });

  it('an empty section totalRow draws nothing', async () => {
    const texts = pdfTexts(await gen({ sections: [{ ...SECTION, totalRow: [] }] }));
    expect(texts).toContain('By customer');
    expect(texts).not.toContain('TOTAL');
  });

  it('the footer row count counts main + section data rows, not the TOTAL rows', async () => {
    const texts = pdfTexts(await gen({ totalRow: TOTAL_ROW, sections: [SECTION_WITH_TOTAL] }));
    expect(texts).toContain('Brand - 3 rows');
  });

  it('the section TOTAL row survives pagination of a long section', async () => {
    const rows = Array.from({ length: 60 }, (_, i) => [`Cust${i}`, '1', '1', '1', '1.0']);
    const bytes = await generateReportPdf('BOLs by day', 'range', HEADERS, ROWS, 'Brand',
      { sections: [{ heading: 'By customer', headers: SECTION.headers, rows, totalRow: ['TOTAL', '60', '60', '60', '60.0'] }] });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThan(1);
    const texts = pdfTexts(bytes);
    expect(texts).toContain('TOTAL');
    expect(texts).toContain('Cust59');
  });

  it('customer sums equal the by-period totals over the same raw rows', () => {
    const byPeriod = groupBolsByPeriod(RAW, 'day');
    const byCustomer = groupBolsByCustomer(RAW);
    const sum = (rs: { bolCount: number; totalItems: number; totalQty: number; totalWeight: number }[]) =>
      rs.reduce((t, r) => ({
        bolCount: t.bolCount + r.bolCount, totalItems: t.totalItems + r.totalItems,
        totalQty: t.totalQty + r.totalQty, totalWeight: t.totalWeight + r.totalWeight,
      }), { bolCount: 0, totalItems: 0, totalQty: 0, totalWeight: 0 });
    const periodTotals = sum(byPeriod);
    expect(sum(byCustomer)).toEqual(periodTotals);
    expect(periodTotals.bolCount).toBe(3);
    expect(periodTotals.totalItems).toBe(8);
    expect(periodTotals.totalQty).toBe(90);
    expect(periodTotals.totalWeight).toBeCloseTo(175.75, 10);
  });
});

describe('reports:export-pdf bols wiring (bay-report-bols-pdf-customer-total)', () => {
  const ipc = readFileSync(join(__dirname, '..', 'src', 'main', 'ipc.ts'), 'utf8');
  const bolsPdf = ipc.split("kind === 'bols'")[2] ?? '';
  const SECTION_TOTAL = "totalRow: ['TOTAL', String(bolTotals.bolCount), String(bolTotals.totalItems), String(bolTotals.totalQty), displayWeight(bolTotals.totalWeight, settings.units).toFixed(1)]";

  it('the By customer section carries the exact totalRow reusing bolTotals', () => {
    const sectionPart = bolsPdf.split("sections: [{ heading: 'By customer'")[1] ?? '';
    expect(sectionPart).toContain(SECTION_TOTAL);
  });

  it('the main totalRow stays intact (the same expression now appears twice)', () => {
    expect(bolsPdf.split(SECTION_TOTAL).length - 1).toBe(2);
    expect(bolsPdf).toContain('const bolTotals = byPeriod.reduce(');
    expect(bolsPdf).not.toContain('byCustomer.reduce');
  });

  it('the movements and inventory PDF totalRows stay intact', () => {
    expect(ipc).toContain("totalRow: ['TOTAL', '', String(moveTotals.entries), String(moveTotals.entryQty), String(moveTotals.exits), String(moveTotals.exitQty), String(moveTotals.moves), String(moveTotals.moveQty)]");
    expect(ipc).toContain("totalRow: ['TOTAL', '', String(summary.totalUnits), String(summary.locationsUsed)]");
  });
});
