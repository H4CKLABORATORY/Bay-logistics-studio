import { describe, expect, it } from 'vitest';
import { validateAppSettings, validateBackupsSettings, validateBol, validateBolHistoryRecord, validateBolItemRecord, validateCatalogRecord, validateCompanySettings, validateDisplaySettings, validateInvHistoryRecord, validateSetupComplete, validateStockRecord, validateTemplateRecord } from '../src/shared/validation';
import { validateInvItem } from '../src/shared/inventory';
import { blankBol, DEFAULT_SETTINGS } from '../src/shared/types';
import type { AppSettings } from '../src/shared/types';
import { Store } from '../src/main/db';

function validBol() {
  return {
    ...blankBol('warehouse'),
    bolNumber: 'BOL-00001',
    shipFrom: 'Warehouse A',
    deliveryAddress: '123 Main St',
    requestBy: 'Jane Doe',
    items: [{ quantity: 2, modelDescription: 'CRANE HOOK 5T', rrNumber: 'RR-9912', weight: '150 lbs' }],
  };
}

describe('validateBol', () => {
  it('accepts a complete valid BOL', () => {
    expect(validateBol(validBol())).toEqual([]);
  });
  it('requires BOL number, date, ship-from, delivery address, request-by', () => {
    const errors = validateBol({ ...validBol(), bolNumber: '', shipFrom: '', deliveryAddress: '', requestBy: '', date: '' });
    expect(errors.length).toBeGreaterThanOrEqual(4);
  });
  it('rejects a bad date', () => {
    expect(validateBol({ ...validBol(), date: 'not-a-date' }).length).toBeGreaterThan(0);
  });
  it('rejects impossible calendar dates that JS Date would roll over', () => {
    expect(validateBol({ ...validBol(), date: '2026-02-30' }).length).toBeGreaterThan(0);
    expect(validateBol({ ...validBol(), date: '2026-04-31' }).length).toBeGreaterThan(0);
    expect(validateBol({ ...validBol(), date: '2023-02-29' }).length).toBeGreaterThan(0);
  });
  it('accepts a real leap day', () => {
    expect(validateBol({ ...validBol(), date: '2024-02-29' })).toEqual([]);
  });
  it('requires at least one item with quantity > 0 and a description', () => {
    expect(validateBol({ ...validBol(), items: [] }).length).toBeGreaterThan(0);
    expect(validateBol({ ...validBol(), items: [{ quantity: 0, modelDescription: '', rrNumber: '', weight: '' }] }).length).toBeGreaterThan(0);
  });
  it('rejects fractional quantities — BOL items are whole units', () => {
    const item = (quantity: number) => ({ quantity, modelDescription: 'X', rrNumber: '', weight: '' });
    expect(validateBol({ ...validBol(), items: [item(2.5)] }).some((e) => /Line 1: QUANTITY/.test(e))).toBe(true);
    expect(validateBol({ ...validBol(), items: [item(0.5)] }).some((e) => /QUANTITY/.test(e))).toBe(true);
    expect(validateBol({ ...validBol(), items: [item(1), item(3.25)] }).some((e) => /Line 2: QUANTITY/.test(e))).toBe(true);
  });
  it('accepts whole-number quantities and still rejects zero and negatives', () => {
    const item = (quantity: number) => ({ quantity, modelDescription: 'X', rrNumber: '', weight: '' });
    expect(validateBol({ ...validBol(), items: [item(1), item(250)] })).toEqual([]);
    expect(validateBol({ ...validBol(), items: [item(0)] }).length).toBeGreaterThan(0);
    expect(validateBol({ ...validBol(), items: [item(-2)] }).length).toBeGreaterThan(0);
  });
  it('rejects a malformed weight', () => {
    expect(validateBol({ ...validBol(), items: [{ quantity: 1, modelDescription: 'X', rrNumber: '', weight: 'heavy' }] }).length).toBeGreaterThan(0);
    expect(validateBol({ ...validBol(), items: [{ quantity: 1, modelDescription: 'X', rrNumber: '', weight: '150 lbs' }] })).toEqual([]);
  });
  it('accepts US thousands-comma weights, the form the reports total', () => {
    // parseWeight('1,200 lb') = 1200 in reports, but entry validation used
    // to reject the string outright, so it could only arrive via legacy /
    // imported rows, never typed.
    expect(validateBol({ ...validBol(), items: [{ quantity: 1, modelDescription: 'X', rrNumber: '', weight: '1,200 lb' }] })).toEqual([]);
    expect(validateBol({ ...validBol(), items: [{ quantity: 1, modelDescription: 'X', rrNumber: '', weight: '2,500 kg' }] })).toEqual([]);
    expect(validateBol({ ...validBol(), items: [{ quantity: 1, modelDescription: 'X', rrNumber: '', weight: '1,200,300' }] })).toEqual([]);
    expect(validateBol({ ...validBol(), items: [{ quantity: 1, modelDescription: 'X', rrNumber: '', weight: '1,200.5 lbs' }] })).toEqual([]);
  });
  it('still rejects comma weights that are not thousands form', () => {
    expect(validateBol({ ...validBol(), items: [{ quantity: 1, modelDescription: 'X', rrNumber: '', weight: '12,5 lb' }] }).length).toBeGreaterThan(0);
    expect(validateBol({ ...validBol(), items: [{ quantity: 1, modelDescription: 'X', rrNumber: '', weight: '1,20 lb' }] }).length).toBeGreaterThan(0);
  });
  it('rejects impossible or malformed receiver dates, not just missing ones', () => {
    const base = { ...validBol(), template: 'delivery' as const, receiverName: 'John' };
    expect(validateBol({ ...base, receiverDate: '2026-02-30' }).some((e) => /RECEIVER DATE/.test(e))).toBe(true);
    expect(validateBol({ ...base, receiverDate: '2023-02-29' }).some((e) => /RECEIVER DATE/.test(e))).toBe(true);
    expect(validateBol({ ...base, receiverDate: 'not-a-date' }).some((e) => /RECEIVER DATE/.test(e))).toBe(true);
    expect(validateBol({ ...validBol(), template: 'delivery' as const, receiverDate: '2026-04-31' }).some((e) => /RECEIVER DATE/.test(e))).toBe(true);
  });
  it('accepts a real receiver date including a leap day', () => {
    const doc = { ...validBol(), template: 'delivery' as const, receiverName: 'John', receiverDate: '2024-02-29' };
    expect(validateBol(doc)).toEqual([]);
  });
  it('rejects non-positive-integer customer/project ids, accepts absent or valid ones', () => {
    expect(validateBol({ ...validBol(), customerId: -3 }).some((e) => /Customer id/.test(e))).toBe(true);
    expect(validateBol({ ...validBol(), customerId: 2.5 }).some((e) => /Customer id/.test(e))).toBe(true);
    expect(validateBol({ ...validBol(), customerId: NaN }).some((e) => /Customer id/.test(e))).toBe(true);
    expect(validateBol({ ...validBol(), projectId: -1 }).some((e) => /Project id/.test(e))).toBe(true);
    expect(validateBol({ ...validBol(), projectId: 0 }).some((e) => /Project id/.test(e))).toBe(true);
    expect(validateBol({ ...validBol(), customerId: null, projectId: null })).toEqual([]);
    expect(validateBol({ ...validBol(), customerId: 7, projectId: 12 })).toEqual([]);
  });
  it('rejects unknown or missing template keys, accepts every canonical one', () => {
    expect(validateBol({ ...validBol(), template: 'bogus' as never }).some((e) => /TEMPLATE/.test(e))).toBe(true);
    expect(validateBol({ ...validBol(), template: '' as never }).some((e) => /TEMPLATE/.test(e))).toBe(true);
    expect(validateBol({ ...validBol(), template: undefined }).some((e) => /TEMPLATE/.test(e))).toBe(true);
    for (const k of ['warehouse', 'delivery', 'standard', 'return', 'transfer', 'pickup', 'custom'] as const) {
      expect(validateBol({ ...validBol(), template: k })).toEqual([]);
    }
  });
  it('requires receiver date when a receiver name is given on a delivery BOL', () => {
    const doc = { ...validBol(), template: 'delivery' as const, receiverName: 'John', receiverDate: '' };
    expect(validateBol(doc).length).toBeGreaterThan(0);
  });
});

describe('validateInvItem weight', () => {
  it('accepts thousands-comma weights and rejects non-thousands commas', () => {
    expect(validateInvItem({ sku: 'SKU-1', name: 'Hook', weight: '1,200 lb' })).toEqual([]);
    expect(validateInvItem({ sku: 'SKU-1', name: 'Hook', weight: '12,5 lb' }).length).toBeGreaterThan(0);
    expect(validateInvItem({ sku: 'SKU-1', name: 'Hook', weight: 'heavy' }).length).toBeGreaterThan(0);
  });
});

describe('validateCatalogRecord', () => {
  it('requires a name and a valid email when present', () => {
    expect(validateCatalogRecord('customers', { name: '' }).length).toBeGreaterThan(0);
    expect(validateCatalogRecord('customers', { name: 'Acme', email: 'not-an-email' }).length).toBeGreaterThan(0);
    expect(validateCatalogRecord('customers', { name: 'Acme', email: 'a@b.com' })).toEqual([]);
  });
  it('validates a project customer_id: unassigned or positive integer only', () => {
    // Unassigned: absent, null, and the '' the Catalogs form sends for a new project.
    expect(validateCatalogRecord('projects', { name: 'P' })).toEqual([]);
    expect(validateCatalogRecord('projects', { name: 'P', customer_id: null })).toEqual([]);
    expect(validateCatalogRecord('projects', { name: 'P', customer_id: '' })).toEqual([]);
    // Assigned: a positive integer, as a number or as the form's numeric string.
    expect(validateCatalogRecord('projects', { name: 'P', customer_id: 7 })).toEqual([]);
    expect(validateCatalogRecord('projects', { name: 'P', customer_id: '7' })).toEqual([]);
    // Anything else names customer_id instead of a raw FOREIGN KEY failure downstream.
    for (const bad of [-3, 0, 2.5, NaN, 'abc', '2.5', '-3']) {
      expect(validateCatalogRecord('projects', { name: 'P', customer_id: bad }).some((e) => /customer_id/.test(e))).toBe(true);
    }
    // The rule is projects-only: other catalogs carry no customer_id column.
    expect(validateCatalogRecord('customers', { name: 'Acme', customer_id: -3 })).toEqual([]);
  });
  it('validates catalog weights: items default_weight and materials weight', () => {
    // No weight recorded: absent and '' are valid (the columns default to '').
    expect(validateCatalogRecord('items', { model: 'M1' })).toEqual([]);
    expect(validateCatalogRecord('items', { model: 'M1', default_weight: '' })).toEqual([]);
    expect(validateCatalogRecord('materials', { name: 'Mat', weight: '' })).toEqual([]);
    // Valid weights, including the thousands-comma form the house rule accepts.
    expect(validateCatalogRecord('items', { model: 'M1', default_weight: '12.5 lb' })).toEqual([]);
    expect(validateCatalogRecord('items', { model: 'M1', default_weight: '1,200 lb' })).toEqual([]);
    expect(validateCatalogRecord('materials', { name: 'Mat', weight: '3 kg' })).toEqual([]);
    // Garbage names the field instead of being stored verbatim.
    for (const bad of ['heavy!!', 'abc', '-5 lb', '12,5 lb']) {
      expect(validateCatalogRecord('items', { model: 'M1', default_weight: bad }).some((e) => /default_weight/.test(e))).toBe(true);
      expect(validateCatalogRecord('materials', { name: 'Mat', weight: bad }).some((e) => /weight/.test(e))).toBe(true);
    }
    // The rule is scoped to the two kinds that carry that column.
    expect(validateCatalogRecord('customers', { name: 'Acme', weight: 'abc' })).toEqual([]);
    expect(validateCatalogRecord('items', { model: 'M1', weight: 'abc' })).toEqual([]);
  });
  it('validates the materials SKU: absent/empty or the house SKU rule', () => {
    // No SKU recorded: absent and '' are valid (the column defaults to '').
    expect(validateCatalogRecord('materials', { name: 'Mat' })).toEqual([]);
    expect(validateCatalogRecord('materials', { name: 'Mat', sku: '' })).toEqual([]);
    // Valid SKUs, the same forms validateSku accepts for inventory items.
    expect(validateCatalogRecord('materials', { name: 'Mat', sku: 'HOOK-5T' })).toEqual([]);
    expect(validateCatalogRecord('materials', { name: 'Mat', sku: 'A.B_C-1' })).toEqual([]);
    // Garbage names the SKU instead of being stored verbatim.
    for (const bad of ['bad sku!', 'SKU/1', 'A'.repeat(33), '-ABC']) {
      expect(validateCatalogRecord('materials', { name: 'Mat', sku: bad }).some((e) => /SKU/.test(e))).toBe(true);
    }
    // The rule is materials-only: other catalogs carry no sku column.
    expect(validateCatalogRecord('customers', { name: 'Acme', sku: 'bad sku!' })).toEqual([]);
  });
  it('validates the addresses ZIP: absent/empty or 5 digits, optional -4', () => {
    // No ZIP recorded: absent and '' are valid (the column defaults to '').
    expect(validateCatalogRecord('addresses', { label: 'Yard' })).toEqual([]);
    expect(validateCatalogRecord('addresses', { label: 'Yard', zip: '' })).toEqual([]);
    // Valid US ZIP forms.
    expect(validateCatalogRecord('addresses', { label: 'Yard', zip: '21201' })).toEqual([]);
    expect(validateCatalogRecord('addresses', { label: 'Yard', zip: '21201-1234' })).toEqual([]);
    // Garbage names the ZIP instead of being stored verbatim.
    for (const bad of ['ABCDE', '2120', '212011', '21201-', '21201-123', '21 201']) {
      expect(validateCatalogRecord('addresses', { label: 'Yard', zip: bad }).some((e) => /ZIP/.test(e))).toBe(true);
    }
    // The rule is addresses-only: other catalogs carry no zip column.
    expect(validateCatalogRecord('customers', { name: 'Acme', zip: 'ABCDE' })).toEqual([]);
  });
  it('validates the addresses state: absent/empty or a 2-letter code', () => {
    // No state recorded: absent and '' are valid (the column defaults to '').
    expect(validateCatalogRecord('addresses', { label: 'Yard' })).toEqual([]);
    expect(validateCatalogRecord('addresses', { label: 'Yard', state: '' })).toEqual([]);
    // Valid US state codes, any case, surrounding spaces trimmed.
    expect(validateCatalogRecord('addresses', { label: 'Yard', state: 'MD' })).toEqual([]);
    expect(validateCatalogRecord('addresses', { label: 'Yard', state: 'md' })).toEqual([]);
    expect(validateCatalogRecord('addresses', { label: 'Yard', state: ' VA ' })).toEqual([]);
    // Garbage names the STATE instead of being stored verbatim.
    for (const bad of ['Marylandd', 'M', '123', 'M D', 'MD1', 'M1']) {
      expect(validateCatalogRecord('addresses', { label: 'Yard', state: bad }).some((e) => /STATE/.test(e))).toBe(true);
    }
    // The rule is addresses-only: other catalogs carry no state column.
    expect(validateCatalogRecord('customers', { name: 'Acme', state: '123' })).toEqual([]);
  });
  it('validates the catalog phone: absent/empty or a 10-digit US number', () => {
    const PHONE_KINDS = ['companies', 'customers', 'requesters', 'carriers'];
    for (const kind of PHONE_KINDS) {
      // No phone recorded: absent and '' are valid (the column defaults to '').
      expect(validateCatalogRecord(kind, { name: 'Acme' })).toEqual([]);
      expect(validateCatalogRecord(kind, { name: 'Acme', phone: '' })).toEqual([]);
      // Valid US forms, including the house's own '(202) 529-6100'.
      for (const good of ['(202) 529-6100', '202-529-6100', '202.529.6100', '2025296100', '+1 202-529-6100', '202-529-6100 x123']) {
        expect(validateCatalogRecord(kind, { name: 'Acme', phone: good })).toEqual([]);
      }
      // Garbage names the PHONE instead of being stored verbatim.
      for (const bad of ['abc!!', 'call me', '123', '555-1234', '202-529-610', '202-529-61000', '202/529/6100 x']) {
        expect(validateCatalogRecord(kind, { name: 'Acme', phone: bad }).some((e) => /PHONE/.test(e))).toBe(true);
      }
    }
    // The rule is scoped to the four kinds that carry a phone column.
    expect(validateCatalogRecord('addresses', { label: 'Yard', phone: 'abc!!' })).toEqual([]);
    expect(validateCatalogRecord('projects', { name: 'P', phone: 'abc!!' })).toEqual([]);
  });
  it('validates the catalog email: scoped to the kinds with an email column', () => {
    const EMAIL_KINDS = ['companies', 'customers', 'requesters', 'carriers'];
    for (const kind of EMAIL_KINDS) {
      // No email recorded: absent, '' and whitespace-only are valid (the column defaults to '').
      expect(validateCatalogRecord(kind, { name: 'Acme' })).toEqual([]);
      expect(validateCatalogRecord(kind, { name: 'Acme', email: '' })).toEqual([]);
      expect(validateCatalogRecord(kind, { name: 'Acme', email: '   ' })).toEqual([]);
      // Valid addresses pass.
      for (const good of ['a@b.com', 'ops@bay-logistics.example.com']) {
        expect(validateCatalogRecord(kind, { name: 'Acme', email: good })).toEqual([]);
      }
      // Garbage names the EMAIL instead of being stored verbatim.
      for (const bad of ['not-an-email', 'a@b', 'a b@c.com', '@x.com', 'a@.com']) {
        expect(validateCatalogRecord(kind, { name: 'Acme', email: bad }).some((e) => /EMAIL/.test(e))).toBe(true);
      }
    }
    // The rule is scoped to the four kinds that carry an email column: a stray
    // email on a kind without that column is ignored, as the Store ignores it.
    expect(validateCatalogRecord('addresses', { label: 'Yard', email: 'not-an-email' })).toEqual([]);
    expect(validateCatalogRecord('projects', { name: 'P', email: 'not-an-email' })).toEqual([]);
    expect(validateCatalogRecord('items', { model: 'M1', email: 'not-an-email' })).toEqual([]);
    expect(validateCatalogRecord('materials', { name: 'Mat', email: 'not-an-email' })).toEqual([]);
  });
});

describe('validateCompanySettings', () => {
  it('accepts the default block, an absent block and a partial block', () => {
    expect(validateCompanySettings(DEFAULT_SETTINGS.company)).toEqual([]);
    expect(validateCompanySettings(undefined)).toEqual([]);
    expect(validateCompanySettings(null)).toEqual([]);
    // getSettings merges company deeply over the defaults, so a partial
    // block is safe (unlike print) and blank fields fall back to them.
    expect(validateCompanySettings({ name: 'Only Name LLC' })).toEqual([]);
    expect(validateCompanySettings({ name: 'X', phone: '', email: '   ' })).toEqual([]);
    expect(validateCompanySettings({})).toEqual([]);
  });
  it('rejects a non-object block that getSettings would spread into character keys', () => {
    expect(validateCompanySettings('garbage')).toEqual(['Company settings must be an object.']);
    expect(validateCompanySettings(42)).toEqual(['Company settings must be an object.']);
    expect(validateCompanySettings(['Bay', 'Crane'])).toEqual(['Company settings must be an object.']);
  });
  it('rejects non-text fields that make getSettings throw reading .trim', () => {
    for (const bad of [
      { name: 42 }, { address: 123 }, { website: 7 },
      { phone: 2025296100 }, { email: 5 },
    ]) {
      expect(validateCompanySettings(bad).length).toBeGreaterThan(0);
    }
  });
  it('rejects garbage phone and email that would print verbatim on every BOL', () => {
    for (const phone of ['abc!!', 'call me', '123', '555-1234']) {
      expect(validateCompanySettings({ phone }).some((e) => /PHONE/.test(e))).toBe(true);
    }
    for (const email of ['not-an-email', 'a@b', 'a b@c.com', '@x.com']) {
      expect(validateCompanySettings({ email }).some((e) => /EMAIL/.test(e))).toBe(true);
    }
  });
  it('accepts the valid phone forms and emails the house itself writes', () => {
    for (const phone of ['(202) 529-6100', '202-529-6100', '2025296100', '+1 202-529-6100']) {
      expect(validateCompanySettings({ phone })).toEqual([]);
    }
    expect(validateCompanySettings({ email: 'ops@baycrane-ma.com' })).toEqual([]);
  });
});

describe('validateBackupsSettings', () => {
  it('accepts the default block and an absent block', () => {
    expect(validateBackupsSettings(DEFAULT_SETTINGS.backups)).toEqual([]);
    expect(validateBackupsSettings(undefined)).toEqual([]);
    expect(validateBackupsSettings({ autoBackup: false, intervalDays: 30, lastBackupAt: '2026-11-20T00:00:00.000Z' })).toEqual([]);
    expect(validateBackupsSettings({ autoBackup: true, intervalDays: 1 })).toEqual([]);
    expect(validateBackupsSettings({ autoBackup: true, intervalDays: 90 })).toEqual([]);
  });
  it('rejects a non-object block — including null, which no merge rescues', () => {
    expect(validateBackupsSettings(null)).toEqual(['Backups settings must be an object.']);
    expect(validateBackupsSettings('garbage')).toEqual(['Backups settings must be an object.']);
    expect(validateBackupsSettings(42)).toEqual(['Backups settings must be an object.']);
    expect(validateBackupsSettings([true, 7])).toEqual(['Backups settings must be an object.']);
  });
  it('rejects a partial block — the shallow merge would lose intervalDays', () => {
    expect(validateBackupsSettings({ autoBackup: false }).length).toBeGreaterThan(0);
    expect(validateBackupsSettings({ intervalDays: 7 }).length).toBeGreaterThan(0);
    expect(validateBackupsSettings({}).length).toBeGreaterThan(0);
  });
  it('rejects garbage field types stored verbatim before this gate', () => {
    expect(validateBackupsSettings({ autoBackup: 'yes', intervalDays: 7 }).length).toBeGreaterThan(0);
    expect(validateBackupsSettings({ autoBackup: true, intervalDays: 'abc' }).length).toBeGreaterThan(0);
    expect(validateBackupsSettings({ autoBackup: true, intervalDays: 7, lastBackupAt: 123 }).length).toBeGreaterThan(0);
  });
  it('rejects intervals outside the renderer range of 1..90 whole days', () => {
    for (const intervalDays of [-500, 0, 91, 99999, 2.5, NaN]) {
      expect(validateBackupsSettings({ autoBackup: true, intervalDays }).length).toBeGreaterThan(0);
    }
  });
});

describe('validateDisplaySettings', () => {
  it('accepts the defaults, an absent field set and an absent object', () => {
    expect(validateDisplaySettings(DEFAULT_SETTINGS)).toEqual([]);
    expect(validateDisplaySettings({})).toEqual([]);
    expect(validateDisplaySettings(undefined)).toEqual([]);
  });
  it('accepts every option the renderer itself offers', () => {
    for (const units of ['imperial', 'metric']) {
      expect(validateDisplaySettings({ units })).toEqual([]);
    }
    for (const dateFormat of ['YYYY-MM-DD', 'MM/DD/YYYY', 'DD/MM/YYYY']) {
      expect(validateDisplaySettings({ dateFormat })).toEqual([]);
    }
    for (const theme of ['light', 'dark']) {
      expect(validateDisplaySettings({ theme })).toEqual([]);
    }
  });
  it('rejects values outside the renderer sets — the ones the probe measured stored verbatim', () => {
    expect(validateDisplaySettings({ units: 'garbage' })).toEqual(['Units must be imperial or metric.']);
    expect(validateDisplaySettings({ dateFormat: 'XX-XX-XX' })).toEqual([
      'Date format must be one of: YYYY-MM-DD, MM/DD/YYYY, DD/MM/YYYY.',
    ]);
    expect(validateDisplaySettings({ theme: 'garbage' })).toEqual(['Theme must be light or dark.']);
  });
  it('rejects non-text types for every field, null included', () => {
    for (const bad of [123, null, true, { dark: true }, ['dark']]) {
      expect(validateDisplaySettings({ units: bad }).length).toBeGreaterThan(0);
      expect(validateDisplaySettings({ dateFormat: bad }).length).toBeGreaterThan(0);
      expect(validateDisplaySettings({ theme: bad }).length).toBeGreaterThan(0);
    }
    expect(validateDisplaySettings('garbage')).toEqual(['Display settings must be an object.']);
    expect(validateDisplaySettings(null)).toEqual(['Display settings must be an object.']);
  });
});

describe('validateSetupComplete (bay-setup-complete-validation)', () => {
  it('accepts an absent flag and real booleans', () => {
    expect(validateSetupComplete(undefined)).toEqual([]);
    expect(validateSetupComplete(true)).toEqual([]);
    expect(validateSetupComplete(false)).toEqual([]);
  });

  it('rejects every non-boolean, the truthy string "false" included', () => {
    // Probe: the string 'false' was stored verbatim and App.tsx's
    // `!settings.setupComplete` gate read it as complete, skipping
    // the first-run SetupWizard although setup never happened.
    for (const bad of ['false', 'garbage', 1, 0, null, {}, ['x']]) {
      expect(validateSetupComplete(bad)).toEqual(['Setup complete must be true or false.']);
    }
  });
});

describe('validateTemplateRecord (bay-restore-templates-validation)', () => {
  const FIELDS = JSON.stringify([
    { key: 'bolNumber', label: 'BOL NUMBER', required: true },
    { key: 'date', label: 'DATE', required: true },
  ]);
  const valid = () => ({
    key: 'warehouse', name: 'Warehouse', description: 'Default.',
    fields_json: FIELDS, has_warehouse_checks: 1, has_internal_signatures: 1, has_delivery_receipt: 0,
  });

  it('accepts a house-shaped template row', () => {
    expect(validateTemplateRecord(valid())).toEqual([]);
    expect(validateTemplateRecord({ ...valid(), description: '' })).toEqual([]);
  });

  it('rejects an unknown key and a blank name', () => {
    expect(validateTemplateRecord({ ...valid(), key: 'garbage' })).toEqual([
      'Template key must be one of: warehouse, delivery, standard, return, transfer, pickup, custom.',
    ]);
    expect(validateTemplateRecord({ ...valid(), name: '   ' })).toEqual(['Template name is required.']);
    expect(validateTemplateRecord({ ...valid(), name: 42 })).toEqual(['Template name is required.']);
    expect(validateTemplateRecord({ ...valid(), description: 123 })).toEqual(['Template description must be text.']);
  });

  it('rejects fields_json that is not JSON, not a list, or an empty list', () => {
    expect(validateTemplateRecord({ ...valid(), fields_json: 'not json{{{' })).toEqual(['Template fields must be valid JSON.']);
    expect(validateTemplateRecord({ ...valid(), fields_json: '{"a":1}' })).toEqual(['Template fields must be a non-empty list.']);
    expect(validateTemplateRecord({ ...valid(), fields_json: '[]' })).toEqual(['Template fields must be a non-empty list.']);
    expect(validateTemplateRecord({ ...valid(), fields_json: 42 })).toEqual(['Template fields must be JSON text.']);
  });

  it('rejects half-shaped fields and duplicate field keys', () => {
    expect(validateTemplateRecord({ ...valid(), fields_json: '[{"key":"x"}]' })).toEqual([
      'Template field 1: a label is required.', 'Template field 1: required must be true or false.',
    ]);
    expect(validateTemplateRecord({
      ...valid(),
      fields_json: '[{"key":"x","label":"X","required":"yes"}]',
    })).toEqual(['Template field 1: required must be true or false.']);
    expect(validateTemplateRecord({
      ...valid(),
      fields_json: '[{"key":"x","label":"X","required":true},{"key":"x","label":"Y","required":false}]',
    })).toEqual(['Template field keys must be unique.']);
  });

  it('rejects flag values other than 0 or 1, the text "false" included', () => {
    // Probe: 'false' was stored as TEXT in the INTEGER column and
    // Settings renders any truthy value as "Yes".
    expect(validateTemplateRecord({ ...valid(), has_warehouse_checks: 2 })).toEqual(['Template Warehouse checks flag must be 0 or 1.']);
    expect(validateTemplateRecord({ ...valid(), has_delivery_receipt: 'false' })).toEqual(['Template Delivery receipt flag must be 0 or 1.']);
    expect(validateTemplateRecord({ ...valid(), has_internal_signatures: true })).toEqual(['Template Internal signatures flag must be 0 or 1.']);
  });
});

describe('validateAppSettings (aggregate gate for the restore path)', () => {
  it('accepts the house defaults and a fully valid settings object', () => {
    expect(validateAppSettings(DEFAULT_SETTINGS)).toEqual([]);
  });

  it('rejects a non-object and a non-text brandName, like settings:set', () => {
    expect(validateAppSettings('garbage')).toEqual(['Settings must be an object.']);
    expect(validateAppSettings(null)).toEqual(['Settings must be an object.']);
    expect(validateAppSettings({ ...DEFAULT_SETTINGS, brandName: 42 })).toEqual(['Brand name must be text.']);
  });

  it('surfaces the sister gates: one corrupt block is enough to reject', () => {
    expect(validateAppSettings({ ...DEFAULT_SETTINGS, theme: 'garbage' })).toEqual(['Theme must be light or dark.']);
    expect(validateAppSettings({ ...DEFAULT_SETTINGS, backups: null })).toEqual(['Backups settings must be an object.']);
    expect(validateAppSettings({ ...DEFAULT_SETTINGS, print: null })).toEqual(['Print settings must be an object.']);
    expect(validateAppSettings({ ...DEFAULT_SETTINGS, numbering: null })).toEqual(['Numbering settings must be an object.']);
    expect(validateAppSettings({ ...DEFAULT_SETTINGS, company: { ...DEFAULT_SETTINGS.company, name: 123 } })).toEqual(['Company name must be text.']);
    expect(validateAppSettings({ ...DEFAULT_SETTINGS, setupComplete: 'false' })).toEqual(['Setup complete must be true or false.']);
  });
});

describe('Store.saveSettings gate (bay-settings-store-gate)', () => {
  const clone = (): AppSettings => JSON.parse(JSON.stringify(DEFAULT_SETTINGS));

  it('rejects the probed invalid settings with the house messages and writes nothing', () => {
    const store = new Store(':memory:');
    const bad: Array<[unknown, string]> = [
      [{ ...clone(), brandName: 42 }, 'Brand name must be text.'],
      [{ ...clone(), theme: 'garbage' }, 'Theme must be light or dark.'],
      [{ ...clone(), units: 'parsecs' }, 'Units must be imperial or metric.'],
      [{ ...clone(), numbering: null }, 'Numbering settings must be an object.'],
      [{ ...clone(), print: null }, 'Print settings must be an object.'],
      [{ ...clone(), company: { ...clone().company, name: 123 } }, 'Company name must be text.'],
      [{ ...clone(), backups: null }, 'Backups settings must be an object.'],
      [{ ...clone(), setupComplete: 'false' }, 'Setup complete must be true or false.'],
      [null, 'Settings must be an object.'],
      ['garbage', 'Settings must be an object.'],
    ];
    for (const [value, message] of bad) {
      expect(() => store.saveSettings(value as AppSettings)).toThrow(message);
    }
    // Nothing was written: a fresh store still reads the defaults,
    // and getSettings never throws on a poisoned company name.
    expect(store.getSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps valid settings byte-for-byte, including the internal numbering save-back flow', () => {
    const store = new Store(':memory:');
    const custom = clone();
    custom.brandName = 'Bay Crane Studio';
    custom.theme = 'dark';
    store.saveSettings(custom);
    expect(store.getSettings()).toEqual(custom);
    // bol:next-number / bol:duplicate save getSettings() back with an
    // advanced counter: that flow must keep working through the gate.
    const back = store.getSettings();
    back.numbering = { ...back.numbering, nextNumber: back.numbering.nextNumber + 1 };
    store.saveSettings(back);
    expect(store.getSettings().numbering.nextNumber).toBe(custom.numbering.nextNumber + 1);
  });

  it('a rejected save leaves the previously stored valid settings untouched', () => {
    const store = new Store(':memory:');
    store.saveSettings(clone());
    expect(() => store.saveSettings({ ...clone(), theme: 'garbage' } as unknown as AppSettings)).toThrow('Theme must be light or dark.');
    expect(store.getSettings()).toEqual(DEFAULT_SETTINGS);
  });
});

describe('validateStockRecord (bay-restore-stock-validation)', () => {
  const valid = (): Record<string, unknown> => ({
    item_id: 1, location_id: 2, pallet_id: 0, box_id: 0, quantity: 4,
  });

  it('accepts the shape the house writes, 0 quantity and absent optional columns included', () => {
    expect(validateStockRecord(valid())).toEqual([]);
    expect(validateStockRecord({ ...valid(), quantity: 0 })).toEqual([]);
    expect(validateStockRecord({ item_id: 1, location_id: 2 })).toEqual([]);
    expect(validateStockRecord({ ...valid(), pallet_id: 7, box_id: 9 })).toEqual([]);
  });

  it('rejects item/location ids that are not positive integers', () => {
    expect(validateStockRecord({ ...valid(), item_id: -3 })).toEqual(['Stock item id must be a positive integer.']);
    expect(validateStockRecord({ ...valid(), item_id: 2.5 })).toEqual(['Stock item id must be a positive integer.']);
    expect(validateStockRecord({ ...valid(), location_id: 'garbage' })).toEqual(['Stock location id must be a positive integer.']);
    expect(validateStockRecord({ ...valid(), location_id: 0 })).toEqual(['Stock location id must be a positive integer.']);
  });

  it('rejects a quantity that is not a whole number of 0 or more, the text case included', () => {
    // Probe: 2.5 and the TEXT 'garbage' restored verbatim — the schema
    // CHECK (quantity >= 0) passes for text, which sorts above numbers.
    expect(validateStockRecord({ ...valid(), quantity: 2.5 })).toEqual(['Stock quantity must be a whole number of 0 or more.']);
    expect(validateStockRecord({ ...valid(), quantity: 'garbage' })).toEqual(['Stock quantity must be a whole number of 0 or more.']);
    expect(validateStockRecord({ ...valid(), quantity: -5 })).toEqual(['Stock quantity must be a whole number of 0 or more.']);
  });

  it('rejects pallet/box ids below the 0 sentinel or fractional, and text', () => {
    // Probe: pallet_id -1 and 2.5 and box_id 'garbage' restored
    // verbatim — those columns have no foreign key at all.
    expect(validateStockRecord({ ...valid(), pallet_id: -1 })).toEqual(['Stock pallet id must be a whole number of 0 or more when given.']);
    expect(validateStockRecord({ ...valid(), pallet_id: 2.5 })).toEqual(['Stock pallet id must be a whole number of 0 or more when given.']);
    expect(validateStockRecord({ ...valid(), box_id: 'garbage' })).toEqual(['Stock box id must be a whole number of 0 or more when given.']);
  });
});

describe('validateBolHistoryRecord (bay-restore-history-validation)', () => {
  const valid = (): Record<string, unknown> => ({
    bol_id: 3, bol_number: 'BOL-00091', action: 'created',
    detail: 'BOL BOL-00091 created (warehouse).', username: 'ana',
  });

  it('accepts the shape the house writes, absent detail/username included', () => {
    expect(validateBolHistoryRecord(valid())).toEqual([]);
    expect(validateBolHistoryRecord({ bol_id: 1, bol_number: 'BOL-1', action: 'deleted' })).toEqual([]);
  });

  it('rejects a bol id that is not a positive integer', () => {
    // Probe: 2.5, -3 and the TEXT 'garbage' all restored verbatim.
    expect(validateBolHistoryRecord({ ...valid(), bol_id: 2.5 })).toEqual(['BOL history bol id must be a positive integer.']);
    expect(validateBolHistoryRecord({ ...valid(), bol_id: -3 })).toEqual(['BOL history bol id must be a positive integer.']);
    expect(validateBolHistoryRecord({ ...valid(), bol_id: 'garbage' })).toEqual(['BOL history bol id must be a positive integer.']);
  });

  it('rejects a blank or non-text BOL number and action, null included', () => {
    // Probe: blank/whitespace restored verbatim; a number was stored
    // as the text '123.0'; null fell only to the raw NOT NULL error.
    expect(validateBolHistoryRecord({ ...valid(), bol_number: '' })).toEqual(['BOL history BOL number is required.']);
    expect(validateBolHistoryRecord({ ...valid(), bol_number: '   ' })).toEqual(['BOL history BOL number is required.']);
    expect(validateBolHistoryRecord({ ...valid(), bol_number: 123 })).toEqual(['BOL history BOL number is required.']);
    expect(validateBolHistoryRecord({ ...valid(), bol_number: null })).toEqual(['BOL history BOL number is required.']);
    expect(validateBolHistoryRecord({ ...valid(), action: '' })).toEqual(['BOL history action is required.']);
    expect(validateBolHistoryRecord({ ...valid(), action: null })).toEqual(['BOL history action is required.']);
  });

  it('rejects non-text detail/username when given', () => {
    expect(validateBolHistoryRecord({ ...valid(), detail: 123 })).toEqual(['BOL history detail must be text.']);
    expect(validateBolHistoryRecord({ ...valid(), username: 123 })).toEqual(['BOL history username must be text.']);
  });
});

describe('validateInvHistoryRecord (bay-restore-history-validation)', () => {
  const valid = (): Record<string, unknown> => ({
    entity_type: 'movement', entity_id: 3, action: 'entry',
    detail: 'entry 4 x RT-8 (Round Trip 8) to location 1', username: 'ana',
  });

  it('accepts the shape the house writes, absent detail/username included', () => {
    expect(validateInvHistoryRecord(valid())).toEqual([]);
    expect(validateInvHistoryRecord({ entity_type: 'location', entity_id: 1, action: 'created' })).toEqual([]);
  });

  it('rejects an entity id that is not a positive integer', () => {
    // Probe: 2.5, -3 and the TEXT 'garbage' all restored verbatim;
    // null fell only to the raw NOT NULL error.
    expect(validateInvHistoryRecord({ ...valid(), entity_id: 2.5 })).toEqual(['Inventory history entity id must be a positive integer.']);
    expect(validateInvHistoryRecord({ ...valid(), entity_id: -3 })).toEqual(['Inventory history entity id must be a positive integer.']);
    expect(validateInvHistoryRecord({ ...valid(), entity_id: 'garbage' })).toEqual(['Inventory history entity id must be a positive integer.']);
    expect(validateInvHistoryRecord({ ...valid(), entity_id: null })).toEqual(['Inventory history entity id must be a positive integer.']);
  });

  it('rejects a blank or non-text entity type and action', () => {
    expect(validateInvHistoryRecord({ ...valid(), entity_type: '' })).toEqual(['Inventory history entity type is required.']);
    expect(validateInvHistoryRecord({ ...valid(), entity_type: 123 })).toEqual(['Inventory history entity type is required.']);
    expect(validateInvHistoryRecord({ ...valid(), action: '' })).toEqual(['Inventory history action is required.']);
    expect(validateInvHistoryRecord({ ...valid(), action: 123 })).toEqual(['Inventory history action is required.']);
  });

  it('rejects non-text detail/username when given', () => {
    expect(validateInvHistoryRecord({ ...valid(), detail: 123 })).toEqual(['Inventory history detail must be text.']);
    expect(validateInvHistoryRecord({ ...valid(), username: 123 })).toEqual(['Inventory history username must be text.']);
  });
});

describe('validateBolItemRecord (bay-restore-bol-items-validation)', () => {
  const valid = (): Record<string, unknown> => ({
    bol_id: 7, quantity: 2, model_description: 'X', rr_number: '1', weight: '5',
    found: 0, picked: 1, loaded: 0, position: 1,
  });

  it('accepts the shape the house writes, and absent flags/position', () => {
    expect(validateBolItemRecord(valid())).toEqual([]);
    expect(validateBolItemRecord({ bol_id: 7 })).toEqual([]);
    expect(validateBolItemRecord({ bol_id: 7, found: 1, picked: 0, loaded: 1, position: 0 })).toEqual([]);
  });

  it('rejects a fractional, negative, text or null bol id', () => {
    expect(validateBolItemRecord({ ...valid(), bol_id: 2.5 })).toEqual(['BOL item bol id must be a positive integer.']);
    expect(validateBolItemRecord({ ...valid(), bol_id: -3 })).toEqual(['BOL item bol id must be a positive integer.']);
    expect(validateBolItemRecord({ ...valid(), bol_id: 'garbage' })).toEqual(['BOL item bol id must be a positive integer.']);
    expect(validateBolItemRecord({ ...valid(), bol_id: null })).toEqual(['BOL item bol id must be a positive integer.']);
  });

  it('rejects any flag that is not exactly 0 or 1', () => {
    expect(validateBolItemRecord({ ...valid(), found: 2 })).toEqual(['BOL item found flag must be 0 or 1.']);
    expect(validateBolItemRecord({ ...valid(), found: 'false' })).toEqual(['BOL item found flag must be 0 or 1.']);
    expect(validateBolItemRecord({ ...valid(), picked: 'garbage' })).toEqual(['BOL item picked flag must be 0 or 1.']);
    expect(validateBolItemRecord({ ...valid(), loaded: 1.5 })).toEqual(['BOL item loaded flag must be 0 or 1.']);
    expect(validateBolItemRecord({ ...valid(), found: null })).toEqual(['BOL item found flag must be 0 or 1.']);
  });

  it('rejects a negative, fractional, text or null position', () => {
    expect(validateBolItemRecord({ ...valid(), position: -1 })).toEqual(['BOL item position must be a whole number of 0 or more.']);
    expect(validateBolItemRecord({ ...valid(), position: 2.5 })).toEqual(['BOL item position must be a whole number of 0 or more.']);
    expect(validateBolItemRecord({ ...valid(), position: 'garbage' })).toEqual(['BOL item position must be a whole number of 0 or more.']);
    expect(validateBolItemRecord({ ...valid(), position: null })).toEqual(['BOL item position must be a whole number of 0 or more.']);
  });
});
