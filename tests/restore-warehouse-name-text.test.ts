import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/db';
import { validateWarehouseTextRecord } from '../src/shared/validation';

// bay-restore-warehouse-name-text: the restore gate for warehouses
// mapped each row only into validateWarehouseDims, which checks the
// name only as non-empty via String(w.name).trim(), so a NUMBER was
// converted to text before validation and passed. Probe measured
// against the real Store: a real warehouse ('Probe Warehouse') whose
// dump was mutated to name 42 restored WITHOUT rejection and read
// back as '42.0' — SQLite TEXT affinity converts a number bound as
// REAL to its decimal form, so a crafted or corrupt backup silently
// degrades the warehouse name (the table's UNIQUE key). Boundary:
// an absent or null name is valid for this gate (a missing/null name
// is already rejected by validateWarehouseDims as required in the
// same loop); the dims are already covered by validateWarehouseDims
// and created_at is a house timestamp.
describe('validateWarehouseTextRecord (bay-restore-warehouse-name-text)', () => {
  it('a warehouse row with a text name is valid', () => {
    expect(validateWarehouseTextRecord({ name: 'Probe Warehouse' })).toEqual([]);
  });

  it('an absent name is valid for this gate', () => {
    expect(validateWarehouseTextRecord({})).toEqual([]);
  });

  it('a null name is valid for this gate', () => {
    expect(validateWarehouseTextRecord({ name: null })).toEqual([]);
  });

  it('a numeric name is rejected', () => {
    expect(validateWarehouseTextRecord({ name: 42 })).toEqual(['Warehouse name must be text.']);
  });

  it('a boolean name is rejected', () => {
    expect(validateWarehouseTextRecord({ name: true })).toEqual(['Warehouse name must be text.']);
  });
});

describe('restoreAll warehouse name gate (bay-restore-warehouse-name-text)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createWarehouse('Probe Warehouse', 30, 20, 6);
    return src;
  }

  function mutatedDump(): Record<string, unknown> {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    const whs = dump.warehouses as Record<string, unknown>[];
    const target = whs.find((w) => w.name === 'Probe Warehouse')!;
    target.name = 42;
    return dump;
  }

  it('restore rejects a numeric warehouse name and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    dst.createWarehouse('Own Warehouse', 10, 10, 4);
    expect(() => dst.restoreAll(mutatedDump())).toThrow(/invalid warehouse in backup: Warehouse name must be text\./);
    const names = dst.listWarehouses().map((w) => w.name);
    expect(names).toContain('Own Warehouse');
    expect(names).not.toContain('42.0');
    expect(names).not.toContain('Probe Warehouse');
  });

  it('restore rejects a numeric warehouse name with its own message', () => {
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(mutatedDump())).toThrow(/Warehouse name must be text\./);
  });

  it('a house dump with a text warehouse name still restores', () => {
    const src = seededStore();
    const dst = new Store(':memory:');
    dst.restoreAll(src.dumpAll());
    const names = dst.listWarehouses().map((w) => w.name);
    expect(names).toContain('Probe Warehouse');
    expect(names).toContain('Main Warehouse');
  });
});
