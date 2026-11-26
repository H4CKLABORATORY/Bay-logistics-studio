// Calendar-date helpers for YYYY-MM-DD strings. Pure functions — covered
// by Vitest and usable from main, renderer and shared modules.
//
// Why this exists: JavaScript's Date parser ROLLS OVER impossible dates
// instead of rejecting them — new Date('2026-02-30T00:00:00Z') is Mar 2,
// not NaN — so a NaN check alone lets 2026-02-30, 2026-04-31 and
// 2023-02-29 (non-leap year) through every validation gate. A date is a
// real calendar date only if its year/month/day survive a UTC round-trip
// unchanged.

export const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_ONLY_RE.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  // Date.UTC maps years 0-99 to 1900-1999; restore the literal year so
  // e.g. '0099-01-15' is judged on its own components.
  if (year >= 0 && year < 100) d.setUTCFullYear(year);
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

// Display formatter for the dateFormat setting (pieza
// bay-dateformat-consumer). The setting was validated by
// validateDisplaySettings and chosen in the Setup Wizard, but nothing ever
// read it: every date-only value rendered raw ISO. Frontier: the default
// 'YYYY-MM-DD', an unknown format, or a value that is not a real calendar
// date-only string returns the input byte for byte, so existing rendering
// only changes when the user actually picked another format.
export function formatDateForDisplay(value: unknown, dateFormat: unknown): string {
  if (typeof value !== 'string') return '';
  if (!isValidCalendarDate(value)) return value;
  if (dateFormat !== 'MM/DD/YYYY' && dateFormat !== 'DD/MM/YYYY') return value;
  const [year, month, day] = value.split('-');
  return dateFormat === 'MM/DD/YYYY' ? `${month}/${day}/${year}` : `${day}/${month}/${year}`;
}
