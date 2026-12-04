import { describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import { generateBolPdf, resolvePdfMarginsMm } from '../src/shared/pdf';
import type { BolDocument } from '../src/shared/types';

/** First text-positioning matrix (the BILL OF LADING title) of page 1. */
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

function bol(): BolDocument {
  return {
    bolNumber: 'BOL-00043', template: 'delivery', date: '2026-11-06', jobNumber: '8812',
    shipFrom: 'Warehouse A, Bay 3', deliveryAddress: '123 Main St', requestBy: 'Jane Doe',
    truckTrailer: 'TRK-114', billTo: 'Acme Corp', requestedDelivery: '2026-11-07 morning',
    deliveryNotes: 'Call on arrival.',
    items: [{ quantity: 3, modelDescription: 'PALLET JACK', rrNumber: '9914', weight: '90 lbs' }],
    receiverName: 'John Receiver', receiverDate: '2026-11-07', driverSignature: 'Driver Dan',
  };
}

describe('resolvePdfMarginsMm (bay-pdf-margins-consumer)', () => {
  it('absent or non-object block resolves to zero margins', () => {
    expect(resolvePdfMarginsMm(undefined)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(resolvePdfMarginsMm(null)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(resolvePdfMarginsMm('wide')).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });
  it('gate-valid sides pass through exactly', () => {
    expect(resolvePdfMarginsMm({ top: 12, right: 0, bottom: 50, left: 25 })).toEqual({ top: 12, right: 0, bottom: 50, left: 25 });
  });
  it('a bad side falls to 0 for that side only', () => {
    expect(resolvePdfMarginsMm({ top: 999, right: -1, bottom: Number.NaN, left: 10 })).toEqual({ top: 0, right: 0, bottom: 0, left: 10 });
    expect(resolvePdfMarginsMm({ top: '12', right: 12, bottom: 12, left: 12 })).toEqual({ top: 0, right: 12, bottom: 12, left: 12 });
  });
});

describe('generateBolPdf margins (bay-pdf-margins-consumer)', () => {
  it('no margins keeps the exact previous title position', async () => {
    const bytes = await generateBolPdf(bol(), { paperSize: 'Letter', orientation: 'portrait' });
    expect(titlePos(bytes)).toEqual([246, 768]);
  });
  it('symmetric 25 mm margins inset the form: title drops and narrows, page size unchanged', async () => {
    const bytes = await generateBolPdf(bol(), { paperSize: 'Letter', orientation: 'portrait', marginsMm: { top: 25, right: 25, bottom: 25, left: 25 } });
    const [x, y] = titlePos(bytes);
    expect(y).toBeGreaterThan(690); expect(y).toBeLessThan(715);
    expect(x).toBeGreaterThan(250); expect(x).toBeLessThan(270);
    const loaded = await PDFDocument.load(bytes);
    const size = loaded.getPage(0).getSize();
    expect(size.width).toBeCloseTo(612, 0); expect(size.height).toBeCloseTo(792, 0);
  });
  it('a left-only margin shifts the form right and leaves its height alone', async () => {
    const bytes = await generateBolPdf(bol(), { paperSize: 'Letter', orientation: 'portrait', marginsMm: { top: 0, right: 0, bottom: 0, left: 50 } });
    const [x, y] = titlePos(bytes);
    expect(x).toBeGreaterThan(300);
    expect(y).toBe(768);
  });
  it('an out-of-gate margin side is ignored, not baked in', async () => {
    const bytes = await generateBolPdf(bol(), { paperSize: 'Letter', orientation: 'portrait', marginsMm: { top: 999, right: 0, bottom: 0, left: 0 } });
    expect(titlePos(bytes)).toEqual([246, 768]);
  });
  it('zero margins render identically to absent margins', async () => {
    const plain = await generateBolPdf(bol(), { paperSize: 'Letter', orientation: 'portrait' });
    const zeroed = await generateBolPdf(bol(), { paperSize: 'Letter', orientation: 'portrait', marginsMm: { top: 0, right: 0, bottom: 0, left: 0 } });
    expect(titlePos(zeroed)).toEqual(titlePos(plain));
  });
});
