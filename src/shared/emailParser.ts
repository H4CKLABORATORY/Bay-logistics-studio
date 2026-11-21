// Paste parser: turn raw email text into BOL fields + line items.
// Pure function — covered by Vitest. Best-effort: unmatched lines are ignored,
// never invented. The caller shows the parsed result for review before saving.
import type { BolDocument, BolItem } from './types';
import { DATE_ONLY_RE, isValidCalendarDate } from './dates';

const FIELD_PATTERNS: Array<{ keys: string[]; field: keyof BolDocument }> = [
  { keys: ['BOL NUMBER', 'BOL NO', 'BOL #', 'BOL'], field: 'bolNumber' },
  { keys: ['JOB #', 'JOB NO', 'JOB NUMBER', 'JOB'], field: 'jobNumber' },
  { keys: ['SHIP FROM', 'SHIPPED FROM', 'FROM'], field: 'shipFrom' },
  { keys: ['DELIVERY ADDRESS', 'DELIVER TO', 'SHIP TO', 'DELIVERY TO'], field: 'deliveryAddress' },
  { keys: ['REQUEST BY', 'REQUESTED BY', 'REQUESTED FROM'], field: 'requestBy' },
  { keys: ['TRUCK/TRAILER', 'TRUCK', 'TRAILER'], field: 'truckTrailer' },
  {
    keys: ['THIRD PARTY FREIGHT CHARGES BILL TO', 'BILL TO', 'FREIGHT CHARGES BILL TO'],
    field: 'billTo',
  },
  { keys: ['REQUESTED DELIVERY', 'DELIVERY DATE', 'REQUESTED DELIVERY DATE'], field: 'requestedDelivery' },
  { keys: ['DELIVERY NOTES', 'NOTES', 'NOTE'], field: 'deliveryNotes' },
];

function cleanValue(v: string): string {
  return v.replace(/^[:\-–—\s]+/, '').replace(/\s+$/, '').trim();
}

/** Parse one item line. Supports:
 *  "2 x MODEL ABC  RR# 12345  150 lbs"
 *  "2 | MODEL ABC | 12345 | 150 lbs"
 *  "2, MODEL ABC, 12345, 150 lbs"
 */
export function parseItemLine(line: string): BolItem | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const bySep = trimmed.split(/\s*[|,;]\s*/);
  if (bySep.length >= 3) {
    const qty = parseInt(bySep[0], 10);
    if (Number.isFinite(qty) && qty > 0) {
      return {
        quantity: qty,
        modelDescription: bySep[1] || '',
        rrNumber: (bySep[2] || '').replace(/^RR\s*#?\s*/i, ''),
        weight: bySep[3] || '',
      };
    }
  }
  const m = trimmed.match(
    /^(\d+)\s*(?:x|\*|pcs?)?\s+(.+?)(?:\s+RR\s*#?\s*([A-Za-z0-9\-]+))?(?:\s+((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*(?:lbs?|kg)?))?\s*$/i,
  );
  if (m) {
    return {
      quantity: parseInt(m[1], 10),
      modelDescription: (m[2] || '').trim(),
      rrNumber: m[3] || '',
      weight: m[4] || '',
    };
  }
  return null;
}

const MONTH_BY_PREFIX: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function toIsoDate(year: number, month: number, day: number): string | null {
  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isValidCalendarDate(iso) ? iso : null;
}

/** Parse a DATE line value into YYYY-MM-DD, or null when it is not a real
 *  calendar date. Supported: "2026-11-06", "Nov 6, 2026" / "November 6,
 *  2026", "6 Nov 2026" and US "11/06/2026". Never uses the Date parser:
 *  it ROLLS impossible dates over (Feb 30 -> Mar 2) instead of failing,
 *  which silently entered a different date than the email said; the old
 *  fallback also passed "2026-13-01" through raw. An impossible or
 *  unrecognized date is left unset (best-effort: never invented), so the
 *  review form asks for the date instead of saving a wrong one. */
export function parseDateText(raw: string): string | null {
  const text = raw.trim();
  if (DATE_ONLY_RE.test(text)) return isValidCalendarDate(text) ? text : null;
  const slash = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slash) return toIsoDate(Number(slash[3]), Number(slash[1]), Number(slash[2]));
  const monthFirst = text.match(/^([A-Za-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i);
  if (monthFirst) {
    const month = MONTH_BY_PREFIX[monthFirst[1].slice(0, 3).toLowerCase()];
    return month ? toIsoDate(Number(monthFirst[3]), month, Number(monthFirst[2])) : null;
  }
  const dayFirst = text.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\.?,?\s+(\d{4})$/i);
  if (dayFirst) {
    const month = MONTH_BY_PREFIX[dayFirst[2].slice(0, 3).toLowerCase()];
    return month ? toIsoDate(Number(dayFirst[3]), month, Number(dayFirst[1])) : null;
  }
  return null;
}

export function parseEmailToBol(
  raw: string,
  template: BolDocument['template'] = 'warehouse',
): Partial<BolDocument> {
  const result: Partial<BolDocument> = { template, items: [] };
  const items: BolItem[] = [];
  const lines = raw.split(/\r?\n/);
  let inItemsSection = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const upper = line.toUpperCase();

    if (/^(ITEMS?|LINES?|PRODUCTS?|QTY|QUANTITY)\b/.test(upper)) {
      inItemsSection = true;
      continue;
    }

    // Date: "DATE: 2026-11-06" or "DATE: Nov 6, 2026"
    const dateMatch = line.match(/^DATE\s*[:\-]\s*(.+)$/i);
    if (dateMatch) {
      const iso = parseDateText(dateMatch[1]);
      if (iso) result.date = iso;
      continue;
    }

    let matchedField = false;
    for (const { keys, field } of FIELD_PATTERNS) {
      for (const key of keys) {
        if (upper.startsWith(key)) {
          const value = cleanValue(line.slice(key.length));
          if (value) (result as Record<string, unknown>)[field] = value;
          matchedField = true;
          break;
        }
      }
      if (matchedField) break;
    }
    if (matchedField) continue;

    if (inItemsSection || /^\d+\s/.test(line)) {
      const item = parseItemLine(line);
      if (item && item.modelDescription) items.push(item);
    }
  }

  if (items.length > 0) result.items = items;
  return result;
}
