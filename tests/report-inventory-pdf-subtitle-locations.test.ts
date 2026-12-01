import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { generateReportPdf } from '../src/main/reportPdf';
import { formatDateForDisplay } from '../src/shared/dates';
import { summarizeInventory, type ReportInventoryRow } from '../src/shared/reports';
import { DEFAULT_SETTINGS } from '../src/shared/types';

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
const ROWS = [['SKU-1', 'Widget', '30', '2'], ['SKU-2', 'Gadget', '12', '2']];
const STAMP = '2026-11-30';

// Two SKUs sharing location 20: the distinct union is 3 locations,
// NOT the 2 + 2 = 4 a per-SKU sum would give.
const RAW: ReportInventoryRow[] = [
  { sku: 'SKU-1', name: 'Widget', totalQty: 30, locationsUsed: 2, locationIds: [10, 20] },
  { sku: 'SKU-2', name: 'Gadget', totalQty: 12, locationsUsed: 2, locationIds: [20, 30] },
];

/** Compose the inventory subtitle exactly as the ipc route does. */
function subtitleOf(rows: ReportInventoryRow[], fmt: unknown = DEFAULT_SETTINGS.dateFormat) {
  const s = summarizeInventory(rows, 1, 3);
  return `As of ${formatDateForDisplay(STAMP, fmt)} · ${s.totalUnits} units, ${s.distinctSkus} SKUs, ${s.locationsUsed} locations, ${s.palletCount} pallets, ${s.boxCount} boxes`;
}

/** Pieza bay-report-inventory-pdf-subtitle-locations: the Reports page
 *  shows five inventory stats (total units, SKUs, locations used,
 *  pallets, boxes) and the inventory PDF's own TOTAL row already
 *  carries locationsUsed, but its subtitle named only four of the
 *  five — the locations count the page shows was missing from the
 *  exported PDF's summary line. The subtitle now names it too, in
 *  the page's order (between SKUs and pallets), from the same
 *  summary.locationsUsed the TOTAL row uses: the DISTINCT union of
 *  locationIds across SKUs, never the per-SKU sum. Nothing else
 *  changes: not the TOTAL row, not the CSV, not the sister subtitles,
 *  not the export filename. */
describe('inventory PDF subtitle locations (bay-report-inventory-pdf-subtitle-locations)', () => {
  it('locationsUsed is the distinct union across SKUs, not the per-SKU sum', () => {
    const s = summarizeInventory(RAW, 1, 3);
    expect(s.locationsUsed).toBe(3);
    expect(s.locationsUsed).not.toBe(RAW.reduce((sum, r) => sum + r.locationsUsed, 0));
  });

  it('rows without locationIds fall back to their per-SKU counts', () => {
    const s = summarizeInventory([
      { sku: 'SKU-1', name: 'Widget', totalQty: 30, locationsUsed: 2 },
      { sku: 'SKU-2', name: 'Gadget', totalQty: 12, locationsUsed: 1 },
    ], 1, 3);
    expect(s.locationsUsed).toBe(3);
  });

  it('the composed subtitle names the locations count in page order', () => {
    expect(subtitleOf(RAW)).toBe('As of 2026-11-30 · 42 units, 2 SKUs, 3 locations, 1 pallets, 3 boxes');
  });

  it('the composed subtitle keeps the formatted date alongside the locations', () => {
    expect(subtitleOf(RAW, 'MM/DD/YYYY')).toBe('As of 11/30/2026 · 42 units, 2 SKUs, 3 locations, 1 pallets, 3 boxes');
  });

  it('an empty inventory composes the subtitle in zeros', () => {
    const s = summarizeInventory([], 0, 0);
    expect(`As of ${STAMP} · ${s.totalUnits} units, ${s.distinctSkus} SKUs, ${s.locationsUsed} locations, ${s.palletCount} pallets, ${s.boxCount} boxes`)
      .toBe('As of 2026-11-30 · 0 units, 0 SKUs, 0 locations, 0 pallets, 0 boxes');
  });

  it('subtitle counts come from summarizeInventory over the raw rows', () => {
    const s = summarizeInventory(RAW, 1, 3);
    expect(s.totalUnits).toBe(RAW.reduce((sum, r) => sum + r.totalQty, 0));
    expect(s.distinctSkus).toBe(RAW.length);
    expect(s.palletCount).toBe(1);
    expect(s.boxCount).toBe(3);
  });

  it('generateReportPdf draws the locations count in the subtitle', async () => {
    const texts = pdfTexts(await generateReportPdf('Inventory overview', subtitleOf(RAW), HEADERS, ROWS, 'Brand'));
    expect(texts).toContain('3 locations');
    expect(texts).toContain('42 units');
    expect(texts).not.toContain('4 locations');
  });
});

describe('reports:export-pdf inventory subtitle wiring (bay-report-inventory-pdf-subtitle-locations)', () => {
  const ipc = readFileSync(join(__dirname, '..', 'src', 'main', 'ipc.ts'), 'utf8');
  const pdfRoute = ipc.slice(ipc.indexOf('reports:export-pdf'));
  const block = (kind: string) => {
    const seg = pdfRoute.split(`kind === '${kind}'`)[1] ?? '';
    const end = seg.search(/} else if \(kind ===|} else \{/);
    return end === -1 ? seg : seg.slice(0, end);
  };
  const inv = block('inventory');

  it('the inventory subtitle names summary.locationsUsed between SKUs and pallets', () => {
    expect(inv).toContain('${summary.distinctSkus} SKUs, ${summary.locationsUsed} locations, ${summary.palletCount} pallets');
    expect(inv).not.toContain('${summary.distinctSkus} SKUs, ${summary.palletCount} pallets');
  });

  it('the inventory TOTAL row stays untouched', () => {
    expect(inv).toContain("totalRow: ['TOTAL', '', String(summary.totalUnits), String(summary.locationsUsed)]");
  });

  it('the export filename keeps the raw ISO stamp', () => {
    expect(inv).toContain('logistics-studio-report-inventory-${stamp}.pdf');
  });

  it('the bols sister subtitle stays intact', () => {
    expect(block('bols')).toContain('${rows.length} BOLs, ${bolTotals.totalItems} items, ${bolTotals.totalQty} units');
  });

  it('the movements sister subtitle stays intact', () => {
    expect(block('movements')).toContain('${moveTotals.entries} entries, ${moveTotals.exits} exits, ${moveTotals.moves} moves');
  });
});
