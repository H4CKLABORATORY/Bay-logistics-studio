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

/** Pieza bay-report-movements-pdf-subtitle: the movements PDF subtitle
 *  now summarizes the report like its sisters do — the inventory PDF
 *  names units/SKUs/pallets/boxes and the BOLs PDF names its BOL count,
 *  but the movements PDF carried only the date range. It now appends
 *  the entries/exits/moves counts and the total units moved, all from
 *  the moveTotals reduce the route already computed for its TOTAL row.
 *  Units moved is entryQty + exitQty + moveQty over the per-SKU summary,
 *  which equals the Reports page's 'Total units moved' (the sum of
 *  quantity over every raw movement), because summarizeMovements adds
 *  each raw row's quantity into exactly one of those three buckets. */
describe('movements PDF subtitle summary (bay-report-movements-pdf-subtitle)', () => {
  it('units moved from the summary equals the raw Total units moved of the page', () => {
    const t = moveTotalsOf(RAW);
    expect(t.entryQty + t.exitQty + t.moveQty).toBe(RAW.reduce((s, m) => s + m.quantity, 0));
    expect(t.entries).toBe(RAW.filter((m) => m.type === 'entry').length);
    expect(t.exits).toBe(RAW.filter((m) => m.type === 'exit').length);
    expect(t.moves).toBe(RAW.filter((m) => m.type === 'move').length);
  });

  it('generateReportPdf draws the summary subtitle it is given', async () => {
    const t = moveTotalsOf(RAW);
    const subtitle = `2026-11-01 \u2192 2026-11-29 \u00b7 ${t.entries} entries, ${t.exits} exits, ${t.moves} moves, ${t.entryQty + t.exitQty + t.moveQty} units moved`;
    const texts = pdfTexts(await generateReportPdf('Movements summary', subtitle, HEADERS, ROWS, 'Brand'));
    expect(texts).toContain('2 entries');
    expect(texts).toContain('1 exits');
    expect(texts).toContain('1 moves');
    expect(texts).toContain('44 units moved');
  });

  it('an empty-range subtitle (all zeros) is drawn', async () => {
    const subtitle = '2026-11-01 \u2192 2026-11-29 \u00b7 0 entries, 0 exits, 0 moves, 0 units moved';
    const texts = pdfTexts(await generateReportPdf('Movements summary', subtitle, HEADERS, [], 'Brand'));
    expect(texts).toContain('0 entries');
    expect(texts).toContain('0 exits');
    expect(texts).toContain('0 moves');
    expect(texts).toContain('0 units moved');
  });
});

describe('reports:export-pdf movements subtitle wiring (bay-report-movements-pdf-subtitle)', () => {
  const ipc = readFileSync(join(__dirname, '..', 'src', 'main', 'ipc.ts'), 'utf8');
  const pdfRoute = ipc.slice(ipc.indexOf('reports:export-pdf'));
  const block = (kind: string) => {
    const seg = pdfRoute.split(`kind === '${kind}'`)[1] ?? '';
    const end = seg.search(/} else if \(kind ===|} else \{/);
    return end === -1 ? seg : seg.slice(0, end);
  };
  const mov = block('movements');

  it('the movements subtitle is built from moveTotals after the date range', () => {
    expect(mov).toContain('${moveTotals.entries} entries, ${moveTotals.exits} exits, ${moveTotals.moves} moves, ${moveTotals.entryQty + moveTotals.exitQty + moveTotals.moveQty} units moved');
    expect(mov).toContain('${formatDateForDisplay(from, settings.dateFormat)}');
    expect(mov).toContain('${formatDateForDisplay(to, settings.dateFormat)}');
  });

  it('the counts come from moveTotals, not from raw rows', () => {
    expect(mov).toContain('moveTotals.entries');
    expect(mov).toContain('moveTotals.exits');
    expect(mov).toContain('moveTotals.moves');
    expect(mov).not.toContain('rows.length');
  });

  it('units moved is the sum of the three summary quantities', () => {
    expect(mov).toContain('moveTotals.entryQty + moveTotals.exitQty + moveTotals.moveQty');
  });

  it('the movements TOTAL row stays untouched', () => {
    expect(mov).toContain("totalRow: ['TOTAL', '', String(moveTotals.entries), String(moveTotals.entryQty), String(moveTotals.exits), String(moveTotals.exitQty), String(moveTotals.moves), String(moveTotals.moveQty)]");
  });

  it('the BOLs sister subtitle stays intact', () => {
    expect(block('bols')).toContain('\u00b7 ${rows.length} BOLs');
  });

  it('the inventory sister subtitle stays intact', () => {
    expect(block('inventory')).toContain('pallets');
    expect(block('inventory')).toContain('boxes');
  });
});
