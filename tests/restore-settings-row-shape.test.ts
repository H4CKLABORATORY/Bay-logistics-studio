import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/db';

// bay-restore-settings-row-shape: the settings gate of restoreAll
// validated only the 'app' row's value, but a settings row's SHAPE
// was never checked. Probe measured against the real Store: a row
// with a key but NO value fell only to the raw "NOT NULL constraint
// failed: settings.value" inside the transaction, a row with a
// NUMERIC key or a numeric value on a non-'app' key restored with
// NO error and was stored by SQLite TEXT affinity as text, and an
// EMPTY row was silently dropped by the insert loop while the
// restore reported success. The house writes exactly one settings
// shape (the seed and setSettings): a text key with a text value.
// Boundary: a non-'app' key with a proper text key/value stays
// allowed (inert, as before), and non-object rows keep the insert
// loop's own rejection inside the transaction.
describe('restoreAll settings row shape gate (bay-restore-settings-row-shape)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createCatalog('customers', { name: 'Probe Customer', contact: 'Jane', phone: '', email: '', address: '' });
    src.createWarehouse('Probe Warehouse', 30, 20, 6);
    return src;
  }

  function settingsRows(dump: Record<string, unknown>): Record<string, unknown>[] {
    return dump.settings as Record<string, unknown>[];
  }

  it('restore rejects a settings row with no value and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    dst.createWarehouse('Own Warehouse', 30, 20, 6);
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    settingsRows(dump).push({ key: 'theme' });
    expect(() => dst.restoreAll(dump)).toThrow(/Backup rejected: settings "theme" value must be text\./);
    const names = dst.listWarehouses().map((w) => w.name);
    expect(names).toContain('Own Warehouse');
    expect(names).not.toContain('Probe Warehouse');
    expect(dst.listCatalog('customers').map((r) => r.name)).not.toContain('Probe Customer');
  });

  it('restore rejects a settings row with a numeric value, naming its key', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    settingsRows(dump).push({ key: 'theme', value: 12345 });
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(dump)).toThrow(/Backup rejected: settings "theme" value must be text\./);
  });

  it('restore rejects a settings row with a numeric key and one with an empty key', () => {
    const dumpA = seededStore().dumpAll() as Record<string, unknown>;
    settingsRows(dumpA).push({ key: 123, value: 'x' });
    expect(() => new Store(':memory:').restoreAll(dumpA)).toThrow(/Backup rejected: settings row key must be text\./);
    const dumpB = seededStore().dumpAll() as Record<string, unknown>;
    settingsRows(dumpB).push({ key: '', value: 'x' });
    expect(() => new Store(':memory:').restoreAll(dumpB)).toThrow(/Backup rejected: settings row key must be text\./);
  });

  it('restore rejects an empty settings row instead of silently dropping it', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    settingsRows(dump).push({});
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(dump)).toThrow(/Backup rejected: settings row key must be text\./);
  });

  it('restore still rejects a numeric value on the app row with the original app message', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    const appRow = settingsRows(dump).find((r) => r.key === 'app')!;
    appRow.value = 12345;
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(dump)).toThrow(/Backup rejected: settings "app" value must be text\./);
  });

  it('restore accepts an extra inert settings row with a text key and value and preserves it', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    settingsRows(dump).push({ key: 'theme', value: 'dark' });
    const dst = new Store(':memory:');
    dst.restoreAll(dump);
    const rows = settingsRows(dst.dumpAll() as Record<string, unknown>);
    expect(rows).toContainEqual({ key: 'theme', value: 'dark' });
    expect(dst.listWarehouses().map((w) => w.name)).toContain('Probe Warehouse');
  });

  it('restore accepts the unmutated house dump with its settings intact', () => {
    const src = seededStore();
    const dump = src.dumpAll() as Record<string, unknown>;
    const dst = new Store(':memory:');
    dst.restoreAll(dump);
    expect(dst.getSettings()).toEqual(src.getSettings());
    expect(dst.listWarehouses().map((w) => w.name)).toContain('Probe Warehouse');
    expect(dst.listCatalog('customers').map((r) => r.name)).toContain('Probe Customer');
  });
});
