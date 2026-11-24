import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/db';
import { blankBol } from '../src/shared/types';

describe('restoreAll column whitelist (Phase 8)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-00091', shipFrom: 'Warehouse A',
      deliveryAddress: '1 Main St', requestBy: 'Jane',
      items: [{ quantity: 2, modelDescription: 'X', rrNumber: '1', weight: '5' }],
    });
    return src;
  }

  it('rejects a backup with an injected extra column', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    const docs = dump.bol_documents as Record<string, unknown>[];
    docs[0] = { ...docs[0], x: 1 };
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(dump)).toThrow(/unknown column "x" in table "bol_documents"/);
    // The failed restore must not have wiped the destination data.
    expect(dst.listBols().length).toBe(0);
  });

  it('rejects a malicious-looking column name (SQL injection attempt)', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    const docs = dump.bol_documents as Record<string, unknown>[];
    docs[0] = { ...docs[0], 'bol_number"; DROP TABLE bol_documents; --': 'BOL-99999' };
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(dump)).toThrow(/unknown column/);
    // The table still exists and the destination is intact.
    expect(dst.listBols()).toEqual([]);
    expect(() => dst.dumpAll()).not.toThrow();
  });

  it('rejects an injected column in an inventory table too', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    const items = dump.inv_items as Record<string, unknown>[];
    // inv_items is empty in this seed; inject a row with a bad column instead.
    dump.inv_items = [{ id: 99, sku: 'BAD-1', name: 'Bad', evil_col: 'x' }];
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(dump)).toThrow(/unknown column "evil_col" in table "inv_items"/);
  });

  it('a normal v2 dump still restores (whitelist allows real columns)', () => {
    const src = seededStore();
    const item = src.createInvItem({ sku: 'RT-8', name: 'Round Trip 8', description: '', unit: '', weight: '', customer: '', project: '' });
    const loc = src.listLocations()[0];
    src.recordMovement({ type: 'entry', itemId: item.id!, quantity: 4, toLocationId: loc.id! });
    const dst = new Store(':memory:');
    dst.restoreAll(src.dumpAll());
    expect(dst.getBolByNumber('BOL-00091')).not.toBeNull();
    expect(dst.getStockQty(item.id!, loc.id!)).toBe(4);
  });

  it('a v1 backup without inventory tables still restores', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    for (const t of ['warehouses', 'inv_locations', 'inv_items', 'inv_pallets', 'inv_boxes', 'inv_stock', 'inv_movements', 'inv_history']) delete dump[t];
    const dst = new Store(':memory:');
    dst.restoreAll(dump);
    expect(dst.getBolByNumber('BOL-00091')).not.toBeNull();
  });
});

describe('restoreAll settings gate (bay-restore-settings-validation)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-00091', shipFrom: 'Warehouse A',
      deliveryAddress: '1 Main St', requestBy: 'Jane',
      items: [{ quantity: 2, modelDescription: 'X', rrNumber: '1', weight: '5' }],
    });
    return src;
  }

  function withSettings(dump: Record<string, unknown>, mutate: (s: Record<string, unknown>) => void, raw?: string): Record<string, unknown> {
    const rows = dump.settings as Record<string, unknown>[];
    const idx = rows.findIndex((r) => r.key === 'app');
    if (raw !== undefined) {
      rows[idx] = { ...rows[idx], value: raw };
    } else {
      const s = JSON.parse(rows[idx].value as string) as Record<string, unknown>;
      mutate(s);
      rows[idx] = { ...rows[idx], value: JSON.stringify(s) };
    }
    return dump;
  }

  it('rejects a non-JSON settings value and leaves the destination untouched', () => {
    const dst = seededStore();
    const dump = withSettings(seededStore().dumpAll() as Record<string, unknown>, () => {}, 'not json{{{');
    expect(() => dst.restoreAll(dump)).toThrow(/settings "app" value is not valid JSON/);
    expect(dst.getBolByNumber('BOL-00091')).not.toBeNull();
    expect(dst.getSettings().brandName).toBe('Logistics Studio');
  });

  it('rejects garbage display scalars that settings:set would never accept', () => {
    const dst = new Store(':memory:');
    const dump = withSettings(seededStore().dumpAll() as Record<string, unknown>, (s) => { s.theme = 'garbage'; });
    expect(() => dst.restoreAll(dump)).toThrow(/invalid settings in backup: Theme must be light or dark\./);
    expect(dst.listBols().length).toBe(0);
  });

  it('rejects a numeric company name (the value that makes getSettings throw)', () => {
    const dst = new Store(':memory:');
    const dump = withSettings(seededStore().dumpAll() as Record<string, unknown>, (s) => {
      s.company = { ...(s.company as Record<string, unknown>), name: 123 };
    });
    expect(() => dst.restoreAll(dump)).toThrow(/invalid settings in backup/);
  });

  it('rejects a null backups block', () => {
    const dst = new Store(':memory:');
    const dump = withSettings(seededStore().dumpAll() as Record<string, unknown>, (s) => { s.backups = null; });
    expect(() => dst.restoreAll(dump)).toThrow(/invalid settings in backup: Backups settings must be an object\./);
  });

  it('rejects null print and numbering blocks that settings:set would never accept', () => {
    const dst = seededStore();
    const dumpPrint = withSettings(seededStore().dumpAll() as Record<string, unknown>, (s) => { s.print = null; });
    expect(() => dst.restoreAll(dumpPrint)).toThrow(/invalid settings in backup: Print settings must be an object\./);
    const dumpNum = withSettings(seededStore().dumpAll() as Record<string, unknown>, (s) => { s.numbering = null; });
    expect(() => dst.restoreAll(dumpNum)).toThrow(/invalid settings in backup: Numbering settings must be an object\./);
    expect(dst.getBolByNumber('BOL-00091')).not.toBeNull();
    expect(dst.getSettings().print.paperSize).toBe('Letter');
    expect(dst.getSettings().numbering.prefix).toBe('BOL-');
  });

  it('rejects a garbage numbering mode that settings:set would never accept', () => {
    const dst = seededStore();
    const dump = withSettings(seededStore().dumpAll() as Record<string, unknown>, (s) => {
      s.numbering = { ...(s.numbering as Record<string, unknown>), mode: 'garbage' };
    });
    expect(() => dst.restoreAll(dump)).toThrow(/invalid settings in backup: Numbering mode must be global or per-template\./);
    expect(dst.getBolByNumber('BOL-00091')).not.toBeNull();
  });

  it('rejects corrupt per-template numbering counters that settings:set would never accept', () => {
    const dst = seededStore();
    const dump = withSettings(seededStore().dumpAll() as Record<string, unknown>, (s) => {
      s.numbering = { ...(s.numbering as Record<string, unknown>), mode: 'per-template', perTemplateNext: { warehouse: 2.5, bogus: 'x' } };
    });
    expect(() => dst.restoreAll(dump)).toThrow(/invalid settings in backup: Per-template next number for "warehouse" must be a whole number of 1 or more\./);
    expect(dst.getBolByNumber('BOL-00091')).not.toBeNull();
    const dumpKey = withSettings(seededStore().dumpAll() as Record<string, unknown>, (s) => {
      s.numbering = { ...(s.numbering as Record<string, unknown>), mode: 'per-template', perTemplateNext: { bogus: 3 } };
    });
    expect(() => dst.restoreAll(dumpKey)).toThrow(/invalid settings in backup: Per-template numbering has an unknown template "bogus"\./);
    expect(dst.getBolByNumber('BOL-00091')).not.toBeNull();
  });

  it('rejects a non-boolean setupComplete that settings:set would never accept', () => {
    const dst = seededStore();
    const dump = withSettings(seededStore().dumpAll() as Record<string, unknown>, (s) => { s.setupComplete = 'false'; });
    expect(() => dst.restoreAll(dump)).toThrow(/invalid settings in backup: Setup complete must be true or false\./);
    expect(dst.getBolByNumber('BOL-00091')).not.toBeNull();
    expect(dst.getSettings().setupComplete).toBe(false);
  });

  it('a backup with other VALID settings values still restores and reads back', () => {
    const dst = new Store(':memory:');
    const dump = withSettings(seededStore().dumpAll() as Record<string, unknown>, (s) => {
      s.theme = 'dark'; s.units = 'metric'; s.brandName = 'Other Co';
    });
    dst.restoreAll(dump);
    const got = dst.getSettings();
    expect(got.theme).toBe('dark');
    expect(got.units).toBe('metric');
    expect(got.brandName).toBe('Other Co');
    expect(dst.getBolByNumber('BOL-00091')).not.toBeNull();
  });
});
describe('restoreAll content gate (bay-restore-content-validation)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-00091', shipFrom: 'Warehouse A',
      deliveryAddress: '1 Main St', requestBy: 'Jane',
      items: [{ quantity: 2, modelDescription: 'X', rrNumber: '1', weight: '5' }],
    });
    src.createCatalog('materials', { name: 'Steel', sku: 'STL-1', unit: 'ea', weight: '5 lb' });
    src.createCatalog('addresses', { label: 'HQ', address: '1 Main St', city: 'Baltimore', state: 'MD', zip: '21201', notes: '' });
    src.createCatalog('customers', { name: 'Acme', contact: '', phone: '(202) 529-6100', email: 'a@b.com', address: '' });
    return src;
  }

  it('rejects a garbage BOL template and leaves the destination untouched', () => {
    const dst = seededStore();
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    (dump.bol_documents as Record<string, unknown>[])[0].template = 'garbage';
    expect(() => dst.restoreAll(dump)).toThrow(/invalid BOL in backup: TEMPLATE must be one of/);
    expect(dst.getBolByNumber('BOL-00091')!.template).toBe('warehouse');
  });

  it('rejects the impossible calendar date 2026-02-30', () => {
    const dst = new Store(':memory:');
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    (dump.bol_documents as Record<string, unknown>[])[0].date = '2026-02-30';
    expect(() => dst.restoreAll(dump)).toThrow(/invalid BOL in backup: DATE is not a valid calendar date\./);
    expect(dst.listBols().length).toBe(0);
  });

  it('rejects a fractional line quantity and a garbage line weight', () => {
    const dst = new Store(':memory:');
    const dumpQ = seededStore().dumpAll() as Record<string, unknown>;
    (dumpQ.bol_items as Record<string, unknown>[])[0].quantity = 2.5;
    expect(() => dst.restoreAll(dumpQ)).toThrow(/QUANTITY must be a whole number greater than 0\./);
    const dumpW = seededStore().dumpAll() as Record<string, unknown>;
    (dumpW.bol_items as Record<string, unknown>[])[0].weight = 'heavy!!';
    expect(() => dst.restoreAll(dumpW)).toThrow(/WEIGHT must be a number/);
    expect(dst.listBols().length).toBe(0);
  });

  it('rejects a negative BOL customer_id', () => {
    const dst = new Store(':memory:');
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    (dump.bol_documents as Record<string, unknown>[])[0].customer_id = -3;
    expect(() => dst.restoreAll(dump)).toThrow(/Customer id must be a positive integer when given\./);
  });

  it('rejects catalog content the normal routes would never accept', () => {
    const dst = seededStore();
    const dumpSku = seededStore().dumpAll() as Record<string, unknown>;
    (dumpSku.materials as Record<string, unknown>[])[0].sku = 'bad sku!';
    expect(() => dst.restoreAll(dumpSku)).toThrow(/invalid catalog record in backup: materials: SKU/);
    const dumpZip = seededStore().dumpAll() as Record<string, unknown>;
    (dumpZip.addresses as Record<string, unknown>[])[0].zip = 'ABCDE';
    expect(() => dst.restoreAll(dumpZip)).toThrow(/invalid catalog record in backup: addresses: ZIP/);
    const dumpMail = seededStore().dumpAll() as Record<string, unknown>;
    (dumpMail.customers as Record<string, unknown>[])[0].email = 'not-an-email';
    expect(() => dst.restoreAll(dumpMail)).toThrow(/invalid catalog record in backup: customers:/);
    // Every rejection left the destination's own data intact.
    expect(dst.listCatalog('materials')[0].sku).toBe('STL-1');
    expect(dst.getBolByNumber('BOL-00091')).not.toBeNull();
  });

  it('a backup with other VALID BOL and catalog content still restores', () => {
    const dst = new Store(':memory:');
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    (dump.bol_documents as Record<string, unknown>[])[0].date = '2026-03-01';
    (dump.materials as Record<string, unknown>[])[0].sku = 'STL-2';
    dst.restoreAll(dump);
    expect(dst.getBolByNumber('BOL-00091')!.date).toBe('2026-03-01');
    expect(dst.listCatalog('materials')[0].sku).toBe('STL-2');
  });
});

describe('restoreAll inventory gate (bay-restore-inventory-validation)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-00091', shipFrom: 'Warehouse A',
      deliveryAddress: '1 Main St', requestBy: 'Jane',
      items: [{ quantity: 2, modelDescription: 'X', rrNumber: '1', weight: '5' }],
    });
    const item = src.createInvItem({ sku: 'RT-8', name: 'Round Trip 8', description: '', unit: '', weight: '5', customer: '', project: '' });
    const loc = src.listLocations()[0];
    src.recordMovement({ type: 'entry', itemId: item.id!, quantity: 4, toLocationId: loc.id! });
    src.createPallet('PAL-1', loc.id!, 1, 2, 3);
    src.createBox('BOX-1', null, loc.id!, 1, 2, 3);
    return src;
  }

  it('rejects a warehouse with negative width or a blank name, destination untouched', () => {
    const dst = seededStore();
    const dumpW = seededStore().dumpAll() as Record<string, unknown>;
    (dumpW.warehouses as Record<string, unknown>[])[0].width_m = -5;
    expect(() => dst.restoreAll(dumpW)).toThrow(/invalid warehouse in backup: widthM must be a number/);
    const dumpN = seededStore().dumpAll() as Record<string, unknown>;
    (dumpN.warehouses as Record<string, unknown>[])[0].name = '  ';
    expect(() => dst.restoreAll(dumpN)).toThrow(/invalid warehouse in backup: Warehouse name is required\./);
    expect(dst.getBolByNumber('BOL-00091')).not.toBeNull();
    expect(dst.listWarehouses()[0].widthM).toBe(30);
  });

  it('rejects a garbage location code, a fractional capacity and a code/fields mismatch', () => {
    const dst = new Store(':memory:');
    const dumpC = seededStore().dumpAll() as Record<string, unknown>;
    (dumpC.inv_locations as Record<string, unknown>[])[0].code = 'bad code!';
    expect(() => dst.restoreAll(dumpC)).toThrow(/invalid location in backup: Location code must look like/);
    const dumpCap = seededStore().dumpAll() as Record<string, unknown>;
    (dumpCap.inv_locations as Record<string, unknown>[])[0].capacity = 2.5;
    expect(() => dst.restoreAll(dumpCap)).toThrow(/invalid location in backup: Location capacity must be a whole number/);
    const dumpM = seededStore().dumpAll() as Record<string, unknown>;
    (dumpM.inv_locations as Record<string, unknown>[])[0].code = 'B-02-03-04';
    expect(() => dst.restoreAll(dumpM)).toThrow(/invalid location in backup: Location code does not match/);
    expect(dst.listBols().length).toBe(0);
  });

  it('rejects an inventory item with a garbage SKU, garbage weight or empty name', () => {
    const dst = new Store(':memory:');
    const dumpSku = seededStore().dumpAll() as Record<string, unknown>;
    (dumpSku.inv_items as Record<string, unknown>[])[0].sku = 'bad sku!';
    expect(() => dst.restoreAll(dumpSku)).toThrow(/invalid inventory item in backup: SKU may only contain/);
    const dumpW = seededStore().dumpAll() as Record<string, unknown>;
    (dumpW.inv_items as Record<string, unknown>[])[0].weight = 'heavy!!';
    expect(() => dst.restoreAll(dumpW)).toThrow(/invalid inventory item in backup: Weight must be a number/);
    const dumpN = seededStore().dumpAll() as Record<string, unknown>;
    (dumpN.inv_items as Record<string, unknown>[])[0].name = '';
    expect(() => dst.restoreAll(dumpN)).toThrow(/invalid inventory item in backup: Item name is required\./);
  });

  it('rejects a movement with a fractional quantity or a bad type, with the routes own messages', () => {
    const dst = new Store(':memory:');
    const dumpQ = seededStore().dumpAll() as Record<string, unknown>;
    (dumpQ.inv_movements as Record<string, unknown>[])[0].quantity = 2.5;
    expect(() => dst.restoreAll(dumpQ)).toThrow(/invalid movement in backup: Quantity must be a whole number greater than 0\./);
    const dumpT = seededStore().dumpAll() as Record<string, unknown>;
    (dumpT.inv_movements as Record<string, unknown>[])[0].type = 'teleport';
    expect(() => dst.restoreAll(dumpT)).toThrow(/invalid movement in backup: Movement type must be entry, exit or move\./);
  });

  it('rejects a pallet with a non-numeric coordinate and a box with a fractional pallet id', () => {
    const dst = new Store(':memory:');
    const dumpP = seededStore().dumpAll() as Record<string, unknown>;
    (dumpP.inv_pallets as Record<string, unknown>[])[0].x = 'inf';
    expect(() => dst.restoreAll(dumpP)).toThrow(/invalid pallet in backup: Pallet x coordinate must be a finite number\./);
    const dumpB = seededStore().dumpAll() as Record<string, unknown>;
    (dumpB.inv_boxes as Record<string, unknown>[])[0].pallet_id = 2.5;
    expect(() => dst.restoreAll(dumpB)).toThrow(/invalid box in backup: Box pallet id must be a positive integer when given\./);
  });

  it('a backup with other VALID inventory content still restores and reads back', () => {
    const dst = new Store(':memory:');
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    (dump.inv_items as Record<string, unknown>[])[0].sku = 'RT-9';
    (dump.warehouses as Record<string, unknown>[])[0].width_m = 45;
    dst.restoreAll(dump);
    expect(dst.listInvItems('RT-9').length).toBe(1);
    expect(dst.listWarehouses()[0].widthM).toBe(45);
    const loc = dst.listLocations()[0];
    const item = dst.listInvItems('RT-9')[0];
    expect(dst.getStockQty(item.id!, loc.id!)).toBe(4);
  });
});

describe('restoreAll templates gate (bay-restore-templates-validation)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-00091', shipFrom: 'Warehouse A',
      deliveryAddress: '1 Main St', requestBy: 'Jane',
      items: [{ quantity: 2, modelDescription: 'X', rrNumber: '1', weight: '5' }],
    });
    return src;
  }

  function withTemplate(mutate: (t: Record<string, unknown>) => void): Record<string, unknown> {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    const t = (dump.templates as Record<string, unknown>[]).find((r) => r.key === 'warehouse')!;
    mutate(t);
    return dump;
  }

  it('rejects an unknown template key and a blank name, destination untouched', () => {
    const dst = seededStore();
    expect(() => dst.restoreAll(withTemplate((t) => { t.key = 'garbage'; })))
      .toThrow(/invalid template in backup: Template key must be one of/);
    expect(() => dst.restoreAll(withTemplate((t) => { t.name = '   '; })))
      .toThrow(/invalid template in backup: Template name is required\./);
    expect(dst.getBolByNumber('BOL-00091')).not.toBeNull();
    expect(dst.listTemplates().find((r) => r.key === 'warehouse')!.name).toBe('Warehouse');
  });

  it('rejects a fields_json that is not JSON, not a list, or an empty list', () => {
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(withTemplate((t) => { t.fields_json = 'not json{{{'; })))
      .toThrow(/invalid template in backup: Template fields must be valid JSON\./);
    expect(() => dst.restoreAll(withTemplate((t) => { t.fields_json = '{"a":1}'; })))
      .toThrow(/invalid template in backup: Template fields must be a non-empty list\./);
    expect(() => dst.restoreAll(withTemplate((t) => { t.fields_json = '[]'; })))
      .toThrow(/invalid template in backup: Template fields must be a non-empty list\./);
    expect(dst.listBols().length).toBe(0);
  });

  it('rejects half-shaped fields, duplicate field keys and duplicate template keys', () => {
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(withTemplate((t) => { t.fields_json = '[{"key":"x"}]'; })))
      .toThrow(/invalid template in backup: Template field 1: a label is required\./);
    expect(() => dst.restoreAll(withTemplate((t) => {
      t.fields_json = '[{"key":"x","label":"X","required":true},{"key":"x","label":"Y","required":false}]';
    }))).toThrow(/invalid template in backup: Template field keys must be unique\./);
    const dumpDup = seededStore().dumpAll() as Record<string, unknown>;
    (dumpDup.templates as Record<string, unknown>[]).push(
      { ...(dumpDup.templates as Record<string, unknown>[])[0] },
    );
    expect(() => dst.restoreAll(dumpDup))
      .toThrow(/invalid template in backup: Template keys must be unique in the backup\./);
  });

  it('rejects flag values other than 0 or 1, the text "false" included', () => {
    const dst = seededStore();
    expect(() => dst.restoreAll(withTemplate((t) => { t.has_warehouse_checks = 2; })))
      .toThrow(/invalid template in backup: Template Warehouse checks flag must be 0 or 1\./);
    expect(() => dst.restoreAll(withTemplate((t) => { t.has_delivery_receipt = 'false'; })))
      .toThrow(/invalid template in backup: Template Delivery receipt flag must be 0 or 1\./);
    const w = dst.listTemplates().find((r) => r.key === 'warehouse')!;
    expect(w.has_warehouse_checks).toBe(1);
    expect(w.has_delivery_receipt).toBe(0);
  });

  it('the update route rejects a blank name and a garbage fieldsJson, and a valid patch still applies', () => {
    const s = seededStore();
    expect(() => s.updateTemplate('warehouse', { name: '' })).toThrow(/Template name is required\./);
    expect(() => s.updateTemplate('warehouse', { fieldsJson: 'not json{{{' })).toThrow(/Template fields must be valid JSON\./);
    expect(s.listTemplates().find((r) => r.key === 'warehouse')!.name).toBe('Warehouse');
    s.updateTemplate('warehouse', { name: 'Warehouse Plus', hasDeliveryReceipt: true });
    const w = s.listTemplates().find((r) => r.key === 'warehouse')!;
    expect(w.name).toBe('Warehouse Plus');
    expect(w.has_delivery_receipt).toBe(1);
  });

  it('rejects a backup missing a template and an empty templates array, destination untouched', () => {
    const dst = seededStore();
    const dumpSub = seededStore().dumpAll() as Record<string, unknown>;
    dumpSub.templates = (dumpSub.templates as Record<string, unknown>[]).filter((r) => r.key !== 'delivery');
    expect(() => dst.restoreAll(dumpSub))
      .toThrow(/invalid template in backup: Template "delivery" is missing from the backup\./);
    const dumpEmpty = seededStore().dumpAll() as Record<string, unknown>;
    dumpEmpty.templates = [];
    expect(() => dst.restoreAll(dumpEmpty))
      .toThrow(/invalid template in backup: Template "warehouse" is missing from the backup\./);
    expect(dst.getBolByNumber('BOL-00091')).not.toBeNull();
    expect(dst.listTemplates().length).toBe(7);
    expect(dst.listTemplates().find((r) => r.key === 'delivery')!.name).toBe('Delivery');
  });

  it('a backup with other VALID template content still restores and reads back', () => {
    const dst = new Store(':memory:');
    const dump = withTemplate((t) => {
      t.name = 'Warehouse Plus';
      t.fields_json = JSON.stringify([{ key: 'bolNumber', label: 'BOL #', required: true }]);
    });
    dst.restoreAll(dump);
    const w = dst.listTemplates().find((r) => r.key === 'warehouse')!;
    expect(w.name).toBe('Warehouse Plus');
    expect(JSON.parse(w.fields_json as string)).toEqual([{ key: 'bolNumber', label: 'BOL #', required: true }]);
    expect(dst.getBolByNumber('BOL-00091')).not.toBeNull();
  });
});

describe('restoreAll stock gate (bay-restore-stock-validation)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-00091', shipFrom: 'Warehouse A',
      deliveryAddress: '1 Main St', requestBy: 'Jane',
      items: [{ quantity: 2, modelDescription: 'X', rrNumber: '1', weight: '5' }],
    });
    const item = src.createInvItem({ sku: 'RT-8', name: 'Round Trip 8', description: '', unit: '', weight: '', customer: '', project: '' });
    const loc = src.listLocations()[0];
    src.recordMovement({ type: 'entry', itemId: item.id!, quantity: 4, toLocationId: loc.id! });
    return src;
  }

  function withStock(mutate: (rows: Record<string, unknown>[]) => void): Record<string, unknown> {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    mutate(dump.inv_stock as Record<string, unknown>[]);
    return dump;
  }

  it('rejects a fractional and a text quantity and leaves the destination untouched', () => {
    const dst = seededStore();
    expect(() => dst.restoreAll(withStock((rows) => { rows[0].quantity = 2.5; })))
      .toThrow(/invalid stock row in backup: Stock quantity must be a whole number of 0 or more\./);
    expect(() => dst.restoreAll(withStock((rows) => { rows[0].quantity = 'garbage'; })))
      .toThrow(/invalid stock row in backup: Stock quantity must be a whole number of 0 or more\./);
    expect(dst.getBolByNumber('BOL-00091')).not.toBeNull();
    const rows = (dst.dumpAll() as Record<string, unknown>).inv_stock as Record<string, unknown>[];
    expect(rows[0].quantity).toBe(4);
  });

  it('rejects a negative quantity with the gate message, not the raw CHECK error', () => {
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(withStock((rows) => { rows[0].quantity = -5; })))
      .toThrow(/invalid stock row in backup: Stock quantity must be a whole number of 0 or more\./);
    expect(dst.listBols().length).toBe(0);
  });

  it('rejects pallet/box ids below the 0 sentinel, fractional and text', () => {
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(withStock((rows) => { rows[0].pallet_id = -1; })))
      .toThrow(/invalid stock row in backup: Stock pallet id must be a whole number of 0 or more when given\./);
    expect(() => dst.restoreAll(withStock((rows) => { rows[0].pallet_id = 2.5; })))
      .toThrow(/invalid stock row in backup: Stock pallet id must be a whole number of 0 or more when given\./);
    expect(() => dst.restoreAll(withStock((rows) => { rows[0].box_id = 'garbage'; })))
      .toThrow(/invalid stock row in backup: Stock box id must be a whole number of 0 or more when given\./);
  });

  it('rejects bad item/location ids with the gate message, not the raw FK error', () => {
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(withStock((rows) => { rows[0].item_id = -3; })))
      .toThrow(/invalid stock row in backup: Stock item id must be a positive integer\./);
    expect(() => dst.restoreAll(withStock((rows) => { rows[0].item_id = 2.5; })))
      .toThrow(/invalid stock row in backup: Stock item id must be a positive integer\./);
    expect(() => dst.restoreAll(withStock((rows) => { rows[0].location_id = 'garbage'; })))
      .toThrow(/invalid stock row in backup: Stock location id must be a positive integer\./);
  });

  it('rejects a duplicated stock tuple with a clear message, not the raw UNIQUE error', () => {
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(withStock((rows) => { rows.push({ ...rows[0], id: 99 }); })))
      .toThrow(/invalid stock row in backup: Stock rows must be unique per item\/location\/pallet\/box\./);
    expect(dst.listBols().length).toBe(0);
  });

  it('a backup with other VALID stock content still restores and reads back', () => {
    const dst = new Store(':memory:');
    dst.restoreAll(withStock((rows) => { rows[0].quantity = 7; }));
    const rows = (dst.dumpAll() as Record<string, unknown>).inv_stock as Record<string, unknown>[];
    expect(rows[0].quantity).toBe(7);
    expect(dst.getStockQty(rows[0].item_id as number, rows[0].location_id as number)).toBe(7);
    expect(dst.getBolByNumber('BOL-00091')).not.toBeNull();
  });
});

describe('restoreAll history gate (bay-restore-history-validation)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-00091', shipFrom: 'Warehouse A',
      deliveryAddress: '1 Main St', requestBy: 'Jane',
      items: [{ quantity: 2, modelDescription: 'X', rrNumber: '1', weight: '5' }],
    });
    const item = src.createInvItem({ sku: 'RT-8', name: 'Round Trip 8', description: '', unit: '', weight: '', customer: '', project: '' });
    const loc = src.listLocations()[0];
    src.recordMovement({ type: 'entry', itemId: item.id!, quantity: 4, toLocationId: loc.id! });
    return src;
  }

  function withHistory(table: string, mutate: (rows: Record<string, unknown>[]) => void): Record<string, unknown> {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    mutate(dump[table] as Record<string, unknown>[]);
    return dump;
  }

  it('rejects BOL history ids that are not positive integers and leaves the destination untouched', () => {
    const dst = seededStore();
    expect(() => dst.restoreAll(withHistory('bol_history', (rows) => { rows[0].bol_id = 2.5; })))
      .toThrow(/invalid BOL history row in backup: BOL history bol id must be a positive integer\./);
    expect(() => dst.restoreAll(withHistory('bol_history', (rows) => { rows[0].bol_id = -3; })))
      .toThrow(/invalid BOL history row in backup: BOL history bol id must be a positive integer\./);
    expect(() => dst.restoreAll(withHistory('bol_history', (rows) => { rows[0].bol_id = 'garbage'; })))
      .toThrow(/invalid BOL history row in backup: BOL history bol id must be a positive integer\./);
    expect(dst.getBolByNumber('BOL-00091')).not.toBeNull();
    expect(dst.listHistory()).toHaveLength(1);
    expect(dst.listHistory()[0].bolId).toBe(1);
  });

  it('rejects a blank BOL number or action, and a null BOL number with the gate message, not the raw NOT NULL error', () => {
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(withHistory('bol_history', (rows) => { rows[0].bol_number = ''; })))
      .toThrow(/invalid BOL history row in backup: BOL history BOL number is required\./);
    expect(() => dst.restoreAll(withHistory('bol_history', (rows) => { rows[0].bol_number = null; })))
      .toThrow(/invalid BOL history row in backup: BOL history BOL number is required\./);
    expect(() => dst.restoreAll(withHistory('bol_history', (rows) => { rows[0].action = ''; })))
      .toThrow(/invalid BOL history row in backup: BOL history action is required\./);
    expect(dst.listBols().length).toBe(0);
  });

  it('rejects inventory history entity ids that are not positive integers', () => {
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(withHistory('inv_history', (rows) => { rows[0].entity_id = 2.5; })))
      .toThrow(/invalid inventory history row in backup: Inventory history entity id must be a positive integer\./);
    expect(() => dst.restoreAll(withHistory('inv_history', (rows) => { rows[0].entity_id = -3; })))
      .toThrow(/invalid inventory history row in backup: Inventory history entity id must be a positive integer\./);
    expect(() => dst.restoreAll(withHistory('inv_history', (rows) => { rows[0].entity_id = 'garbage'; })))
      .toThrow(/invalid inventory history row in backup: Inventory history entity id must be a positive integer\./);
    expect(() => dst.restoreAll(withHistory('inv_history', (rows) => { rows[0].entity_id = null; })))
      .toThrow(/invalid inventory history row in backup: Inventory history entity id must be a positive integer\./);
  });

  it('rejects a blank inventory entity type or action', () => {
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(withHistory('inv_history', (rows) => { rows[0].entity_type = ''; })))
      .toThrow(/invalid inventory history row in backup: Inventory history entity type is required\./);
    expect(() => dst.restoreAll(withHistory('inv_history', (rows) => { rows[0].action = ''; })))
      .toThrow(/invalid inventory history row in backup: Inventory history action is required\./);
  });

  it('rejects non-text detail in either history table', () => {
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(withHistory('bol_history', (rows) => { rows[0].detail = 123; })))
      .toThrow(/invalid BOL history row in backup: BOL history detail must be text\./);
    expect(() => dst.restoreAll(withHistory('inv_history', (rows) => { rows[0].detail = 123; })))
      .toThrow(/invalid inventory history row in backup: Inventory history detail must be text\./);
  });

  it('a backup with other VALID history content still restores and reads back', () => {
    const dst = new Store(':memory:');
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    (dump.bol_history as Record<string, unknown>[])[0].detail = 'Restored audit note.';
    (dump.inv_history as Record<string, unknown>[])[0].detail = 'Restored movement note.';
    dst.restoreAll(dump);
    expect(dst.listHistory()[0].detail).toBe('Restored audit note.');
    expect(dst.listInvHistory()[0].detail).toBe('Restored movement note.');
    expect(dst.getBolByNumber('BOL-00091')).not.toBeNull();
  });
});

describe('restoreAll BOL items gate (bay-restore-bol-items-validation)', () => {
  function seededTwoItems(): Store {
    const src = new Store(':memory:');
    src.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-00093', shipFrom: 'Warehouse A',
      deliveryAddress: '1 Main St', requestBy: 'Jane',
      items: [
        { quantity: 2, modelDescription: 'FIRST', rrNumber: '1', weight: '5' },
        { quantity: 3, modelDescription: 'SECOND', rrNumber: '2', weight: '6' },
      ],
    });
    return src;
  }

  function withItem(mut: (rows: Record<string, unknown>[]) => void): Record<string, unknown> {
    const dump = seededTwoItems().dumpAll() as Record<string, unknown>;
    mut(dump.bol_items as Record<string, unknown>[]);
    return dump;
  }

  function seededDestination(): Store {
    const dst = new Store(':memory:');
    dst.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-KEEP', shipFrom: 'Warehouse A',
      deliveryAddress: '1 Main St', requestBy: 'Jane',
      items: [{ quantity: 1, modelDescription: 'KEEP', rrNumber: '1', weight: '5' }],
    });
    return dst;
  }

  it('rejects a flag that is not 0 or 1 and leaves the destination untouched', () => {
    const dst = seededDestination();
    expect(() => dst.restoreAll(withItem((rows) => { rows[1].found = 'false'; })))
      .toThrow(/invalid BOL item in backup: BOL item found flag must be 0 or 1\./);
    expect(() => dst.restoreAll(withItem((rows) => { rows[1].picked = 2; })))
      .toThrow(/invalid BOL item in backup: BOL item picked flag must be 0 or 1\./);
    expect(dst.getBolByNumber('BOL-KEEP')).not.toBeNull();
    expect(dst.getBolByNumber('BOL-00093')).toBeNull();
  });

  it('rejects a negative, fractional or text position', () => {
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(withItem((rows) => { rows[1].position = -1; })))
      .toThrow(/invalid BOL item in backup: BOL item position must be a whole number of 0 or more\./);
    expect(() => dst.restoreAll(withItem((rows) => { rows[1].position = 2.5; })))
      .toThrow(/invalid BOL item in backup: BOL item position must be a whole number of 0 or more\./);
    expect(() => dst.restoreAll(withItem((rows) => { rows[1].position = 'garbage'; })))
      .toThrow(/invalid BOL item in backup: BOL item position must be a whole number of 0 or more\./);
  });

  it('rejects an orphan or malformed bol id with the gate message, not a raw FK error', () => {
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(withItem((rows) => { rows[1].bol_id = 9999; })))
      .toThrow(/invalid BOL item in backup: BOL item bol id must match a BOL document in the backup\./);
    expect(() => dst.restoreAll(withItem((rows) => { rows[1].bol_id = 2.5; })))
      .toThrow(/invalid BOL item in backup: BOL item bol id must be a positive integer\./);
  });

  it('a backup with VALID flags still restores, reads back checked and keeps line order', () => {
    const dst = new Store(':memory:');
    const dump = withItem((rows) => { rows[1].found = 1; });
    dst.restoreAll(dump);
    const bol = dst.getBolByNumber('BOL-00093');
    expect(bol?.items.map((it) => it.modelDescription)).toEqual(['FIRST', 'SECOND']);
    expect(bol?.items[0].found).toBe(false);
    expect(bol?.items[1].found).toBe(true);
  });
});

describe('restoreAll duplicate unique keys (bay-restore-duplicate-unique-keys)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-00091', shipFrom: 'Warehouse A',
      deliveryAddress: '1 Main St', requestBy: 'Jane',
      items: [{ quantity: 2, modelDescription: 'X', rrNumber: '1', weight: '5' }],
    });
    const item = src.createInvItem({ sku: 'RT-8', name: 'Round Trip 8', description: '', unit: '', weight: '', customer: '', project: '' });
    const loc = src.listLocations()[0];
    src.recordMovement({ type: 'entry', itemId: item.id!, quantity: 4, toLocationId: loc.id! });
    return src;
  }

  function sentinelDst(): Store {
    const dst = new Store(':memory:');
    dst.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-77777', shipFrom: 'Sentinel',
      deliveryAddress: '9 Sentinel St', requestBy: 'Sam',
      items: [{ quantity: 1, modelDescription: 'S', rrNumber: '7', weight: '1' }],
    });
    return dst;
  }

  it('rejects a duplicated BOL number with a clear message and leaves the destination intact', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    const docs = dump.bol_documents as Record<string, unknown>[];
    docs.push({ ...docs[0], id: 999 });
    const items = dump.bol_items as Record<string, unknown>[];
    for (const it of items.filter((i) => i.bol_id === docs[0].id)) {
      items.push({ ...it, id: 9000 + Number(it.id), bol_id: 999 });
    }
    const dst = sentinelDst();
    expect(() => dst.restoreAll(dump)).toThrow(/BOL number "BOL-00091" is duplicated in the backup/);
    expect(dst.getBolByNumber('BOL-77777')).not.toBeNull();
    expect(dst.getBolByNumber('BOL-00091')).toBeNull();
  });

  it('rejects a duplicated location code and a duplicated item SKU', () => {
    const dumpLoc = seededStore().dumpAll() as Record<string, unknown>;
    const locs = dumpLoc.inv_locations as Record<string, unknown>[];
    locs.push({ ...locs[0], id: 999 });
    expect(() => sentinelDst().restoreAll(dumpLoc)).toThrow(/Location code .* is duplicated in the backup/);

    const dumpSku = seededStore().dumpAll() as Record<string, unknown>;
    const items = dumpSku.inv_items as Record<string, unknown>[];
    items.push({ ...items[0], id: 999 });
    expect(() => sentinelDst().restoreAll(dumpSku)).toThrow(/Inventory item SKU "RT-8" is duplicated in the backup/);
  });

  it('rejects a duplicated row id and a duplicated pallet code', () => {
    const dumpId = seededStore().dumpAll() as Record<string, unknown>;
    const docs = dumpId.bol_documents as Record<string, unknown>[];
    docs.push({ ...docs[0], bol_number: 'BOL-00092' });
    const items = dumpId.bol_items as Record<string, unknown>[];
    for (const it of items.filter((i) => i.bol_id === docs[0].id)) {
      items.push({ ...it, id: 9000 + Number(it.id) });
    }
    // The cloned items now point at the same document id twice over; the
    // document id itself is the first duplicate the gate must name.
    expect(() => sentinelDst().restoreAll(dumpId)).toThrow(/Table "bol_documents" has a duplicated id/);

    const dumpPallet = seededStore().dumpAll() as Record<string, unknown>;
    dumpPallet.inv_pallets = [
      { id: 501, code: 'PLT-1', location_id: null, x: 0, y: 0, z: 0 },
      { id: 502, code: 'PLT-1', location_id: null, x: 1, y: 0, z: 0 },
    ];
    expect(() => sentinelDst().restoreAll(dumpPallet)).toThrow(/Pallet code "PLT-1" is duplicated in the backup/);
  });
});

describe('restoreAll stock references (bay-restore-stock-references)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-00091', shipFrom: 'Warehouse A',
      deliveryAddress: '1 Main St', requestBy: 'Jane',
      items: [{ quantity: 2, modelDescription: 'X', rrNumber: '1', weight: '5' }],
    });
    const item = src.createInvItem({ sku: 'RT-8', name: 'Round Trip 8', description: '', unit: '', weight: '', customer: '', project: '' });
    const loc = src.listLocations()[0];
    src.recordMovement({ type: 'entry', itemId: item.id!, quantity: 4, toLocationId: loc.id! });
    return src;
  }

  function sentinelDst(): Store {
    const dst = new Store(':memory:');
    dst.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-77777', shipFrom: 'Sentinel',
      deliveryAddress: '9 Sentinel St', requestBy: 'Sam',
      items: [{ quantity: 1, modelDescription: 'S', rrNumber: '7', weight: '1' }],
    });
    return dst;
  }

  function withStockPatch(patch: Record<string, unknown>): Record<string, unknown> {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    const stock = dump.inv_stock as Record<string, unknown>[];
    stock[0] = { ...stock[0], ...patch };
    return dump;
  }

  it('rejects a stock row whose pallet or box is not in the backup, destination intact', () => {
    const dstPallet = sentinelDst();
    expect(() => dstPallet.restoreAll(withStockPatch({ pallet_id: 999 })))
      .toThrow(/Stock pallet id must match a pallet in the backup/);
    expect(dstPallet.getBolByNumber('BOL-77777')).not.toBeNull();
    expect(dstPallet.listStock()).toEqual([]);

    const dstBox = sentinelDst();
    expect(() => dstBox.restoreAll(withStockPatch({ box_id: 888 })))
      .toThrow(/Stock box id must match a box in the backup/);
    expect(dstBox.getBolByNumber('BOL-77777')).not.toBeNull();
  });

  it('rejects a stock row whose item or location is not in the backup with a clear message', () => {
    expect(() => sentinelDst().restoreAll(withStockPatch({ item_id: 999 })))
      .toThrow(/Stock item id must match an inventory item in the backup/);
    expect(() => sentinelDst().restoreAll(withStockPatch({ location_id: 999 })))
      .toThrow(/Stock location id must match a location in the backup/);
  });

  it('restores stock that points at a pallet and box present in the backup', () => {
    const dump = withStockPatch({ pallet_id: 501, box_id: 601 });
    const locs = dump.inv_locations as Record<string, unknown>[];
    dump.inv_pallets = [{ id: 501, code: 'PLT-1', location_id: locs[0].id, x: 0, y: 0, z: 0 }];
    dump.inv_boxes = [{ id: 601, code: 'BOX-1', pallet_id: 501, location_id: locs[0].id, x: 0, y: 0, z: 0 }];
    const dst = sentinelDst();
    dst.restoreAll(dump);
    const stock = dst.listStock();
    expect(stock).toHaveLength(1);
    expect(stock[0].palletId).toBe(501);
    expect(stock[0].boxId).toBe(601);
    expect(stock[0].quantity).toBe(4);
  });
});

describe('restoreAll movement references (bay-restore-movement-references)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-00091', shipFrom: 'Warehouse A',
      deliveryAddress: '1 Main St', requestBy: 'Jane',
      items: [{ quantity: 2, modelDescription: 'X', rrNumber: '1', weight: '5' }],
    });
    const item = src.createInvItem({ sku: 'RT-8', name: 'Round Trip 8', description: '', unit: '', weight: '', customer: '', project: '' });
    const loc = src.listLocations()[0];
    src.recordMovement({ type: 'entry', itemId: item.id!, quantity: 4, toLocationId: loc.id! });
    return src;
  }

  function sentinelDst(): Store {
    const dst = new Store(':memory:');
    dst.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-77777', shipFrom: 'Sentinel',
      deliveryAddress: '9 Sentinel St', requestBy: 'Sam',
      items: [{ quantity: 1, modelDescription: 'S', rrNumber: '7', weight: '1' }],
    });
    return dst;
  }

  function withMovementPatch(patch: Record<string, unknown>): Record<string, unknown> {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    const movs = dump.inv_movements as Record<string, unknown>[];
    movs[0] = { ...movs[0], ...patch };
    return dump;
  }

  it('rejects a movement whose item or destination location is not in the backup, destination intact', () => {
    const dstItem = sentinelDst();
    expect(() => dstItem.restoreAll(withMovementPatch({ item_id: 999 })))
      .toThrow(/Movement item id must match an inventory item in the backup/);
    expect(dstItem.getBolByNumber('BOL-77777')).not.toBeNull();
    expect(dstItem.listMovements(10)).toEqual([]);

    const dstLoc = sentinelDst();
    expect(() => dstLoc.restoreAll(withMovementPatch({ to_location_id: 999 })))
      .toThrow(/Movement destination location id must match a location in the backup/);
    expect(dstLoc.getBolByNumber('BOL-77777')).not.toBeNull();
  });

  it('rejects a movement whose source location or BOL is not in the backup with a clear message', () => {
    expect(() => sentinelDst().restoreAll(withMovementPatch({ from_location_id: 999 })))
      .toThrow(/Movement source location id must match a location in the backup/);
    expect(() => sentinelDst().restoreAll(withMovementPatch({ bol_id: 999 })))
      .toThrow(/Movement BOL id must match a BOL document in the backup/);
  });

  it('restores a movement that points at a BOL present in the backup', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    const docs = dump.bol_documents as Record<string, unknown>[];
    const movs = dump.inv_movements as Record<string, unknown>[];
    movs[0] = { ...movs[0], bol_id: docs[0].id };
    const dst = sentinelDst();
    dst.restoreAll(dump);
    const list = dst.listMovements(10);
    expect(list).toHaveLength(1);
    expect(list[0].bolId).toBe(docs[0].id);
    expect(list[0].bolNumber).toBe('BOL-00091');
    expect(list[0].quantity).toBe(4);
  });
});

describe('restoreAll structure references (bay-restore-structure-references)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-00091', shipFrom: 'Warehouse A',
      deliveryAddress: '1 Main St', requestBy: 'Jane',
      items: [{ quantity: 2, modelDescription: 'X', rrNumber: '1', weight: '5' }],
    });
    return src;
  }

  function sentinelDst(): Store {
    const dst = new Store(':memory:');
    dst.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-77777', shipFrom: 'Sentinel',
      deliveryAddress: '9 Sentinel St', requestBy: 'Sam',
      items: [{ quantity: 1, modelDescription: 'S', rrNumber: '7', weight: '1' }],
    });
    return dst;
  }

  it('rejects a location whose warehouse is not in the backup, destination intact', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    (dump.inv_locations as Record<string, unknown>[])[0].warehouse_id = 999;
    const dst = sentinelDst();
    expect(() => dst.restoreAll(dump))
      .toThrow(/Location warehouse id must match a warehouse in the backup/);
    expect(dst.getBolByNumber('BOL-77777')).not.toBeNull();
    expect(dst.getBolByNumber('BOL-00091')).toBeNull();
    expect(dst.listLocations()[0].warehouseId).toBe(1);
  });

  it('rejects a pallet whose location is not in the backup and a box whose pallet or location is not in the backup', () => {
    const dumpPallet = seededStore().dumpAll() as Record<string, unknown>;
    dumpPallet.inv_pallets = [{ id: 501, code: 'PLT-1', location_id: 999, x: 0, y: 0, z: 0 }];
    const dstPallet = sentinelDst();
    expect(() => dstPallet.restoreAll(dumpPallet))
      .toThrow(/Pallet location id must match a location in the backup/);
    expect(dstPallet.getBolByNumber('BOL-77777')).not.toBeNull();
    expect(dstPallet.listPallets()).toEqual([]);

    const dumpBoxPallet = seededStore().dumpAll() as Record<string, unknown>;
    dumpBoxPallet.inv_boxes = [{ id: 601, code: 'BOX-1', pallet_id: 999, location_id: null, x: 0, y: 0, z: 0 }];
    expect(() => sentinelDst().restoreAll(dumpBoxPallet))
      .toThrow(/Box pallet id must match a pallet in the backup/);

    const dumpBoxLoc = seededStore().dumpAll() as Record<string, unknown>;
    dumpBoxLoc.inv_boxes = [{ id: 601, code: 'BOX-1', pallet_id: null, location_id: 999, x: 0, y: 0, z: 0 }];
    expect(() => sentinelDst().restoreAll(dumpBoxLoc))
      .toThrow(/Box location id must match a location in the backup/);
  });

  it('restores a pallet and box that point at rows present in the backup', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    const locs = dump.inv_locations as Record<string, unknown>[];
    dump.inv_pallets = [{ id: 501, code: 'PLT-1', location_id: locs[0].id, x: 0, y: 0, z: 0 }];
    dump.inv_boxes = [{ id: 601, code: 'BOX-1', pallet_id: 501, location_id: locs[0].id, x: 0, y: 0, z: 0 }];
    const dst = sentinelDst();
    dst.restoreAll(dump);
    const pallets = dst.listPallets();
    expect(pallets).toHaveLength(1);
    expect(pallets[0].locationId).toBe(locs[0].id);
    const boxes = dst.listBoxes();
    expect(boxes).toHaveLength(1);
    expect(boxes[0].palletId).toBe(501);
    expect(boxes[0].locationId).toBe(locs[0].id);
  });
});

describe('restoreAll project customer reference (bay-restore-project-customer-reference)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    const cust = src.createCatalog('customers', { name: 'Acme', contact: '', phone: '', email: '', address: '' } as never);
    const proj = src.createCatalog('projects', { name: 'Proj A', customer_id: cust.id, description: '' } as never);
    src.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-00091', shipFrom: 'Warehouse A',
      deliveryAddress: '1 Main St', requestBy: 'Jane',
      customerId: cust.id, projectId: proj.id,
      items: [{ quantity: 2, modelDescription: 'X', rrNumber: '1', weight: '5' }],
    });
    return src;
  }

  function sentinelDst(): Store {
    const dst = new Store(':memory:');
    dst.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-77777', shipFrom: 'Sentinel',
      deliveryAddress: '9 Sentinel St', requestBy: 'Sam',
      items: [{ quantity: 1, modelDescription: 'S', rrNumber: '7', weight: '1' }],
    });
    return dst;
  }

  it('rejects a project whose customer is not in the backup, destination intact', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    (dump.projects as Record<string, unknown>[])[0].customer_id = 999;
    const dst = sentinelDst();
    expect(() => dst.restoreAll(dump))
      .toThrow(/projects: customer_id must match a customer in the backup/);
    expect(dst.getBolByNumber('BOL-77777')).not.toBeNull();
    expect(dst.getBolByNumber('BOL-00091')).toBeNull();
    expect(dst.listCatalog('projects')).toEqual([]);
  });

  it('restores a project that points at a customer present in the backup, and an unassigned project', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    const custId = (dump.customers as Record<string, unknown>[])[0].id;
    (dump.projects as Record<string, unknown>[]).push(
      { id: 502, name: 'Proj B', customer_id: null, description: '', created_at: '2026-01-01 00:00:00' },
    );
    const dst = sentinelDst();
    dst.restoreAll(dump);
    const projs = dst.listCatalog('projects');
    expect(projs).toHaveLength(2);
    expect(projs.find((p) => p.name === 'Proj A')?.customer_id).toBe(custId);
    expect(projs.find((p) => p.name === 'Proj B')?.customer_id).toBeNull();
    expect(dst.getBolByNumber('BOL-00091')?.customerId).toBe(custId);
  });

  it('still restores a BOL whose customer or project was deleted (historical document)', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    (dump.bol_documents as Record<string, unknown>[])[0].customer_id = 999;
    (dump.bol_documents as Record<string, unknown>[])[0].project_id = 999;
    const dst = sentinelDst();
    dst.restoreAll(dump);
    const bol = dst.getBolByNumber('BOL-00091');
    expect(bol?.customerId).toBe(999);
    expect(bol?.projectId).toBe(999);
  });
});

describe('restoreAll warehouse name duplicate (bay-restore-warehouse-name-duplicate)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-00091', shipFrom: 'Warehouse A',
      deliveryAddress: '1 Main St', requestBy: 'Jane',
      items: [{ quantity: 2, modelDescription: 'X', rrNumber: '1', weight: '5' }],
    });
    return src;
  }

  function sentinelDst(): Store {
    const dst = new Store(':memory:');
    dst.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-77777', shipFrom: 'Sentinel',
      deliveryAddress: '9 Sentinel St', requestBy: 'Sam',
      items: [{ quantity: 1, modelDescription: 'S', rrNumber: '7', weight: '1' }],
    });
    return dst;
  }

  it('rejects a duplicated warehouse name with a clear message and leaves the destination intact', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    const whs = dump.warehouses as Record<string, unknown>[];
    whs.push({ ...whs[0], id: 987 });
    const dst = sentinelDst();
    expect(() => dst.restoreAll(dump))
      .toThrow(/Warehouse name "Main Warehouse" is duplicated in the backup/);
    expect(dst.getBolByNumber('BOL-77777')).not.toBeNull();
    expect(dst.getBolByNumber('BOL-00091')).toBeNull();
    expect(dst.dumpAll().warehouses).toHaveLength(1);
  });

  it('restores distinct warehouse names and an exact-match case variant', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    const whs = dump.warehouses as Record<string, unknown>[];
    // SQLite's UNIQUE on warehouses.name is exact (no NOCASE collation)
    // and the normal createWarehouse route treats a case variant as a
    // different name too, so the gate must not reject it.
    whs.push({ ...whs[0], id: 988, name: 'main warehouse' });
    whs.push({ ...whs[0], id: 989, name: 'Overflow Depot' });
    const dst = sentinelDst();
    dst.restoreAll(dump);
    const names = (dst.dumpAll().warehouses as Record<string, unknown>[]).map((w) => w.name);
    expect(names).toEqual(expect.arrayContaining(['Main Warehouse', 'main warehouse', 'Overflow Depot']));
    expect(dst.getBolByNumber('BOL-00091')).not.toBeNull();
  });
});
