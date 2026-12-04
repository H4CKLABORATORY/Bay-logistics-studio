import { describe, expect, it } from 'vitest';
import { Store } from '../src/main/db';
import { validatePalletBoxCodeRecord } from '../src/shared/validation';

// bay-restore-pallet-box-code-form: the restore loops for
// inv_pallets / inv_boxes checked each code only as required
// text (typeof string, non-blank after trim), so the code's
// exact shape was never checked. Probe measured against the
// real Store: a padded pallet code ' PLT-1 ', a leading-space
// code and a trailing-tab code, and a padded box code
// ' BOX-1 ' and a trailing-tab box code all restored with NO
// rejection and read back verbatim. The house writes exactly
// one code shape: the IPC routes trim the code (code.trim()
// in pallet:create / box:create) before createPallet /
// createBox, so no backup the house produces can carry a
// padded code — and the code is each table's UNIQUE key and
// its lookup key, so a padded copy is a different key the
// house's own lookups never find.
// Boundary: a non-text / absent / null / blank code stays to
// the required check in the same loop, exactly as before.
describe('restoreAll pallet/box code form gate (bay-restore-pallet-box-code-form)', () => {
  function seededStore(): Store {
    const src = new Store(':memory:');
    src.createPallet('PLT-1', null, 0, 0, 0);
    src.createBox('BOX-1', null, null, 0, 0, 0);
    return src;
  }

  function palletRows(dump: Record<string, unknown>): Record<string, unknown>[] {
    return dump.inv_pallets as Record<string, unknown>[];
  }

  function boxRows(dump: Record<string, unknown>): Record<string, unknown>[] {
    return dump.inv_boxes as Record<string, unknown>[];
  }

  it('validator accepts an exact trimmed code for both labels', () => {
    expect(validatePalletBoxCodeRecord({ code: 'PLT-1' }, 'Pallet')).toEqual([]);
    expect(validatePalletBoxCodeRecord({ code: 'BOX-1' }, 'Box')).toEqual([]);
  });

  it('validator accepts an absent or null code (the required check owns those)', () => {
    expect(validatePalletBoxCodeRecord({}, 'Pallet')).toEqual([]);
    expect(validatePalletBoxCodeRecord({ code: null }, 'Box')).toEqual([]);
  });

  it('validator accepts a blank code (the required check owns it)', () => {
    expect(validatePalletBoxCodeRecord({ code: '' }, 'Pallet')).toEqual([]);
    expect(validatePalletBoxCodeRecord({ code: '   ' }, 'Box')).toEqual([]);
  });

  it('validator leaves a non-text code to the required check', () => {
    expect(validatePalletBoxCodeRecord({ code: 42 }, 'Pallet')).toEqual([]);
    expect(validatePalletBoxCodeRecord({ code: ['BOX-1'] }, 'Box')).toEqual([]);
  });

  it('validator rejects a pallet code padded on both sides', () => {
    expect(validatePalletBoxCodeRecord({ code: ' PLT-1 ' }, 'Pallet')).toEqual(['Pallet code must be trimmed text.']);
  });

  it('validator rejects a box code with a leading space', () => {
    expect(validatePalletBoxCodeRecord({ code: ' BOX-1' }, 'Box')).toEqual(['Box code must be trimmed text.']);
  });

  it('validator rejects a pallet code with a trailing tab', () => {
    expect(validatePalletBoxCodeRecord({ code: 'PLT-1\t' }, 'Pallet')).toEqual(['Pallet code must be trimmed text.']);
  });

  it('restore rejects a padded pallet code with the trimmed message and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    dst.createPallet('PLT-DST', null, 1, 1, 1);
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    palletRows(dump)[0].code = ' PLT-1 ';
    expect(() => dst.restoreAll(dump)).toThrow(/Backup rejected: invalid pallet in backup: Pallet code must be trimmed text\./);
    const codes = dst.listPallets().map((p) => p.code);
    expect(codes).toContain('PLT-DST');
    expect(codes).not.toContain(' PLT-1 ');
  });

  it('restore rejects a leading-space pallet code with the trimmed message and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    dst.createPallet('PLT-DST', null, 1, 1, 1);
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    palletRows(dump)[0].code = ' PLT-1';
    expect(() => dst.restoreAll(dump)).toThrow(/Backup rejected: invalid pallet in backup: Pallet code must be trimmed text\./);
    expect(dst.listPallets().map((p) => p.code)).toContain('PLT-DST');
  });

  it('restore rejects a padded box code with the trimmed message and leaves the destination untouched', () => {
    const dst = new Store(':memory:');
    dst.createBox('BOX-DST', null, null, 1, 1, 1);
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    boxRows(dump)[0].code = ' BOX-1 ';
    expect(() => dst.restoreAll(dump)).toThrow(/Backup rejected: invalid box in backup: Box code must be trimmed text\./);
    const codes = dst.listBoxes().map((b) => b.code);
    expect(codes).toContain('BOX-DST');
    expect(codes).not.toContain(' BOX-1 ');
  });

  it('restore rejects a leading-space box code with the trimmed message', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    boxRows(dump)[0].code = ' BOX-1';
    expect(() => new Store(':memory:').restoreAll(dump)).toThrow(/Box code must be trimmed text\./);
  });

  it('restore rejects a trailing-tab box code with the trimmed message', () => {
    const dump = seededStore().dumpAll() as Record<string, unknown>;
    boxRows(dump)[0].code = 'BOX-1\t';
    expect(() => new Store(':memory:').restoreAll(dump)).toThrow(/Box code must be trimmed text\./);
  });

  it('restore accepts the unmutated house dump with its codes exact', () => {
    const src = seededStore();
    const dump = src.dumpAll() as Record<string, unknown>;
    const dst = new Store(':memory:');
    dst.restoreAll(dump);
    expect(dst.listPallets().map((p) => p.code)).toContain('PLT-1');
    expect(dst.listBoxes().map((b) => b.code)).toContain('BOX-1');
  });
});
