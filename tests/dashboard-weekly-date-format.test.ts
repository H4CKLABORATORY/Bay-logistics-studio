import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { formatDateForDisplay } from '../src/shared/dates';
import { DEFAULT_SETTINGS } from '../src/shared/types';

// bay-dashboard-weekly-dateformat: the Dashboard already honoured the
// dateFormat setting on its recent-activity timestamps and its recent-BOLs
// table, but the "BOLs — last 8 weeks" bar chart rendered the weekly label
// (the ISO Monday produced by Store.getDashboardStats) raw in three places:
// the bar title, the short label under each bar and the "Week starting …"
// footer. Now all three pass through formatDateForDisplay via the local
// weekLabel/weekShort helpers. Frontier (inherited from the formatter):
// the default 'YYYY-MM-DD', an unknown format or settings still null
// returns the input byte for byte, so the title and footer are identical
// to before and weekShort falls back to slice(5) — the historical MM-DD
// short label. Only an explicit MM/DD/YYYY or DD/MM/YYYY choice changes
// what is shown (short label = first 5 chars: MM/DD or DD/MM).
const dash = readFileSync(new URL('../src/renderer/pages/Dashboard.tsx', import.meta.url), 'utf8');
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

describe('weekly labels (bay-dashboard-weekly-dateformat)', () => {
  it('the default format leaves the Monday label unchanged and slice(5) is the historical short label', () => {
    expect(formatDateForDisplay('2026-11-02', DEFAULT_SETTINGS.dateFormat)).toBe('2026-11-02');
    expect(formatDateForDisplay('2026-11-02', DEFAULT_SETTINGS.dateFormat).slice(5)).toBe('11-02');
  });

  it('MM/DD/YYYY reformats the Monday label and its short form is the first 5 chars', () => {
    expect(formatDateForDisplay('2026-11-02', 'MM/DD/YYYY')).toBe('11/02/2026');
    expect(formatDateForDisplay('2026-11-02', 'MM/DD/YYYY').slice(0, 5)).toBe('11/02');
  });

  it('DD/MM/YYYY reformats the Monday label and its short form is the first 5 chars', () => {
    expect(formatDateForDisplay('2026-11-02', 'DD/MM/YYYY')).toBe('02/11/2026');
    expect(formatDateForDisplay('2026-11-02', 'DD/MM/YYYY').slice(0, 5)).toBe('02/11');
  });

  it('an unknown or absent format leaves the label byte for byte unchanged', () => {
    expect(formatDateForDisplay('2026-11-02', 'DD-MM-YYYY')).toBe('2026-11-02');
    expect(formatDateForDisplay('2026-11-02', undefined)).toBe('2026-11-02');
    expect(formatDateForDisplay('2026-11-02', null)).toBe('2026-11-02');
  });

  it('an impossible date is returned unchanged under any format', () => {
    expect(formatDateForDisplay('2026-02-30', 'MM/DD/YYYY')).toBe('2026-02-30');
    expect(formatDateForDisplay('2026-02-30', 'DD/MM/YYYY')).toBe('2026-02-30');
    expect(formatDateForDisplay('2026-02-30', DEFAULT_SETTINGS.dateFormat)).toBe('2026-02-30');
  });

  it('an empty label passes through unchanged (the footer fallback)', () => {
    expect(formatDateForDisplay('', 'MM/DD/YYYY')).toBe('');
    expect(formatDateForDisplay('', DEFAULT_SETTINGS.dateFormat)).toBe('');
  });
});

describe('weekly chart surfaces consume the formatter (source checks)', () => {
  it('each formatted weekly form is present exactly once in Dashboard.tsx', () => {
    expect(count(dash, 'const weekLabel = (label: string) => formatDateForDisplay(label, settings?.dateFormat);')).toBe(1);
    expect(count(dash, 'title={`' + '${weekLabel(w.label)}:')).toBe(1);
    expect(count(dash, '{weekShort(w.label)}')).toBe(1);
    expect(count(dash, "Week starting {weekLabel(stats.weekly[0]?.label ?? '')}")).toBe(1);
  });

  it('no raw weekly label form remains in Dashboard.tsx', () => {
    expect(dash).not.toContain('`' + '${w.label}:');
    expect(dash).not.toContain('w.label.slice(5)');
    expect(dash).not.toContain('Week starting {stats.weekly[0]?.label}');
  });

  it('the other two Dashboard date surfaces stay intact', () => {
    expect(dash).toContain("formatTimestampForDisplay(a.createdAt.slice(0, 19).replace('T', ' '), settings?.dateFormat)");
    expect(dash).toContain('formatDateForDisplay(b.date, settings?.dateFormat)');
  });
});
