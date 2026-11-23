import { describe, expect, it } from 'vitest';
import { allocateBolNumber, formatBolNumber, parseBolNumber, validateNumberingSettings } from '../src/shared/bolNumbering';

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

describe('parseBolNumber', () => {
  it('parses the numeric part back out', () => {
    expect(parseBolNumber('BOL-00042', 'BOL-')).toBe(42);
    expect(parseBolNumber('WH-7', 'BOL-')).toBeNull();
    expect(parseBolNumber('BOL-ABC', 'BOL-')).toBeNull();
  });
});
