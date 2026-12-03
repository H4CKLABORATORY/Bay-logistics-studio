import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/db';
import { validateInvItemRecord } from '../src/shared/validation';

// bay-restore-item-text-fields: the restore gate for inv_items mapped
// each row only to validateInvItem ({sku, name, weight}), and that
// validator checks the name only as non-empty via String(...) and the
// weight only as shape via isValidWeight(String(...)), so a NUMBER
// passes both; the row's other TEXT columns (description, unit,
// customer, project) were mapped by nobody and covered only by the
// column whitelist. Probe measured against the real Store: a real item
// (name 'Probe Item', description 'fragile', unit 'box', weight
// '10 lb', customer 'Acme', project 'Alpha') whose dump was mutated to
// name 42, description 7.5, unit 3, weight 9912, customer 55, project 9
// restored WITHOUT rejection and read back as name '42.0', description
// '7.5', unit '3.0', weight '9912.0', customer '55.0', project '9.0' —
// SQLite TEXT affinity converts a number bound as REAL to its decimal
// form, so a crafted or corrupt backup silently degrades all six
// fields. Boundary: an absent or null text field is valid (the restore
// insert binds only present columns, so it falls to the schema default
// ''); the SKU is already covered by validateSku via validateInvItem
// in the same loop — this gate covers only the six text fields.
describe('validateInvItemRecord (bay-restore-item-text-fields)', () => {
  const base = { name: 'Probe Item', description: 'fragile', unit: 'box', weight: '10 lb', customer: 'Acme', project: 'Alpha' };

  it('an item row with text fields is valid', () => {
    expect(validateInvItemRecord(base)).toEqual([]);
  });

  it('absent text fields are valid (schema defaults apply)', () => {
    expect(validateInvItemRecord({})).toEqual([]);
  });

  it('null text fields are valid', () => {
    expect(validateInvItemRecord({ name: null, description: null, unit: null, weight: null, customer: null, project: null })).toEqual([]);
  });

  it('a numeric name is rejected', () => {
    expect(validateInvItemRecord({ ...base, name: 42 })).toEqual(['Item name must be text.']);
  });

  it('a numeric description is rejected', () => {
    expect(validateInvItemRecord({ ...base, description: 7.5 })).toEqual(['Item description must be text.']);
  });

  it('a numeric unit is rejected', () => {
    expect(validateInvItemRecord({ ...base, unit: 3 })).toEqual(['Item unit must be text.']);
  });

  it('a numeric weight is rejected', () => {
    expect(validateInvItemRecord({ ...base, weight: 9912 })).toEqual(['Item weight must be text.']);
  });

  it('a numeric customer is rejected', () => {
    expect(validateInvItemRecord({ ...base, customer: 55 })).toEqual(['Item customer must be text.']);
  });

  it('a numeric project is rejected', () => {
    expect(validateInvItemRecord({ ...base, project: 9 })).toEqual(['Item project must be text.']);
  });

  it('all six non-text fields accumulate in order', () => {
    expect(validateInvItemRecord({ name: 1, description: 2, unit: 3, weight: 4, customer: 5, project: 6 })).toEqual([
      'Item name must be text.',
      'Item description must be text.',
      'Item unit must be text.',
      'Item weight must be text.',
      'Item customer must be text.',
      'Item project must be text.',
    ]);
  });
});

describe('restoreAll item text gate (bay-restore-item-text-fields)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createInvItem({ sku: 'IT-1', name: 'Probe Item', description: 'fragile', unit: 'box', weight: '10 lb', customer: 'Acme', project: 'Alpha' });
    return src;
  }

  function mutatedDump(field: string, value: unknown): Record<string, unknown> {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    const items = dump.inv_items as Record<string, unknown>[];
    items[0] = { ...items[0], [field]: value };
    return dump;
  }

  it('restore rejects a numeric name and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    dst.createInvItem({ sku: 'IT-DST', name: 'Destination Own', description: 'keep', unit: 'crate', weight: '2 lb', customer: 'Beta', project: 'Omega' });
    expect(() => dst.restoreAll(mutatedDump('name', 42))).toThrow(/invalid inventory item in backup: Item name must be text\./);
    const back = dst.listInvItems();
    expect(back.length).toBe(1);
    expect(back[0].sku).toBe('IT-DST');
    expect(back[0].name).toBe('Destination Own');
    expect(back[0].description).toBe('keep');
  });

  it('restore rejects a numeric description and a numeric weight with their own messages', () => {
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(mutatedDump('description', 7.5))).toThrow(/invalid inventory item in backup: Item description must be text\./);
    expect(() => dst.restoreAll(mutatedDump('weight', 9912))).toThrow(/invalid inventory item in backup: Item weight must be text\./);
    expect(dst.listInvItems()).toEqual([]);
  });

  it('a house dump with a text item still restores', () => {
    const src = seededStore();
    const dst = new Store(':memory:');
    dst.restoreAll(src.dumpAll());
    const back = dst.listInvItems();
    expect(back.length).toBe(1);
    expect(back[0].name).toBe('Probe Item');
    expect(back[0].description).toBe('fragile');
    expect(back[0].unit).toBe('box');
    expect(back[0].weight).toBe('10 lb');
    expect(back[0].customer).toBe('Acme');
    expect(back[0].project).toBe('Alpha');
  });
});
