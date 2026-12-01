import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { generateReportPdf } from '../src/main/reportPdf';
import { displayWeight, groupBolsByPeriod, weightToLb, weightUnitLabel, type ReportBolRow } from '../src/shared/reports';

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

/** Pieza bay-report-bols-pdf-subtitle: the BOLs PDF subtitle now
 *  summarizes the report like the Reports page stats do — it already
 *  named the BOL count, and now appends the total quantity and the
 *  total weight, from the bolTotals reduce the route already computed
 *  for its TOTAL row. groupBolsByPeriod adds bolCount += 1 per raw row,
 *  so bolTotals.bolCount equals rows.length (the page's 'BOLs in
 *  range'); its totalQty equals the raw sum of totalQty (the page's
 *  'Total quantity'); and its totalWeight equals the raw sum of
 *  weightToLb over every weight string, rendered once through
 *  displayWeight(...).toFixed(1) + weightUnitLabel (the page's
 *  'Total weight'). */
describe('BOLs PDF subtitle summary (bay-report-bols-pdf-subtitle)', () => {
  it('totalQty from the period summary equals the raw Total quantity of the page', () => {
    const t = bolTotalsOf(RAW);
    expect(t.bolCount).toBe(RAW.length);
    expect(t.totalQty).toBe(RAW.reduce((s, r) => s + r.totalQty, 0));
  });

  it('totalWeight from the period summary equals the raw weight sum of the page', () => {
    const t = bolTotalsOf(RAW);
    const rawWeight = RAW.reduce((s, r) => s + r.weights.reduce((w, x) => w + weightToLb(x), 0), 0);
    expect(t.totalWeight).toBeCloseTo(rawWeight, 10);
    expect(displayWeight(t.totalWeight, 'imperial').toFixed(1)).toBe('164.4');
    expect(weightUnitLabel('imperial')).toBe('lb');
    expect(displayWeight(t.totalWeight, 'metric').toFixed(1)).toBe('74.6');
    expect(weightUnitLabel('metric')).toBe('kg');
  });

  it('generateReportPdf draws the summary subtitle it is given', async () => {
    const t = bolTotalsOf(RAW);
    const subtitle = `2026-11-01 \u2192 2026-11-29 \u00b7 ${RAW.length} BOLs, ${t.totalQty} units, ${displayWeight(t.totalWeight, 'imperial').toFixed(1)} ${weightUnitLabel('imperial')}`;
    const texts = pdfTexts(await generateReportPdf('BOLs by day', subtitle, HEADERS, ROWS, 'Brand'));
    expect(texts).toContain('3 BOLs');
    expect(texts).toContain('22 units');
    expect(texts).toContain('164.4 lb');
  });

  it('an empty-range subtitle (all zeros) is drawn', async () => {
    const t = bolTotalsOf([]);
    const subtitle = `2026-11-01 \u2192 2026-11-29 \u00b7 0 BOLs, ${t.totalQty} units, ${displayWeight(t.totalWeight, 'imperial').toFixed(1)} ${weightUnitLabel('imperial')}`;
    const texts = pdfTexts(await generateReportPdf('BOLs by day', subtitle, HEADERS, [], 'Brand'));
    expect(texts).toContain('0 BOLs');
    expect(texts).toContain('0 units');
    expect(texts).toContain('0.0 lb');
  });
});

describe('reports:export-pdf BOLs subtitle wiring (bay-report-bols-pdf-subtitle)', () => {
  const ipc = readFileSync(join(__dirname, '..', 'src', 'main', 'ipc.ts'), 'utf8');
  const pdfRoute = ipc.slice(ipc.indexOf('reports:export-pdf'));
  const block = (kind: string) => {
    const seg = pdfRoute.split(`kind === '${kind}'`)[1] ?? '';
    const end = seg.search(/} else if \(kind ===|} else \{/);
    return end === -1 ? seg : seg.slice(0, end);
  };
  const bols = block('bols');

  it('the BOLs subtitle appends quantity and weight after the BOL count', () => {
    expect(bols).toContain('\u00b7 ${rows.length} BOLs, ${bolTotals.totalItems} items, ${bolTotals.totalQty} units, ${displayWeight(bolTotals.totalWeight, settings.units).toFixed(1)} ${weightUnitLabel(settings.units)}');
    expect(bols).toContain('${formatDateForDisplay(from, settings.dateFormat)}');
    expect(bols).toContain('${formatDateForDisplay(to, settings.dateFormat)}');
  });

  it('the counts come from bolTotals, not from recomputed row sums', () => {
    expect(bols).toContain('bolTotals.totalQty');
    expect(bols).toContain('bolTotals.totalWeight');
    expect(bols).not.toContain('rows.reduce');
  });

  it('the weight is converted exactly once, with displayWeight + toFixed(1) + weightUnitLabel', () => {
    const subtitleLine = bols.split('\n').find((l) => l.includes('BOLs,')) ?? '';
    expect(subtitleLine.match(/displayWeight\(/g)).toHaveLength(1);
    expect(subtitleLine).toContain('displayWeight(bolTotals.totalWeight, settings.units).toFixed(1)');
    expect(subtitleLine).toContain('weightUnitLabel(settings.units)');
  });

  it('the BOLs TOTAL row stays untouched', () => {
    expect(bols).toContain("totalRow: ['TOTAL', String(bolTotals.bolCount), String(bolTotals.totalItems), String(bolTotals.totalQty), displayWeight(bolTotals.totalWeight, settings.units).toFixed(1)]");
  });

  it('the movements sister subtitle stays intact', () => {
    expect(block('movements')).toContain('units moved');
  });

  it('the inventory sister subtitle stays intact', () => {
    expect(block('inventory')).toContain('pallets');
    expect(block('inventory')).toContain('boxes');
  });
});
