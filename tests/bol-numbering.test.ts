import { describe, expect, it } from 'vitest';
import { allocateBolNumber, allocateNumbering, effectiveNextNumber, formatBolNumber, isBolTemplateKey, nextBolPreviews, parseBolNumber, validateNumberingSettings } from '../src/shared/bolNumbering';
import type { BolDocument, NumberingSettings } from '../src/shared/types';
import { Store } from '../src/main/db';
import { blankBol } from '../src/shared/types';

describe('formatBolNumber', () => {
  it('pads with zeroes to the configured length', () => {
    expect(formatBolNumber('BOL-', 1, 5)).toBe('BOL-00001');
    expect(formatBolNumber('BOL-', 42, 5)).toBe('BOL-00042');
    expect(formatBolNumber('WH-', 123456, 5)).toBe('WH-123456'); // longer than pad: no truncation
  });
  it('rejects negative numbers', () => {
    expect(() => formatBolNumber('BOL-', -1)).toThrow();
  });
});

describe('allocateBolNumber', () => {
  it('allocates consecutive numbers', () => {
    const used = new Set<string>();
    const first = allocateBolNumber(used, 'BOL-', 1, 5);
    expect(first.bolNumber).toBe('BOL-00001');
    used.add(first.bolNumber);
    const second = allocateBolNumber(used, 'BOL-', first.nextNumber, 5);
    expect(second.bolNumber).toBe('BOL-00002');
    expect(second.nextNumber).toBe(3);
  });
  it('never returns a duplicate — skips numbers already in use', () => {
    const used = new Set(['BOL-00001', 'BOL-00002', 'BOL-00003']);
    const { bolNumber, nextNumber } = allocateBolNumber(used, 'BOL-', 1, 5);
    expect(bolNumber).toBe('BOL-00004');
    expect(nextNumber).toBe(5);
  });
  it('allocates 100 unique numbers in a row without duplicates', () => {
    const used = new Set<string>();
    let next = 1;
    for (let i = 0; i < 100; i++) {
      const r = allocateBolNumber(used, 'BOL-', next, 5);
      expect(used.has(r.bolNumber)).toBe(false);
      used.add(r.bolNumber);
      next = r.nextNumber;
    }
    expect(used.size).toBe(100);
  });
});

describe('validateNumberingSettings', () => {
  it('accepts the default block and an absent block', () => {
    expect(validateNumberingSettings({ mode: 'global', prefix: 'BOL-', nextNumber: 1, padLength: 5 })).toEqual([]);
    expect(validateNumberingSettings({ mode: 'per-template', prefix: '', nextNumber: 999, padLength: 8 })).toEqual([]);
    expect(validateNumberingSettings({ mode: 'global', prefix: 'WH-', nextNumber: 3, padLength: 1 })).toEqual([]);
    expect(validateNumberingSettings(undefined)).toEqual([]);
  });
  it('rejects a null block: null is not absent (no top-level merge rescues it)', () => {
    // Probe (bay-settings-null-blocks-validation): a stored
    // numbering:null replaced the whole block after getSettings'
    // top-level merge, and BOL allocation threw reading .prefix.
    expect(validateNumberingSettings(null)).toEqual(['Numbering settings must be an object.']);
  });
  it('rejects corrupt next numbers that allocation would throw on or silently rewrite', () => {
    for (const nextNumber of [NaN, 2.5, 0, -7, '3', undefined]) {
      expect(validateNumberingSettings({ mode: 'global', prefix: 'BOL-', nextNumber, padLength: 5 }).length).toBeGreaterThan(0);
    }
  });
  it('rejects padding outside the renderer bounds of 1 to 8', () => {
    for (const padLength of [NaN, 2.5, 0, -1, 9, 100, '5', undefined]) {
      expect(validateNumberingSettings({ mode: 'global', prefix: 'BOL-', nextNumber: 1, padLength }).length).toBeGreaterThan(0);
    }
  });
  it('accepts both renderer modes and rejects any other mode in a present block', () => {
    // The probe cases: every value outside the renderer's closed set
    // (Settings / SetupWizard selects) was stored verbatim before this
    // gate, and a missing mode does not fall back (no deep merge).
    for (const mode of ['garbage', 'GLOBAL', 'per_template', '', 123, null, true, { m: 1 }, ['global'], undefined]) {
      expect(validateNumberingSettings({ mode, prefix: 'BOL-', nextNumber: 1, padLength: 5 }))
        .toEqual(['Numbering mode must be global or per-template.']);
    }
    expect(validateNumberingSettings({ prefix: 'BOL-', nextNumber: 1, padLength: 5 }))
      .toEqual(['Numbering mode must be global or per-template.']);
  });
  it('rejects a non-string prefix and a non-object block', () => {
    expect(validateNumberingSettings({ mode: 'global', prefix: 123, nextNumber: 1, padLength: 5 }).length).toBeGreaterThan(0);
    expect(validateNumberingSettings({ nextNumber: 1, padLength: 5 }).length).toBeGreaterThan(0);
    expect(validateNumberingSettings('BOL-')).toEqual(['Numbering settings must be an object.']);
  });
});

describe('validateNumberingSettings perTemplateNext', () => {
  it('accepts an absent map and a valid partial map', () => {
    expect(validateNumberingSettings({ mode: 'per-template', prefix: 'BOL-', nextNumber: 1, padLength: 5 })).toEqual([]);
    expect(validateNumberingSettings({ mode: 'per-template', prefix: 'BOL-', nextNumber: 1, padLength: 5, perTemplateNext: { warehouse: 3, custom: 1 } })).toEqual([]);
    expect(validateNumberingSettings({ mode: 'global', prefix: 'BOL-', nextNumber: 1, padLength: 5, perTemplateNext: {} })).toEqual([]);
  });
  it('rejects a non-object map: null, array and text are not absent', () => {
    // Probe (bay-numbering-per-template-consumer): all three passed
    // the gate with zero errors and restored verbatim.
    for (const perTemplateNext of [null, [1, 2], 'x', 7]) {
      expect(validateNumberingSettings({ mode: 'per-template', prefix: 'BOL-', nextNumber: 1, padLength: 5, perTemplateNext }))
        .toEqual(['Per-template numbering must be an object.']);
    }
  });
  it('rejects unknown template keys and corrupt counters', () => {
    expect(validateNumberingSettings({ mode: 'per-template', prefix: 'BOL-', nextNumber: 1, padLength: 5, perTemplateNext: { bogus: 3 } }))
      .toEqual(['Per-template numbering has an unknown template "bogus".']);
    for (const v of [2.5, -3, 0, '3', NaN, null]) {
      expect(validateNumberingSettings({ mode: 'per-template', prefix: 'BOL-', nextNumber: 1, padLength: 5, perTemplateNext: { warehouse: v } }))
        .toEqual(['Per-template next number for "warehouse" must be a whole number of 1 or more.']);
    }
  });
});

describe('allocateNumbering', () => {
  const base: NumberingSettings = { mode: 'global', prefix: 'BOL-', nextNumber: 7, padLength: 5 };
  it('global mode ignores the template and advances only the global counter', () => {
    const r = allocateNumbering(new Set(), { ...base, perTemplateNext: { warehouse: 100 } }, 'warehouse');
    expect(r.bolNumber).toBe('BOL-00007');
    expect(r.numbering.nextNumber).toBe(8);
    expect(r.numbering.perTemplateNext).toEqual({ warehouse: 100 });
  });
  it('per-template mode: separate counters per template, global counter untouched', () => {
    const used = new Set<string>();
    const pt: NumberingSettings = { ...base, mode: 'per-template' };
    const r1 = allocateNumbering(used, pt, 'warehouse');
    expect(r1.bolNumber).toBe('BOL-00007'); // seed: the global next, first use of the template
    expect(r1.numbering.nextNumber).toBe(7);
    expect(r1.numbering.perTemplateNext).toEqual({ warehouse: 8 });
    used.add(r1.bolNumber);
    const r2 = allocateNumbering(used, r1.numbering, 'delivery');
    expect(r2.bolNumber).toBe('BOL-00008'); // delivery seeds at 7 too, but 7 is used: uniqueness is global
    expect(r2.numbering.perTemplateNext).toEqual({ warehouse: 8, delivery: 9 });
    used.add(r2.bolNumber);
    const r3 = allocateNumbering(used, r2.numbering, 'warehouse');
    expect(r3.bolNumber).toBe('BOL-00009'); // warehouse resumes at its own 8, skips delivery's 8
    expect(r3.numbering.perTemplateNext?.warehouse).toBe(10);
    expect(r3.numbering.nextNumber).toBe(7);
  });
  it('per-template mode honors a stored counter for the template', () => {
    const pt: NumberingSettings = { ...base, mode: 'per-template', perTemplateNext: { warehouse: 100 } };
    const r = allocateNumbering(new Set(), pt, 'warehouse');
    expect(r.bolNumber).toBe('BOL-00100');
    expect(r.numbering.perTemplateNext?.warehouse).toBe(101);
  });
  it('an unknown or absent template falls back to the global sequence in both modes', () => {
    for (const t of [undefined, 'bogus', 3, null]) {
      const r = allocateNumbering(new Set(), { ...base, mode: 'per-template' }, t);
      expect(r.bolNumber).toBe('BOL-00007');
      expect(r.numbering.nextNumber).toBe(8);
      expect(r.numbering.perTemplateNext).toBeUndefined();
    }
  });
  it('isBolTemplateKey knows the closed set', () => {
    for (const k of ['warehouse', 'delivery', 'standard', 'return', 'transfer', 'pickup', 'custom']) expect(isBolTemplateKey(k)).toBe(true);
    for (const k of ['bogus', '', 'WAREHOUSE', 3, null, undefined]) expect(isBolTemplateKey(k)).toBe(false);
  });
});

describe('parseBolNumber', () => {
  it('parses the numeric part back out', () => {
    expect(parseBolNumber('BOL-00042', 'BOL-')).toBe(42);
    expect(parseBolNumber('WH-7', 'BOL-')).toBeNull();
    expect(parseBolNumber('BOL-ABC', 'BOL-')).toBeNull();
  });
});

describe('effectiveNextNumber / nextBolPreviews (bay-numbering-per-template-preview)', () => {
  const perTemplate: NumberingSettings = {
    mode: 'per-template', prefix: 'BOL-', nextNumber: 7, padLength: 5,
    perTemplateNext: { warehouse: 100, delivery: 200 },
  };
  it('effectiveNextNumber mirrors the start allocateNumbering uses', () => {
    expect(effectiveNextNumber(perTemplate, 'warehouse')).toBe(100);
    expect(effectiveNextNumber(perTemplate, 'delivery')).toBe(200);
    expect(effectiveNextNumber(perTemplate, 'standard')).toBe(7); // never allocated: global fallback
    expect(effectiveNextNumber(perTemplate, 'bogus')).toBe(7);
    expect(effectiveNextNumber(perTemplate)).toBe(7);
    expect(effectiveNextNumber({ ...perTemplate, mode: 'global' }, 'warehouse')).toBe(7);
  });
  it('global mode previews exactly the historical single example', () => {
    expect(nextBolPreviews({ mode: 'global', prefix: 'BOL-', nextNumber: 7, padLength: 5 }))
      .toEqual([{ template: null, bolNumber: 'BOL-00007' }]);
  });
  it('per-template previews show each template its own next number', () => {
    const previews = nextBolPreviews(perTemplate);
    expect(previews.map((p) => p.template)).toEqual(
      ['warehouse', 'delivery', 'standard', 'return', 'transfer', 'pickup', 'custom']);
    expect(previews.find((p) => p.template === 'warehouse')?.bolNumber).toBe('BOL-00100');
    expect(previews.find((p) => p.template === 'delivery')?.bolNumber).toBe('BOL-00200');
    expect(previews.find((p) => p.template === 'standard')?.bolNumber).toBe('BOL-00007');
  });
  it('each preview equals what allocateNumbering mints from an empty used-set', () => {
    for (const p of nextBolPreviews(perTemplate)) {
      expect(allocateNumbering(new Set<string>(), perTemplate, p.template ?? undefined).bolNumber)
        .toBe(p.bolNumber);
    }
  });
  it('previews honour prefix and padding', () => {
    expect(nextBolPreviews({ mode: 'per-template', prefix: 'WH-', nextNumber: 3, padLength: 3, perTemplateNext: { pickup: 42 } })
      .find((p) => p.template === 'pickup')?.bolNumber).toBe('WH-042');
  });
});

describe('bol number duplicate live (bay-bol-number-duplicate-live)', () => {
  function mk(store: Store, n: string) {
    return store.createBol({
      ...blankBol('warehouse'), bolNumber: n, date: '2026-11-24', shipFrom: 'WH',
      deliveryAddress: '1 Main St', requestBy: 'Jane',
      items: [{ quantity: 1, modelDescription: 'X', rrNumber: '1', weight: '' }],
    });
  }
  it('rejects createBol with a number already in use, inserting nothing', () => {
    const store = new Store(':memory:');
    mk(store, 'BOL-10001');
    expect(() => mk(store, 'BOL-10001')).toThrow('BOL number "BOL-10001" is already taken.');
    expect(store.listBols().length).toBe(1);
  });
  it('rejects duplicateBol to a number already in use, inserting nothing', () => {
    const store = new Store(':memory:');
    const a = mk(store, 'BOL-10001'); mk(store, 'BOL-10002');
    expect(() => store.duplicateBol(a.id!, 'BOL-10002')).toThrow('BOL number "BOL-10002" is already taken.');
    expect(store.listBols().length).toBe(2);
  });
  it('rejects updateBol renaming to another BOL number, leaving it unchanged', () => {
    const store = new Store(':memory:');
    mk(store, 'BOL-10001'); const b = mk(store, 'BOL-10002');
    expect(() => store.updateBol(b.id!, { ...b, bolNumber: 'BOL-10001' })).toThrow('BOL number "BOL-10001" is already taken.');
    expect(store.getBol(b.id!)!.bolNumber).toBe('BOL-10002');
  });
  it('keeps updateBol with its own number and a case variant working', () => {
    const store = new Store(':memory:');
    const a = mk(store, 'BOL-10001');
    const upd = store.updateBol(a.id!, { ...a, bolNumber: 'BOL-10001', shipFrom: 'WH2' });
    expect(upd.shipFrom).toBe('WH2');
    expect(mk(store, 'bol-10001').bolNumber).toBe('bol-10001');
  });
  it('keeps duplicateBol to a fresh number working', () => {
    const store = new Store(':memory:');
    const a = mk(store, 'BOL-10001');
    expect(store.duplicateBol(a.id!, 'BOL-10009').bolNumber).toBe('BOL-10009');
  });
});

describe('bol store gate (bay-bol-store-gate)', () => {
  function mkDoc(n: string): BolDocument {
    return {
      ...blankBol('warehouse'), bolNumber: n, date: '2026-11-25', shipFrom: 'WH',
      deliveryAddress: '1 Main St', requestBy: 'Jane',
      items: [{ quantity: 1, modelDescription: 'X', rrNumber: '1', weight: '' }],
    };
  }
  it('rejects invalid BOL content on create with the house messages, inserting nothing', () => {
    const store = new Store(':memory:');
    expect(() => store.createBol({ ...mkDoc(''), bolNumber: '' })).toThrow('BOL NUMBER is required.');
    expect(() => store.createBol({ ...mkDoc('BOL-20001'), template: 'bogus' as BolDocument['template'] })).toThrow('TEMPLATE must be one of:');
    expect(() => store.createBol({ ...mkDoc('BOL-20001'), date: '11/25/2026' })).toThrow('DATE is required (YYYY-MM-DD).');
    expect(() => store.createBol({ ...mkDoc('BOL-20001'), date: '2026-02-30' })).toThrow('DATE is not a valid calendar date.');
    expect(() => store.createBol({ ...mkDoc('BOL-20001'), shipFrom: '  ' })).toThrow('SHIP FROM is required.');
    expect(() => store.createBol({ ...mkDoc('BOL-20001'), deliveryAddress: '' })).toThrow('DELIVERY ADDRESS is required.');
    expect(() => store.createBol({ ...mkDoc('BOL-20001'), requestBy: '' })).toThrow('REQUEST BY is required.');
    expect(() => store.createBol({ ...mkDoc('BOL-20001'), items: [] })).toThrow('At least one line item is required.');
    expect(() => store.createBol({ ...mkDoc('BOL-20001'), items: [{ quantity: 2.5, modelDescription: 'X', rrNumber: '1', weight: '' }] })).toThrow('Line 1: QUANTITY must be a whole number greater than 0.');
    expect(() => store.createBol({ ...mkDoc('BOL-20001'), items: [{ quantity: 0, modelDescription: 'X', rrNumber: '1', weight: '' }] })).toThrow('Line 1: QUANTITY must be a whole number greater than 0.');
    expect(() => store.createBol({ ...mkDoc('BOL-20001'), items: [{ quantity: 1, modelDescription: ' ', rrNumber: '1', weight: '' }] })).toThrow('Line 1: MODEL/DESCRIPTION is required.');
    expect(() => store.createBol({ ...mkDoc('BOL-20001'), items: [{ quantity: 1, modelDescription: 'X', rrNumber: '1', weight: 'heavy!!' }] })).toThrow('Line 1: WEIGHT must be a number, optionally followed by lb/lbs/kg.');
    expect(() => store.createBol({ ...mkDoc('BOL-20001'), customerId: -3 })).toThrow('Customer id must be a positive integer when given.');
    expect(() => store.createBol({ ...mkDoc('BOL-20001'), customerId: 2.5 })).toThrow('Customer id must be a positive integer when given.');
    expect(() => store.createBol({ ...mkDoc('BOL-20001'), projectId: -3 })).toThrow('Project id must be a positive integer when given.');
    expect(store.listBols().length).toBe(0);
  });
  it('keeps the duplicate message for valid content and leaves valid BOLs unchanged', () => {
    const store = new Store(':memory:');
    const a = store.createBol(mkDoc('BOL-20001'));
    expect(a.customerId).toBeNull();
    expect(a.projectId).toBeNull();
    expect(() => store.createBol(mkDoc('BOL-20001'))).toThrow('BOL number "BOL-20001" is already taken.');
    expect(store.listBols().length).toBe(1);
  });
  it('rejects invalid content on update, existence first, leaving the row unchanged', () => {
    const store = new Store(':memory:');
    const a = store.createBol(mkDoc('BOL-20001'));
    expect(() => store.updateBol(999, { ...mkDoc('BOL-20999'), shipFrom: '' })).toThrow('BOL id 999 not found');
    expect(() => store.updateBol(a.id!, { ...a, shipFrom: '' })).toThrow('SHIP FROM is required.');
    expect(() => store.updateBol(a.id!, { ...a, date: '2026-02-30' })).toThrow('DATE is not a valid calendar date.');
    const after = store.getBol(a.id!);
    expect(after?.shipFrom).toBe('WH');
    expect(after?.date).toBe('2026-11-25');
    const upd = store.updateBol(a.id!, { ...a, shipFrom: 'WH2' });
    expect(upd.shipFrom).toBe('WH2');
  });
});
