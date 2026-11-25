import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/db';
import { groupBolsByPeriod, summarizeInventory } from '../src/shared/reports';
import { blankBol } from '../src/shared/types';

function today(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return d.toISOString().slice(0, 10);
}

describe('getDashboardStats (Phase 8)', () => {
  it('aggregates BOLs, stock and activity from real rows', () => {
    const store = new Store(':memory:');
    const mk = (n: string, date: string) =>
      store.createBol({
        ...blankBol('warehouse'), bolNumber: n, date, shipFrom: 'WH', deliveryAddress: '1 Main St',
        requestBy: 'Jane', items: [{ quantity: 1, modelDescription: 'X', rrNumber: '1', weight: '' }],
      });
    mk('BOL-00101', today(0));
    mk('BOL-00102', today(-3));
    mk('BOL-00103', today(-60)); // outside the 8-week window and the "this week" count

    const stocked = store.createInvItem({ sku: 'STK-1', name: 'Stocked', description: '', unit: '', weight: '', customer: '', project: '' });
    const empty = store.createInvItem({ sku: 'EMP-1', name: 'Empty', description: '', unit: '', weight: '', customer: '', project: '' });
    const loc = store.listLocations()[0];
    store.recordMovement({ type: 'entry', itemId: stocked.id!, quantity: 6, toLocationId: loc.id! });

    const s = store.getDashboardStats();
    expect(s.totalBols).toBe(3);
    expect(s.bolsToday).toBe(1);
    expect(s.bolsThisWeek).toBe(2);
    expect(s.totalStockUnits).toBe(6);
    expect(s.distinctSkusInStock).toBe(1);
    expect(s.locationsTotal).toBeGreaterThanOrEqual(12); // seeded grid
    expect(s.locationsOccupied).toBe(1);
    expect(s.overCapacity).toEqual([]); // 6 units in a capacity-100 location
    expect(s.zeroStockItems.map((i) => i.sku)).toContain('EMP-1');
    expect(s.zeroStockItems.map((i) => i.sku)).not.toContain('STK-1');
    const weekTotal = s.weekly.reduce((sum, w) => sum + w.count, 0);
    expect(weekTotal).toBe(2); // only the two recent BOLs are inside 8 weeks
    expect(s.weekly.length).toBeLessThanOrEqual(8);
    expect(s.recentActivity.length).toBeGreaterThan(0);
    expect(s.recentActivity.length).toBeLessThanOrEqual(8);
    // Newest first.
    const times = s.recentActivity.map((a) => a.createdAt);
    expect([...times].sort().reverse()).toEqual(times);
  });

  it('flags a location at/over capacity', () => {
    const store = new Store(':memory:');
    const item = store.createInvItem({ sku: 'CAP-1', name: 'Capacity', description: '', unit: '', weight: '', customer: '', project: '' });
    const loc = store.listLocations()[0]; // seeded capacity 100
    store.recordMovement({ type: 'entry', itemId: item.id!, quantity: 100, toLocationId: loc.id! });
    const s = store.getDashboardStats();
    expect(s.overCapacity.map((l) => l.code)).toContain(loc.code);
    expect(s.overCapacity.find((l) => l.code === loc.code)?.stockQty).toBe(100);
  });
});

describe('report queries (Phase 8)', () => {
  it('getReportBols / getReportMovements / getReportInventory read real rows', () => {
    const store = new Store(':memory:');
    store.createBol({
      ...blankBol('delivery'), bolNumber: 'BOL-00201', date: today(0), shipFrom: 'WH',
      deliveryAddress: '2 Main St', requestBy: 'John',
      items: [
        { quantity: 2, modelDescription: 'A', rrNumber: '1', weight: '10' },
        { quantity: 3, modelDescription: 'B', rrNumber: '2', weight: '5 lb' },
      ],
    });
    const item = store.createInvItem({ sku: 'REP-1', name: 'Reportable', description: '', unit: '', weight: '', customer: '', project: '' });
    const loc = store.listLocations()[0];
    store.recordMovement({ type: 'entry', itemId: item.id!, quantity: 9, toLocationId: loc.id! });

    const bols = store.getReportBols(today(-30), today(0));
    expect(bols).toHaveLength(1);
    expect(bols[0].itemCount).toBe(2);
    expect(bols[0].totalQty).toBe(5);
    expect(bols[0].weights).toEqual(['10', '5 lb']);

    expect(store.getReportBols(today(-30), today(-1))).toHaveLength(0); // range excludes today

    const moves = store.getReportMovements(today(-30), today(0));
    expect(moves).toHaveLength(1);
    expect(moves[0].type).toBe('entry');
    expect(moves[0].sku).toBe('REP-1');
    expect(moves[0].quantity).toBe(9);

    const inv = store.getReportInventory();
    const row = inv.rows.find((r) => r.sku === 'REP-1');
    expect(row?.totalQty).toBe(9);
    expect(row?.locationsUsed).toBe(1);
    expect(inv.palletCount).toBe(0);
    expect(inv.boxCount).toBe(0);
  });

  it('two SKUs sharing one location: report summary counts that location once', () => {
    const store = new Store(':memory:');
    const a = store.createInvItem({ sku: 'SHR-A', name: 'Shared A', description: '', unit: '', weight: '', customer: '', project: '' });
    const b = store.createInvItem({ sku: 'SHR-B', name: 'Shared B', description: '', unit: '', weight: '', customer: '', project: '' });
    const loc = store.listLocations()[0];
    store.recordMovement({ type: 'entry', itemId: a.id!, quantity: 2, toLocationId: loc.id! });
    store.recordMovement({ type: 'entry', itemId: b.id!, quantity: 3, toLocationId: loc.id! });

    const inv = store.getReportInventory();
    const rowA = inv.rows.find((r) => r.sku === 'SHR-A');
    const rowB = inv.rows.find((r) => r.sku === 'SHR-B');
    expect(rowA?.locationIds).toEqual([loc.id]);
    expect(rowB?.locationIds).toEqual([loc.id]);
    // Per-SKU counts are 1 and 1; the summary must say 1 used location,
    // matching the Dashboard COUNT(DISTINCT location_id) — not 2.
    expect(summarizeInventory(inv.rows, inv.palletCount, inv.boxCount).locationsUsed).toBe(1);
    expect(store.getDashboardStats().locationsOccupied).toBe(1);
  });

  it('getReportBols keeps a comma-thousands weight as ONE weight and totals it whole', () => {
    const store = new Store(':memory:');
    store.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-00207', date: today(0), shipFrom: 'WH',
      deliveryAddress: '3 Main St', requestBy: 'Jane',
      items: [
        { quantity: 1, modelDescription: 'A', rrNumber: '1', weight: '1,200 lb' },
        { quantity: 1, modelDescription: 'B', rrNumber: '2', weight: '300 lb' },
      ],
    });
    const bols = store.getReportBols(today(-30), today(0));
    expect(bols).toHaveLength(1);
    expect(bols[0].weights).toEqual(['1,200 lb', '300 lb']);
    expect(groupBolsByPeriod(bols, 'day')[0].totalWeight).toBe(1500);
  });
});

describe('listBols search (BOL / RR / customer / project)', () => {
  it('finds a BOL by its number, by a line-item RR, by linked customer and by linked project', () => {
    const store = new Store(':memory:');
    const customer = store.createCatalog('customers', { name: 'Zebra Logistics LLC', contact: '', phone: '', email: '', address: '' });
    const project = store.createCatalog('projects', { name: 'Harbor Crane Refit', customer_id: customer.id!, description: '' });
    store.createBol({
      ...blankBol('delivery'), bolNumber: 'BOL-00901', date: '2026-11-19',
      shipFrom: 'Warehouse A', deliveryAddress: '9 Dock St', requestBy: 'Sam',
      customerId: customer.id!, projectId: project.id!,
      items: [{ quantity: 1, modelDescription: 'Hook block', rrNumber: 'RR-77881', weight: '10' }],
    });
    store.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-00902', date: '2026-11-19',
      shipFrom: 'Warehouse B', deliveryAddress: '3 Yard Ave', requestBy: 'Pat',
      items: [{ quantity: 2, modelDescription: 'Chain', rrNumber: 'RR-11111', weight: '' }],
    });

    const nums = (q: string) => store.listBols(q).map((b) => b.bolNumber);
    expect(nums('BOL-00901')).toEqual(['BOL-00901']); // by BOL number (already worked)
    expect(nums('RR-77881')).toEqual(['BOL-00901']); // by RR # on a line item
    expect(nums('Zebra')).toEqual(['BOL-00901']); // by linked customer name
    expect(nums('Harbor Crane')).toEqual(['BOL-00901']); // by linked project name
    expect(nums('RR-11111')).toEqual(['BOL-00902']); // the other BOL by its own RR
    expect(nums('no-such-thing')).toEqual([]); // no false positives
    expect(store.listBols().map((b) => b.bolNumber).sort()).toEqual(['BOL-00901', 'BOL-00902']); // unfiltered unchanged
  });

  it('does not duplicate a BOL when several of its items match the RR search', () => {
    const store = new Store(':memory:');
    store.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-00903', date: '2026-11-19',
      shipFrom: 'Warehouse A', deliveryAddress: '9 Dock St', requestBy: 'Sam',
      items: [
        { quantity: 1, modelDescription: 'A', rrNumber: 'RR-500', weight: '' },
        { quantity: 1, modelDescription: 'B', rrNumber: 'RR-501', weight: '' },
      ],
    });
    expect(store.listBols('RR-50').map((b) => b.bolNumber)).toEqual(['BOL-00903']);
  });
});

describe('search treats % and _ literally (LIKE escape)', () => {
  it('BOL list: _ is not a single-char wildcard and % is not a match-all', () => {
    const store = new Store(':memory:');
    const mk = (n: string) =>
      store.createBol({
        ...blankBol('warehouse'), bolNumber: n, date: '2026-11-19', shipFrom: 'WH',
        deliveryAddress: '1 Main St', requestBy: 'Sam',
        items: [{ quantity: 1, modelDescription: 'X', rrNumber: '1', weight: '' }],
      });
    mk('BOL-A_B');
    mk('BOL-AXB');
    const nums = (q: string) => store.listBols(q).map((b) => b.bolNumber).sort();
    expect(nums('A_B')).toEqual(['BOL-A_B']); // _ must not match 'X'
    expect(nums('%')).toEqual([]); // no searched field contains a literal %
    expect(nums('BOL-')).toEqual(['BOL-AXB', 'BOL-A_B']); // plain substring unchanged
  });

  it('inventory items: a SKU underscore does not match a dash (SKU_RE allows _)', () => {
    const store = new Store(':memory:');
    store.createInvItem({ sku: 'HOOK_5T', name: 'Underscore hook', description: '', unit: '', weight: '', customer: '', project: '' });
    store.createInvItem({ sku: 'HOOK-5T', name: 'Dash hook', description: '', unit: '', weight: '', customer: '', project: '' });
    const skus = (q: string) => store.listInvItems(q).map((i) => i.sku).sort();
    expect(skus('HOOK_5T')).toEqual(['HOOK_5T']);
    expect(skus('%')).toEqual([]);
    expect(skus('_')).toEqual(['HOOK_5T']); // only the field with a literal _
    expect(skus('HOOK')).toEqual(['HOOK-5T', 'HOOK_5T']);
  });

  it('catalogs: a project with no customer stores NULL, a form string id stores the number', () => {
    const store = new Store(':memory:');
    const cust = store.createCatalog('customers', { name: 'Acme', contact: '', phone: '', email: '', address: '' });
    // '' is what the Catalogs form sends for an unassigned customer; it used
    // to reach the FK column verbatim and throw a raw FOREIGN KEY failure.
    const noCust = store.createCatalog('projects', { name: 'NoCust', customer_id: '', description: '' });
    const nullCust = store.createCatalog('projects', { name: 'NullCust', customer_id: null as never, description: '' });
    const strCust = store.createCatalog('projects', { name: 'StrCust', customer_id: String(cust.id) as never, description: '' });
    const rows = store.listCatalog('projects', '');
    expect(rows.find((r) => r.id === noCust.id)?.customer_id).toBeNull();
    expect(rows.find((r) => r.id === nullCust.id)?.customer_id).toBeNull();
    expect(rows.find((r) => r.id === strCust.id)?.customer_id).toBe(cust.id);
    // Clearing the customer on update also stores NULL, not ''.
    store.updateCatalog('projects', strCust.id!, { name: 'StrCust', customer_id: '', description: '' });
    expect(store.listCatalog('projects', '').find((r) => r.id === strCust.id)?.customer_id).toBeNull();
  });

  it('catalogs: a project pointing at a missing customer is rejected up front, create and update', () => {
    const store = new Store(':memory:');
    // Measured sonda (pieza bay-catalog-project-customer-reference-live):
    // customer_id 999 fell only to the raw "FOREIGN KEY constraint failed"
    // on both routes; the validator checks the id's shape, not existence.
    expect(() => store.createCatalog('projects', { name: 'Ghost', customer_id: 999, description: '' }))
      .toThrowError('Customer id 999 not found');
    expect(store.listCatalog('projects', '')).toHaveLength(0);
    const cust = store.createCatalog('customers', { name: 'Acme', contact: '', phone: '', email: '', address: '' });
    const proj = store.createCatalog('projects', { name: 'Real', customer_id: cust.id!, description: '' });
    expect(() => store.updateCatalog('projects', proj.id!, { name: 'Real', customer_id: 999, description: '' }))
      .toThrowError('Customer id 999 not found');
    // The failed update leaves the stored row untouched.
    expect(store.listCatalog('projects', '').find((r) => r.id === proj.id)?.customer_id).toBe(cust.id);
    // Controls: a real customer (number or form string) and the
    // unassigned '' still work on both routes.
    store.updateCatalog('projects', proj.id!, { name: 'Real', customer_id: String(cust.id) as never, description: '' });
    store.updateCatalog('projects', proj.id!, { name: 'Real', customer_id: '', description: '' });
    expect(store.listCatalog('projects', '').find((r) => r.id === proj.id)?.customer_id).toBeNull();
  });

  it('catalogs: deleting a customer a project uses is rejected up front; unused deletes still work', () => {
    const store = new Store(':memory:');
    // Measured sonda (pieza bay-catalog-delete-customer-in-use): the
    // delete fell only to the raw "FOREIGN KEY constraint failed".
    const cust = store.createCatalog('customers', { name: 'Acme', contact: '', phone: '', email: '', address: '' });
    const proj = store.createCatalog('projects', { name: 'P1', customer_id: cust.id!, description: '' });
    expect(() => store.deleteCatalog('customers', cust.id!))
      .toThrowError(`Customer id ${cust.id} is in use by 1 project and cannot be deleted.`);
    // Both rows survive the rejected delete.
    expect(store.listCatalog('customers', '')).toHaveLength(1);
    expect(store.listCatalog('projects', '')).toHaveLength(1);
    // A second project makes the message plural.
    store.createCatalog('projects', { name: 'P2', customer_id: cust.id!, description: '' });
    expect(() => store.deleteCatalog('customers', cust.id!))
      .toThrowError(`Customer id ${cust.id} is in use by 2 projects and cannot be deleted.`);
    // Controls: once no project points at the customer, deleting works;
    // deleting a project and an unrelated catalog row is unchanged.
    store.deleteCatalog('projects', proj.id!);
    const p2 = store.listCatalog('projects', '')[0];
    store.deleteCatalog('projects', p2.id!);
    store.deleteCatalog('customers', cust.id!);
    expect(store.listCatalog('customers', '')).toHaveLength(0);
  });

  it('catalogs: updating or deleting a missing row is rejected up front', () => {
    const store = new Store(':memory:');
    // Measured sonda (pieza bay-catalog-update-delete-not-found):
    // updateCatalog and deleteCatalog on id 999 threw nothing and the
    // IPC layer still answered ok(true) for a save/delete that never
    // happened; every other live update/delete route in the Store
    // ("BOL id N not found", "Warehouse id N not found") rejects first.
    const cust = store.createCatalog('customers', { name: 'Acme', contact: '', phone: '', email: '', address: '' });
    expect(() => store.updateCatalog('customers', 999, { name: 'Ghost', contact: '', phone: '', email: '', address: '' }))
      .toThrowError('Catalog customers id 999 not found');
    expect(() => store.deleteCatalog('customers', 999))
      .toThrowError('Catalog customers id 999 not found');
    // Existence is checked before the project->customer reference: a
    // missing project row reports its own absence, not the customer's.
    expect(() => store.updateCatalog('projects', 999, { name: 'Ghost', customer_id: 999, description: '' }))
      .toThrowError('Catalog projects id 999 not found');
    expect(() => store.deleteCatalog('projects', 999))
      .toThrowError('Catalog projects id 999 not found');
    // The real row is untouched by the rejected calls, and updating and
    // deleting a real row still work exactly as before.
    expect(store.listCatalog('customers', '')).toHaveLength(1);
    store.updateCatalog('customers', cust.id!, { name: 'Acme II', contact: '', phone: '', email: '', address: '' });
    expect(store.listCatalog('customers', '')[0].name).toBe('Acme II');
    store.deleteCatalog('customers', cust.id!);
    expect(store.listCatalog('customers', '')).toHaveLength(0);
  });

  it('catalogs: _ and % are literal', () => {
    const store = new Store(':memory:');
    store.createCatalog('customers', { name: 'A_B Co', contact: '', phone: '', email: '', address: '' });
    store.createCatalog('customers', { name: 'AXB Co', contact: '', phone: '', email: '', address: '' });
    const names = (q: string) => store.listCatalog('customers', q).map((r) => String(r.name)).sort();
    expect(names('A_B')).toEqual(['A_B Co']);
    expect(names('%')).toEqual([]);
  });

  it('inventory search: RR _ is literal in BOL hits and % finds nothing', () => {
    const store = new Store(':memory:');
    const mk = (n: string, rr: string) =>
      store.createBol({
        ...blankBol('warehouse'), bolNumber: n, date: '2026-11-19', shipFrom: 'WH',
        deliveryAddress: '1 Main St', requestBy: 'Sam',
        items: [{ quantity: 1, modelDescription: 'X', rrNumber: rr, weight: '' }],
      });
    mk('BOL-RR1', 'RR_9');
    mk('BOL-RR2', 'RRX9');
    expect(store.searchInventory('RR_9').bols.map((b) => b.bolNumber)).toEqual(['BOL-RR1']);
    expect(store.searchInventory('%').bols).toEqual([]);
  });
});

describe('catalog store gate (bay-catalog-store-gate)', () => {
  // createCatalog/updateCatalog were live write routes whose content
  // gate (validateCatalogRecord) ran only in the IPC handler and the
  // restore gate: measured against the real Store, an empty customer
  // name, a bad email, a bad phone, a bad address ZIP/state, a bad
  // materials SKU and bad catalog weights were stored verbatim, a
  // project customer_id of 'abc'/2.5 was misread as a missing customer,
  // and an update stored a blank name with a junk email. These tests
  // pin the Store applying its gate, with the IPC layer's messages.
  it('rejects bad catalog content on create before writing', () => {
    const store = new Store(':memory:');
    expect(() => store.createCatalog('customers', { name: '', contact: '', phone: '', email: '', address: '' }))
      .toThrow('customers: a name/label is required.');
    expect(() => store.createCatalog('customers', { name: 'BadMail', contact: '', phone: '', email: 'not-an-email', address: '' }))
      .toThrow('customers: EMAIL must look like an email address');
    expect(() => store.createCatalog('customers', { name: 'BadPhone', contact: '', phone: 'call me', email: '', address: '' }))
      .toThrow('customers: PHONE must be a US phone number');
    expect(() => store.createCatalog('addresses', { label: 'HQ2', address: '1 Main', city: 'Baltimore', state: 'MD', zip: 'ABCDE', notes: '' }))
      .toThrow('addresses: ZIP must be 5 digits');
    expect(() => store.createCatalog('addresses', { label: 'HQ3', address: '1 Main', city: 'Baltimore', state: 'Marylandd', zip: '21201', notes: '' }))
      .toThrow('addresses: STATE must be a 2-letter US state code');
    expect(() => store.createCatalog('materials', { name: 'Steel', sku: 'bad sku!', unit: 'ea', weight: '5 lb' }))
      .toThrow('materials: SKU may only contain letters, digits, dash, underscore and dot');
    expect(() => store.createCatalog('materials', { name: 'Steel2', sku: 'STL-2', unit: 'ea', weight: 'heavy!!' }))
      .toThrow('materials: weight must be a number, optionally followed by lb/lbs/kg.');
    expect(() => store.createCatalog('items', { model: 'Widget', default_weight: '-5 lb' }))
      .toThrow('items: default_weight must be a number, optionally followed by lb/lbs/kg.');
    expect(store.listCatalog('customers', '')).toHaveLength(0);
    expect(store.listCatalog('addresses', '')).toHaveLength(0);
    expect(store.listCatalog('materials', '')).toHaveLength(0);
    expect(store.listCatalog('items', '')).toHaveLength(0);
  });

  it('rejects a project customer_id with a bad shape as a shape error, not a missing customer', () => {
    const store = new Store(':memory:');
    expect(() => store.createCatalog('projects', { name: 'P-abc', customer_id: 'abc' as never, description: '' }))
      .toThrow('projects: customer_id must be a positive integer when given.');
    expect(() => store.createCatalog('projects', { name: 'P-frac', customer_id: 2.5 as never, description: '' }))
      .toThrow('projects: customer_id must be a positive integer when given.');
    expect(store.listCatalog('projects', '')).toHaveLength(0);
    // A dangling customer with a valid shape keeps its "not found".
    expect(() => store.createCatalog('projects', { name: 'Ghost', customer_id: 999, description: '' }))
      .toThrow('Customer id 999 not found');
  });

  it('rejects bad content on update and keeps valid creates/updates working', () => {
    const store = new Store(':memory:');
    const cust = store.createCatalog('customers', { name: 'Acme', contact: '', phone: '(202) 529-6100', email: 'a@b.com', address: '' });
    expect(() => store.updateCatalog('customers', cust.id!, { name: '   ', contact: '', phone: '', email: '', address: '' }))
      .toThrow('customers: a name/label is required.');
    expect(() => store.updateCatalog('customers', cust.id!, { name: 'Acme', contact: '', phone: '', email: 'junk', address: '' }))
      .toThrow('customers: EMAIL must look like an email address');
    // The rejected updates leave the stored row untouched.
    const row = store.listCatalog('customers', '')[0];
    expect(row.name).toBe('Acme');
    expect(row.email).toBe('a@b.com');
    // Existence still comes first on update: a missing row with bad
    // content reports its own absence.
    expect(() => store.updateCatalog('customers', 999, { name: '', contact: '', phone: '', email: 'junk', address: '' }))
      .toThrow('Catalog customers id 999 not found');
    // Valid updates and the unassigned project customer still work.
    store.updateCatalog('customers', cust.id!, { name: 'Acme II', contact: '', phone: '', email: '', address: '' });
    expect(store.listCatalog('customers', '')[0].name).toBe('Acme II');
    const proj = store.createCatalog('projects', { name: 'NoCust', customer_id: '', description: '' });
    expect(store.listCatalog('projects', '').find((r) => r.id === proj.id)?.customer_id).toBeNull();
  });
});
