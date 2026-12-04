import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/db';
import { blankBol } from '../src/shared/types';
import { validateBolHistoryActionRecord } from '../src/shared/validation';

// bay-restore-bol-history-action-set: the restore loop for
// bol_history checked each action only with
// validateBolHistoryRecord (non-blank text), so an action the
// house never writes was never checked. Probe measured
// against the real Store: an action of 'teleported', a case
// variant 'Created' and a padded 'created ' all restored
// with NO rejection and read back verbatim through
// listHistory. The house writes exactly four actions:
// logHistory is called only from the BOL create / update /
// delete / duplicate routes, with 'created', 'updated',
// 'deleted' and 'duplicated', so no backup the house
// produces can carry another action — and the action is
// what the history views and the dashboard's
// recent-activity feed show. Boundary: a non-text / absent /
// null / blank action stays to validateBolHistoryRecord in
// the same loop, exactly as before.
describe('restoreAll BOL history action set gate (bay-restore-bol-history-action-set)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-00091', shipFrom: 'Warehouse A',
      deliveryAddress: '1 Main St', requestBy: 'Jane',
      items: [{ quantity: 2, modelDescription: 'X', rrNumber: '1', weight: '5' }],
    });
    return src;
  }

  function historyRows(dump: Record<string, unknown>): Record<string, unknown>[] {
    return dump.bol_history as Record<string, unknown>[];
  }

  it('validator accepts each of the four house actions', () => {
    for (const action of ['created', 'updated', 'deleted', 'duplicated']) {
      expect(validateBolHistoryActionRecord({ action })).toEqual([]);
    }
  });

  it('validator accepts an absent or null action (the same-loop check owns those)', () => {
    expect(validateBolHistoryActionRecord({})).toEqual([]);
    expect(validateBolHistoryActionRecord({ action: null })).toEqual([]);
  });

  it('validator accepts a blank action (validateBolHistoryRecord owns it)', () => {
    expect(validateBolHistoryActionRecord({ action: '' })).toEqual([]);
    expect(validateBolHistoryActionRecord({ action: '   ' })).toEqual([]);
  });

  it('validator leaves a non-text action to validateBolHistoryRecord', () => {
    expect(validateBolHistoryActionRecord({ action: 42 })).toEqual([]);
    expect(validateBolHistoryActionRecord({ action: ['created'] })).toEqual([]);
  });

  it('validator rejects an action the house never writes', () => {
    expect(validateBolHistoryActionRecord({ action: 'teleported' })).toEqual(['BOL history action must be one of: created, updated, deleted, duplicated.']);
  });

  it('validator rejects a case variant of a house action', () => {
    expect(validateBolHistoryActionRecord({ action: 'Created' })).toEqual(['BOL history action must be one of: created, updated, deleted, duplicated.']);
  });

  it('validator rejects a padded house action', () => {
    expect(validateBolHistoryActionRecord({ action: 'created ' })).toEqual(['BOL history action must be one of: created, updated, deleted, duplicated.']);
  });

  it('restore rejects a foreign history action with the set message and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    dst.createBol({
      ...blankBol('warehouse'), bolNumber: 'BOL-DST', shipFrom: 'Warehouse B',
      deliveryAddress: '2 Main St', requestBy: 'John',
      items: [{ quantity: 1, modelDescription: 'Y', rrNumber: '2', weight: '3' }],
    });
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    historyRows(dump)[0].action = 'teleported';
    expect(() => dst.restoreAll(dump)).toThrow(/Backup rejected: invalid BOL history row in backup: BOL history action must be one of: created, updated, deleted, duplicated\./);
    const actions = dst.listHistory().map((h) => h.action);
    expect(actions).toContain('created');
    expect(actions).not.toContain('teleported');
  });

  it('restore rejects a case-variant history action with the set message', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    historyRows(dump)[0].action = 'Created';
    expect(() => new Store(':memory:').restoreAll(dump)).toThrow(/BOL history action must be one of: created, updated, deleted, duplicated\./);
  });

  it('restore rejects a padded history action with the set message', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    historyRows(dump)[0].action = 'created ';
    expect(() => new Store(':memory:').restoreAll(dump)).toThrow(/BOL history action must be one of: created, updated, deleted, duplicated\./);
  });

  it('restore accepts the unmutated house dump with its history action exact', () => {
    const src = seededStore();
    const dump = src.dumpAll() as Record<string, unknown>;
    const dst = new Store(':memory:');
    dst.restoreAll(dump);
    const history = dst.listHistory();
    expect(history.length).toBeGreaterThan(0);
    expect(history.map((h) => h.action)).toContain('created');
  });
});
