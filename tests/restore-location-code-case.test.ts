import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/db';
import { validateLocationCodeRecord } from '../src/shared/validation';

// bay-restore-location-code-case: the restore gate for inv_locations
// checked the code with validateLocationCode, but that validator
// trims and uppercases before testing the format, and
// parseLocationCode does the same, so the code's exact shape was
// never checked. Probe measured against the real Store: a lowercase
// code 'a-01-01-01' restored with NO rejection and read back
// verbatim, and a padded code ' A-01-01-01 ' restored with NO
// rejection and read back verbatim with its spaces. The house
// writes exactly one code shape: buildLocationCode builds it
// trimmed and uppercased and the seed writes 'A-01-01-01'.
// Boundary: a non-text / absent / null / blank code stays to
// validateLocationCode in the same loop, exactly as before.
describe('restoreAll location code case gate (bay-restore-location-code-case)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createWarehouse('Probe Warehouse', 30, 20, 6);
    return src;
  }

  function locRows(dump: Record<string, unknown>): Record<string, unknown>[] {
    return dump.inv_locations as Record<string, unknown>[];
  }

  it('validator accepts an exact uppercase code', () => {
    expect(validateLocationCodeRecord({ code: 'A-01-01-01' })).toEqual([]);
    expect(validateLocationCodeRecord({ code: 'ABC-12-34-56' })).toEqual([]);
  });

  it('validator accepts an absent or null code (validateLocationCode owns those)', () => {
    expect(validateLocationCodeRecord({})).toEqual([]);
    expect(validateLocationCodeRecord({ code: null })).toEqual([]);
  });

  it('validator accepts a blank code (validateLocationCode owns it)', () => {
    expect(validateLocationCodeRecord({ code: '' })).toEqual([]);
    expect(validateLocationCodeRecord({ code: '   ' })).toEqual([]);
  });

  it('validator leaves a non-text code to validateLocationCode', () => {
    expect(validateLocationCodeRecord({ code: 42 })).toEqual([]);
    expect(validateLocationCodeRecord({ code: ['A-01-01-01'] })).toEqual([]);
  });

  it('validator rejects a lowercase code', () => {
    expect(validateLocationCodeRecord({ code: 'a-01-01-01' })).toEqual(['Location code must be uppercase text.']);
  });

  it('validator rejects a mixed-case code', () => {
    expect(validateLocationCodeRecord({ code: 'Ab-01-01-01' })).toEqual(['Location code must be uppercase text.']);
  });

  it('validator rejects a code with surrounding spaces', () => {
    expect(validateLocationCodeRecord({ code: ' A-01-01-01 ' })).toEqual(['Location code must be uppercase text.']);
  });

  it('restore rejects a lowercase code with the uppercase message and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    dst.createWarehouse('Own Warehouse', 30, 20, 6);
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    locRows(dump)[0].code = 'a-01-01-01';
    expect(() => dst.restoreAll(dump)).toThrow(/Backup rejected: invalid location in backup: Location code must be uppercase text\./);
    const names = dst.listWarehouses().map((w) => w.name);
    expect(names).toContain('Own Warehouse');
    expect(names).not.toContain('Probe Warehouse');
  });

  it('restore rejects a padded code with the uppercase message and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    dst.createWarehouse('Own Warehouse', 30, 20, 6);
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    locRows(dump)[0].code = ' A-01-01-01 ';
    expect(() => dst.restoreAll(dump)).toThrow(/Backup rejected: invalid location in backup: Location code must be uppercase text\./);
    expect(dst.listWarehouses().map((w) => w.name)).toContain('Own Warehouse');
  });

  it('restore rejects a mixed-case code with the uppercase message', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    locRows(dump)[0].code = 'Ab-01-01-01';
    expect(() => new Store(':memory:').restoreAll(dump)).toThrow(/Location code must be uppercase text\./);
  });

  it('restore accepts the unmutated house dump with its location code exact', () => {
    const src = seededStore();
    const dump = src.dumpAll() as Record<string, unknown>;
    const dst = new Store(':memory:');
    dst.restoreAll(dump);
    expect(dst.listWarehouses().map((w) => w.name)).toContain('Probe Warehouse');
    const locs = dst.listLocations();
    expect(locs.length).toBeGreaterThan(0);
    expect(locs[0].code).toBe('A-01-01-01');
    expect(locs[0].zone).toBe('A');
  });
});
