import { describe, expect, it, beforeEach } from 'vitest';
import { Store } from '../src/main/db';
import { blankBol } from '../src/shared/types';
import { buildLocationCode, parseLocationCode, validateFiniteCoords, validateLocationCapacity, validateLocationCode, validateMovementInput, validateOptionalPositiveId, validateSku } from '../src/shared/inventory';

function freshStore() {
  return new Store(':memory:');
}

function makeItem(store: Store, sku = 'HOOK-5T') {
  return store.createInvItem({ sku, name: 'Crane Hook 5T', description: '', unit: 'ea', weight: '150 lbs', customer: 'Acme Corp', project: 'Bay 3' });
}

describe('location codes', () => {
  it('accepts A-01-02-03 and parses its parts', () => {
    expect(validateLocationCode('A-01-02-03')).toEqual([]);
    expect(parseLocationCode('A-01-02-03')).toEqual({ zone: 'A', aisle: 1, shelf: 2, position: 3 });
  });
  it('rejects malformed codes', () => {
    expect(validateLocationCode('A-1-2-3').length).toBeGreaterThan(0);
    expect(validateLocationCode('a10203').length).toBeGreaterThan(0);
    expect(validateLocationCode('').length).toBeGreaterThan(0);
    expect(validateLocationCode('A-01-02').length).toBeGreaterThan(0);
  });
  it('buildLocationCode round-trips through parseLocationCode', () => {
    expect(parseLocationCode(buildLocationCode('B', 2, 3, 4))).toEqual({ zone: 'B', aisle: 2, shelf: 3, position: 4 });
  });
  it('pallet/box coordinates must be finite numbers, not just typeof number', () => {
    // The IPC gate used to check only typeof: NaN and Infinity pass typeof,
    // Infinity was stored as a non-finite 3D position and NaN died as a raw
    // SQLite NOT NULL error. Location coordinates already required finite.
    expect(validateFiniteCoords('Pallet', 1, 2, 3)).toEqual([]);
    expect(validateFiniteCoords('Box', 0, -1.5, 2.25)).toEqual([]);
    expect(validateFiniteCoords('Pallet', NaN, 0, 0).some((e) => /Pallet x coordinate must be a finite number/.test(e))).toBe(true);
    expect(validateFiniteCoords('Box', 0, Infinity, 0).some((e) => /Box y coordinate/.test(e))).toBe(true);
    expect(validateFiniteCoords('Box', 0, 0, -Infinity).some((e) => /Box z coordinate/.test(e))).toBe(true);
    expect(validateFiniteCoords('Pallet', '1' as never, 0, 0).length).toBeGreaterThan(0);
    expect(validateFiniteCoords('Pallet', NaN, Infinity, 0).length).toBe(2);
  });
  it('pallet/box optional ids must be positive integers when given', () => {
    // The IPC handlers used to pass locationId/palletId through Number(...)
    // with no rule: -3 and 2.5 reached the Store and exploded as a raw
    // FOREIGN KEY error, and NaN was bound as NULL, silently dropping the
    // caller's reference. Movements already applied this rule to their ids.
    expect(validateOptionalPositiveId('Pallet location id', null)).toEqual([]);
    expect(validateOptionalPositiveId('Box pallet id', undefined)).toEqual([]);
    expect(validateOptionalPositiveId('Pallet location id', 1)).toEqual([]);
    expect(validateOptionalPositiveId('Box location id', 42)).toEqual([]);
    expect(validateOptionalPositiveId('Pallet location id', -3)).toEqual(['Pallet location id must be a positive integer when given.']);
    expect(validateOptionalPositiveId('Box pallet id', 2.5)).toEqual(['Box pallet id must be a positive integer when given.']);
    expect(validateOptionalPositiveId('Box location id', 0).length).toBe(1);
    expect(validateOptionalPositiveId('Box pallet id', NaN).length).toBe(1);
    expect(validateOptionalPositiveId('Pallet location id', '3' as never).length).toBe(1);
  });
  it('location capacity must be a whole number of 0 or more when given', () => {
    // The location-create IPC handler used to pass capacity through with
    // no rule: -5, 2.5 and Infinity were stored verbatim (SQLite affinity
    // keeps 2.5 in an INTEGER column) and NaN died as a raw NOT NULL error.
    // 0 is valid: it means no limit (the dashboard only flags capacity > 0),
    // and a missing capacity is valid because the Store defaults it to 0.
    expect(validateLocationCapacity(undefined)).toEqual([]);
    expect(validateLocationCapacity(null)).toEqual([]);
    expect(validateLocationCapacity(0)).toEqual([]);
    expect(validateLocationCapacity(100)).toEqual([]);
    expect(validateLocationCapacity(-5)).toEqual(['Location capacity must be a whole number of 0 or more (0 means no limit).']);
    expect(validateLocationCapacity(2.5).length).toBe(1);
    expect(validateLocationCapacity(NaN).length).toBe(1);
    expect(validateLocationCapacity(Infinity).length).toBe(1);
    expect(validateLocationCapacity('100' as never).length).toBe(1);
  });
  it('rejects bad SKUs', () => {
    expect(validateSku('HOOK-5T')).toEqual([]);
    expect(validateSku('bad sku!').length).toBeGreaterThan(0);
    expect(validateSku('').length).toBeGreaterThan(0);
  });
});

describe('inventory store', () => {
  let store: Store;
  beforeEach(() => { store = freshStore(); });

  it('seeds a default warehouse and a starter location grid', () => {
    expect(store.listWarehouses().length).toBeGreaterThanOrEqual(1);
    expect(store.listWarehouses()[0].name).toBe('Main Warehouse');
    expect(store.listLocations().length).toBe(12);
    expect(store.getLocationByCode('A-01-01-01')).not.toBeNull();
  });

  it('rejects a duplicate SKU and a duplicate location code (UNIQUE)', () => {
    makeItem(store);
    expect(() => makeItem(store)).toThrow();
    const wh = store.listWarehouses()[0];
    expect(() => store.createLocation({
      warehouseId: wh.id!, code: 'A-01-01-01', zone: 'A', aisle: 1, shelf: 1, position: 1, x: 1, y: 1, z: 1, capacity: 10,
    })).toThrow();
  });

  it('entry adds stock, move transfers it, exit removes it', () => {
    const item = makeItem(store);
    const locs = store.listLocations();
    const a = locs[0]; const b = locs[1];
    store.recordMovement({ type: 'entry', itemId: item.id!, quantity: 10, toLocationId: a.id! });
    expect(store.getStockQty(item.id!, a.id!)).toBe(10);
    store.recordMovement({ type: 'move', itemId: item.id!, quantity: 4, fromLocationId: a.id!, toLocationId: b.id! });
    expect(store.getStockQty(item.id!, a.id!)).toBe(6);
    expect(store.getStockQty(item.id!, b.id!)).toBe(4);
    store.recordMovement({ type: 'exit', itemId: item.id!, quantity: 2, fromLocationId: b.id! });
    expect(store.getStockQty(item.id!, b.id!)).toBe(2);
    expect(store.listMovements().length).toBe(3);
    expect(store.listInvHistory().length).toBeGreaterThanOrEqual(3);
  });

  it('rejects a move/exit with insufficient stock and leaves stock unchanged (atomic)', () => {
    const item = makeItem(store);
    const locs = store.listLocations();
    const a = locs[0]; const b = locs[1];
    store.recordMovement({ type: 'entry', itemId: item.id!, quantity: 3, toLocationId: a.id! });
    expect(() => store.recordMovement({ type: 'move', itemId: item.id!, quantity: 5, fromLocationId: a.id!, toLocationId: b.id! })).toThrow(/Insufficient stock/);
    expect(store.getStockQty(item.id!, a.id!)).toBe(3);
    expect(store.getStockQty(item.id!, b.id!)).toBe(0);
    expect(() => store.recordMovement({ type: 'exit', itemId: item.id!, quantity: 99, fromLocationId: a.id! })).toThrow(/Insufficient stock/);
    expect(store.getStockQty(item.id!, a.id!)).toBe(3);
  });

  it('validates movement input before touching the DB', () => {
    expect(validateMovementInput({ type: 'entry', itemId: 1, quantity: 1 }).length).toBeGreaterThan(0); // no destination
    expect(validateMovementInput({ type: 'move', itemId: 1, quantity: 1, fromLocationId: 2, toLocationId: 2 }).length).toBeGreaterThan(0); // same loc
    expect(validateMovementInput({ type: 'exit', itemId: 1, quantity: 0, fromLocationId: 2 }).length).toBeGreaterThan(0);
    expect(validateMovementInput({ type: 'entry', itemId: 1, quantity: 2, toLocationId: 3 })).toEqual([]);
  });

  it('rejects negative or fractional location ids, not just missing ones', () => {
    // itemId and bolId were already held to positive integers in the same
    // validator; the location ids were only checked for presence, so -3
    // and 2.5 passed the pure gate.
    expect(validateMovementInput({ type: 'entry', itemId: 1, quantity: 1, toLocationId: -3 }).some((e) => /Destination location id/.test(e))).toBe(true);
    expect(validateMovementInput({ type: 'entry', itemId: 1, quantity: 1, toLocationId: 2.5 }).some((e) => /Destination location id/.test(e))).toBe(true);
    expect(validateMovementInput({ type: 'exit', itemId: 1, quantity: 1, fromLocationId: -1 }).some((e) => /Source location id/.test(e))).toBe(true);
    expect(validateMovementInput({ type: 'move', itemId: 1, quantity: 1, fromLocationId: 1.5, toLocationId: 2 }).some((e) => /Source location id/.test(e))).toBe(true);
    expect(validateMovementInput({ type: 'move', itemId: 1, quantity: 1, fromLocationId: 2, toLocationId: 3 })).toEqual([]);
  });

  it('rejects a movement linked to a nonexistent BOL', () => {
    const item = makeItem(store);
    const a = store.listLocations()[0];
    expect(() => store.recordMovement({ type: 'entry', itemId: item.id!, quantity: 1, toLocationId: a.id!, bolId: 99999 })).toThrow(/BOL id 99999 not found/);
  });

  it('the Store itself rejects malformed movements (pieza bay-movement-store-gate)', () => {
    // validateMovementInput used to run only in the IPC handler, so a
    // direct Store call stored a fractional quantity as fractional
    // stock, wrote phantom rows for an entry with no destination and
    // for a move onto itself, and let 0 / a bogus type die as raw
    // SQLite CHECK errors. The Store now applies its own gate first.
    const item = makeItem(store);
    const a = store.listLocations()[0];
    expect(() => store.recordMovement({ type: 'entry', itemId: item.id!, quantity: 2.5, toLocationId: a.id! })).toThrow(/Quantity must be a whole number greater than 0/);
    expect(() => store.recordMovement({ type: 'entry', itemId: item.id!, quantity: 0, toLocationId: a.id! })).toThrow(/Quantity must be a whole number greater than 0/);
    expect(() => store.recordMovement({ type: 'garbage' as never, itemId: item.id!, quantity: 1, toLocationId: a.id! })).toThrow(/Movement type must be entry, exit or move/);
    expect(() => store.recordMovement({ type: 'entry', itemId: item.id!, quantity: 3 })).toThrow(/Entry needs a destination location/);
    expect(() => store.recordMovement({ type: 'exit', itemId: item.id!, quantity: 1 })).toThrow(/Exit needs a source location/);
    store.recordMovement({ type: 'entry', itemId: item.id!, quantity: 5, toLocationId: a.id! });
    expect(() => store.recordMovement({ type: 'move', itemId: item.id!, quantity: 2, fromLocationId: a.id!, toLocationId: a.id! })).toThrow(/Move source and destination must be different locations/);
    // None of the rejected calls wrote a row or moved stock: only the
    // one valid entry exists.
    expect(store.listMovements()).toHaveLength(1);
    expect(store.getStockQty(item.id!, a.id!)).toBe(5);
  });

  it('the Store itself rejects malformed warehouses (pieza bay-warehouse-store-gate)', () => {
    // validateWarehouseDims used to run only in the IPC handlers, so a
    // direct Store call stored a blank name and negative, zero and
    // over-1000 dimensions verbatim, and NaN died as a raw SQLite
    // NOT NULL error. The Store now applies its own gate first.
    expect(() => store.createWarehouse('', 10, 10, 10)).toThrow(/Warehouse name is required/);
    expect(() => store.createWarehouse('   ', 10, 10, 10)).toThrow(/Warehouse name is required/);
    expect(() => store.createWarehouse('Neg', -5, 10, 10)).toThrow(/widthM must be a number between 0 and 1000 metres/);
    expect(() => store.createWarehouse('Zero', 10, 0, 10)).toThrow(/depthM must be a number between 0 and 1000 metres/);
    expect(() => store.createWarehouse('Huge', 10, 10, 2000)).toThrow(/heightM must be a number between 0 and 1000 metres/);
    expect(() => store.createWarehouse('NanW', NaN, 10, 10)).toThrow(/widthM must be a number between 0 and 1000 metres/);
    expect(() => store.createWarehouse('InfW', 10, Infinity, 10)).toThrow(/depthM must be a number between 0 and 1000 metres/);
    // None of the rejected calls wrote a row: only the seeded warehouse exists.
    expect(store.listWarehouses()).toHaveLength(1);
    // A valid create and update still work, and a bad update is rejected
    // before writing, leaving the stored dimensions intact.
    const w = store.createWarehouse('Gate WH', 20, 30, 8);
    expect(w).toMatchObject({ name: 'Gate WH', widthM: 20, depthM: 30, heightM: 8 });
    expect(() => store.updateWarehouse(w.id!, -3, 10, 10)).toThrow(/widthM must be a number between 0 and 1000 metres/);
    expect(() => store.updateWarehouse(w.id!, 10, 10, NaN)).toThrow(/heightM must be a number between 0 and 1000 metres/);
    expect(store.getWarehouse(w.id!)).toMatchObject({ widthM: 20, depthM: 30, heightM: 8 });
    expect(store.updateWarehouse(w.id!, 25, 30, 8).widthM).toBe(25);
    // Not-found still comes before the dims gate on update.
    expect(() => store.updateWarehouse(99999, -3, 10, 10)).toThrow(/Warehouse id 99999 not found/);
  });

  it('RR search finds the BOL, its line item, and BOL-linked movements', () => {
    const bol = store.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-00991', shipFrom: 'Warehouse A',
      deliveryAddress: '123 Main St', requestBy: 'Jane Doe',
      items: [{ quantity: 2, modelDescription: 'CRANE HOOK 5T', rrNumber: '9912', weight: '150 lbs' }],
    });
    const item = makeItem(store);
    const a = store.listLocations()[0];
    store.recordMovement({ type: 'entry', itemId: item.id!, quantity: 2, toLocationId: a.id!, bolId: bol.id!, rrNumber: '9912' });
    const res = store.searchInventory('9912');
    expect(res.bols.map((b) => b.bolNumber)).toContain('BOL-00991');
    expect(res.bols[0].rrNumber).toBe('9912');
    expect(res.movements.length).toBeGreaterThanOrEqual(1);
    expect(res.movements[0].bolNumber).toBe('BOL-00991');
  });

  it('search finds items by SKU, client and project', () => {
    makeItem(store);
    expect(store.searchInventory('HOOK-5T').items.length).toBe(1);
    expect(store.searchInventory('Acme Corp').items.length).toBe(1);
    expect(store.searchInventory('Bay 3').items.length).toBe(1);
    expect(store.searchInventory('no-such-thing').items.length).toBe(0);
  });
});


describe('create structure references (bay-create-structure-references)', () => {
  // The IPC gates check each id's SHAPE (positive integer when given),
  // but the Store create routes never checked EXISTENCE: measured
  // against the real Store, a location with warehouse_id 999, a pallet
  // with location_id 999 and a box with pallet_id / location_id 999
  // all fell only to the raw "FOREIGN KEY constraint failed".
  // recordMovement already checks its references up front; these
  // tests pin the same treatment for the structure create routes.
  function seeded() {
    const store = freshStore();
    const wh = store.createWarehouse('Refs Warehouse', 30, 20, 6);
    const loc = store.createLocation({
      warehouseId: wh.id!, code: 'C-03-04-05', zone: 'C', aisle: 3, shelf: 4, position: 5,
      x: 0, y: 0, z: 0, capacity: 10,
    });
    const pallet = store.createPallet('PAL-REFS', loc.id!, 0, 0, 0);
    return { store, wh, loc, pallet };
  }

  it('rejects a location whose warehouse does not exist, inserting nothing', () => {
    const { store } = seeded();
    const before = store.listLocations().length;
    expect(() => store.createLocation({
      warehouseId: 999, code: 'D-03-04-05', zone: 'D', aisle: 3, shelf: 4, position: 5,
      x: 0, y: 0, z: 0, capacity: 10,
    })).toThrow('Warehouse id 999 not found');
    expect(store.listLocations().length).toBe(before);
  });

  it('rejects a pallet whose location does not exist, inserting nothing', () => {
    const { store } = seeded();
    const before = store.listPallets().length;
    expect(() => store.createPallet('PAL-DANGLE', 999, 0, 0, 0)).toThrow('Location id 999 not found');
    expect(store.listPallets().length).toBe(before);
  });

  it('rejects a box whose pallet or location does not exist, inserting nothing', () => {
    const { store } = seeded();
    const before = store.listBoxes().length;
    expect(() => store.createBox('BOX-DANGLE-P', 999, null, 0, 0, 0)).toThrow('Pallet id 999 not found');
    expect(() => store.createBox('BOX-DANGLE-L', null, 999, 0, 0, 0)).toThrow('Location id 999 not found');
    expect(store.listBoxes().length).toBe(before);
  });

  it('keeps null links and valid references working', () => {
    const { store, loc, pallet } = seeded();
    const loose = store.createPallet('PAL-LOOSE', null, 1, 2, 3);
    expect(loose.locationId).toBeNull();
    const box = store.createBox('BOX-REFS', pallet.id!, loc.id!, 0, 0, 0);
    expect(box.palletId).toBe(pallet.id);
    expect(box.locationId).toBe(loc.id);
    expect(store.getPallet(pallet.id!)?.code).toBe('PAL-REFS');
    expect(store.getBox(box.id!)?.code).toBe('BOX-REFS');
  });
});

describe('create unique duplicates (bay-create-unique-duplicates)', () => {
  // The five inventory UNIQUE keys (warehouses.name, inv_locations.code,
  // inv_items.sku, inv_pallets.code, inv_boxes.code) were not checked on
  // the live create routes: measured against the real Store, a second
  // create with the same value fell only to the raw "UNIQUE constraint
  // failed: ...". createUser already gives usernames the "is already
  // taken." treatment; these tests pin the same for the five keys.
  function seeded() {
    const store = freshStore();
    const wh = store.createWarehouse('Dup Warehouse', 30, 20, 6);
    const loc = store.createLocation({
      warehouseId: wh.id!, code: 'E-03-04-05', zone: 'E', aisle: 3, shelf: 4, position: 5,
      x: 0, y: 0, z: 0, capacity: 10,
    });
    return { store, wh, loc };
  }

  it('rejects a duplicate warehouse name, inserting nothing', () => {
    const { store } = seeded();
    const before = store.listWarehouses().length;
    expect(() => store.createWarehouse('Dup Warehouse', 10, 10, 3)).toThrow('Warehouse name "Dup Warehouse" is already taken.');
    expect(store.listWarehouses().length).toBe(before);
  });

  it('rejects a duplicate location code, inserting nothing', () => {
    const { store, wh } = seeded();
    const before = store.listLocations().length;
    expect(() => store.createLocation({
      warehouseId: wh.id!, code: 'E-03-04-05', zone: 'E', aisle: 9, shelf: 9, position: 9,
      x: 0, y: 0, z: 0, capacity: 10,
    })).toThrow('Location code "E-03-04-05" is already taken.');
    expect(store.listLocations().length).toBe(before);
  });

  it('rejects a duplicate inventory item SKU, inserting nothing', () => {
    const { store } = seeded();
    makeItem(store, 'DUP-SKU');
    const before = store.listInvItems().length;
    expect(() => makeItem(store, 'DUP-SKU')).toThrow('Inventory item SKU "DUP-SKU" is already taken.');
    expect(store.listInvItems().length).toBe(before);
  });

  it('rejects a duplicate pallet code, inserting nothing', () => {
    const { store, loc } = seeded();
    store.createPallet('PAL-DUP', loc.id!, 0, 0, 0);
    const before = store.listPallets().length;
    expect(() => store.createPallet('PAL-DUP', null, 0, 0, 0)).toThrow('Pallet code "PAL-DUP" is already taken.');
    expect(store.listPallets().length).toBe(before);
  });

  it('rejects a duplicate box code, inserting nothing', () => {
    const { store } = seeded();
    store.createBox('BOX-DUP', null, null, 0, 0, 0);
    const before = store.listBoxes().length;
    expect(() => store.createBox('BOX-DUP', null, null, 0, 0, 0)).toThrow('Box code "BOX-DUP" is already taken.');
    expect(store.listBoxes().length).toBe(before);
  });

  it('keeps distinct values and case variants working (exact UNIQUE semantics)', () => {
    const { store, wh } = seeded();
    // warehouses.name has no COLLATE NOCASE: a case variant is a
    // different name for the schema, as the restore gate already pins.
    const variant = store.createWarehouse('dup warehouse', 30, 20, 6);
    expect(variant.name).toBe('dup warehouse');
    const loc2 = store.createLocation({
      warehouseId: wh.id!, code: 'F-03-04-05', zone: 'F', aisle: 3, shelf: 4, position: 5,
      x: 0, y: 0, z: 0, capacity: 10,
    });
    expect(loc2.code).toBe('F-03-04-05');
  });
});

describe('location store gate (bay-location-store-gate)', () => {
  // createLocation was a live write route whose content gate
  // (validateLocationCode / validateLocationCapacity, the finite
  // coordinate rule and the code/fields match) ran only in the IPC
  // handler and the restore gate: measured against the real Store, a
  // malformed code, a capacity of -5 and a code disagreeing with its
  // fields were stored verbatim, and a NaN coordinate fell only to a
  // raw NOT NULL error. These tests pin the Store applying its gate.
  function seeded() {
    const store = freshStore();
    const wh = store.createWarehouse('Gate Warehouse', 30, 20, 6);
    return { store, wh };
  }
  const okLoc = { zone: 'G', aisle: 3, shelf: 4, position: 5, x: 0, y: 0, z: 0, capacity: 10 };

  it('rejects bad code, capacity, mismatch and non-finite coords before writing', () => {
    const { store, wh } = seeded();
    const before = store.listLocations().length;
    expect(() => store.createLocation({ warehouseId: wh.id!, code: '', ...okLoc })).toThrow('Location code is required');
    expect(() => store.createLocation({ warehouseId: wh.id!, code: 'not-a-code', ...okLoc })).toThrow('Location code must look like A-01-02-03');
    expect(() => store.createLocation({ warehouseId: wh.id!, code: 'G-03-04-05', ...okLoc, capacity: -5 })).toThrow('Location capacity must be a whole number of 0 or more');
    expect(() => store.createLocation({ warehouseId: wh.id!, code: 'G-03-04-05', ...okLoc, capacity: 2.5 })).toThrow('Location capacity must be a whole number of 0 or more');
    expect(() => store.createLocation({ warehouseId: wh.id!, code: 'G-03-04-05', ...okLoc, capacity: NaN })).toThrow('Location capacity must be a whole number of 0 or more');
    expect(() => store.createLocation({ warehouseId: wh.id!, code: 'G-03-04-05', ...okLoc, aisle: 9 })).toThrow('Location code does not match its zone/aisle/shelf/position.');
    expect(() => store.createLocation({ warehouseId: wh.id!, code: 'G-03-04-05', ...okLoc, x: NaN })).toThrow('Location x coordinate must be a number.');
    expect(() => store.createLocation({ warehouseId: wh.id!, code: 'G-03-04-05', ...okLoc, y: Infinity })).toThrow('Location y coordinate must be a number.');
    expect(store.listLocations().length).toBe(before);
  });

  it('keeps valid locations, the not-found order and the duplicate message working', () => {
    const { store, wh } = seeded();
    const loc = store.createLocation({ warehouseId: wh.id!, code: 'G-03-04-05', ...okLoc });
    expect(loc.code).toBe('G-03-04-05');
    expect(loc.capacity).toBe(10);
    // A duplicate code keeps its "already taken" message even when the
    // caller's fields also disagree with the code (duplicate runs first).
    expect(() => store.createLocation({ warehouseId: wh.id!, code: 'G-03-04-05', ...okLoc, aisle: 9, shelf: 9, position: 9 })).toThrow('Location code "G-03-04-05" is already taken.');
    // Valid content with a dangling warehouse still reports not found.
    expect(() => store.createLocation({ warehouseId: 999, code: 'H-03-04-05', zone: 'H', aisle: 3, shelf: 4, position: 5, x: 0, y: 0, z: 0, capacity: 10 })).toThrow('Warehouse id 999 not found');
  });
});

describe('inventory item store gate (bay-inv-item-store-gate)', () => {
  // createInvItem was a live write route whose content gate
  // (validateInvItem: SKU shape, name required, weight shape) ran only
  // in the IPC handler and the restore gate: measured against the real
  // Store, a SKU of "bad sku!", an empty name, a weight of "heavy!!"
  // and an empty SKU were stored verbatim. These tests pin the Store
  // applying its gate first, with the IPC layer's own messages.
  const base = { description: '', unit: 'ea', customer: '', project: '' };

  it('rejects bad SKU, empty name and bad weight before writing', () => {
    const store = freshStore();
    const before = store.listInvItems().length;
    expect(() => store.createInvItem({ sku: '', name: 'Widget', weight: '10 lb', ...base })).toThrow('SKU is required.');
    expect(() => store.createInvItem({ sku: 'bad sku!', name: 'Widget', weight: '10 lb', ...base })).toThrow('SKU may only contain letters, digits, dash, underscore and dot (max 32 chars).');
    expect(() => store.createInvItem({ sku: 'WID-1', name: '', weight: '10 lb', ...base })).toThrow('Item name is required.');
    expect(() => store.createInvItem({ sku: 'WID-1', name: '   ', weight: '10 lb', ...base })).toThrow('Item name is required.');
    expect(() => store.createInvItem({ sku: 'WID-1', name: 'Widget', weight: 'heavy!!', ...base })).toThrow('Weight must be a number, optionally followed by lb/lbs/kg.');
    expect(store.listInvItems().length).toBe(before);
  });

  it('keeps valid items and the duplicate message working', () => {
    const store = freshStore();
    const item = store.createInvItem({ sku: 'WID-1', name: 'Widget', weight: '150 lbs', ...base });
    expect(item.sku).toBe('WID-1');
    expect(item.weight).toBe('150 lbs');
    // An item with no weight recorded stays valid (weight is optional).
    const noWeight = store.createInvItem({ sku: 'WID-2', name: 'Gadget', weight: '', ...base });
    expect(noWeight.sku).toBe('WID-2');
    // A duplicate SKU with valid content keeps its "already taken" message.
    expect(() => store.createInvItem({ sku: 'WID-1', name: 'Other', weight: '1 lb', ...base })).toThrow('Inventory item SKU "WID-1" is already taken.');
  });
});

describe('pallet/box store gate (bay-pallet-box-store-gate)', () => {
  // createPallet/createBox were live write routes whose content gate
  // (code required, finite coordinates, optional-id shape) ran only in
  // the IPC handler and the restore gate: measured against the real
  // Store, an empty code and an Infinity coordinate were stored
  // verbatim, a NaN coordinate fell only to the raw NOT NULL error, and
  // a fractional/negative id was misread as a missing reference. These
  // tests pin the Store applying its gate first, with the IPC layer's
  // own messages.
  it('rejects empty code, non-finite coords and bad id shapes for pallets before writing', () => {
    const store = freshStore();
    const before = store.listPallets().length;
    expect(() => store.createPallet('', null, 0, 0, 0)).toThrow('Pallet code is required.');
    expect(() => store.createPallet('   ', null, 0, 0, 0)).toThrow('Pallet code is required.');
    expect(() => store.createPallet('PAL-G', null, NaN, 0, 0)).toThrow('Pallet x coordinate must be a finite number.');
    expect(() => store.createPallet('PAL-G', null, 0, Infinity, 0)).toThrow('Pallet y coordinate must be a finite number.');
    expect(() => store.createPallet('PAL-G', -3, 0, 0, 0)).toThrow('Pallet location id must be a positive integer when given.');
    expect(() => store.createPallet('PAL-G', 2.5, 0, 0, 0)).toThrow('Pallet location id must be a positive integer when given.');
    expect(store.listPallets().length).toBe(before);
  });

  it('rejects empty code, non-finite coords and bad id shapes for boxes before writing', () => {
    const store = freshStore();
    const before = store.listBoxes().length;
    expect(() => store.createBox('', null, null, 0, 0, 0)).toThrow('Box code is required.');
    expect(() => store.createBox('   ', null, null, 0, 0, 0)).toThrow('Box code is required.');
    expect(() => store.createBox('BOX-G', null, null, 0, 0, NaN)).toThrow('Box z coordinate must be a finite number.');
    expect(() => store.createBox('BOX-G', null, null, -Infinity, 0, 0)).toThrow('Box x coordinate must be a finite number.');
    expect(() => store.createBox('BOX-G', -3, null, 0, 0, 0)).toThrow('Box pallet id must be a positive integer when given.');
    expect(() => store.createBox('BOX-G', null, 0, 0, 0, 0)).toThrow('Box location id must be a positive integer when given.');
    expect(store.listBoxes().length).toBe(before);
  });

  it('keeps valid pallets/boxes, null links, reference and duplicate messages working', () => {
    const store = freshStore();
    const wh = store.createWarehouse('Gate Warehouse', 30, 20, 6);
    const loc = store.createLocation({
      warehouseId: wh.id!, code: 'F-03-04-05', zone: 'F', aisle: 3, shelf: 4, position: 5,
      x: 0, y: 0, z: 0, capacity: 10,
    });
    const pallet = store.createPallet('PAL-GATE', loc.id!, 1, 2, 3);
    expect(pallet.locationId).toBe(loc.id);
    const loose = store.createPallet('PAL-GATE-LOOSE', null, 0, -1.5, 2.25);
    expect(loose.locationId).toBeNull();
    const box = store.createBox('BOX-GATE', pallet.id!, loc.id!, 0, 0, 0);
    expect(box.palletId).toBe(pallet.id);
    // A duplicate code with valid content keeps its "already taken" message.
    expect(() => store.createPallet('PAL-GATE', null, 0, 0, 0)).toThrow('Pallet code "PAL-GATE" is already taken.');
    expect(() => store.createBox('BOX-GATE', null, null, 0, 0, 0)).toThrow('Box code "BOX-GATE" is already taken.');
    // A dangling id with a valid shape keeps its "not found" message.
    expect(() => store.createPallet('PAL-GATE-2', 999, 0, 0, 0)).toThrow('Location id 999 not found');
    expect(() => store.createBox('BOX-GATE-2', 999, null, 0, 0, 0)).toThrow('Pallet id 999 not found');
  });
});
