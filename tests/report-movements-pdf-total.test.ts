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

const HEADERS = ['SKU', 'Item', 'Entries', 'Entry qty', 'Exits', 'Exit qty', 'Moves', 'Move qty'];
const ROWS = [
  ['SKU-1', 'Widget', '2', '20', '1', '5', '0', '0'],
  ['SKU-2', 'Gadget', '1', '10', '0', '0', '2', '9'],
];
// Column sums of ROWS: entries 3, entryQty 30, exits 1, exitQty 5, moves 2, moveQty 9.
const TOTAL_ROW = ['TOTAL', '', '3', '30', '1', '5', '2', '9'];

/** Pieza bay-report-movements-pdf-total: the movements PDF export now
 *  closes with a TOTAL row summing every column of the per-SKU summary
 *  (the same totals the Reports page shows as stats: entries, exits,
 *  moves and their quantities). Before, the movements PDF route never
 *  passed the totalRow slot the generator gained for the inventory
 *  report, so the printed movements report carried no totals at all —
 *  and neither did its CSV twin. The total row stays opt-in furniture:
 *  without it the PDF renders exactly as before, and the footer row
 *  count still counts data rows only. */
describe('generateReportPdf totalRow for movements (bay-report-movements-pdf-total)', () => {
  const gen = (opts?: { totalRow?: string[] }) =>
    generateReportPdf('Movements summary', '2026-11-01 - 2026-11-29',
      HEADERS, ROWS, 'Brand', opts);

  it('without a totalRow there is no TOTAL row', async () => {
    const texts = pdfTexts(await gen());
    expect(texts).toContain('Movements summary');
    expect(texts).not.toContain('TOTAL');
  });

  it('with a totalRow, its label and column sums are drawn', async () => {
    const texts = pdfTexts(await gen({ totalRow: TOTAL_ROW }));
    expect(texts).toContain('TOTAL');
    expect(texts).toContain('30');
    expect(texts).toContain('9');
  });

  it('an empty totalRow draws nothing', async () => {
    const texts = pdfTexts(await gen({ totalRow: [] }));
    expect(texts).not.toContain('TOTAL');
  });

  it('the footer row count still counts data rows only', async () => {
    const texts = pdfTexts(await gen({ totalRow: TOTAL_ROW }));
    expect(texts).toContain('Brand - 2 rows');
  });

  it('the total row survives pagination onto a later page', async () => {
    const many = Array.from({ length: 80 }, (_, i) => [`SKU-${i}`, 'Item', '1', '1', '0', '0', '0', '0']);
    const bytes = await generateReportPdf('Movements summary', 'range', HEADERS, many, 'Brand',
      { totalRow: ['TOTAL', '', '80', '80', '0', '0', '0', '0'] });
    const texts = pdfTexts(bytes);
    expect(texts).toContain('TOTAL');
    expect(texts).toContain('80');
  });
});

describe('reports:export-pdf movements wiring (bay-report-movements-pdf-total)', () => {
  const ipc = readFileSync(join(__dirname, '..', 'src', 'main', 'ipc.ts'), 'utf8');
  it('the movements PDF route passes a TOTAL row built from the summary sums', () => {
    expect(ipc).toContain("totalRow: ['TOTAL', '', String(moveTotals.entries), String(moveTotals.entryQty), String(moveTotals.exits), String(moveTotals.exitQty), String(moveTotals.moves), String(moveTotals.moveQty)]");
  });
  it('the totals are summed from the per-SKU summary rows', () => {
    expect(ipc).toContain('const moveTotals = summary.reduce(');
    expect(ipc).toContain('entries: t.entries + r.entries, entryQty: t.entryQty + r.entryQty');
    expect(ipc).toContain('moves: t.moves + r.moves, moveQty: t.moveQty + r.moveQty');
  });
});
