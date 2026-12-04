import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/db';
import { validateWarehouseNameRecord } from '../src/shared/validation';

// bay-restore-warehouse-name-form: the restore loop for
// warehouses checked each name only with validateWarehouseDims
// (non-blank after trim) and validateWarehouseTextRecord (type
// only), so the name's exact shape was never checked. Probe
// measured against the real Store: a padded name
// ' Main Warehouse ', a leading-space name and a trailing-tab
// name all restored with NO rejection and read back verbatim.
// The house writes exactly one name shape: the IPC route trims
// the name (String(w.name).trim() in warehouse:create) before
// createWarehouse, and the seed writes 'Main Warehouse', so no
// backup the house produces can carry a padded name — and the
// name is the table's UNIQUE key, so a padded copy is a
// different key the house's own duplicate check never matches.
// Boundary: a non-text / absent / null / blank name stays to
// the checks in the same loop, exactly as before.
describe('restoreAll warehouse name form gate (bay-restore-warehouse-name-form)', () => {
  function warehouseRows(dump: Record<string, unknown>): Record<string, unknown>[] {
    return dump.warehouses as Record<string, unknown>[];
  }

  function houseDump(): Record<string, unknown> {
    return new Store(':memory:').dumpAll() as Record<string, unknown>;
  }

  it('validator accepts an exact trimmed name', () => {
    expect(validateWarehouseNameRecord({ name: 'Main Warehouse' })).toEqual([]);
  });

  it('validator accepts an absent or null name (the same-loop checks own those)', () => {
    expect(validateWarehouseNameRecord({})).toEqual([]);
    expect(validateWarehouseNameRecord({ name: null })).toEqual([]);
  });

  it('validator accepts a blank name (validateWarehouseDims owns it)', () => {
    expect(validateWarehouseNameRecord({ name: '' })).toEqual([]);
    expect(validateWarehouseNameRecord({ name: '   ' })).toEqual([]);
  });

  it('validator leaves a non-text name to validateWarehouseTextRecord', () => {
    expect(validateWarehouseNameRecord({ name: 42 })).toEqual([]);
    expect(validateWarehouseNameRecord({ name: ['Main Warehouse'] })).toEqual([]);
  });

  it('validator rejects a name padded on both sides', () => {
    expect(validateWarehouseNameRecord({ name: ' Main Warehouse ' })).toEqual(['Warehouse name must be trimmed text.']);
  });

  it('validator rejects a name with a leading space', () => {
    expect(validateWarehouseNameRecord({ name: ' Main Warehouse' })).toEqual(['Warehouse name must be trimmed text.']);
  });

  it('validator rejects a name with a trailing tab', () => {
    expect(validateWarehouseNameRecord({ name: 'Main Warehouse\t' })).toEqual(['Warehouse name must be trimmed text.']);
  });

  it('restore rejects a padded warehouse name with the trimmed message and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    dst.createWarehouse('Dst Warehouse', 10, 10, 10);
    const dump = houseDump();
    warehouseRows(dump)[0].name = ' Main Warehouse ';
    expect(() => dst.restoreAll(dump)).toThrow(/Backup rejected: invalid warehouse in backup: Warehouse name must be trimmed text\./);
    const names = dst.listWarehouses().map((w) => w.name);
    expect(names).toContain('Dst Warehouse');
    expect(names).not.toContain(' Main Warehouse ');
  });

  it('restore rejects a leading-space warehouse name with the trimmed message and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    dst.createWarehouse('Dst Warehouse', 10, 10, 10);
    const dump = houseDump();
    warehouseRows(dump)[0].name = ' Main Warehouse';
    expect(() => dst.restoreAll(dump)).toThrow(/Backup rejected: invalid warehouse in backup: Warehouse name must be trimmed text\./);
    expect(dst.listWarehouses().map((w) => w.name)).toContain('Dst Warehouse');
  });

  it('restore rejects a trailing-tab warehouse name with the trimmed message', () => {
    const dump = houseDump();
    warehouseRows(dump)[0].name = 'Main Warehouse\t';
    expect(() => new Store(':memory:').restoreAll(dump)).toThrow(/Warehouse name must be trimmed text\./);
  });

  it('restore accepts the unmutated house dump with its name exact', () => {
    const dst = new Store(':memory:');
    dst.restoreAll(houseDump());
    expect(dst.listWarehouses().map((w) => w.name)).toContain('Main Warehouse');
  });
});
