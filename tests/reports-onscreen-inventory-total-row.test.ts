import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { summarizeInventory, type ReportInventoryRow } from '../src/shared/reports';

// bay-reports-onscreen-inventory-total-row: the on-screen "Stock per SKU"
// table was the only Reports table with no TOTAL row — the other three
// on-screen tables already close with a <tfoot> TOTAL (by-period,
// by-customer, movements) and its export twins carry one too: the
// inventory CSV closes with ['TOTAL', '', summary.totalUnits,
// summary.locationsUsed] in src/main/ipc.ts and the PDF passes
// totalRow: ['TOTAL', '', String(summary.totalUnits),
// String(summary.locationsUsed)] (bay-report-inventory-pdf-total). The
// table now closes with a <tfoot> TOTAL row of four cells aligned with
// its four columns (SKU, Item, Total units, Locations used); the Item
// cell is empty, exactly like the CSV TOTAL row ('TOTAL', ''). CRITICAL:
// the footer's locations value is invSummary.locationsUsed — the count
// of DISTINCT locations across all SKUs (union of locationIds) that
// summarizeInventory already computes — NEVER the sum of the per-SKU
// locationsUsed column, which would double-count a location holding two
// SKUs and contradict the CSV/PDF twins and the "Locations used" stat
// card on the same page. Frontier: the table only renders when
// invSummary.rows.length > 0 (the empty branch stays the "No inventory
// items yet." card), so the footer never appears over an empty table.
const RAW: ReportInventoryRow[] = [
  { sku: 'SKU-1', name: 'Widget', totalQty: 20, locationsUsed: 2, locationIds: [1, 2] },
  { sku: 'SKU-2', name: 'Gadget', totalQty: 10, locationsUsed: 2, locationIds: [2, 3] },
];
// Location 2 is shared on purpose: the distinct union is {1, 2, 3} = 3,
// while the per-SKU column sums to 2 + 2 = 4.

const rep = readFileSync(new URL('../src/renderer/pages/Reports.tsx', import.meta.url), 'utf8');
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

describe('inventory footer totals (bay-reports-onscreen-inventory-total-row)', () => {
  it('the summary totals feed the footer: units 30 and DISTINCT locations 3, not the column sum 4', () => {
    const invSummary = summarizeInventory(RAW, 0, 0);
    expect(invSummary.totalUnits).toBe(30);
    expect(invSummary.locationsUsed).toBe(3);
    expect(invSummary.locationsUsed).not.toBe(RAW.reduce((s, r) => s + r.locationsUsed, 0));
    expect(RAW.reduce((s, r) => s + r.locationsUsed, 0)).toBe(4);
  });

  it('rows are sorted by totalQty descending and keep their own values', () => {
    const invSummary = summarizeInventory(RAW, 0, 0);
    expect(invSummary.rows).toHaveLength(2);
    expect(invSummary.rows[0].sku).toBe('SKU-1');
    expect(invSummary.rows[0].totalQty).toBe(20);
    expect(invSummary.rows[0].locationsUsed).toBe(2);
    expect(invSummary.rows[1].sku).toBe('SKU-2');
    expect(invSummary.rows[1].totalQty).toBe(10);
    expect(invSummary.rows[1].locationsUsed).toBe(2);
  });

  it('distinctSkus counts both SKUs', () => {
    expect(summarizeInventory(RAW, 0, 0).distinctSkus).toBe(2);
  });

  it('an empty inventory summarizes to zeros', () => {
    const invSummary = summarizeInventory([], 0, 0);
    expect(invSummary.rows).toEqual([]);
    expect(invSummary.totalUnits).toBe(0);
    expect(invSummary.locationsUsed).toBe(0);
    expect(invSummary.distinctSkus).toBe(0);
  });

  it('rows without locationIds fall back to their per-SKU count (declared upper bound)', () => {
    const mixed: ReportInventoryRow[] = [
      { sku: 'SKU-1', name: 'Widget', totalQty: 20, locationsUsed: 2, locationIds: [1, 2] },
      { sku: 'SKU-3', name: 'NoIds', totalQty: 5, locationsUsed: 2 },
    ];
    const invSummary = summarizeInventory(mixed, 0, 0);
    expect(invSummary.locationsUsed).toBe(4);
    expect(invSummary.totalUnits).toBe(25);
  });
});

describe('on-screen inventory TOTAL footer (source checks)', () => {
  it('the footer forms are present exactly once in Reports.tsx', () => {
    expect(count(rep, '<strong>{invSummary.totalUnits}</strong>')).toBe(1);
    expect(count(rep, '<strong>{invSummary.locationsUsed}</strong>')).toBe(1);
  });

  it('the file now holds four footers and four TOTAL labels', () => {
    expect(count(rep, '<tfoot>')).toBe(4);
    expect(count(rep, '<strong>TOTAL</strong>')).toBe(4);
  });

  it('the fourth footer sits after the Stock per SKU heading and its body, and the three sister footers stay intact', () => {
    const h2Idx = rep.indexOf('<h2>Stock per SKU</h2>');
    const firstFoot = rep.indexOf('<tfoot>');
    const secondFoot = rep.indexOf('<tfoot>', firstFoot + 1);
    const thirdFoot = rep.indexOf('<tfoot>', secondFoot + 1);
    const fourthFoot = rep.indexOf('<tfoot>', thirdFoot + 1);
    expect(fourthFoot).toBeGreaterThan(h2Idx);
    expect(fourthFoot).toBeGreaterThan(rep.indexOf('invSummary.rows.map'));
    expect(rep).toContain('<tr key={r.period}>');
    expect(rep).toContain('<tr key={r.customer}>');
    expect(count(rep, 'moveSummary.reduce((s, r) => s + r.entries, 0)')).toBe(1);
    expect(firstFoot).toBeLessThan(rep.indexOf('<h2>By customer</h2>'));
  });
});
