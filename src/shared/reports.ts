// Reports (Phase 8): pure aggregation + CSV helpers. No Electron/Node
// imports, so these functions are unit-testable and usable from both the
// main process (export) and the renderer (on-screen tables).
// Every number here comes from DB rows supplied by Store — no demo data.
import { isValidCalendarDate } from './dates';

export interface ReportBolRow {
  id: number;
  date: string; // YYYY-MM-DD
  customerName: string;
  itemCount: number;
  totalQty: number;
  weights: string[]; // raw weight strings from bol_items (may be '' or non-numeric)
}

export interface BolsByPeriodEntry {
  period: string; // YYYY-MM-DD for day, week-start YYYY-MM-DD for week
  bolCount: number;
  totalItems: number;
  totalQty: number;
  totalWeight: number; // always pounds (lb): kg entries are converted, see weightToLb
}

export interface BolsByCustomerEntry {
  customer: string;
  bolCount: number;
  totalItems: number;
  totalQty: number;
  totalWeight: number; // always pounds (lb), same canonical sum as by-period
}

export interface ReportMovementRow {
  type: 'entry' | 'exit' | 'move';
  sku: string;
  name: string;
  quantity: number;
  date: string; // YYYY-MM-DD
}

export interface MovementSummaryEntry {
  sku: string;
  name: string;
  entries: number;
  exits: number;
  moves: number;
  entryQty: number;
  exitQty: number;
  moveQty: number;
}

export interface ReportInventoryRow {
  sku: string;
  name: string;
  totalQty: number;
  locationsUsed: number;
  // Distinct ids of the locations holding this SKU with stock > 0, as
  // supplied by Store.getReportInventory. Optional so hand-built rows stay
  // valid; summarizeInventory uses them to count DISTINCT locations across
  // SKUs instead of summing per-SKU counts (which double-counts a location
  // that holds two SKUs).
  locationIds?: number[];
}

export interface InventorySummary {
  rows: ReportInventoryRow[];
  totalUnits: number;
  distinctSkus: number;
  locationsUsed: number;
  palletCount: number;
  boxCount: number;
}

export interface ReportInventoryResult {
  rows: ReportInventoryRow[];
  palletCount: number;
  boxCount: number;
}

/** Parse a weight string ("12", "12.5 lb", "") to a number; non-numeric -> 0.
 *  This is the RAW numeric value in whatever unit was entered - use
 *  weightToLb when summing weights that may mix units. A US comma
 *  thousands separator is part of the number ("1,200 lb" is 1200, not 1:
 *  the old first-number match stopped at the comma). A comma NOT followed
 *  by exactly three digits ("12,5") is not a thousands separator and
 *  keeps the legacy first-number behaviour. */
export function parseWeight(raw: string | null | undefined): number {
  if (!raw) return 0;
  const s = String(raw);
  const thousands = s.match(/-?\d{1,3}(?:,\d{3})+(?:\.\d+)?/);
  if (thousands) {
    const n = parseFloat(thousands[0].replace(/,/g, ''));
    return Number.isFinite(n) ? n : 0;
  }
  const m = s.match(/-?\d+(\.\d+)?/);
  if (!m) return 0;
  const n = parseFloat(m[0]);
  return Number.isFinite(n) ? n : 0;
}

/** A typed weight is valid when it is the number parseWeight reads —
 *  a bare number or US thousands form ("1,200", "1,200,300", optional
 *  decimals), optionally followed by lb/lbs/kg. Entry validation used to
 *  carry its own comma-free regex, so the exact weight the reports total
 *  correctly ("1,200 lb" = 1200) could not be typed into a BOL or an
 *  inventory item at all. A comma NOT followed by exactly three digits
 *  ("12,5", "1,20") is not a thousands separator and stays invalid, the
 *  same line parseWeight draws. */
export const WEIGHT_RE = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*(lbs?|kg)?$/i;

export function isValidWeight(raw: unknown): boolean {
  return typeof raw === 'string' && WEIGHT_RE.test(raw.trim());
}

/** Pounds per kilogram (exact international avoirdupois definition). */
export const LB_PER_KG = 2.2046226218;

/**
 * Weight of one entered string expressed in pounds (lb).
 * Validation (src/shared/validation.ts) only allows a bare number or a
 * number followed by lb/lbs/kg, so: "kg" converts with LB_PER_KG, and a
 * bare number or lb/lbs is already pounds (the house unit on the BOL).
 * Non-numeric input counts as 0, same as parseWeight.
 */
export function weightToLb(raw: string | null | undefined): number {
  const n = parseWeight(raw);
  if (n === 0) return 0;
  return /kg/i.test(String(raw)) ? n * LB_PER_KG : n;
}

// Display conversion for the units setting (pieza bay-units-consumer).
// The setting was validated by validateDisplaySettings and chosen in
// Settings and the Setup Wizard, but nothing ever read it: the report
// totals below are canonical pounds (groupBolsByPeriod sums weightToLb)
// and always rendered in lb. Frontier: only an explicit 'metric' choice
// converts the lb-canonical AGGREGATE to kg; imperial, an unknown value
// or a missing one keeps the pound value exactly. Individual free-text
// weights ('150 lbs' on a BOL line) are never reinterpreted — their own
// suffix already says their unit, and weightToLb already folded them
// into the aggregate.
export function weightUnitLabel(units: unknown): 'lb' | 'kg' {
  return units === 'metric' ? 'kg' : 'lb';
}

export function displayWeight(totalWeightLb: number, units: unknown): number {
  if (!Number.isFinite(totalWeightLb)) return 0;
  return units === 'metric' ? totalWeightLb / LB_PER_KG : totalWeightLb;
}

/** Monday (YYYY-MM-DD) of the week containing `dateStr` (YYYY-MM-DD).
 *  A string that is not a REAL calendar date is returned unchanged (the
 *  same fallback the NaN branch below gave malformed strings): the Date
 *  parser ROLLS impossible dates over — '2026-02-30' parses as Mar 2 —
 *  so without this guard a legacy/imported BOL with an impossible date
 *  was silently counted in a different, real week by both the weekly
 *  report grouping and the dashboard's last-8-weeks series. */
export function weekStart(dateStr: string): string {
  if (!isValidCalendarDate(dateStr)) return dateStr;
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateStr;
  const day = d.getUTCDay(); // 0 = Sunday
  const delta = (day + 6) % 7; // days since Monday
  d.setUTCDate(d.getUTCDate() - delta);
  return d.toISOString().slice(0, 10);
}

export function groupBolsByPeriod(rows: ReportBolRow[], granularity: 'day' | 'week'): BolsByPeriodEntry[] {
  const map = new Map<string, BolsByPeriodEntry>();
  for (const r of rows) {
    const key = granularity === 'week' ? weekStart(r.date) : r.date;
    const cur = map.get(key) ?? { period: key, bolCount: 0, totalItems: 0, totalQty: 0, totalWeight: 0 };
    cur.bolCount += 1;
    cur.totalItems += r.itemCount;
    cur.totalQty += r.totalQty;
    cur.totalWeight += r.weights.reduce((sum, w) => sum + weightToLb(w), 0);
    map.set(key, cur);
  }
  return [...map.values()].sort((a, b) => (a.period < b.period ? -1 : a.period > b.period ? 1 : 0));
}

export type ReportGranularity = 'day' | 'week';

/** The Reports page's day/week choice, resolved for the export routes
 *  (pieza bay-report-export-granularity). The page grouped its on-screen
 *  BOLs table by the chosen granularity, but the CSV/PDF export routes
 *  never received the choice and always grouped by day, so a weekly
 *  on-screen report exported as a daily one. Frontier: only the exact
 *  string 'week' means week; 'day', an unknown value, a non-string or a
 *  missing argument (older callers) all keep the historical daily
 *  grouping byte for byte. */
export function resolveReportGranularity(value: unknown): ReportGranularity {
  return value === 'week' ? 'week' : 'day';
}

export function groupBolsByCustomer(rows: ReportBolRow[]): BolsByCustomerEntry[] {
  const map = new Map<string, BolsByCustomerEntry>();
  for (const r of rows) {
    const key = r.customerName.trim() || '(no customer)';
    const cur = map.get(key) ?? { customer: key, bolCount: 0, totalItems: 0, totalQty: 0, totalWeight: 0 };
    cur.bolCount += 1;
    cur.totalItems += r.itemCount;
    cur.totalQty += r.totalQty;
    cur.totalWeight += r.weights.reduce((sum, w) => sum + weightToLb(w), 0);
    map.set(key, cur);
  }
  return [...map.values()].sort((a, b) => b.bolCount - a.bolCount || (a.customer < b.customer ? -1 : 1));
}

export function summarizeMovements(rows: ReportMovementRow[]): MovementSummaryEntry[] {
  const map = new Map<string, MovementSummaryEntry>();
  for (const r of rows) {
    const cur = map.get(r.sku) ?? {
      sku: r.sku, name: r.name,
      entries: 0, exits: 0, moves: 0, entryQty: 0, exitQty: 0, moveQty: 0,
    };
    if (r.type === 'entry') { cur.entries += 1; cur.entryQty += r.quantity; }
    else if (r.type === 'exit') { cur.exits += 1; cur.exitQty += r.quantity; }
    else { cur.moves += 1; cur.moveQty += r.quantity; }
    map.set(r.sku, cur);
  }
  return [...map.values()].sort((a, b) => (a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0));
}

export function summarizeInventory(rows: ReportInventoryRow[], palletCount: number, boxCount: number): InventorySummary {
  const totalUnits = rows.reduce((s, r) => s + r.totalQty, 0);
  // Distinct locations across ALL SKUs: a location holding two SKUs is ONE
  // used location (the Dashboard already counts it once — Store
  // locationsOccupied is COUNT(DISTINCT location_id)). Rows carrying
  // locationIds give the exact union; rows without ids fall back to their
  // per-SKU count (an upper bound for those rows only, declared).
  const distinct = new Set<number>();
  let fallback = 0;
  for (const r of rows) {
    if (Array.isArray(r.locationIds)) for (const id of r.locationIds) distinct.add(id);
    else fallback += r.locationsUsed;
  }
  const locationsUsed = distinct.size + fallback;
  return {
    rows: [...rows].sort((a, b) => b.totalQty - a.totalQty || (a.sku < b.sku ? -1 : 1)),
    totalUnits,
    distinctSkus: rows.length,
    locationsUsed,
    palletCount,
    boxCount,
  };
}

// ---- CSV ----

export function csvEscape(value: string | number): string {
  let s = String(value);
  // Spreadsheet formula injection: report cells carry free text from the DB
  // (customer names, SKUs, item names), and a cell whose first non-blank
  // character is =, +, - or @ is EXECUTED as a formula when the CSV opens in
  // Excel / Sheets / LibreOffice (leading spaces or a tab do not protect it;
  // the apps trim them first). Prefixing a single quote is the spreadsheet
  // text marker: the cell shows as literal text and never runs. Numbers are
  // not text cells and stay untouched (a numeric -5 must stay -5).
  if (typeof value === 'string' && /^[ \t\r\n]*[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function rowsToCsv(headers: string[], rows: Array<Array<string | number>>): string {
  const lines = [headers.map(csvEscape).join(',')];
  for (const row of rows) lines.push(row.map(csvEscape).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

// ---- Date range ----

export function isValidDateRange(from: string, to: string): boolean {
  // Both ends must be REAL calendar dates, not just date-shaped strings:
  // '2026-02-30' and '2026-13-01' used to pass the old format-only check
  // and silently produced empty reports.
  if (!isValidCalendarDate(from) || !isValidCalendarDate(to)) return false;
  return from <= to;
}

/** Default report range: last `days` days ending today (inclusive). */
export function defaultRange(days = 30): { from: string; to: string } {
  const to = new Date();
  const from = new Date(to.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}
