import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { generateReportPdf } from '../src/main/reportPdf';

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

/** Pieza bay-report-bols-pdf-total: the BOLs PDF export now closes its
 *  by-period table with a TOTAL row summing every column (BOLs, items,
 *  quantity and weight — the same totals the Reports page shows as
 *  stats). Before, the generator's totalRow slot (gained for the
 *  inventory report and used by movements) was never passed by the
 *  BOLs route, so the printed BOLs report carried no totals at all —
 *  and neither does its CSV twin (declared gap). The total row stays
 *  opt-in furniture: without it the PDF renders exactly as before, it
 *  coexists with the By customer section, and the footer row count
 *  still counts data rows (main + section) only. */
describe('generateReportPdf totalRow for BOLs (bay-report-bols-pdf-total)', () => {
  const gen = (opts?: { totalRow?: string[] }) =>
    generateReportPdf('BOLs by day', '2026-11-01 - 2026-11-29 - 3 BOLs',
      HEADERS, ROWS, 'Brand', opts);

  it('without a totalRow there is no TOTAL row', async () => {
    const texts = pdfTexts(await gen());
    expect(texts).toContain('BOLs by day');
    expect(texts).not.toContain('TOTAL');
  });

  it('with a totalRow, its label and column sums are drawn', async () => {
    const texts = pdfTexts(await gen({ totalRow: TOTAL_ROW }));
    expect(texts).toContain('TOTAL');
    expect(texts).toContain('65');
    expect(texts).toContain('150.5');
  });

  it('an empty totalRow draws nothing', async () => {
    const texts = pdfTexts(await gen({ totalRow: [] }));
    expect(texts).not.toContain('TOTAL');
  });

  it('the total row coexists with the By customer section', async () => {
    const bytes = await generateReportPdf('BOLs by day', 'range', HEADERS, ROWS, 'Brand',
      { totalRow: TOTAL_ROW, sections: [SECTION] });
    const texts = pdfTexts(bytes);
    expect(texts).toContain('TOTAL');
    expect(texts).toContain('By customer');
    expect(texts).toContain('Acme');
  });

  it('the footer row count counts main + section data rows, not the total row', async () => {
    const bytes = await generateReportPdf('BOLs by day', 'range', HEADERS, ROWS, 'Brand',
      { totalRow: TOTAL_ROW, sections: [SECTION] });
    const texts = pdfTexts(bytes);
    expect(texts).toContain('Brand - 3 rows');
  });

  it('the total row survives pagination onto a later page', async () => {
    const many = Array.from({ length: 80 }, (_, i) => [`2026-11-${String((i % 28) + 1).padStart(2, '0')}`, '1', '1', '1', '1.0']);
    const bytes = await generateReportPdf('BOLs by day', 'range', HEADERS, many, 'Brand',
      { totalRow: ['TOTAL', '80', '80', '80', '80.0'] });
    const texts = pdfTexts(bytes);
    expect(texts).toContain('TOTAL');
    expect(texts).toContain('80.0');
  });
});

describe('reports:export-pdf bols wiring (bay-report-bols-pdf-total)', () => {
  const ipc = readFileSync(join(__dirname, '..', 'src', 'main', 'ipc.ts'), 'utf8');
  const bolsPdf = ipc.split("kind === 'bols'")[2] ?? '';

  it('the bols PDF route passes a TOTAL row built from the by-period sums', () => {
    expect(bolsPdf).toContain("totalRow: ['TOTAL', String(bolTotals.bolCount), String(bolTotals.totalItems), String(bolTotals.totalQty), displayWeight(bolTotals.totalWeight, settings.units).toFixed(1)]");
  });

  it('the totals are summed from the by-period rows', () => {
    expect(bolsPdf).toContain('const bolTotals = byPeriod.reduce(');
    expect(bolsPdf).toContain('bolCount: t.bolCount + r.bolCount, totalItems: t.totalItems + r.totalItems');
    expect(bolsPdf).toContain('totalQty: t.totalQty + r.totalQty, totalWeight: t.totalWeight + r.totalWeight');
  });

  it('the By customer section stays in the same call', () => {
    expect(bolsPdf).toContain("sections: [{ heading: 'By customer'");
  });
});
