import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/db';
import { validateMovementRecord } from '../src/shared/validation';

// bay-restore-movement-text-fields: the restore gate for inv_movements
// mapped each row only to validateMovementInput (type / item / quantity /
// from / to / bol) plus its reference checks — the row's three TEXT
// columns (rr_number, user, note) were covered by nothing but the column
// whitelist. Probe measured against the real Store: a real entry movement
// (rr '9912', user 'jane', note 'dock 3') whose dump was mutated to
// rr_number 9912, user 42, note 7.5 restored WITHOUT rejection and read
// back as rr '9912.0', user '42.0', note '7.5' — SQLite TEXT affinity
// converts a number bound as REAL to its decimal form, so the restored
// RR no longer matches the search by RR number. Boundary: an absent or
// null text field is valid (the restore insert binds only present
// columns, so it falls to the schema default ''); the shape of the rest
// of the fields is already covered by validateMovementInput in the same
// loop — this gate covers only the three text fields.
describe('validateMovementRecord (bay-restore-movement-text-fields)', () => {
  const base = { rr_number: '9912', user: 'jane', note: 'dock 3' };

  it('a movement row with text rr/user/note is valid', () => {
    expect(validateMovementRecord(base)).toEqual([]);
  });

  it('absent text fields are valid (schema defaults apply)', () => {
    expect(validateMovementRecord({})).toEqual([]);
  });

  it('null text fields are valid', () => {
    expect(validateMovementRecord({ rr_number: null, user: null, note: null })).toEqual([]);
  });

  it('a numeric rr_number is rejected', () => {
    expect(validateMovementRecord({ ...base, rr_number: 9912 })).toEqual(['Movement RR number must be text.']);
  });

  it('a numeric user is rejected', () => {
    expect(validateMovementRecord({ ...base, user: 42 })).toEqual(['Movement user must be text.']);
  });

  it('a numeric note is rejected', () => {
    expect(validateMovementRecord({ ...base, note: 7.5 })).toEqual(['Movement note must be text.']);
  });

  it('all three non-text fields accumulate in order', () => {
    expect(validateMovementRecord({ rr_number: 1, user: 2, note: 3 })).toEqual([
      'Movement RR number must be text.',
      'Movement user must be text.',
      'Movement note must be text.',
    ]);
  });
});

describe('restoreAll movement text gate (bay-restore-movement-text-fields)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    const item = src.createInvItem({ sku: 'MT-1', name: 'Movement Text 1', description: '', unit: '', weight: '', customer: '', project: '' });
    const loc = src.listLocations()[0];
    src.recordMovement({ type: 'entry', itemId: item.id!, quantity: 4, toLocationId: loc.id!, rrNumber: '9912', user: 'jane', note: 'dock 3' });
    return src;
  }

  function mutatedDump(field: string, value: unknown): Record<string, unknown> {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    const movs = dump.inv_movements as Record<string, unknown>[];
    movs[0] = { ...movs[0], [field]: value };
    return dump;
  }

  it('restore rejects a numeric rr_number and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    const dstItem = dst.createInvItem({ sku: 'MT-DST', name: 'Destination Own', description: '', unit: '', weight: '', customer: '', project: '' });
    const dstLoc = dst.listLocations()[0];
    dst.recordMovement({ type: 'entry', itemId: dstItem.id!, quantity: 2, toLocationId: dstLoc.id!, rrNumber: '5555', user: 'amy', note: 'keep me' });
    expect(() => dst.restoreAll(mutatedDump('rr_number', 9912))).toThrow(/invalid movement in backup: Movement RR number must be text\./);
    const back = dst.listMovements(10);
    expect(back.length).toBe(1);
    expect(back[0].rrNumber).toBe('5555');
    expect(back[0].user).toBe('amy');
    expect(dst.getStockQty(dstItem.id!, dstLoc.id!)).toBe(2);
  });

  it('restore rejects a numeric user and a numeric note with their own messages', () => {
    const dst = new Store(':memory:');
    expect(() => dst.restoreAll(mutatedDump('user', 42))).toThrow(/invalid movement in backup: Movement user must be text\./);
    expect(() => dst.restoreAll(mutatedDump('note', 7.5))).toThrow(/invalid movement in backup: Movement note must be text\./);
    expect(dst.listMovements(10)).toEqual([]);
  });

  it('a house dump with a text movement still restores', () => {
    const src = seededStore();
    const dst = new Store(':memory:');
    dst.restoreAll(src.dumpAll());
    const back = dst.listMovements(10);
    expect(back.length).toBe(1);
    expect(back[0].rrNumber).toBe('9912');
    expect(back[0].user).toBe('jane');
    expect(back[0].note).toBe('dock 3');
    const item = dst.listInvItems('MT-1')[0];
    const loc = dst.listLocations()[0];
    expect(dst.getStockQty(item.id!, loc.id!)).toBe(4);
  });
});
