import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/db';
import { blankBol } from '../src/shared/types';
import { validateBolItemTextRecord } from '../src/shared/validation';

// bay-restore-bol-item-text-fields: the restore gate for bol_items
// mapped each line into validateBol through its document with
// String(it.model_description ?? '') / String(it.rr_number ?? '') /
// String(it.weight ?? ''), so a NUMBER was converted to text before
// validation and passed; validateBolItemRecord covers bol_id / flags
// / position and expressly does not recheck these three fields.
// Probe measured against the real Store: a real BOL line
// (model_description 'Widget X', rr_number '9912', weight '10 lb')
// whose dump was mutated to model_description 42, rr_number 9912,
// weight 7.5 restored WITHOUT rejection and read back as
// modelDescription '42.0', rrNumber '9912.0', weight '7.5' — SQLite
// TEXT affinity converts a number bound as REAL to its decimal form,
// so a crafted or corrupt backup silently degrades the line and the
// restored RR is no longer the searchable RR (idx_bol_items_rr).
// Boundary: an absent or null text field is valid for this gate (the
// restore insert binds only present columns, so it falls to the
// schema default ''); quantity is already covered by validateBol
// and bol_id / flags / position by validateBolItemRecord in the
// same loop.
describe('validateBolItemTextRecord (bay-restore-bol-item-text-fields)', () => {
  const base = { model_description: 'Widget X', rr_number: '9912', weight: '10 lb' };

  it('a BOL item row with text fields is valid', () => {
    expect(validateBolItemTextRecord(base)).toEqual([]);
  });

  it('absent text fields are valid (schema defaults apply)', () => {
    expect(validateBolItemTextRecord({})).toEqual([]);
  });

  it('null text fields are valid for this gate', () => {
    expect(validateBolItemTextRecord({ model_description: null, rr_number: null, weight: null })).toEqual([]);
  });

  it('a numeric model_description is rejected', () => {
    expect(validateBolItemTextRecord({ ...base, model_description: 42 })).toEqual(['BOL item model/description must be text.']);
  });

  it('a numeric rr_number is rejected', () => {
    expect(validateBolItemTextRecord({ ...base, rr_number: 9912 })).toEqual(['BOL item RR number must be text.']);
  });

  it('a numeric weight is rejected', () => {
    expect(validateBolItemTextRecord({ ...base, weight: 7.5 })).toEqual(['BOL item weight must be text.']);
  });

  it('all three non-text fields accumulate in order', () => {
    expect(validateBolItemTextRecord({ model_description: 1, rr_number: 2, weight: 3 })).toEqual([
      'BOL item model/description must be text.',
      'BOL item RR number must be text.',
      'BOL item weight must be text.',
    ]);
  });
});

describe('restoreAll BOL item text gate (bay-restore-bol-item-text-fields)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-00091', date: '2026-12-01',
      shipFrom: 'Warehouse A', deliveryAddress: '1 Main St', requestBy: 'Jane',
      items: [{ quantity: 2, modelDescription: 'Widget X', rrNumber: '9912', weight: '10 lb' }],
    });
    return src;
  }

  function mutatedDump(field: string, value: unknown): Record<string, unknown> {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    const items = dump.bol_items as Record<string, unknown>[];
    items[0] = { ...items[0], [field]: value };
    return dump;
  }

  it('restore rejects a numeric model_description and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    dst.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-OWN', shipFrom: 'Warehouse A',
      deliveryAddress: '1 Main St', requestBy: 'Jane',
      items: [{ quantity: 1, modelDescription: 'Y', rrNumber: '2', weight: '3' }],
    });
    expect(() => dst.restoreAll(mutatedDump('model_description', 42))).toThrow(/invalid BOL item in backup: BOL item model\/description must be text\./);
    const back = dst.listBols();
    expect(back.length).toBe(1);
    expect(back[0].bolNumber).toBe('BOL-OWN');
    expect(dst.getBolByNumber('BOL-00091')).toBeNull();
  });

  it('restore rejects a numeric rr_number and a numeric weight with their own messages', () => {
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(mutatedDump('rr_number', 9912))).toThrow(/BOL item RR number must be text\./);
    expect(() => dst.restoreAll(mutatedDump('weight', 7.5))).toThrow(/BOL item weight must be text\./);
    expect(dst.listBols()).toEqual([]);
  });

  it('a house dump with a text BOL item still restores', () => {
    const src = seededStore();
    const dst = new Store(':memory:');
    dst.restoreAll(src.dumpAll());
    const back = dst.getBolByNumber('BOL-00091');
    expect(back).not.toBeNull();
    expect(back!.items.length).toBe(1);
    expect(back!.items[0].modelDescription).toBe('Widget X');
    expect(back!.items[0].rrNumber).toBe('9912');
    expect(back!.items[0].weight).toBe('10 lb');
  });
});
