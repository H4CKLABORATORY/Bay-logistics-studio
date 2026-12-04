import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/db';
import { validateInvItemSkuRecord } from '../src/shared/validation';

// bay-restore-item-sku-form: the restore gate for inv_items checked
// the SKU with validateInvItem / validateSku, but that validator
// trims before testing the format (SKU_RE.test(sku.trim())), so the
// SKU's exact shape was never checked. Probe measured against the
// real Store: a padded SKU ' IT-1 ', a leading-space SKU and a
// trailing-tab SKU all restored with NO rejection and read back
// verbatim. The house writes exactly one SKU shape: the IPC route
// trims it (String(it.sku).trim()) before createInvItem, so no
// backup the house produces can carry a padded SKU — and the SKU
// is the table's UNIQUE key and its search key, so a padded copy
// is a different key the house's own lookups never find.
// Boundary: a non-text / absent / null / blank SKU stays to
// validateSku in the same loop, exactly as before.
describe('restoreAll item SKU form gate (bay-restore-item-sku-form)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createInvItem({ sku: 'IT-1', name: 'Probe Item', description: 'fragile', unit: 'box', weight: '10 lb', customer: 'Acme', project: 'Alpha' });
    return src;
  }

  function itemRows(dump: Record<string, unknown>): Record<string, unknown>[] {
    return dump.inv_items as Record<string, unknown>[];
  }

  it('validator accepts an exact trimmed SKU', () => {
    expect(validateInvItemSkuRecord({ sku: 'IT-1' })).toEqual([]);
    expect(validateInvItemSkuRecord({ sku: 'abc_2.5-x' })).toEqual([]);
  });

  it('validator accepts an absent or null SKU (validateSku owns those)', () => {
    expect(validateInvItemSkuRecord({})).toEqual([]);
    expect(validateInvItemSkuRecord({ sku: null })).toEqual([]);
  });

  it('validator accepts a blank SKU (validateSku owns it)', () => {
    expect(validateInvItemSkuRecord({ sku: '' })).toEqual([]);
    expect(validateInvItemSkuRecord({ sku: '   ' })).toEqual([]);
  });

  it('validator leaves a non-text SKU to validateSku', () => {
    expect(validateInvItemSkuRecord({ sku: 42 })).toEqual([]);
    expect(validateInvItemSkuRecord({ sku: ['IT-1'] })).toEqual([]);
  });

  it('validator rejects a SKU padded on both sides', () => {
    expect(validateInvItemSkuRecord({ sku: ' IT-1 ' })).toEqual(['Item SKU must be trimmed text.']);
  });

  it('validator rejects a SKU with a leading space', () => {
    expect(validateInvItemSkuRecord({ sku: ' IT-1' })).toEqual(['Item SKU must be trimmed text.']);
  });

  it('validator rejects a SKU with a trailing tab', () => {
    expect(validateInvItemSkuRecord({ sku: 'IT-1\t' })).toEqual(['Item SKU must be trimmed text.']);
  });

  it('restore rejects a padded SKU with the trimmed message and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    dst.createInvItem({ sku: 'IT-DST', name: 'Destination Own', description: '', unit: '', weight: '', customer: '', project: '' });
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    itemRows(dump)[0].sku = ' IT-1 ';
    expect(() => dst.restoreAll(dump)).toThrow(/Backup rejected: invalid inventory item in backup: Item SKU must be trimmed text\./);
    const skus = dst.listInvItems().map((i) => i.sku);
    expect(skus).toContain('IT-DST');
    expect(skus).not.toContain(' IT-1 ');
  });

  it('restore rejects a leading-space SKU with the trimmed message and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    dst.createInvItem({ sku: 'IT-DST', name: 'Destination Own', description: '', unit: '', weight: '', customer: '', project: '' });
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    itemRows(dump)[0].sku = ' IT-1';
    expect(() => dst.restoreAll(dump)).toThrow(/Backup rejected: invalid inventory item in backup: Item SKU must be trimmed text\./);
    expect(dst.listInvItems().map((i) => i.sku)).toContain('IT-DST');
  });

  it('restore rejects a trailing-tab SKU with the trimmed message', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    itemRows(dump)[0].sku = 'IT-1\t';
    expect(() => new Store(':memory:').restoreAll(dump)).toThrow(/Item SKU must be trimmed text\./);
  });

  it('restore accepts the unmutated house dump with its SKU exact', () => {
    const src = seededStore();
    const dump = src.dumpAll() as Record<string, unknown>;
    const dst = new Store(':memory:');
    dst.restoreAll(dump);
    const items = dst.listInvItems();
    expect(items.length).toBeGreaterThan(0);
    expect(items.map((i) => i.sku)).toContain('IT-1');
    expect(items.find((i) => i.sku === 'IT-1')?.name).toBe('Probe Item');
  });
});
