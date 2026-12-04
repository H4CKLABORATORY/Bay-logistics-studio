import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/db';
import { validateCatalogTextRecord } from '../src/shared/validation';

// bay-restore-catalog-text-fields: the restore gate for catalogs
// mapped each row only into validateCatalogRecord, which reads its
// fields through String(...), so a NUMBER was converted to text
// before validation and passed; the remaining text columns were
// mapped by nobody. Probe measured against the real Store: a real
// customer ('Probe Customer' / 'Jane' / '1 Main St') whose dump was
// mutated to name 42, contact 7.5, address 99 restored WITHOUT
// rejection and read back as '42.0' / '7.5' / '99.0' — SQLite TEXT
// affinity converts a number bound as REAL to its decimal form, so
// a crafted or corrupt backup silently degrades the catalog.
// Boundary: absent or null text fields are valid for this gate
// (schema defaults ''); a project's customer_id is an integer
// already covered by validateCatalogRecord and created_at is a
// house timestamp.
describe('validateCatalogTextRecord (bay-restore-catalog-text-fields)', () => {
  it('a customer row with text fields is valid', () => {
    expect(validateCatalogTextRecord('customers', { name: 'Probe Customer', contact: 'Jane', address: '1 Main St' })).toEqual([]);
  });

  it('absent text fields are valid for this gate', () => {
    expect(validateCatalogTextRecord('customers', {})).toEqual([]);
  });

  it('null text fields are valid for this gate', () => {
    expect(validateCatalogTextRecord('customers', { name: null, contact: null })).toEqual([]);
  });

  it('a numeric customer name is rejected', () => {
    expect(validateCatalogTextRecord('customers', { name: 42 })).toEqual(['customers: name must be text.']);
  });

  it('a boolean customer contact is rejected', () => {
    expect(validateCatalogTextRecord('customers', { contact: true })).toEqual(['customers: contact must be text.']);
  });

  it('a numeric project description is rejected and its customer_id is not covered here', () => {
    expect(validateCatalogTextRecord('projects', { name: 'Alpha', description: 7.5, customer_id: 3 })).toEqual(['projects: description must be text.']);
  });

  it('a numeric address zip is rejected', () => {
    expect(validateCatalogTextRecord('addresses', { label: 'HQ', zip: 21201 })).toEqual(['addresses: zip must be text.']);
  });

  it('a numeric materials sku is rejected', () => {
    expect(validateCatalogTextRecord('materials', { name: 'Tape', sku: 9912 })).toEqual(['materials: sku must be text.']);
  });

  it('a numeric items model is rejected', () => {
    expect(validateCatalogTextRecord('items', { model: 42 })).toEqual(['items: model must be text.']);
  });
});

describe('restoreAll catalog text gate (bay-restore-catalog-text-fields)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createCatalog('customers', { name: 'Probe Customer', contact: 'Jane', phone: '', email: '', address: '1 Main St' });
    return src;
  }

  function mutatedDump(): Record<string, unknown> {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    const rows = dump.customers as Record<string, unknown>[];
    const target = rows.find((r) => r.name === 'Probe Customer')!;
    target.name = 42;
    return dump;
  }

  it('restore rejects a numeric customer name and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    dst.createCatalog('customers', { name: 'Own Customer', contact: '', phone: '', email: '', address: '' });
    expect(() => dst.restoreAll(mutatedDump())).toThrow(/invalid catalog record in backup: customers: name must be text\./);
    const names = dst.listCatalog('customers', '').map((r) => r.name);
    expect(names).toContain('Own Customer');
    expect(names).not.toContain('42.0');
    expect(names).not.toContain('Probe Customer');
  });

  it('restore rejects a numeric customer name with its own message', () => {
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(mutatedDump())).toThrow(/customers: name must be text\./);
  });

  it('a house dump with text catalog fields still restores', () => {
    const src = seededStore();
    const dst = new Store(':memory:');
    dst.restoreAll(src.dumpAll());
    const names = dst.listCatalog('customers', '').map((r) => r.name);
    expect(names).toContain('Probe Customer');
  });
});
