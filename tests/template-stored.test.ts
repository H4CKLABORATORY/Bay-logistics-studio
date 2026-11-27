import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import { BASE_TEMPLATES, getTemplate, resolveTemplate } from '../src/shared/templates';
import { generateBolPdf } from '../src/shared/pdf';
import { blankBol, type BolDocument } from '../src/shared/types';

// bay-template-stored-consumer: the templates table is seeded from
// BASE_TEMPLATES and its rows are editable through the templates API
// (gated by validateTemplateRecord on update and on restore) and
// shown in Settings — but no consumer ever read a stored row (probe
// against the real sources: RESOLVER_EXISTS=false,
// PDF_USES_BASE_ONLY=true, FORM_USES_BASE_ONLY=true,
// IPC_PASSES_STORED=false), so renaming a template or flipping a
// section flag changed nothing in the BOL form or the PDF. Now
// resolveTemplate merges the stored row over its base (only gate-
// shaped values win; anything absent or malformed falls back per
// part), the PDF generator resolves through it when the main process
// passes store.listTemplates(), and the form and the Settings
// numbering preview resolve through the rows they already load. A
// row exactly as the seed wrote it resolves byte for byte to base.

function seedRow(key: string): Record<string, unknown> {
  const base = BASE_TEMPLATES.find((t) => t.key === key)!;
  return {
    key: base.key,
    name: base.name,
    description: base.description,
    fields_json: JSON.stringify(base.fields),
    has_warehouse_checks: base.hasWarehouseChecks ? 1 : 0,
    has_internal_signatures: base.hasInternalSignatures ? 1 : 0,
    has_delivery_receipt: base.hasDeliveryReceipt ? 1 : 0,
  };
}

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

function warehouseBol(): BolDocument {
  const doc = blankBol('warehouse');
  doc.bolNumber = 'BOL-00001';
  doc.date = '2026-11-27';
  doc.shipFrom = 'Warehouse A';
  doc.deliveryAddress = '1 Main St';
  doc.requestBy = 'Ops';
  doc.items = [{ quantity: 2, modelDescription: 'Crane part', rrNumber: 'RR-1', weight: '150' }];
  return doc;
}

describe('resolveTemplate (bay-template-stored-consumer)', () => {
  it('no stored rows resolves exactly to the base template', () => {
    expect(resolveTemplate('warehouse')).toEqual(getTemplate('warehouse'));
    expect(resolveTemplate('delivery', [])).toEqual(getTemplate('delivery'));
    expect(resolveTemplate('delivery', null)).toEqual(getTemplate('delivery'));
  });

  it('a row exactly as the seed wrote it resolves exactly to the base', () => {
    for (const t of BASE_TEMPLATES) {
      expect(resolveTemplate(t.key, [seedRow(t.key)])).toEqual(getTemplate(t.key));
    }
  });

  it('a stored rename and description win over the base', () => {
    const row = { ...seedRow('delivery'), name: 'Entrega Especial', description: 'Custom text' };
    const tpl = resolveTemplate('delivery', [row]);
    expect(tpl.name).toBe('Entrega Especial');
    expect(tpl.description).toBe('Custom text');
    expect(tpl.hasDeliveryReceipt).toBe(true);
  });

  it('stored flags flip the sections: 0 turns off, 1 turns on', () => {
    const wh = resolveTemplate('warehouse', [{ ...seedRow('warehouse'), has_warehouse_checks: 0, has_internal_signatures: 0, has_delivery_receipt: 1 }]);
    expect(wh.hasWarehouseChecks).toBe(false);
    expect(wh.hasInternalSignatures).toBe(false);
    expect(wh.hasDeliveryReceipt).toBe(true);
    const std = resolveTemplate('standard', [{ ...seedRow('standard'), has_delivery_receipt: true }]);
    expect(std.hasDeliveryReceipt).toBe(true);
  });

  it('blank name and non-text description fall back to the base per part', () => {
    const tpl = resolveTemplate('delivery', [{ ...seedRow('delivery'), name: '   ', description: 42 }]);
    expect(tpl.name).toBe('Delivery');
    expect(tpl.description).toBe(getTemplate('delivery').description);
  });

  it('a valid stored fields_json replaces the field set', () => {
    const fields = [{ key: 'bolNumber', label: 'BOL NUMBER', required: true }, { key: 'notes', label: 'NOTES', required: false }];
    const tpl = resolveTemplate('custom', [{ ...seedRow('custom'), fields_json: JSON.stringify(fields) }]);
    expect(tpl.fields).toEqual(fields);
  });

  it('malformed or gate-failing fields_json keeps the base fields', () => {
    const base = getTemplate('custom').fields;
    expect(resolveTemplate('custom', [{ ...seedRow('custom'), fields_json: 'not json{{{' }]).fields).toEqual(base);
    expect(resolveTemplate('custom', [{ ...seedRow('custom'), fields_json: '[]' }]).fields).toEqual(base);
    const dup = JSON.stringify([{ key: 'a', label: 'A', required: true }, { key: 'a', label: 'B', required: false }]);
    expect(resolveTemplate('custom', [{ ...seedRow('custom'), fields_json: dup }]).fields).toEqual(base);
    const noReq = JSON.stringify([{ key: 'a', label: 'A' }]);
    expect(resolveTemplate('custom', [{ ...seedRow('custom'), fields_json: noReq }]).fields).toEqual(base);
  });

  it('a row for another key is ignored', () => {
    const tpl = resolveTemplate('warehouse', [{ ...seedRow('delivery'), name: 'Nope' }]);
    expect(tpl).toEqual(getTemplate('warehouse'));
  });
});

describe('generateBolPdf with stored templates (bay-template-stored-consumer)', () => {
  it('the PDF title carries the stored template name', async () => {
    const rows = [{ ...seedRow('warehouse'), name: 'Almacén Central' }];
    const bytes = await generateBolPdf(warehouseBol(), { storedTemplates: rows });
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getTitle()).toContain('Almacén Central');
  });

  it('without stored rows the PDF title carries the base name, as before', async () => {
    const bytes = await generateBolPdf(warehouseBol(), {});
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getTitle()).toContain('Warehouse');
  });

  it('flipping the stored signature flags changes the signature block', async () => {
    const rows = [{ ...seedRow('warehouse'), has_internal_signatures: 0, has_delivery_receipt: 1 }];
    const text = pdfText(await generateBolPdf(warehouseBol(), { storedTemplates: rows }));
    expect(text).toContain('RECEIVER PRINTED NAME');
    expect(text).not.toContain('FOUND BY');
    const baseText = pdfText(await generateBolPdf(warehouseBol(), {}));
    expect(baseText).toContain('FOUND BY');
    expect(baseText).not.toContain('RECEIVER PRINTED NAME');
  });
});

describe('stored-template wiring (bay-template-stored-consumer)', () => {
  it('the main process passes the stored rows to every BOL PDF route', () => {
    const ipc = readFileSync('src/main/ipc.ts', 'utf8');
    expect(ipc.split('storedTemplates: store.listTemplates(),').length - 1).toBe(3);
  });

  it('the BOL form resolves its template from the stored rows it loads', () => {
    const form = readFileSync('src/renderer/pages/BolForm.tsx', 'utf8');
    expect(form).toContain('api.templatesList().then(setStoredTemplates)');
    expect(form).toContain('const tpl = resolveTemplate(doc.template, storedTemplates);');
    expect(form).not.toContain('getTemplate(');
  });

  it('the Settings numbering preview names the stored template', () => {
    const settings = readFileSync('src/renderer/pages/Settings.tsx', 'utf8');
    expect(settings).toContain('resolveTemplate(p.template, templates).name');
  });
});
