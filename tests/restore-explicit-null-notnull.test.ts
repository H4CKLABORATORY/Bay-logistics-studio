import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/db';
import { validateBolHistoryRecord, validateInvHistoryRecord, validateStockRecord, validateTemplateRecord } from '../src/shared/validation';

// bay-restore-explicit-null-notnull: the restore validators
// treated an explicit null like an absent column
// (v !== undefined && v !== null meant valid), but the restore
// insert binds only ABSENT columns to the schema defaults — a
// present null is bound as NULL and violated the NOT NULL
// columns that carry a DEFAULT, falling only to the raw
// "NOT NULL constraint failed" error inside the transaction,
// naming neither the row nor the rule. Probe measured against
// the real Store, one field nulled per case on the exact house
// dump: inv_stock.quantity / pallet_id / box_id,
// bol_history.username, inv_history.username, the three
// templates flags and inv_locations.capacity all fell to the
// raw error. An explicit null now fails the same gate (and
// message) as any other invalid value for that field; only a
// truly absent column falls to the schema default (0 / '').
// Boundary: validateLocationCapacity keeps treating null as
// "no limit given" — it is the input gate; the capacity check
// for a backup lives in the restore loop in db.ts.
describe('restoreAll explicit-null gate (bay-restore-explicit-null-notnull)', () => {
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
    return src.dumpAll() as Record<string, unknown>;
  }

  function dstStore(): Store {
    const dst = new Store(':memory:');
    const wh = dst.createWarehouse('Dst Warehouse', 30, 20, 6);
    dst.createLocation({
      warehouseId: wh.id!, code: 'C-03-04-05', zone: 'C', aisle: 3, shelf: 4, position: 5,
      x: 0, y: 0, z: 0, capacity: 100,
    });
    return dst;
  }

  function snapshot(dst: Store): string {
    const d = dst.dumpAll() as Record<string, unknown>;
    return JSON.stringify([d.bol_items, d.bol_history, d.inv_history, d.inv_stock, d.templates, d.inv_locations]);
  }

  function expectNullRejected(table: string, field: string, pattern: RegExp) {
    const dump = baseDump();
    (dump[table] as Rows)[0][field] = null;
    const dst = dstStore();
    const before = snapshot(dst);
    expect(() => dst.restoreAll(dump)).toThrow(pattern);
    expect(() => dst.restoreAll(dump)).not.toThrow(/NOT NULL constraint failed/);
    expect(snapshot(dst)).toEqual(before);
  }

  it('restore accepts the exact house dump', () => {
    const dst = dstStore();
    dst.restoreAll(baseDump());
    const d = dst.dumpAll() as Record<string, unknown>;
    expect((d.inv_stock as Rows)[0].quantity).toEqual(10);
    expect(dst.getBol(1)?.items.map((i) => i.modelDescription)).toEqual(['Widget X', 'Widget Y']);
  });

  it('restore rejects a null stock quantity with its message and leaves the destination untouched', () => {
    expectNullRejected('inv_stock', 'quantity', /Backup rejected: invalid stock row in backup: Stock quantity must be a whole number of 0 or more\./);
  });

  it('restore rejects a null stock pallet id with its message and leaves the destination untouched', () => {
    expectNullRejected('inv_stock', 'pallet_id', /Backup rejected: invalid stock row in backup: Stock pallet id must be a whole number of 0 or more when given\./);
  });

  it('restore rejects a null stock box id with its message and leaves the destination untouched', () => {
    expectNullRejected('inv_stock', 'box_id', /Backup rejected: invalid stock row in backup: Stock box id must be a whole number of 0 or more when given\./);
  });

  it('restore rejects a null BOL history username with its message and leaves the destination untouched', () => {
    expectNullRejected('bol_history', 'username', /Backup rejected: invalid BOL history row in backup: BOL history username must be text\./);
  });

  it('restore rejects a null inventory history username with its message and leaves the destination untouched', () => {
    expectNullRejected('inv_history', 'username', /Backup rejected: invalid inventory history row in backup: Inventory history username must be text\./);
  });

  it('restore rejects a null template warehouse-checks flag with its message and leaves the destination untouched', () => {
    expectNullRejected('templates', 'has_warehouse_checks', /Backup rejected: invalid template in backup: Template Warehouse checks flag must be 0 or 1\./);
  });

  it('restore rejects a null template internal-signatures flag with its message and leaves the destination untouched', () => {
    expectNullRejected('templates', 'has_internal_signatures', /Backup rejected: invalid template in backup: Template Internal signatures flag must be 0 or 1\./);
  });

  it('restore rejects a null template delivery-receipt flag with its message and leaves the destination untouched', () => {
    expectNullRejected('templates', 'has_delivery_receipt', /Backup rejected: invalid template in backup: Template Delivery receipt flag must be 0 or 1\./);
  });

  it('restore rejects a null location capacity with its message and leaves the destination untouched', () => {
    expectNullRejected('inv_locations', 'capacity', /Backup rejected: invalid location in backup: Location capacity must be a whole number of 0 or more \(0 means no limit\)\./);
  });

  it('restore accepts the same fields absent and falls back to the schema defaults', () => {
    const dump = baseDump();
    const stock = (dump.inv_stock as Rows)[0];
    delete stock.quantity; delete stock.pallet_id; delete stock.box_id;
    delete (dump.bol_history as Rows)[0].username;
    for (const row of dump.inv_history as Rows) delete row.username;
    const tpl = (dump.templates as Rows)[0];
    delete tpl.has_warehouse_checks;
    const loc = (dump.inv_locations as Rows)[0];
    const locId = loc.id;
    delete loc.capacity;
    const dst = dstStore();
    dst.restoreAll(dump);
    const d = dst.dumpAll() as Record<string, unknown>;
    const storedStock = (d.inv_stock as Rows)[0];
    expect([storedStock.quantity, storedStock.pallet_id, storedStock.box_id]).toEqual([0, 0, 0]);
    expect((d.bol_history as Rows)[0].username).toEqual('');
    for (const row of d.inv_history as Rows) expect(row.username).toEqual('');
    expect((d.templates as Rows).find((r) => r.key === tpl.key)?.has_warehouse_checks).toEqual(0);
    expect((d.inv_locations as Rows).find((r) => r.id === locId)?.capacity).toEqual(0);
  });

  it('validators reject an explicit null while an absent field stays valid', () => {
    expect(validateStockRecord({ item_id: 1, location_id: 2, quantity: null })).toEqual(['Stock quantity must be a whole number of 0 or more.']);
    expect(validateStockRecord({ item_id: 1, location_id: 2, pallet_id: null })).toEqual(['Stock pallet id must be a whole number of 0 or more when given.']);
    expect(validateStockRecord({ item_id: 1, location_id: 2, box_id: null })).toEqual(['Stock box id must be a whole number of 0 or more when given.']);
    expect(validateStockRecord({ item_id: 1, location_id: 2 })).toEqual([]);
    expect(validateBolHistoryRecord({ bol_id: 1, bol_number: 'BOL-1', action: 'created', username: null })).toEqual(['BOL history username must be text.']);
    expect(validateBolHistoryRecord({ bol_id: 1, bol_number: 'BOL-1', action: 'created' })).toEqual([]);
    expect(validateInvHistoryRecord({ entity_type: 'location', entity_id: 1, action: 'created', username: null })).toEqual(['Inventory history username must be text.']);
    expect(validateInvHistoryRecord({ entity_type: 'location', entity_id: 1, action: 'created' })).toEqual([]);
    const tpl = (baseDump().templates as Rows)[0];
    expect(validateTemplateRecord({ ...tpl, has_warehouse_checks: null })).toEqual(['Template Warehouse checks flag must be 0 or 1.']);
    const absent = { ...tpl };
    delete absent.has_warehouse_checks;
    expect(validateTemplateRecord(absent)).toEqual([]);
  });
});
