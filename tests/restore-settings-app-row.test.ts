import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/db';

// bay-restore-settings-app-row: the settings gate of restoreAll
// checked every settings row's SHAPE and the 'app' row's CONTENT
// when it was there, but never that an 'app' row is PRESENT at
// all. Probe measured against the real Store (exact house dump
// with brandName 'Probe Brand XYZ'): a backup whose settings
// were an empty array, whose only row's key was padded
// (' app '), renamed ('config') or uppercased ('APP'), or which
// carried only an inert key, restored with NO rejection, and
// because the insert loop deletes the destination's settings
// first, the destination silently fell back to the DEFAULT
// settings (getSettings reads only the exact 'app' key and
// reseeds the defaults when it is absent) — a restore that
// reports success while discarding every setting. The house
// writes exactly one settings shape: the seed and saveSettings
// write only the 'app' key, so every backup dumpAll produces
// carries that row. restoreAll now requires that row BEFORE
// the transaction opens; extra non-'app' keys stay allowed
// (inert, as before).
describe('restoreAll settings app row presence gate (bay-restore-settings-app-row)', () => {
  type Rows = Record<string, unknown>[];

  function baseDump(): Record<string, unknown> {
    const src = new Store(':memory:');
    const wh = src.createWarehouse('Probe Warehouse', 30, 20, 6);
    const a = src.createLocation({
      warehouseId: wh.id!, code: 'A-03-04-05', zone: 'A', aisle: 3, shelf: 4, position: 5,
      x: 0, y: 0, z: 0, capacity: 100,
    });
    const item = src.createInvItem({ sku: 'PROBE-1', name: 'Probe Item', description: '', unit: 'ea', weight: '10 lb', customer: 'Acme', project: 'Alpha' });
    const pal = src.createPallet('PAL-1', a.id!, 0, 0, 0);
    src.createBox('BOX-1', pal.id!, a.id!, 0, 0, 0);
    src.recordMovement({ type: 'entry', itemId: item.id!, quantity: 10, toLocationId: a.id! });
    src.createBol({
      bolNumber: 'BOL-00091', template: 'warehouse', date: '2026-01-15',
      shipFrom: 'Warehouse A', deliveryAddress: '1 Main St', requestBy: 'Jane',
      items: [
        { quantity: 1, modelDescription: 'Widget X', rrNumber: '9912', weight: '10 lb' },
        { quantity: 2, modelDescription: 'Widget Y', rrNumber: '9913', weight: '5 lb' },
      ],
    } as never);
    const s = src.getSettings();
    s.brandName = 'Probe Brand XYZ';
    src.saveSettings(s);
    return src.dumpAll() as Record<string, unknown>;
  }

  function dstStore(): Store {
    const dst = new Store(':memory:');
    const wh = dst.createWarehouse('Dst Warehouse', 30, 20, 6);
    dst.createLocation({
      warehouseId: wh.id!, code: 'C-03-04-05', zone: 'C', aisle: 3, shelf: 4, position: 5,
      x: 0, y: 0, z: 0, capacity: 100,
    });
    const s = dst.getSettings();
    s.brandName = 'Dst Brand';
    dst.saveSettings(s);
    return dst;
  }

  function snapshot(dst: Store): string {
    const d = dst.dumpAll() as Record<string, unknown>;
    return JSON.stringify([d.settings, d.bol_items, d.bol_history, d.inv_history, d.inv_stock, d.templates, d.inv_locations]);
  }

  function expectMissingRejected(mutate: (dump: Record<string, unknown>) => void) {
    const dump = baseDump();
    mutate(dump);
    const dst = dstStore();
    const before = snapshot(dst);
    expect(() => dst.restoreAll(dump)).toThrow(/settings "app" row is missing from the backup\./);
    expect(snapshot(dst)).toEqual(before);
    expect(dst.getSettings().brandName).toEqual('Dst Brand');
  }

  it('restore accepts the exact house dump and applies its brandName', () => {
    const dst = dstStore();
    dst.restoreAll(baseDump());
    expect(dst.getSettings().brandName).toEqual('Probe Brand XYZ');
  });

  it('restore rejects an empty settings array and leaves the destination untouched', () => {
    expectMissingRejected((dump) => { dump.settings = []; });
  });

  it('restore rejects a padded app key and leaves the destination untouched', () => {
    expectMissingRejected((dump) => { (dump.settings as Rows)[0].key = ' app '; });
  });

  it('restore rejects a renamed app key and leaves the destination untouched', () => {
    expectMissingRejected((dump) => { (dump.settings as Rows)[0].key = 'config'; });
  });

  it('restore rejects an uppercased app key and leaves the destination untouched', () => {
    expectMissingRejected((dump) => { (dump.settings as Rows)[0].key = 'APP'; });
  });

  it('restore rejects a backup carrying only an inert key and leaves the destination untouched', () => {
    expectMissingRejected((dump) => { dump.settings = [{ key: 'other', value: 'x' }]; });
  });

  it('restore accepts the app row plus an extra inert key and applies its brandName', () => {
    const dump = baseDump();
    (dump.settings as Rows).push({ key: 'other', value: 'x' });
    const dst = dstStore();
    dst.restoreAll(dump);
    expect(dst.getSettings().brandName).toEqual('Probe Brand XYZ');
  });

  it('restore rejects a non-object settings row as a missing app row and leaves the destination untouched', () => {
    expectMissingRejected((dump) => { dump.settings = ['garbage']; });
  });
});
