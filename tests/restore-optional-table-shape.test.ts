import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/db';

// bay-restore-optional-table-shape: the required tables of a backup
// reject a non-array value outright ("Backup is missing table"),
// but the OPTIONAL inventory tables never got that check. Probe
// measured against the real Store: a backup whose warehouses value
// was the TEXT 'garbage' restored with NO error, and because the
// per-row gates and the insert loop treat a non-array as absent,
// the destination kept its OWN warehouse while every other table
// was replaced from the backup - a silent mix of two datasets
// presented as a successful restore; an inv_stock object, a null
// inv_history and a numeric inv_movements behaved the same way.
// Boundary: a pre-Phase-4 (v1) backup OMITS these keys entirely
// and must keep restoring, so only a PRESENT non-array value
// rejects. The users table stays out (security fence of this
// route: account rows are never gated here).
describe('restoreAll optional table shape gate (bay-restore-optional-table-shape)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createCatalog('customers', { name: 'Probe Customer', contact: 'Jane', phone: '', email: '', address: '' });
    src.createWarehouse('Probe Warehouse', 30, 20, 6);
    return src;
  }

  it('restore rejects a warehouses value that is text and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    dst.createWarehouse('Own Warehouse', 30, 20, 6);
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    dump.warehouses = 'garbage';
    expect(() => dst.restoreAll(dump)).toThrow(/Backup rejected: table "warehouses" in backup must be an array of rows\./);
    const names = dst.listWarehouses().map((w) => w.name);
    expect(names).toContain('Own Warehouse');
    expect(names).not.toContain('Probe Warehouse');
    expect(dst.listCatalog('customers').map((r) => r.name)).not.toContain('Probe Customer');
  });

  it('restore rejects an inv_stock value that is an object, naming the table', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    dump.inv_stock = { quantity: 5 };
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(dump)).toThrow(/table "inv_stock" in backup must be an array of rows\./);
  });

  it('restore rejects an inv_history value that is null, naming the table', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    dump.inv_history = null;
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(dump)).toThrow(/table "inv_history" in backup must be an array of rows\./);
  });

  it('restore rejects an inv_movements value that is a number, naming the table', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    dump.inv_movements = 42;
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(dump)).toThrow(/table "inv_movements" in backup must be an array of rows\./);
  });

  it('a backup that omits the inventory tables entirely still restores (legacy v1 shape)', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    for (const t of ['warehouses', 'inv_locations', 'inv_items', 'inv_pallets', 'inv_boxes', 'inv_stock', 'inv_movements', 'inv_history']) {
      delete dump[t];
    }
    const dst = new Store(':memory:');
    dst.restoreAll(dump);
    expect(dst.listCatalog('customers', 'Probe Customer')).toHaveLength(1);
  });

  it('optional tables present as empty arrays still restore', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    dump.inv_stock = [];
    dump.inv_movements = [];
    dump.inv_history = [];
    const dst = new Store(':memory:');
    dst.restoreAll(dump);
    expect(dst.listWarehouses().map((w) => w.name)).toContain('Probe Warehouse');
  });

  it('a house dump with no mutation still restores with its exact ids (sister gates intact)', () => {
    const src = seededStore();
    const before = src.listCatalog('customers', 'Probe Customer')[0];
    const dst = new Store(':memory:');
    dst.restoreAll(src.dumpAll());
    const after = dst.listCatalog('customers', 'Probe Customer')[0];
    expect(after.id).toBe(before.id);
    expect(dst.listWarehouses().map((w) => w.name)).toContain('Probe Warehouse');
  });
});
