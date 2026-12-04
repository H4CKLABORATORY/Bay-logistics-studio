import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/db';
import { validateInvHistoryActionRecord } from '../src/shared/validation';

// bay-restore-inv-history-action-set: the restore loop for
// inv_history checked each row only with
// validateInvHistoryRecord (entity_type and action as
// non-blank text, entity_id a positive integer), so a pair
// (entity_type, action) the house never writes was never
// checked. Probe measured against the real Store: an
// entity_type of 'warehouse' with action 'created', a
// 'movement' with action 'created', a 'location' with
// action 'entry' and a 'movement' with action 'teleported'
// all restored with NO rejection and read back verbatim
// through listInvHistory. The house writes exactly two
// pairs: logInvHistory is called only from createLocation
// ('location', 'created') and from recordMovement
// ('movement', the movement type 'entry' / 'exit' /
// 'move'), so no backup the house produces can carry
// another pair. Boundary: a non-text / absent / null /
// blank entity_type or action stays to
// validateInvHistoryRecord in the same loop, exactly as
// before.
describe('restoreAll inventory history entity/action pair gate (bay-restore-inv-history-action-set)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    const wh = src.createWarehouse('Seed Warehouse', 30, 20, 6);
    const a = src.createLocation({
      warehouseId: wh.id!, code: 'A-03-04-05', zone: 'A', aisle: 3, shelf: 4, position: 5,
      x: 0, y: 0, z: 0, capacity: 100,
    });
    const b = src.createLocation({
      warehouseId: wh.id!, code: 'B-03-04-05', zone: 'B', aisle: 3, shelf: 4, position: 5,
      x: 1, y: 0, z: 0, capacity: 100,
    });
    const item = src.createInvItem({ sku: 'SEED-1', name: 'Seed Item', description: '', unit: 'ea', weight: '10 lb', customer: 'Acme', project: 'Alpha' });
    src.recordMovement({ type: 'entry', itemId: item.id!, quantity: 10, toLocationId: a.id! });
    src.recordMovement({ type: 'move', itemId: item.id!, quantity: 4, fromLocationId: a.id!, toLocationId: b.id! });
    src.recordMovement({ type: 'exit', itemId: item.id!, quantity: 2, fromLocationId: b.id! });
    return src;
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

  function rows(dump: Record<string, unknown>): Record<string, unknown>[] {
    return dump.inv_history as Record<string, unknown>[];
  }

  it('validator accepts the location + created house pair', () => {
    expect(validateInvHistoryActionRecord({ entity_type: 'location', action: 'created' })).toEqual([]);
  });

  it('validator accepts each movement house pair (entry / exit / move)', () => {
    for (const action of ['entry', 'exit', 'move']) {
      expect(validateInvHistoryActionRecord({ entity_type: 'movement', action })).toEqual([]);
    }
  });

  it('validator rejects a foreign entity type', () => {
    expect(validateInvHistoryActionRecord({ entity_type: 'warehouse', action: 'created' }))
      .toEqual(['Inventory history entity type must be one of: location, movement.']);
  });

  it('validator rejects a location with a movement action', () => {
    expect(validateInvHistoryActionRecord({ entity_type: 'location', action: 'entry' }))
      .toEqual(['Inventory history action for a location must be: created.']);
  });

  it('validator rejects a movement with the location action', () => {
    expect(validateInvHistoryActionRecord({ entity_type: 'movement', action: 'created' }))
      .toEqual(['Inventory history action for a movement must be one of: entry, exit, move.']);
  });

  it('validator rejects a movement with a foreign action', () => {
    expect(validateInvHistoryActionRecord({ entity_type: 'movement', action: 'teleported' }))
      .toEqual(['Inventory history action for a movement must be one of: entry, exit, move.']);
  });

  it('validator leaves non-text / absent / blank values to validateInvHistoryRecord', () => {
    expect(validateInvHistoryActionRecord({})).toEqual([]);
    expect(validateInvHistoryActionRecord({ entity_type: null, action: null })).toEqual([]);
    expect(validateInvHistoryActionRecord({ entity_type: 42, action: 42 })).toEqual([]);
    expect(validateInvHistoryActionRecord({ entity_type: '', action: '' })).toEqual([]);
    expect(validateInvHistoryActionRecord({ entity_type: 'location', action: '' })).toEqual([]);
    expect(validateInvHistoryActionRecord({ entity_type: 'movement', action: 42 })).toEqual([]);
  });

  it('restore rejects a foreign entity type with its message and leaves the destination untouched', () => {
    const dst = dstStore();
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    rows(dump).find((r) => r.entity_type === 'location')!.entity_type = 'warehouse';
    expect(() => dst.restoreAll(dump)).toThrow(/Backup rejected: invalid inventory history row in backup: Inventory history entity type must be one of: location, movement\./);
    const pairs = dst.listInvHistory(200).map((h) => `${h.entityType}:${h.action}`);
    expect(pairs).toContain('location:created');
    expect(pairs).not.toContain('warehouse:created');
  });

  it('restore rejects crossed pairs (movement + created, location + entry) with their messages', () => {
    const dumpA = seededStore().dumpAll() as Record<string, unknown>;
    rows(dumpA).find((r) => r.entity_type === 'movement')!.action = 'created';
    expect(() => new Store(':memory:').restoreAll(dumpA)).toThrow(/Inventory history action for a movement must be one of: entry, exit, move\./);
    const dumpB = seededStore().dumpAll() as Record<string, unknown>;
    rows(dumpB).find((r) => r.entity_type === 'location')!.action = 'entry';
    expect(() => new Store(':memory:').restoreAll(dumpB)).toThrow(/Inventory history action for a location must be: created\./);
  });

  it('restore rejects a movement with a foreign action and leaves the destination untouched', () => {
    const dst = dstStore();
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    rows(dump).find((r) => r.entity_type === 'movement')!.action = 'teleported';
    expect(() => dst.restoreAll(dump)).toThrow(/Inventory history action for a movement must be one of: entry, exit, move\./);
    const pairs = dst.listInvHistory(200).map((h) => `${h.entityType}:${h.action}`);
    expect(pairs).toContain('location:created');
    expect(pairs).not.toContain('movement:teleported');
  });

  it('restore accepts the exact house dump (location created + movement entry / move / exit)', () => {
    const src = seededStore();
    const dump = src.dumpAll() as Record<string, unknown>;
    const dst = new Store(':memory:');
    dst.restoreAll(dump);
    const pairs = dst.listInvHistory(200).map((h) => `${h.entityType}:${h.action}`);
    expect(pairs).toContain('location:created');
    expect(pairs).toContain('movement:entry');
    expect(pairs).toContain('movement:move');
    expect(pairs).toContain('movement:exit');
  });
});
