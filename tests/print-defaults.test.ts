import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { printFormDefaults } from '../src/shared/printDefaults';
import { DEFAULT_SETTINGS } from '../src/shared/types';
import type { PrintSettings } from '../src/shared/types';

// bay-print-defaults-consumer: Settings' "Default copies", "Silent print
// by default" and "Default printer" were consumed by the bol:print IPC
// fallback and by the BOL list (which passes no options), but the BOL
// form hardcoded 1 / false / '' and always passed copies and silent, so
// the defaults never reached the main print path. The form now seeds
// its controls from printFormDefaults(settings.print) on load.
const base: PrintSettings = { ...DEFAULT_SETTINGS.print };

describe('printFormDefaults (bay-print-defaults-consumer)', () => {
  it('an absent block yields the factory defaults (the old hardcoded start)', () => {
    expect(printFormDefaults(undefined)).toEqual({ copies: 1, silent: false, printerName: '' });
    expect(printFormDefaults(null)).toEqual({ copies: 1, silent: false, printerName: '' });
    expect(printFormDefaults(DEFAULT_SETTINGS.print)).toEqual({ copies: 1, silent: false, printerName: '' });
  });

  it('stored defaults seed the form controls', () => {
    expect(printFormDefaults({ ...base, copies: 3, silent: true, defaultPrinter: 'HP LaserJet' }))
      .toEqual({ copies: 3, silent: true, printerName: 'HP LaserJet' });
  });

  it('the copies bounds are the settings gate bounds (integer 1..99)', () => {
    expect(printFormDefaults({ ...base, copies: 99 }).copies).toBe(99);
    expect(printFormDefaults({ ...base, copies: 0 }).copies).toBe(1);
    expect(printFormDefaults({ ...base, copies: 100 }).copies).toBe(1);
    expect(printFormDefaults({ ...base, copies: 2.5 }).copies).toBe(1);
    expect(printFormDefaults({ ...base, copies: Number.NaN }).copies).toBe(1);
  });

  it('a non-boolean silent and a non-text printer fall back per field', () => {
    const bad = { ...base, silent: 'yes', defaultPrinter: 42 } as unknown as PrintSettings;
    expect(printFormDefaults(bad)).toEqual({ copies: base.copies, silent: false, printerName: '' });
    // One bad field does not poison the valid ones.
    const mixed = { ...base, copies: 5, silent: 'yes' } as unknown as PrintSettings;
    expect(printFormDefaults(mixed)).toEqual({ copies: 5, silent: false, printerName: '' });
  });

  it('an unset defaultPrinter seeds the empty (default printer) choice', () => {
    const { defaultPrinter: _omit, ...noPrinter } = base;
    expect(printFormDefaults(noPrinter as PrintSettings).printerName).toBe('');
    expect(printFormDefaults({ ...base, defaultPrinter: '' }).printerName).toBe('');
  });

  it('the BOL form actually consumes the resolver (source check)', () => {
    const form = readFileSync(new URL('../src/renderer/pages/BolForm.tsx', import.meta.url), 'utf8');
    expect(form).toContain('printFormDefaults');
    expect(form).toContain('settingsGet');
    expect(form).toContain('setPrintCopies(d.copies)');
    expect(form).toContain('setPrintSilent(d.silent)');
    expect(form).toContain('setPrinterName(d.printerName)');
  });
});
