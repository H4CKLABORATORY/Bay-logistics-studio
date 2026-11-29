import { describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import { generateReportPdf } from '../src/main/reportPdf';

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
  // pdf-lib draws text as hex strings: <424F4C73> Tj
  for (const m of all.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) {
    texts.push(Buffer.from(m[1], 'hex').toString('latin1'));
  }
  for (const m of all.matchAll(/\((?:\\.|[^\\()])*\)\s*Tj/g)) {
    texts.push(m[0].slice(1, m[0].lastIndexOf(')')));
  }
  return texts.join('|');
}

const SECTION = {
  heading: 'By customer',
  headers: ['Customer', 'BOLs', 'Items', 'Total qty', 'Total weight (lb)'],
  rows: [['Acme', '2', '3', '8', '12.5'], ['(no customer)', '1', '1', '1', '15.4']],
};

/** Pieza bay-report-pdf-customer-section: the BOLs PDF export now
 *  carries the same By customer section the Reports page and the BOLs
 *  CSV already had (groupBolsByCustomer, with the totalWeight the
 *  previous piece added). Before, generateReportPdf drew exactly one
 *  table and the reports:export-pdf route only computed
 *  groupBolsByPeriod, so the printed/exported PDF silently dropped the
 *  per-customer breakdown. Sections are opt-in: without them the PDF
 *  renders exactly as before. */
describe('generateReportPdf sections (bay-report-pdf-customer-section)', () => {
  const genMain = () => generateReportPdf('BOLs by day', 'range - 3 BOLs',
    ['Date', 'BOLs', 'Items', 'Total qty', 'Total weight (lb)'],
    [['2026-11-02', '2', '3', '8', '12.5']], 'Brand');

  it('without sections there is no customer section', async () => {
    const texts = pdfTexts(await genMain());
    expect(texts).toContain('BOLs by day');
    expect(texts).not.toContain('By customer');
    expect(texts).not.toContain('Acme');
  });

  it('with a section, its heading, headers and rows are drawn', async () => {
    const bytes = await generateReportPdf('BOLs by day', 'range - 3 BOLs',
      ['Date', 'BOLs', 'Items', 'Total qty', 'Total weight (lb)'],
      [['2026-11-02', '2', '3', '8', '12.5']], 'Brand', { sections: [SECTION] });
    const texts = pdfTexts(bytes);
    expect(texts).toContain('By customer');
    expect(texts).toContain('Customer');
    expect(texts).toContain('Acme');
    expect(texts).toContain('(no customer)');
    expect(texts).toContain('15.4');
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
  });

  it('the footer row count includes section rows when sections exist', async () => {
    const bytes = await generateReportPdf('BOLs by day', 'range',
      ['Date', 'BOLs'], [['2026-11-02', '2']], 'Brand', { sections: [SECTION] });
    expect(pdfTexts(bytes)).toContain('Brand - 3 rows');
  });

  it('an empty section draws its heading and the no-data line', async () => {
    const bytes = await generateReportPdf('BOLs by day', 'range',
      ['Date', 'BOLs'], [['2026-11-02', '2']], 'Brand',
      { sections: [{ heading: 'By customer', headers: SECTION.headers, rows: [] }] });
    const texts = pdfTexts(bytes);
    expect(texts).toContain('By customer');
    expect(texts).toContain('No data in this period.');
  });

  it('a long section paginates and repeats its heading on the new page', async () => {
    const rows = Array.from({ length: 60 }, (_, i) => [`Cust${i}`, '1', '1', '1', '1.0']);
    const bytes = await generateReportPdf('BOLs by day', 'range',
      ['Date', 'BOLs'], [['2026-11-02', '2']], 'Brand',
      { sections: [{ heading: 'By customer', headers: SECTION.headers, rows }] });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThan(1);
    const texts = pdfTexts(bytes);
    expect(texts).toContain('Cust59');
    expect(texts.split('By customer').length - 1).toBeGreaterThanOrEqual(2);
  });

  it('multiple sections each render in order', async () => {
    const bytes = await generateReportPdf('BOLs by day', 'range',
      ['Date', 'BOLs'], [['2026-11-02', '2']], 'Brand',
      { sections: [SECTION, { heading: 'Second table', headers: ['A'], rows: [['zz-row']] }] });
    const texts = pdfTexts(bytes);
    expect(texts.indexOf('By customer')).toBeLessThan(texts.indexOf('Second table'));
    expect(texts).toContain('zz-row');
  });

  it('section text passes through the WinAnsi normaliser', async () => {
    const bytes = await generateReportPdf('BOLs by day', 'range',
      ['Date', 'BOLs'], [['2026-11-02', '2']], 'Brand',
      { sections: [{ heading: 'By customer', headers: ['Customer'], rows: [['A -> B']] }] });
    expect(pdfTexts(bytes)).toContain('A -> B');
  });
});
