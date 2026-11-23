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
