import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/db';
import { validateLocationTextRecord } from '../src/shared/validation';

// bay-restore-location-zone-text: the restore gate for inv_locations
// type-checked the code (validateLocationCode) and compared the
// parsed code against the row's zone only through
// String(row.zone ?? '').toUpperCase(), so the zone's own shape was
// never checked. Probe measured against the real Store: a zone given
// as the array ['A'] restored with NO rejection (the String(...)
// coercion made it read back as 'A') and a lowercase zone 'a'
// restored verbatim and read back as 'a', while a numeric or boolean
// zone was rejected only by the code-mismatch message, which blames
// the code. The house writes exactly one zone shape:
// buildLocationCode trims and uppercases it and the seed writes 'A'.
// Boundary: an absent / null / blank zone stays to the code-mismatch
// check in the same loop, exactly as before.
describe('restoreAll location zone text gate (bay-restore-location-zone-text)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createWarehouse('Probe Warehouse', 30, 20, 6);
    return src;
  }

  function locRows(dump: Record<string, unknown>): Record<string, unknown>[] {
    return dump.inv_locations as Record<string, unknown>[];
  }

  it('validator accepts an uppercase text zone', () => {
    expect(validateLocationTextRecord({ zone: 'A' })).toEqual([]);
    expect(validateLocationTextRecord({ zone: 'AB' })).toEqual([]);
  });

  it('validator accepts an absent or null zone (the mismatch check owns those)', () => {
    expect(validateLocationTextRecord({})).toEqual([]);
    expect(validateLocationTextRecord({ zone: null })).toEqual([]);
  });

  it('validator rejects a numeric zone as non-text', () => {
    expect(validateLocationTextRecord({ zone: 42 })).toEqual(['Location zone must be text.']);
  });

  it('validator rejects a boolean zone as non-text', () => {
    expect(validateLocationTextRecord({ zone: true })).toEqual(['Location zone must be text.']);
  });

  it('validator rejects an array zone as non-text', () => {
    expect(validateLocationTextRecord({ zone: ['A'] })).toEqual(['Location zone must be text.']);
  });

  it('validator rejects a lowercase zone', () => {
    expect(validateLocationTextRecord({ zone: 'a' })).toEqual(['Location zone must be uppercase text.']);
  });

  it('validator rejects a zone with surrounding spaces', () => {
    expect(validateLocationTextRecord({ zone: ' A ' })).toEqual(['Location zone must be uppercase text.']);
  });

  it('restore rejects an array zone with the text message and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    dst.createWarehouse('Own Warehouse', 30, 20, 6);
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    locRows(dump)[0].zone = ['A'];
    expect(() => dst.restoreAll(dump)).toThrow(/Backup rejected: invalid location in backup: Location zone must be text\./);
    const names = dst.listWarehouses().map((w) => w.name);
    expect(names).toContain('Own Warehouse');
    expect(names).not.toContain('Probe Warehouse');
  });

  it('restore rejects a lowercase zone with the uppercase message and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    dst.createWarehouse('Own Warehouse', 30, 20, 6);
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    locRows(dump)[0].zone = 'a';
    expect(() => dst.restoreAll(dump)).toThrow(/Backup rejected: invalid location in backup: Location zone must be uppercase text\./);
    expect(dst.listWarehouses().map((w) => w.name)).toContain('Own Warehouse');
  });

  it('restore rejects a numeric zone with the text message, not the code-mismatch message', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    locRows(dump)[0].zone = 42;
    expect(() => new Store(':memory:').restoreAll(dump)).toThrow(/Location zone must be text\./);
  });

  it('restore accepts the unmutated house dump with its location zone exact', () => {
    const src = seededStore();
    const dump = src.dumpAll() as Record<string, unknown>;
    const dst = new Store(':memory:');
    dst.restoreAll(dump);
    expect(dst.listWarehouses().map((w) => w.name)).toContain('Probe Warehouse');
    const locs = dst.listLocations();
    expect(locs.length).toBeGreaterThan(0);
    expect(locs[0].zone).toBe('A');
    expect(locs[0].code).toBe('A-01-01-01');
  });
});
