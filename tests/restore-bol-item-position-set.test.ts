import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/db';

// bay-restore-bol-item-position-set: the restore loop for
// bol_items checked each row's position on its own with
// validateBolItemRecord (a whole number of 0 or more; absent
// valid because the insert binds only present columns and the
// schema defaults position to 0), but never the SET of
// positions within one BOL. Probe measured against the real
// Store: a second line carrying position 0, a third line
// carrying position 5 and two lines carrying no position all
// restored with NO rejection and were stored verbatim as
// 0/0/2, 0/1/5 and 0/0/0. The house writes exactly one set
// per BOL: insertItems is the only writer of position and
// stores each line's zero-based index, so a BOL with n lines
// always carries exactly 0..n-1, and rowToBol reads the lines
// back ORDER BY position. Boundary: a per-row invalid position
// (negative / fractional / text / null) stays to
// validateBolItemRecord in the same loop, exactly as before.
describe('restoreAll BOL item position-set gate (bay-restore-bol-item-position-set)', () => {
  type BolSpec = { bolNumber: string; descriptions: string[] };

  function makeStore(specs: BolSpec[]): Store {
    const src = new Store(':memory:');
    for (const spec of specs) {
      src.createBol({
        bolNumber: spec.bolNumber, template: 'warehouse', date: '2026-01-15',
        shipFrom: 'Warehouse A', deliveryAddress: '1 Main St', requestBy: 'Jane',
        items: spec.descriptions.map((d, i) => ({
          quantity: i + 1, modelDescription: d, rrNumber: `990${i}`, weight: '10 lb',
        })),
      } as never);
    }
    return src;
  }

  function seededStore(): Store {
    return makeStore([{ bolNumber: 'BOL-00091', descriptions: ['Widget X', 'Widget Y', 'Widget Z'] }]);
  }

  function dstStore(): Store {
    return makeStore([{ bolNumber: 'BOL-00001', descriptions: ['Dst Widget'] }]);
  }

  function rows(dump: Record<string, unknown>): Record<string, unknown>[] {
    return dump.bol_items as Record<string, unknown>[];
  }

  function storedItems(dst: Store): unknown {
    const dump = dst.dumpAll() as Record<string, unknown>;
    return rows(dump).map((r) => [r.bol_id, r.position, r.model_description]);
  }

  it('restore accepts the exact house dump and keeps positions 0/1/2', () => {
    const dst = dstStore();
    dst.restoreAll(seededStore().dumpAll() as Record<string, unknown>);
    expect(storedItems(dst)).toEqual([[1, 0, 'Widget X'], [1, 1, 'Widget Y'], [1, 2, 'Widget Z']]);
    expect(dst.getBol(1)?.items.map((i) => i.modelDescription)).toEqual(['Widget X', 'Widget Y', 'Widget Z']);
  });

  it('restore rejects a duplicated position with its message and leaves the destination untouched', () => {
    const dst = dstStore();
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    rows(dump)[1].position = 0;
    expect(() => dst.restoreAll(dump)).toThrow(/Backup rejected: invalid BOL item in backup: BOL item positions for BOL id 1 must be exactly 0 to 2 with no duplicates or gaps\./);
    expect(storedItems(dst)).toEqual([[1, 0, 'Dst Widget']]);
  });

  it('restore rejects a gapped position and leaves the destination untouched', () => {
    const dst = dstStore();
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    rows(dump)[2].position = 5;
    expect(() => dst.restoreAll(dump)).toThrow(/BOL item positions for BOL id 1 must be exactly 0 to 2 with no duplicates or gaps\./);
    expect(storedItems(dst)).toEqual([[1, 0, 'Dst Widget']]);
  });

  it('restore rejects two absent positions (both default to 0) as duplicates', () => {
    const dst = dstStore();
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    delete rows(dump)[1].position;
    delete rows(dump)[2].position;
    expect(() => dst.restoreAll(dump)).toThrow(/BOL item positions for BOL id 1 must be exactly 0 to 2 with no duplicates or gaps\./);
    expect(storedItems(dst)).toEqual([[1, 0, 'Dst Widget']]);
  });

  it('restore rejects a single-line BOL whose only position is 1', () => {
    const dst = dstStore();
    const dump = makeStore([{ bolNumber: 'BOL-00077', descriptions: ['Only Widget'] }]).dumpAll() as Record<string, unknown>;
    rows(dump)[0].position = 1;
    expect(() => dst.restoreAll(dump)).toThrow(/BOL item positions for BOL id 1 must be exactly 0 to 0 with no duplicates or gaps\./);
    expect(storedItems(dst)).toEqual([[1, 0, 'Dst Widget']]);
  });

  it('restore accepts two BOLs that each carry their own exact 0..n-1 set', () => {
    const dst = dstStore();
    const dump = makeStore([
      { bolNumber: 'BOL-00091', descriptions: ['Widget X', 'Widget Y'] },
      { bolNumber: 'BOL-00092', descriptions: ['Gadget A', 'Gadget B', 'Gadget C'] },
    ]).dumpAll() as Record<string, unknown>;
    dst.restoreAll(dump);
    expect(storedItems(dst)).toEqual([
      [1, 0, 'Widget X'], [1, 1, 'Widget Y'],
      [2, 0, 'Gadget A'], [2, 1, 'Gadget B'], [2, 2, 'Gadget C'],
    ]);
  });

  it('restore rejects when only the second BOL carries a duplicated position', () => {
    const dst = dstStore();
    const dump = makeStore([
      { bolNumber: 'BOL-00091', descriptions: ['Widget X', 'Widget Y'] },
      { bolNumber: 'BOL-00092', descriptions: ['Gadget A', 'Gadget B', 'Gadget C'] },
    ]).dumpAll() as Record<string, unknown>;
    rows(dump).filter((r) => r.bol_id === 2)[1].position = 0;
    expect(() => dst.restoreAll(dump)).toThrow(/BOL item positions for BOL id 2 must be exactly 0 to 2 with no duplicates or gaps\./);
    expect(storedItems(dst)).toEqual([[1, 0, 'Dst Widget']]);
  });
});
