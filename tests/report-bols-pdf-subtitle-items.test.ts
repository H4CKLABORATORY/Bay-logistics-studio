import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { generateReportPdf } from '../src/main/reportPdf';
import { displayWeight, groupBolsByCustomer, groupBolsByPeriod, weightUnitLabel, type ReportBolRow } from '../src/shared/reports';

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
  ['2026-11-01', '2', '3', '15', '154.4'],
  ['2026-11-02', '1', '3', '7', '10.0'],
];

const RAW: ReportBolRow[] = [
  { id: 1, date: '2026-11-01', customerName: 'Acme', itemCount: 2, totalQty: 10, weights: ['100', '50'] },
  { id: 2, date: '2026-11-01', customerName: 'Acme', itemCount: 1, totalQty: 5, weights: ['2 kg'] },
  { id: 3, date: '2026-11-02', customerName: 'Beta', itemCount: 3, totalQty: 7, weights: ['10 lb', ''] },
];

/** Compose the BOL totals exactly as the ipc route does. */
function bolTotalsOf(raw: ReportBolRow[]) {
  return groupBolsByPeriod(raw, 'day').reduce((t, r) => ({
    bolCount: t.bolCount + r.bolCount, totalItems: t.totalItems + r.totalItems,
    totalQty: t.totalQty + r.totalQty, totalWeight: t.totalWeight + r.totalWeight,
  }), { bolCount: 0, totalItems: 0, totalQty: 0, totalWeight: 0 });
}

/** Compose the BOLs subtitle exactly as the ipc route does now. */
function subtitleOf(raw: ReportBolRow[]) {
  const t = bolTotalsOf(raw);
  return `2026-11-01 \u2192 2026-11-29 \u00b7 ${raw.length} BOLs, ${t.totalItems} items, ${t.totalQty} units, ${displayWeight(t.totalWeight, 'imperial').toFixed(1)} ${weightUnitLabel('imperial')}`;
}

/** Pieza bay-report-bols-pdf-subtitle-items: both tables of the BOLs
 *  PDF (by period and By customer) and their TOTAL rows already carry
 *  an Items column fed by bolTotals.totalItems, which the route's
 *  reduce already computed — but the subtitle omitted it, while its
 *  sisters name every headline figure. The subtitle now inserts the
 *  items between the BOL count and the total quantity, in the column
 *  order of the table itself (BOLs, Items, Total qty, Total weight). */
describe('BOLs PDF subtitle items (bay-report-bols-pdf-subtitle-items)', () => {
  it('the subtitle names BOLs, items and units in that order', async () => {
    const subtitle = subtitleOf(RAW);
    const iBols = subtitle.indexOf('3 BOLs');
    const iItems = subtitle.indexOf('6 items');
    const iUnits = subtitle.indexOf('22 units');
    expect(iBols).toBeGreaterThanOrEqual(0);
    expect(iItems).toBeGreaterThan(iBols);
    expect(iUnits).toBeGreaterThan(iItems);
    expect(subtitle).toContain('3 BOLs, 6 items, 22 units');
    const texts = pdfTexts(await generateReportPdf('BOLs by day', subtitle, HEADERS, ROWS, 'Brand'));
    expect(texts).toContain('3 BOLs');
    expect(texts).toContain('6 items');
    expect(texts).toContain('22 units');
  });

  it('totalItems equals the raw itemCount sum and the by-customer sum', () => {
    const t = bolTotalsOf(RAW);
    expect(t.totalItems).toBe(6);
    expect(t.totalItems).toBe(RAW.reduce((s, r) => s + r.itemCount, 0));
    const byCustomer = groupBolsByCustomer(RAW);
    expect(byCustomer.reduce((s, r) => s + r.totalItems, 0)).toBe(t.totalItems);
  });

  it('an empty range names 0 items', async () => {
    const t = bolTotalsOf([]);
    expect(t.totalItems).toBe(0);
    const subtitle = subtitleOf([]);
    expect(subtitle).toContain('0 BOLs, 0 items, 0 units');
    const texts = pdfTexts(await generateReportPdf('BOLs by day', subtitle, HEADERS, [], 'Brand'));
    expect(texts).toContain('0 items');
  });
});

describe('reports:export-pdf BOLs subtitle items wiring (bay-report-bols-pdf-subtitle-items)', () => {
  const ipc = readFileSync(join(__dirname, '..', 'src', 'main', 'ipc.ts'), 'utf8');
  const pdfRoute = ipc.slice(ipc.indexOf('reports:export-pdf'));
  const block = (kind: string) => {
    const seg = pdfRoute.split(`kind === '${kind}'`)[1] ?? '';
    const end = seg.search(/} else if \(kind ===|} else \{/);
    return end === -1 ? seg : seg.slice(0, end);
  };
  const bols = block('bols');

  it('the new subtitle segment is present exactly once in the bols branch', () => {
    const seg = '${rows.length} BOLs, ${bolTotals.totalItems} items, ${bolTotals.totalQty} units,';
    expect(bols.split(seg).length - 1).toBe(1);
    expect(bols).not.toContain('${rows.length} BOLs, ${bolTotals.totalQty} units,');
  });

  it('the items come from bolTotals, not from a recomputed row sum', () => {
    const subtitleLine = bols.split('\n').find((l) => l.includes('BOLs,')) ?? '';
    expect(subtitleLine).toContain('${bolTotals.totalItems} items');
    expect(bols).not.toContain('rows.reduce');
  });

  it('the BOLs TOTAL row stays untouched', () => {
    expect(bols).toContain("totalRow: ['TOTAL', String(bolTotals.bolCount), String(bolTotals.totalItems), String(bolTotals.totalQty), displayWeight(bolTotals.totalWeight, settings.units).toFixed(1)]");
  });

  it('the movements sister subtitle stays intact', () => {
    expect(block('movements')).toContain('${moveTotals.entries} entries, ${moveTotals.exits} exits, ${moveTotals.moves} moves,');
    expect(block('movements')).toContain('units moved');
  });

  it('the inventory sister subtitle stays intact', () => {
    expect(block('inventory')).toContain('${summary.totalUnits} units, ${summary.distinctSkus} SKUs, ${summary.locationsUsed} locations, ${summary.palletCount} pallets, ${summary.boxCount} boxes');
  });

  it('the bols CSV export stays intact, Items column and TOTAL rows included', () => {
    const csvRoute = ipc.slice(ipc.indexOf('reports:export-csv'), ipc.indexOf('reports:export-pdf'));
    const csvBols = csvRoute.split("kind === 'bols'")[1].split("kind === 'movements'")[0];
    expect(csvBols).toContain("rowsToCsv([resolveReportGranularity(granularity) === 'week' ? 'Week starting' : 'Date', 'BOLs', 'Items', 'Total qty'");
    expect(csvBols).toContain("['TOTAL', bolTotals.bolCount, bolTotals.totalItems, bolTotals.totalQty,");
    expect(csvBols).not.toContain('items,');
  });
});
