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

const HEADERS = ['SKU', 'Item', 'Total units', 'Locations used'];
const ROWS = [['SKU-1', 'Widget', '30', '2'], ['SKU-2', 'Gadget', '12', '1']];

/** Pieza bay-report-inventory-pdf-total: the inventory PDF export now
 *  carries the same TOTAL row its CSV twin always appended (total
 *  units + distinct locations used, from summarizeInventory). Before,
 *  generateReportPdf had no total-row slot and the reports:export-pdf
 *  inventory route passed only the per-SKU rows, so the printed
 *  report showed neither total — its subtitle listed units, SKUs,
 *  pallets and boxes but never the locations total the Reports page
 *  shows as a stat. The total row is opt-in furniture: without it the
 *  PDF renders exactly as before, and the footer row count still
 *  counts data rows only. */
describe('generateReportPdf totalRow (bay-report-inventory-pdf-total)', () => {
  const gen = (opts?: { totalRow?: string[] }) =>
    generateReportPdf('Inventory overview', 'As of 2026-11-29 - 42 units, 2 SKUs, 1 pallets, 3 boxes',
      HEADERS, ROWS, 'Brand', opts);

  it('without a totalRow there is no TOTAL row', async () => {
    const texts = pdfTexts(await gen());
    expect(texts).toContain('Inventory overview');
    expect(texts).not.toContain('TOTAL');
  });

  it('with a totalRow, its label and values are drawn', async () => {
    const texts = pdfTexts(await gen({ totalRow: ['TOTAL', '', '42', '3'] }));
    expect(texts).toContain('TOTAL');
    expect(texts).toContain('42');
    expect(texts).toContain('3');
  });

  it('an empty totalRow draws nothing', async () => {
    const texts = pdfTexts(await gen({ totalRow: [] }));
    expect(texts).not.toContain('TOTAL');
  });

  it('the footer row count still counts data rows only', async () => {
    const texts = pdfTexts(await gen({ totalRow: ['TOTAL', '', '42', '3'] }));
    expect(texts).toContain('Brand - 2 rows');
  });

  it('the total row survives pagination onto a later page', async () => {
    const many = Array.from({ length: 80 }, (_, i) => [`SKU-${i}`, 'Item', '1', '1']);
    const bytes = await generateReportPdf('Inventory overview', 'range', HEADERS, many, 'Brand',
      { totalRow: ['TOTAL', '', '80', '1'] });
    const texts = pdfTexts(bytes);
    expect(texts).toContain('TOTAL');
    expect(texts).toContain('80');
  });
});

describe('reports:export-pdf inventory wiring (bay-report-inventory-pdf-total)', () => {
  const ipc = readFileSync(join(__dirname, '..', 'src', 'main', 'ipc.ts'), 'utf8');
  it('the inventory PDF route passes the CSV TOTAL row values', () => {
    expect(ipc).toContain("totalRow: ['TOTAL', '', String(summary.totalUnits), String(summary.locationsUsed)]");
  });
  it('the inventory CSV keeps its TOTAL row (the source of the mirror)', () => {
    expect(ipc).toContain("['TOTAL', '', summary.totalUnits, summary.locationsUsed]");
  });
});
