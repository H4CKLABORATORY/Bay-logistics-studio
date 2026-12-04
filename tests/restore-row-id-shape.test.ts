import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/db';

// bay-restore-row-id-shape: the restore duplicate-id loop checked
// only that a present row id did not repeat, never its SHAPE.
// Probe measured against the real Store: a real customer mutated
// to id -3 restored WITHOUT rejection and read back with id -3,
// an id of 0 restored the same way (every id the house writes
// comes from AUTOINCREMENT and is always >= 1), and a TEXT id
// ('garbage') or a fractional id (2.5) fell only to the raw
// "datatype mismatch" inside the transaction, naming neither the
// table nor the row. Boundary: an absent or null id stays valid
// (the restore insert binds only present columns and
// AUTOINCREMENT assigns one); the users table stays out of this
// loop entirely (security fence of the restore route).
describe('restoreAll row id shape gate (bay-restore-row-id-shape)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createCatalog('customers', { name: 'Probe Customer', contact: 'Jane', phone: '', email: '', address: '' });
    src.createWarehouse('Probe Warehouse', 30, 20, 6);
    return src;
  }

  function mutatedDump(table: string, match: (r: Record<string, unknown>) => boolean, id: unknown): Record<string, unknown> {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    const rows = dump[table] as Record<string, unknown>[];
    const target = rows.find(match)!;
    target.id = id;
    return dump;
  }

  it('restore rejects a negative customer id and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    dst.createCatalog('customers', { name: 'Own Customer', contact: '', phone: '', email: '', address: '' });
    const dump = mutatedDump('customers', (r) => r.name === 'Probe Customer', -3);
    expect(() => dst.restoreAll(dump)).toThrow(/invalid row in backup: Table "customers" row id must be a positive integer\./);
    const rows = dst.listCatalog('customers');
    expect(rows.map((r) => r.name)).toContain('Own Customer');
    expect(rows.map((r) => r.id)).not.toContain(-3);
    expect(rows.map((r) => r.name)).not.toContain('Probe Customer');
  });

  it('restore rejects a zero warehouse id with its own message', () => {
    const dst = new Store(':memory:');
    const dump = mutatedDump('warehouses', (r) => r.name === 'Probe Warehouse', 0);
    expect(() => dst.restoreAll(dump)).toThrow(/Table "warehouses" row id must be a positive integer\./);
  });

  it('restore rejects a text customer id with its own message, not the raw datatype mismatch', () => {
    const dst = new Store(':memory:');
    const dump = mutatedDump('customers', (r) => r.name === 'Probe Customer', 'garbage');
    let message = '';
    try { dst.restoreAll(dump); } catch (e) { message = e instanceof Error ? e.message : String(e); }
    expect(message).toMatch(/Table "customers" row id must be a positive integer\./);
    expect(message).not.toMatch(/datatype mismatch/);
  });

  it('restore rejects a fractional warehouse id', () => {
    // A fractional BOL document id is already caught earlier by the
    // BOL gate itself (its items no longer group under it), so this
    // shape is measured on a warehouse, whose own gate never looks
    // at the row id.
    const dst = new Store(':memory:');
    const dump = mutatedDump('warehouses', (r) => r.name === 'Probe Warehouse', 2.5);
    expect(() => dst.restoreAll(dump)).toThrow(/Table "warehouses" row id must be a positive integer\./);
  });

  it('a duplicated row id is still rejected with the duplicate message (sister gate intact)', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    const rows = dump.customers as Record<string, unknown>[];
    const probe = rows.find((r) => r.name === 'Probe Customer')!;
    rows.push({ ...probe, name: 'Probe Clone' });
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(dump)).toThrow(/Table "customers" has a duplicated id/);
  });

  it('a row without an id still restores and is assigned a positive id', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    const rows = dump.customers as Record<string, unknown>[];
    const probe = rows.find((r) => r.name === 'Probe Customer')!;
    delete probe.id;
    const dst = new Store(':memory:');
    dst.restoreAll(dump);
    const restored = dst.listCatalog('customers', 'Probe Customer');
    expect(restored).toHaveLength(1);
    expect(Number.isInteger(restored[0].id) && (restored[0].id as number) >= 1).toBe(true);
  });

  it('a house dump with no mutation still restores with its exact ids', () => {
    const src = seededStore();
    const before = src.listCatalog('customers', 'Probe Customer')[0];
    const dst = new Store(':memory:');
    dst.restoreAll(src.dumpAll());
    const after = dst.listCatalog('customers', 'Probe Customer')[0];
    expect(after.id).toBe(before.id);
    expect(dst.listWarehouses().map((w) => w.name)).toContain('Probe Warehouse');
  });
});
