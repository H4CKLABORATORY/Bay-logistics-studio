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
const ROWS = [['SKU-1', 'Widget', '30', '2'], ['SKU-2', 'Gadget', '12', '1']];
const STAMP = '2026-11-30';

const RAW: ReportInventoryRow[] = [
  { sku: 'SKU-1', name: 'Widget', totalQty: 30, locationsUsed: 2 },
  { sku: 'SKU-2', name: 'Gadget', totalQty: 12, locationsUsed: 1 },
];

/** Compose the inventory subtitle exactly as the ipc route does. */
function subtitleOf(fmt: unknown) {
  const s = summarizeInventory(RAW, 1, 3);
  return `As of ${formatDateForDisplay(STAMP, fmt)} · ${s.totalUnits} units, ${s.distinctSkus} SKUs, ${s.locationsUsed} locations, ${s.palletCount} pallets, ${s.boxCount} boxes`;
}

/** Pieza bay-report-inventory-pdf-subtitle-dateformat: the inventory
 *  PDF subtitle was the last report subtitle still rendering its date
 *  raw ISO — its sisters bols and movements pass their dates through
 *  formatDateForDisplay(..., settings.dateFormat), but the inventory
 *  branch interpolated the ISO stamp directly. It now formats the
 *  stamp the same way. Frontier (inherited from the formatter): the
 *  default 'YYYY-MM-DD', an unknown format or a non-calendar value
 *  returns the input byte for byte, so the subtitle only changes when
 *  the user actually picked another format. The export filename keeps
 *  the raw ISO stamp, exactly as its sisters do. */
describe('inventory PDF subtitle date format (bay-report-inventory-pdf-subtitle-dateformat)', () => {
  it('MM/DD/YYYY reorders the stamp', () => {
    expect(formatDateForDisplay(STAMP, 'MM/DD/YYYY')).toBe('11/30/2026');
  });

  it('DD/MM/YYYY reorders the stamp', () => {
    expect(formatDateForDisplay(STAMP, 'DD/MM/YYYY')).toBe('30/11/2026');
  });

  it('the default format leaves the stamp byte for byte', () => {
    expect(formatDateForDisplay(STAMP, DEFAULT_SETTINGS.dateFormat)).toBe(STAMP);
  });

  it('undefined and unknown formats leave the stamp byte for byte', () => {
    expect(formatDateForDisplay(STAMP, undefined)).toBe(STAMP);
    expect(formatDateForDisplay(STAMP, 'DD-MM-YYYY')).toBe(STAMP);
  });

  it('a non-calendar value is returned byte for byte under any format', () => {
    expect(formatDateForDisplay('2026-02-30', 'MM/DD/YYYY')).toBe('2026-02-30');
  });

  it('the composed subtitle carries the formatted date under MM/DD/YYYY', () => {
    expect(subtitleOf('MM/DD/YYYY')).toBe('As of 11/30/2026 · 42 units, 2 SKUs, 3 locations, 1 pallets, 3 boxes');
  });

  it('the composed subtitle keeps the ISO stamp under the default format', () => {
    expect(subtitleOf(DEFAULT_SETTINGS.dateFormat)).toBe('As of 2026-11-30 · 42 units, 2 SKUs, 3 locations, 1 pallets, 3 boxes');
  });

  it('generateReportPdf draws the formatted subtitle date', async () => {
    const texts = pdfTexts(await generateReportPdf('Inventory overview', subtitleOf('MM/DD/YYYY'), HEADERS, ROWS, 'Brand'));
    expect(texts).toContain('11/30/2026');
    expect(texts).toContain('42 units');
    expect(texts).not.toContain('2026-11-30');
  });

  it('generateReportPdf draws the ISO subtitle intact under the default format', async () => {
    const texts = pdfTexts(await generateReportPdf('Inventory overview', subtitleOf(DEFAULT_SETTINGS.dateFormat), HEADERS, ROWS, 'Brand'));
    expect(texts).toContain('2026-11-30');
    expect(texts).toContain('42 units');
  });

  it('subtitle counts come from summarizeInventory over the raw rows', () => {
    const s = summarizeInventory(RAW, 1, 3);
    expect(s.totalUnits).toBe(RAW.reduce((sum, r) => sum + r.totalQty, 0));
    expect(s.distinctSkus).toBe(RAW.length);
    expect(s.palletCount).toBe(1);
    expect(s.boxCount).toBe(3);
  });
});

describe('reports:export-pdf inventory subtitle wiring (bay-report-inventory-pdf-subtitle-dateformat)', () => {
  const ipc = readFileSync(join(__dirname, '..', 'src', 'main', 'ipc.ts'), 'utf8');
  const pdfRoute = ipc.slice(ipc.indexOf('reports:export-pdf'));
  const block = (kind: string) => {
    const seg = pdfRoute.split(`kind === '${kind}'`)[1] ?? '';
    const end = seg.search(/} else if \(kind ===|} else \{/);
    return end === -1 ? seg : seg.slice(0, end);
  };
  const inv = block('inventory');

  it('the inventory subtitle formats the stamp with the settings format', () => {
    expect(inv).toContain('As of ${formatDateForDisplay(stamp, settings.dateFormat)} · ${summary.totalUnits} units, ${summary.distinctSkus} SKUs, ${summary.locationsUsed} locations, ${summary.palletCount} pallets, ${summary.boxCount} boxes');
    expect(inv).not.toContain('As of ${stamp}');
  });

  it('the export filename keeps the raw ISO stamp', () => {
    expect(inv).toContain('logistics-studio-report-inventory-${stamp}.pdf');
  });

  it('the inventory TOTAL row stays untouched', () => {
    expect(inv).toContain("totalRow: ['TOTAL', '', String(summary.totalUnits), String(summary.locationsUsed)]");
  });

  it('the bols sister subtitle stays intact', () => {
    expect(block('bols')).toContain('${formatDateForDisplay(from, settings.dateFormat)} → ${formatDateForDisplay(to, settings.dateFormat)} · ${rows.length} BOLs');
  });

  it('the movements sister subtitle stays intact', () => {
    expect(block('movements')).toContain('${formatDateForDisplay(from, settings.dateFormat)} → ${formatDateForDisplay(to, settings.dateFormat)} · ${summary.length} SKUs, ${moveTotals.entries} entries');
  });
});
