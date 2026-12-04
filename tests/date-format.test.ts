import { describe, expect, it } from 'vitest';
import { formatDateForDisplay } from '../src/shared/dates';
import { DEFAULT_SETTINGS } from '../src/shared/types';

// bay-dateformat-consumer: dateFormat was validated and chosen in the Setup
// Wizard but nothing read it. The formatter's frontier: the default (and
// any unknown format) and any non-calendar input render byte for byte as
// before; only an explicit MM/DD/YYYY or DD/MM/YYYY choice reorders a real
// calendar date.
describe('formatDateForDisplay (bay-dateformat-consumer)', () => {
  it('the default format leaves the date byte for byte unchanged', () => {
    expect(formatDateForDisplay('2026-11-26', DEFAULT_SETTINGS.dateFormat)).toBe('2026-11-26');
    expect(formatDateForDisplay('2026-01-05', 'YYYY-MM-DD')).toBe('2026-01-05');
  });
  it('MM/DD/YYYY reorders a real calendar date', () => {
    expect(formatDateForDisplay('2026-11-26', 'MM/DD/YYYY')).toBe('11/26/2026');
    expect(formatDateForDisplay('2026-01-05', 'MM/DD/YYYY')).toBe('01/05/2026');
  });
  it('DD/MM/YYYY reorders a real calendar date', () => {
    expect(formatDateForDisplay('2026-11-26', 'DD/MM/YYYY')).toBe('26/11/2026');
    expect(formatDateForDisplay('2026-01-05', 'DD/MM/YYYY')).toBe('05/01/2026');
  });
  it('a leap-day date formats in both orders', () => {
    expect(formatDateForDisplay('2024-02-29', 'MM/DD/YYYY')).toBe('02/29/2024');
    expect(formatDateForDisplay('2024-02-29', 'DD/MM/YYYY')).toBe('29/02/2024');
  });
  it('an impossible calendar date is returned unchanged, never rolled over', () => {
    expect(formatDateForDisplay('2026-02-30', 'MM/DD/YYYY')).toBe('2026-02-30');
    expect(formatDateForDisplay('2023-02-29', 'DD/MM/YYYY')).toBe('2023-02-29');
  });
  it('a non-date string is returned unchanged', () => {
    expect(formatDateForDisplay('not a date', 'MM/DD/YYYY')).toBe('not a date');
    expect(formatDateForDisplay('2026-11-26T09:00:00Z', 'MM/DD/YYYY')).toBe('2026-11-26T09:00:00Z');
    expect(formatDateForDisplay('', 'DD/MM/YYYY')).toBe('');
  });
  it('an unknown or missing format falls back to the input unchanged', () => {
    expect(formatDateForDisplay('2026-11-26', 'DD-MM-YYYY')).toBe('2026-11-26');
    expect(formatDateForDisplay('2026-11-26', undefined)).toBe('2026-11-26');
    expect(formatDateForDisplay('2026-11-26', null)).toBe('2026-11-26');
  });
  it('a non-string value renders empty instead of throwing', () => {
    expect(formatDateForDisplay(undefined, 'MM/DD/YYYY')).toBe('');
    expect(formatDateForDisplay(null, 'MM/DD/YYYY')).toBe('');
    expect(formatDateForDisplay(20261126, 'MM/DD/YYYY')).toBe('');
  });
});
