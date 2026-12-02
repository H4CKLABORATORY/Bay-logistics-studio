import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { generateReportPdf } from '../src/main/reportPdf';
import { summarizeMovements, type ReportMovementRow } from '../src/shared/reports';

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

const RAW: ReportMovementRow[] = [
  { type: 'entry', sku: 'SKU-1', name: 'Widget', quantity: 20, date: '2026-11-01' },
  { type: 'entry', sku: 'SKU-1', name: 'Widget', quantity: 10, date: '2026-11-02' },
  { type: 'exit', sku: 'SKU-1', name: 'Widget', quantity: 5, date: '2026-11-03' },
  { type: 'move', sku: 'SKU-2', name: 'Gadget', quantity: 9, date: '2026-11-04' },
];

/** Compose the movements totals exactly as the ipc route does. */
function moveTotalsOf(raw: ReportMovementRow[]) {
  return summarizeMovements(raw).reduce((t, r) => ({
    entries: t.entries + r.entries, entryQty: t.entryQty + r.entryQty,
    exits: t.exits + r.exits, exitQty: t.exitQty + r.exitQty,
    moves: t.moves + r.moves, moveQty: t.moveQty + r.moveQty,
  }), { entries: 0, entryQty: 0, exits: 0, exitQty: 0, moves: 0, moveQty: 0 });
}

/** Pieza bay-report-movements-pdf-subtitle-skus: the movements PDF
 *  subtitle now also names how many SKUs the report covers. Its own
 *  table lists one row per SKU (first column SKU) and its sisters name
 *  their row counts — the BOLs PDF names its BOLs and the inventory
 *  PDF names its SKUs — but the movements subtitle named only
 *  entries/exits/moves/units moved. The count is summary.length:
 *  summarizeMovements groups the raw rows by SKU in a Map, so the
 *  summary the route already computed has exactly one entry per
 *  distinct SKU, in the order of the table's first column. */
describe('movements PDF subtitle SKU count (bay-report-movements-pdf-subtitle-skus)', () => {
  it('summary length equals the distinct SKUs of the raw rows', () => {
    const summary = summarizeMovements(RAW);
    expect(summary.length).toBe(new Set(RAW.map((m) => m.sku)).size);
    expect(summary.length).toBe(2);
    expect(summary.map((r) => r.sku)).toEqual(['SKU-1', 'SKU-2']);
  });

  it('the composed subtitle names SKUs first, then the movement counts', async () => {
    const summary = summarizeMovements(RAW);
    const t = moveTotalsOf(RAW);
    const subtitle = `2026-11-01 → 2026-11-29 · ${summary.length} SKUs, ${t.entries} entries, ${t.exits} exits, ${t.moves} moves, ${t.entryQty + t.exitQty + t.moveQty} units moved`;
    expect(subtitle).toContain('2 SKUs, 2 entries, 1 exits, 1 moves, 44 units moved');
    const texts = pdfTexts(await generateReportPdf('Movements summary', subtitle, HEADERS, ROWS, 'Brand'));
    expect(texts).toContain('2 SKUs');
    expect(texts).toContain('2 entries');
    expect(texts).toContain('44 units moved');
  });

  it('an empty range composes 0 SKUs', () => {
    const summary = summarizeMovements([]);
    const t = moveTotalsOf([]);
    const subtitle = `2026-11-01 → 2026-11-29 · ${summary.length} SKUs, ${t.entries} entries, ${t.exits} exits, ${t.moves} moves, ${t.entryQty + t.exitQty + t.moveQty} units moved`;
    expect(subtitle).toContain('0 SKUs, 0 entries, 0 exits, 0 moves, 0 units moved');
  });
});

describe('reports:export-pdf movements subtitle SKU wiring (bay-report-movements-pdf-subtitle-skus)', () => {
  const ipc = readFileSync(join(__dirname, '..', 'src', 'main', 'ipc.ts'), 'utf8');
  const pdfRoute = ipc.slice(ipc.indexOf('reports:export-pdf'));
  const block = (kind: string) => {
    const seg = pdfRoute.split(`kind === '${kind}'`)[1] ?? '';
    const end = seg.search(/} else if \(kind ===|} else \{/);
    return end === -1 ? seg : seg.slice(0, end);
  };
  const mov = block('movements');

  it('the movements subtitle opens its summary with the SKU count', () => {
    expect(mov).toContain('${summary.length} SKUs, ${moveTotals.entries} entries, ${moveTotals.exits} exits, ${moveTotals.moves} moves, ${moveTotals.entryQty + moveTotals.exitQty + moveTotals.moveQty} units moved');
  });

  it('the new segment appears exactly once in the whole ipc source', () => {
    expect(ipc.split('${summary.length} SKUs').length - 1).toBe(1);
  });

  it('the count comes from the summary, not from raw rows', () => {
    expect(mov).toContain('summary.length');
    expect(mov).not.toContain('rows.length');
  });

  it('the movements TOTAL row stays untouched', () => {
    expect(mov).toContain("totalRow: ['TOTAL', '', String(moveTotals.entries), String(moveTotals.entryQty), String(moveTotals.exits), String(moveTotals.exitQty), String(moveTotals.moves), String(moveTotals.moveQty)]");
  });

  it('the BOLs sister subtitle stays intact', () => {
    expect(block('bols')).toContain('· ${rows.length} BOLs, ${bolTotals.totalItems} items');
  });

  it('the inventory sister subtitle stays intact', () => {
    expect(block('inventory')).toContain('${summary.distinctSkus} SKUs');
    expect(block('inventory')).toContain('pallets');
  });

  it('the movements CSV route stays untouched', () => {
    const csvRoute = ipc.slice(ipc.indexOf('reports:export-csv'), ipc.indexOf('reports:export-pdf'));
    expect(csvRoute).toContain('moveTotals.entries');
    expect(csvRoute).not.toContain('SKUs,');
  });
});
