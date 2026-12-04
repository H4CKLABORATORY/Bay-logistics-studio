import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/db';
import { validateInvItemNameRecord } from '../src/shared/validation';

// bay-restore-item-name-form: the restore loop for inv_items
// checked each name only with validateInvItem (non-blank after
// trim) and validateInvItemRecord (type only), so the name's
// exact shape was never checked. Probe measured against the
// real Store: a padded name ' Probe Item ', a leading-space
// name and a trailing-tab name all restored with NO rejection
// and read back verbatim. The house writes exactly one name
// shape: the IPC route trims the name (String(it.name).trim()
// in inventory:item-create) before createInvItem, so no
// backup the house produces can carry a padded name — and
// the name is what the item lists and searches show, so a
// padded copy reads as a different item from the one the
// house wrote. Boundary: a non-text / absent / null / blank
// name stays to the checks in the same loop, exactly as
// before.
describe('restoreAll item name form gate (bay-restore-item-name-form)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createInvItem({ sku: 'IT-1', name: 'Probe Item', description: 'fragile', unit: 'box', weight: '10 lb', customer: 'Acme', project: 'Alpha' });
    return src;
  }

  function itemRows(dump: Record<string, unknown>): Record<string, unknown>[] {
    return dump.inv_items as Record<string, unknown>[];
  }

  it('validator accepts an exact trimmed name', () => {
    expect(validateInvItemNameRecord({ name: 'Probe Item' })).toEqual([]);
  });

  it('validator accepts an absent or null name (the same-loop checks own those)', () => {
    expect(validateInvItemNameRecord({})).toEqual([]);
    expect(validateInvItemNameRecord({ name: null })).toEqual([]);
  });

  it('validator accepts a blank name (validateInvItem owns it)', () => {
    expect(validateInvItemNameRecord({ name: '' })).toEqual([]);
    expect(validateInvItemNameRecord({ name: '   ' })).toEqual([]);
  });

  it('validator leaves a non-text name to validateInvItemRecord', () => {
    expect(validateInvItemNameRecord({ name: 42 })).toEqual([]);
    expect(validateInvItemNameRecord({ name: ['Probe Item'] })).toEqual([]);
  });

  it('validator rejects a name padded on both sides', () => {
    expect(validateInvItemNameRecord({ name: ' Probe Item ' })).toEqual(['Item name must be trimmed text.']);
  });

  it('validator rejects a name with a leading space', () => {
    expect(validateInvItemNameRecord({ name: ' Probe Item' })).toEqual(['Item name must be trimmed text.']);
  });

  it('validator rejects a name with a trailing tab', () => {
    expect(validateInvItemNameRecord({ name: 'Probe Item\t' })).toEqual(['Item name must be trimmed text.']);
  });

  it('restore rejects a padded item name with the trimmed message and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    dst.createInvItem({ sku: 'IT-DST', name: 'Destination Own', description: '', unit: '', weight: '', customer: '', project: '' });
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    itemRows(dump)[0].name = ' Probe Item ';
    expect(() => dst.restoreAll(dump)).toThrow(/Backup rejected: invalid inventory item in backup: Item name must be trimmed text\./);
    const names = dst.listInvItems().map((i) => i.name);
    expect(names).toContain('Destination Own');
    expect(names).not.toContain(' Probe Item ');
  });

  it('restore rejects a leading-space item name with the trimmed message and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    dst.createInvItem({ sku: 'IT-DST', name: 'Destination Own', description: '', unit: '', weight: '', customer: '', project: '' });
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    itemRows(dump)[0].name = ' Probe Item';
    expect(() => dst.restoreAll(dump)).toThrow(/Backup rejected: invalid inventory item in backup: Item name must be trimmed text\./);
    expect(dst.listInvItems().map((i) => i.name)).toContain('Destination Own');
  });

  it('restore rejects a trailing-tab item name with the trimmed message', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    itemRows(dump)[0].name = 'Probe Item\t';
    expect(() => new Store(':memory:').restoreAll(dump)).toThrow(/Item name must be trimmed text\./);
  });

  it('restore accepts the unmutated house dump with its name exact', () => {
    const src = seededStore();
    const dump = src.dumpAll() as Record<string, unknown>;
    const dst = new Store(':memory:');
    dst.restoreAll(dump);
    const items = dst.listInvItems();
    expect(items.length).toBeGreaterThan(0);
    expect(items.map((i) => i.name)).toContain('Probe Item');
    expect(items.find((i) => i.name === 'Probe Item')?.sku).toBe('IT-1');
  });
});
