import { describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import { generateReportPdf, resolveReportMargins } from '../src/main/reportPdf';

/** First text-positioning matrix (the report title) of page 1. */
function titlePos(bytes: Uint8Array): [number, number] {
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
  const m = parts.join('\n').match(/1 0 0 1 (-?[\d.]+) (-?[\d.]+) Tm/);
  if (!m) throw new Error('no Tm found');
  return [Number(m[1]), Number(m[2])];
}

const MM = 72 / 25.4;
const gen = (opts?: object) =>
  generateReportPdf('BOLs by day', '2026-11-01 -> 2026-11-26', ['Date', 'BOLs'], [['2026-11-02', '2']], 'Brand', opts as never);

/** Pieza bay-report-pdf-margins-consumer: the Reports PDF export now
 *  honours the print margins settings, exactly as the BOL PDF already
 *  did. Before, generateReportPdf used a fixed 40 pt margin and the
 *  reports:export-pdf IPC route never passed the margins it already
 *  loaded, so a margins choice changed the BOL PDF and the printout
 *  but never the report (probe: 25 mm on every side came out
 *  byte-for-byte identical, title at 40,736). Only sides the print
 *  gate itself accepts survive; zero or absent margins keep the
 *  previous layout exactly. */
describe('resolveReportMargins (bay-report-pdf-margins-consumer)', () => {
  it('absent or non-object block resolves to zero insets', () => {
    expect(resolveReportMargins(undefined)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(resolveReportMargins(null)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(resolveReportMargins('wide')).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });
  it('gate-valid sides convert mm to points exactly', () => {
    const r = resolveReportMargins({ top: 25, right: 0, bottom: 50, left: 12 });
    expect(r.top).toBeCloseTo(25 * MM, 6);
    expect(r.right).toBe(0);
    expect(r.bottom).toBeCloseTo(50 * MM, 6);
    expect(r.left).toBeCloseTo(12 * MM, 6);
  });
  it('a bad side falls to 0 for that side only', () => {
    const r = resolveReportMargins({ top: 999, right: -1, bottom: Number.NaN, left: 10 });
    expect(r.top).toBe(0); expect(r.right).toBe(0); expect(r.bottom).toBe(0);
    expect(r.left).toBeCloseTo(10 * MM, 6);
  });
});

describe('generateReportPdf margins', () => {
  it('no margins keeps the exact previous title position', async () => {
    expect(titlePos(await gen())).toEqual([40, 736]);
  });
  it('zero margins render at the same title position as absent margins', async () => {
    expect(titlePos(await gen({ marginsMm: { top: 0, right: 0, bottom: 0, left: 0 } }))).toEqual([40, 736]);
  });
  it('symmetric 25 mm margins inset the content: title moves right and down, page size unchanged', async () => {
    const bytes = await gen({ marginsMm: { top: 25, right: 25, bottom: 25, left: 25 } });
    const [x, y] = titlePos(bytes);
    expect(x).toBeCloseTo(40 + 25 * MM, 1);
    expect(y).toBeCloseTo(736 - 25 * MM, 1);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
  });
  it('a left-only margin shifts the title right and leaves its height alone', async () => {
    const [x, y] = titlePos(await gen({ marginsMm: { top: 0, right: 0, bottom: 0, left: 50 } }));
    expect(x).toBeCloseTo(40 + 50 * MM, 1);
    expect(y).toBe(736);
  });
  it('an out-of-gate margin side is ignored, not baked in', async () => {
    expect(titlePos(await gen({ marginsMm: { top: 999, right: 0, bottom: 0, left: 0 } }))).toEqual([40, 736]);
  });
  it('a large bottom margin paginates earlier than no margins', async () => {
    const rows = Array.from({ length: 80 }, (_, i) => [`2026-11-${String((i % 28) + 1).padStart(2, '0')}`, String(i)]);
    const plain = await PDFDocument.load(await generateReportPdf('Movements summary', 'range', ['Date', 'N'], rows, 'Brand'));
    const margined = await PDFDocument.load(await generateReportPdf('Movements summary', 'range', ['Date', 'N'], rows, 'Brand', { marginsMm: { top: 0, right: 0, bottom: 50, left: 0 } }));
    expect(margined.getPageCount()).toBeGreaterThan(plain.getPageCount());
  });
});
