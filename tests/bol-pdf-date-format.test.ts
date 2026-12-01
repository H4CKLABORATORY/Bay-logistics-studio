import { describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { generateBolPdf } from '../src/shared/pdf';
import { formatDateForDisplay } from '../src/shared/dates';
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

function bol(): BolDocument {
  return {
    bolNumber: 'BOL-00042',
    template: 'warehouse',
    date: '2026-11-06',
    jobNumber: '8812',
    shipFrom: '',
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

function deliveryBol(): BolDocument {
  return {
    ...bol(),
    template: 'delivery',
    receiverName: 'Tom Receiver',
    receiverDate: '2026-11-08',
    driverSignature: 'Dan Driver',
  };
}

describe('bay-bol-pdf-dateformat-consumer: the BOL PDF honors settings.dateFormat', () => {
  it('the header DATE is drawn MM/DD/YYYY when that format is passed', async () => {
    const text = pdfText(await generateBolPdf(bol(), { dateFormat: 'MM/DD/YYYY' }));
    expect(text).toContain('11/06/2026');
    expect(text).not.toContain('2026-11-06');
  });

  it('the header DATE is drawn DD/MM/YYYY when that format is passed', async () => {
    const text = pdfText(await generateBolPdf(bol(), { dateFormat: 'DD/MM/YYYY' }));
    expect(text).toContain('06/11/2026');
    expect(text).not.toContain('2026-11-06');
  });

  it('the drawn date equals formatDateForDisplay — the same helper BolList renders with', async () => {
    const text = pdfText(await generateBolPdf(bol(), { dateFormat: 'MM/DD/YYYY' }));
    expect(text).toContain(formatDateForDisplay('2026-11-06', 'MM/DD/YYYY'));
    const textDmy = pdfText(await generateBolPdf(bol(), { dateFormat: 'DD/MM/YYYY' }));
    expect(textDmy).toContain(formatDateForDisplay('2026-11-06', 'DD/MM/YYYY'));
  });

  it('without a dateFormat option the header DATE stays raw ISO, byte for byte', async () => {
    const text = pdfText(await generateBolPdf(bol(), {}));
    expect(text).toContain('2026-11-06');
  });

  it('with the default YYYY-MM-DD format the header DATE stays raw ISO', async () => {
    const text = pdfText(await generateBolPdf(bol(), { dateFormat: 'YYYY-MM-DD' }));
    expect(text).toContain('2026-11-06');
  });

  it('a non-calendar header date passes through raw even under MM/DD/YYYY', async () => {
    const bad = { ...bol(), date: '2026-02-30' };
    const text = pdfText(await generateBolPdf(bad, { dateFormat: 'MM/DD/YYYY' }));
    expect(text).toContain('2026-02-30');
  });

  it('the receiver DATE is drawn formatted on the delivery template', async () => {
    const text = pdfText(await generateBolPdf(deliveryBol(), { dateFormat: 'MM/DD/YYYY' }));
    expect(text).toContain('11/08/2026');
    expect(text).not.toContain('2026-11-08');
  });

  it('the receiver DATE stays raw ISO without a dateFormat option', async () => {
    const text = pdfText(await generateBolPdf(deliveryBol(), {}));
    expect(text).toContain('2026-11-08');
  });

  it('requestedDelivery is free text and is NOT date-formatted', async () => {
    const text = pdfText(await generateBolPdf(bol(), { dateFormat: 'MM/DD/YYYY' }));
    expect(text).toContain('2026-11-07 morning');
  });

  it('source: pdf.ts imports the formatter and PdfOptions declares dateFormat', () => {
    const pdf = readFileSync(new URL('../src/shared/pdf.ts', import.meta.url), 'utf8');
    expect(pdf).toContain("import { formatDateForDisplay } from './dates';");
    expect(pdf).toMatch(/interface PdfOptions \{[\s\S]*?dateFormat\?: string;/);
    expect(pdf).toContain('text(displayDate, 316, 678, 10)');
    expect(pdf).toContain('if (displayReceiverDate) text(displayReceiverDate, 340, 95, 10)');
  });

  it('source: all three BOL routes in ipc.ts pass settings.dateFormat', () => {
    const ipc = readFileSync(new URL('../src/main/ipc.ts', import.meta.url), 'utf8');
    const bolSegment = ipc.split('reports:export-csv')[0];
    expect(bolSegment.match(/dateFormat: settings\.dateFormat/g)).toHaveLength(3);
    expect(bolSegment).toContain("handle('bol:export-pdf'");
    expect(bolSegment).toContain("handle('bol:pdf-preview'");
    expect(bolSegment).toContain("handle('bol:print'");
  });
});
