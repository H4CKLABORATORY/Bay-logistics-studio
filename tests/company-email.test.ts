import { describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import { generateBolPdf } from '../src/shared/pdf';
import type { BolDocument } from '../src/shared/types';

/** Extract the drawn text of a generated PDF (same helper as pdf.test.ts). */
function pdfText(bytes: Uint8Array): string {
  const buf = Buffer.from(bytes);
  const parts: string[] = [];
  let idx = 0;
  const streamMarker = Buffer.from('stream');
  const endMarker = Buffer.from('endstream');
  for (;;) {
    const s = buf.indexOf(streamMarker, idx);
    if (s === -1) break;
    let start = s + streamMarker.length;
    if (buf[start] === 0x0d && buf[start + 1] === 0x0a) start += 2;
    else if (buf[start] === 0x0a || buf[start] === 0x0d) start += 1;
    const e = buf.indexOf(endMarker, start);
    if (e === -1) break;
    try {
      parts.push(inflateSync(buf.subarray(start, e)).toString('latin1'));
    } catch {
      parts.push(buf.subarray(start, e).toString('latin1'));
    }
    idx = e + endMarker.length;
  }
  return parts.join('\n').replace(/<([0-9A-Fa-f\s]+)>/g, (_m, hex: string) => {
    try {
      return Buffer.from(hex.replace(/\s+/g, ''), 'hex').toString('latin1');
    } catch {
      return _m;
    }
  });
}

function bol(shipFrom = ''): BolDocument {
  return {
    bolNumber: 'BOL-00042',
    template: 'warehouse',
    date: '2026-11-06',
    jobNumber: '8812',
    shipFrom,
    deliveryAddress: '123 Main St, Baltimore, MD',
    requestBy: 'Jane Doe',
    truckTrailer: 'TRK-114 / TRL-88',
    billTo: 'Acme Corp',
    requestedDelivery: '2026-11-07 morning',
    deliveryNotes: 'Call on arrival.',
    items: [
      { quantity: 2, modelDescription: 'CRANE HOOK 5T', rrNumber: '9912', weight: '150 lbs', found: true, picked: true, loaded: false },
    ],
    foundBy: 'Mike',
    checkedBy: 'Sara',
    loadedBy: '',
  };
}

const COMPANY = {
  companyName: 'Acme Logistics LLC',
  companyAddress: '9 Industrial Pkwy, Cleveland, OH 44101',
  companyPhone: '(216) 555-0100',
  companyWebsite: 'acme.example',
};

describe('bay-company-email-consumer: the company email reaches the BOL PDF', () => {
  it('the email is drawn in the SHIP FROM company block when set', async () => {
    const text = pdfText(await generateBolPdf(bol(), { ...COMPANY, companyEmail: 'ops@acme.example' }));
    expect(text).toContain('ops@acme.example');
  });

  it('the email renders alongside the other company contact lines', async () => {
    const text = pdfText(await generateBolPdf(bol(), { ...COMPANY, companyEmail: 'ops@acme.example' }));
    expect(text).toContain('(216) 555-0100');
    expect(text).toContain('ops@acme.example');
    expect(text).toContain('acme.example');
    // 'acme.example' appears twice: once inside the email, once as the
    // website line of its own.
    expect(text.split('acme.example').length - 1).toBe(2);
  });

  it('an absent email renders exactly as before (same drawn text)', async () => {
    const without = pdfText(await generateBolPdf(bol(), { ...COMPANY }));
    const withEmpty = pdfText(await generateBolPdf(bol(), { ...COMPANY, companyEmail: '' }));
    expect(withEmpty).toBe(without);
    expect(without).not.toContain('@acme.example');
  });

  it('a whitespace-only email adds no line (same drawn text as absent)', async () => {
    const without = pdfText(await generateBolPdf(bol(), { ...COMPANY }));
    const withBlank = pdfText(await generateBolPdf(bol(), { ...COMPANY, companyEmail: '   ' }));
    expect(withBlank).toBe(without);
  });

  it('an explicit SHIP FROM on the BOL still wins: the company email is not drawn', async () => {
    const text = pdfText(await generateBolPdf(bol('Warehouse A, Bay 3'), { ...COMPANY, companyEmail: 'ops@acme.example' }));
    expect(text).toContain('Warehouse A, Bay 3');
    expect(text).not.toContain('ops@acme.example');
  });
});
