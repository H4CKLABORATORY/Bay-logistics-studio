import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { formatDateForDisplay, formatTimestampForDisplay } from '../src/shared/dates';
import { DEFAULT_SETTINGS } from '../src/shared/types';

// bay-timestamp-dateformat-consumer: dateFormat was consumed for every
// date-only surface (bay-dateformat-consumer, bay-report-dateformat-
// consumer), but the timestamp surfaces rendered the date part raw ISO —
// probe against the real sources: HELPER_EXISTS=false, BOLHIST_RAW=true,
// DASH_RAW=true, INV_RAW=true, INV_LOADS_SETTINGS=false, USERS_RAW=true.
// The timestamps are SQLite datetime('now') strings ('YYYY-MM-DD
// HH:MM:SS'); only the leading calendar date reorders under an explicit
// format, the separator and time tail pass through byte for byte, and
// with the default/unknown format or a non-calendar leading date the
// output is exactly the input.
describe('formatTimestampForDisplay (bay-timestamp-dateformat-consumer)', () => {
  it('the default and unknown formats leave the timestamp byte for byte unchanged', () => {
    expect(formatTimestampForDisplay('2026-11-27 08:03:58', DEFAULT_SETTINGS.dateFormat)).toBe('2026-11-27 08:03:58');
    expect(formatTimestampForDisplay('2026-11-27 08:03:58', 'DD-MM-YYYY')).toBe('2026-11-27 08:03:58');
    expect(formatTimestampForDisplay('2026-11-27 08:03:58', undefined)).toBe('2026-11-27 08:03:58');
  });

  it('MM/DD/YYYY and DD/MM/YYYY reorder only the date part (space separator)', () => {
    expect(formatTimestampForDisplay('2026-11-27 08:03:58', 'MM/DD/YYYY')).toBe('11/27/2026 08:03:58');
    expect(formatTimestampForDisplay('2026-01-05 23:59:01', 'DD/MM/YYYY')).toBe('05/01/2026 23:59:01');
  });

  it('an ISO T separator and the whole time tail pass through unchanged', () => {
    expect(formatTimestampForDisplay('2026-11-27T08:03:58.123Z', 'MM/DD/YYYY')).toBe('11/27/2026T08:03:58.123Z');
    expect(formatTimestampForDisplay('2024-02-29T00:00:00', 'DD/MM/YYYY')).toBe('29/02/2024T00:00:00');
  });

  it('an impossible leading date is returned unchanged, never rolled over', () => {
    expect(formatTimestampForDisplay('2026-02-30 08:03:58', 'MM/DD/YYYY')).toBe('2026-02-30 08:03:58');
    expect(formatTimestampForDisplay('2023-02-29 08:03:58', 'DD/MM/YYYY')).toBe('2023-02-29 08:03:58');
  });

  it('a bare date-only string is left to formatDateForDisplay (unchanged here)', () => {
    expect(formatTimestampForDisplay('2026-11-27', 'MM/DD/YYYY')).toBe('2026-11-27');
    expect(formatDateForDisplay('2026-11-27', 'MM/DD/YYYY')).toBe('11/27/2026');
    expect(formatTimestampForDisplay('not a timestamp', 'MM/DD/YYYY')).toBe('not a timestamp');
    expect(formatTimestampForDisplay('', 'MM/DD/YYYY')).toBe('');
  });

  it('a non-string value renders empty instead of throwing', () => {
    expect(formatTimestampForDisplay(undefined, 'MM/DD/YYYY')).toBe('');
    expect(formatTimestampForDisplay(null, 'MM/DD/YYYY')).toBe('');
    expect(formatTimestampForDisplay(20261127, 'MM/DD/YYYY')).toBe('');
  });
});

describe('timestamp surfaces consume the formatter (source checks)', () => {
  it('BOL history, Dashboard activity and Inventory movements use the timestamp formatter', () => {
    const bolList = readFileSync(new URL('../src/renderer/pages/BolList.tsx', import.meta.url), 'utf8');
    expect(bolList).toContain('formatTimestampForDisplay(h.createdAt, settings?.dateFormat)');
    expect(bolList).not.toContain('<td>{h.createdAt}</td>');

    const dash = readFileSync(new URL('../src/renderer/pages/Dashboard.tsx', import.meta.url), 'utf8');
    expect(dash).toContain("formatTimestampForDisplay(a.createdAt.slice(0, 19).replace('T', ' '), settings?.dateFormat)");
    expect(dash).not.toContain("<td>{a.createdAt.slice(0, 19).replace('T', ' ')}</td>");

    const inv = readFileSync(new URL('../src/renderer/pages/Inventory.tsx', import.meta.url), 'utf8');
    expect(inv).toContain('api.settingsGet().catch(() => null)');
    expect(inv).toContain("formatTimestampForDisplay((m.createdAt ?? '').slice(0, 19).replace('T', ' '), settings?.dateFormat)");
    expect(inv).not.toContain("<td>{(m.createdAt ?? '').slice(0, 19).replace('T', ' ')}</td>");
  });

  it('the Settings user list formats its date-only slice through the date formatter', () => {
    const settings = readFileSync(new URL('../src/renderer/pages/Settings.tsx', import.meta.url), 'utf8');
    expect(settings).toContain("formatDateForDisplay((u.createdAt ?? '').slice(0, 10), s.dateFormat)");
    expect(settings).not.toContain("<td>{(u.createdAt ?? '').slice(0, 10)}</td>");
  });
});
