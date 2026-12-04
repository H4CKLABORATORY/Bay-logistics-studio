// The 7 configurable base templates. Warehouse and Delivery are the two
// fully-specified BOL templates; the other five are configurable shells whose
// fields are stored in the DB (templates table) and editable in Settings.
import type { BolTemplateKey } from './types';

export interface TemplateField {
  key: string;
  label: string;
  required: boolean;
}

export interface BaseTemplate {
  key: BolTemplateKey;
  name: string;
  description: string;
  fields: TemplateField[];
  hasWarehouseChecks: boolean;
  hasInternalSignatures: boolean;
  hasDeliveryReceipt: boolean;
}

const COMMON_FIELDS: TemplateField[] = [
  { key: 'bolNumber', label: 'BOL NUMBER', required: true },
  { key: 'date', label: 'DATE', required: true },
  { key: 'jobNumber', label: 'JOB #', required: false },
  { key: 'shipFrom', label: 'SHIP FROM', required: true },
  { key: 'deliveryAddress', label: 'DELIVERY ADDRESS', required: true },
  { key: 'requestBy', label: 'REQUEST BY', required: true },
  { key: 'truckTrailer', label: 'TRUCK/TRAILER', required: false },
  { key: 'billTo', label: 'THIRD PARTY FREIGHT CHARGES BILL TO', required: false },
  { key: 'requestedDelivery', label: 'REQUESTED DELIVERY', required: false },
  { key: 'deliveryNotes', label: 'DELIVERY NOTES', required: false },
];

export const BASE_TEMPLATES: BaseTemplate[] = [
  {
    key: 'warehouse',
    name: 'Warehouse',
    description:
      'Default. Items carry FOUND / PICKED / LOADED checkboxes and internal signatures FOUND BY / CHECKED BY / LOADED BY. No customer receipt signatures.',
    fields: COMMON_FIELDS,
    hasWarehouseChecks: true,
    hasInternalSignatures: true,
    hasDeliveryReceipt: false,
  },
  {
    key: 'delivery',
    name: 'Delivery',
    description:
      'Customer receipt: Receiver Printed Name, Date, Driver Signature. No FOUND/PICKED/LOADED checks, no internal signatures.',
    fields: COMMON_FIELDS,
    hasWarehouseChecks: false,
    hasInternalSignatures: false,
    hasDeliveryReceipt: true,
  },
  {
    key: 'standard',
    name: 'Standard',
    description: 'Plain BOL with the common fields and a simple items table.',
    fields: COMMON_FIELDS,
    hasWarehouseChecks: false,
    hasInternalSignatures: false,
    hasDeliveryReceipt: false,
  },
  {
    key: 'return',
    name: 'Return',
    description: 'Return-to-vendor BOL. Same fields; SHIP FROM and DELIVERY ADDRESS are swapped by convention.',
    fields: COMMON_FIELDS,
    hasWarehouseChecks: true,
    hasInternalSignatures: false,
    hasDeliveryReceipt: false,
  },
  {
    key: 'transfer',
    name: 'Transfer',
    description: 'Inter-warehouse transfer. Uses JOB # to link the transfer order.',
    fields: COMMON_FIELDS,
    hasWarehouseChecks: true,
    hasInternalSignatures: true,
    hasDeliveryReceipt: false,
  },
  {
    key: 'pickup',
    name: 'Pickup',
    description: 'Customer pickup BOL with receiver name/date on handover.',
    fields: COMMON_FIELDS,
    hasWarehouseChecks: false,
    hasInternalSignatures: false,
    hasDeliveryReceipt: true,
  },
  {
    key: 'custom',
    name: 'Custom',
    description: 'Blank configurable template. Edit its fields in Settings → Templates.',
    fields: COMMON_FIELDS,
    hasWarehouseChecks: false,
    hasInternalSignatures: false,
    hasDeliveryReceipt: false,
  },
];

export function getTemplate(key: BolTemplateKey): BaseTemplate {
  return BASE_TEMPLATES.find((t) => t.key === key) ?? BASE_TEMPLATES[0];
}

/** Stored-template consumer (pieza bay-template-stored-consumer): the
 *  templates table is seeded from BASE_TEMPLATES and its rows are
 *  editable through the templates API (gated by validateTemplateRecord
 *  on update and on restore) and shown in Settings, but until now no
 *  consumer ever read a stored row — the BOL form and the PDF
 *  generator always used the static base, so renaming a template or
 *  flipping one of its section flags changed nothing anywhere.
 *  resolveTemplate merges the stored row for the key over its base:
 *  a non-blank text name, a text description, a fields_json that
 *  parses to the same shape the gate accepts (non-empty list, unique
 *  non-blank keys, non-blank labels, boolean required) and 0/1 (or
 *  boolean) flags win; anything absent or malformed falls back to
 *  the base value for that part, so a row exactly as the seed wrote
 *  it — or no row at all — resolves byte for byte to the base
 *  template. Pure, so the form, the PDF generator and tests share it. */
export function resolveTemplate(
  key: BolTemplateKey,
  storedRows?: readonly Record<string, unknown>[] | null,
): BaseTemplate {
  const base = getTemplate(key);
  const row = storedRows?.find((r) => !!r && typeof r === 'object' && r.key === key);
  if (!row) return base;
  const name = typeof row.name === 'string' && row.name.trim() !== '' ? row.name : base.name;
  const description = typeof row.description === 'string' ? row.description : base.description;
  let fields = base.fields;
  if (typeof row.fields_json === 'string') {
    try {
      const parsed: unknown = JSON.parse(row.fields_json);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const seen = new Set<string>();
        const clean: TemplateField[] = [];
        let ok = true;
        for (const f of parsed) {
          if (!f || typeof f !== 'object' || Array.isArray(f)) { ok = false; break; }
          const field = f as Record<string, unknown>;
          if (typeof field.key !== 'string' || field.key.trim() === '' || seen.has(field.key)
            || typeof field.label !== 'string' || field.label.trim() === ''
            || typeof field.required !== 'boolean') { ok = false; break; }
          seen.add(field.key);
          clean.push({ key: field.key, label: field.label, required: field.required });
        }
        if (ok) fields = clean;
      }
    } catch { /* malformed JSON keeps the base fields */ }
  }
  const flag = (v: unknown, baseValue: boolean): boolean =>
    v === 1 || v === true ? true : v === 0 || v === false ? false : baseValue;
  return {
    key: base.key,
    name,
    description,
    fields,
    hasWarehouseChecks: flag(row.has_warehouse_checks, base.hasWarehouseChecks),
    hasInternalSignatures: flag(row.has_internal_signatures, base.hasInternalSignatures),
    hasDeliveryReceipt: flag(row.has_delivery_receipt, base.hasDeliveryReceipt),
  };
}
