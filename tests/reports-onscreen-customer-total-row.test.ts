import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  displayWeight, groupBolsByCustomer, type ReportBolRow,
} from '../src/shared/reports';

// bay-reports-onscreen-customer-total-row: the on-screen "By customer"
// table was the only BOLs table with no TOTAL row — its CSV twin closes
// the by-customer block with a TOTAL row (rowsToCsv(['Total',…],
// [['TOTAL', bolTotals.…]])), its PDF twin draws a bold TOTAL row in the
// "By customer" section (that section's totalRow), and its on-screen
// sister "BOLs by {day|week}" already closes with a <tfoot> TOTAL
// (bay-reports-onscreen-bols-total-row). The table now closes with a
// <tfoot> TOTAL row whose five cells are the byCustomer column sums
// (BOLs, items, qty, weight), the weight rendered exactly like the page's
// "Total weight" card: displayWeight(...).toFixed(1) with no unit in the
// cell. Frontier: the table only renders when byCustomer.length > 0 (the
// empty branch stays the "No BOLs in this range." card), so the footer
// never appears over an empty table; the sums come from the
// already-computed byCustomer — nothing is re-grouped.
const RAW: ReportBolRow[] = [
  { id: 1, date: '2026-11-02', customerName: 'Acme', itemCount: 2, totalQty: 40, weights: ['100'] },
  { id: 2, date: '2026-11-02', customerName: 'Beta', itemCount: 3, totalQty: 25, weights: ['50.5'] },
  { id: 3, date: '2026-11-03', customerName: 'Acme', itemCount: 3, totalQty: 25, weights: ['25.2'] },
  { id: 4, date: '2026-11-10', customerName: 'Beta', itemCount: 1, totalQty: 10, weights: ['10'] },
];
// Direct sums over the raw rows: 4 BOLs, 9 items, 100 qty, 185.7 lb.
// Customer groups: Acme (2 BOLs) and Beta (2 BOLs) — 2 rows.

const rep = readFileSync(new URL('../src/renderer/pages/Reports.tsx', import.meta.url), 'utf8');
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

describe('by-customer footer sums (bay-reports-onscreen-customer-total-row)', () => {
  it('the customer-group column sums equal the direct sums over the raw rows', () => {
    const byCustomer = groupBolsByCustomer(RAW);
    expect(byCustomer).toHaveLength(2);
    expect(byCustomer.reduce((s, r) => s + r.bolCount, 0)).toBe(4);
    expect(byCustomer.reduce((s, r) => s + r.totalItems, 0)).toBe(9);
    expect(byCustomer.reduce((s, r) => s + r.totalQty, 0)).toBe(100);
    expect(byCustomer.reduce((s, r) => s + r.totalWeight, 0)).toBeCloseTo(185.7, 10);
    expect(byCustomer.reduce((s, r) => s + r.bolCount, 0)).toBe(RAW.length);
    expect(byCustomer.reduce((s, r) => s + r.totalItems, 0)).toBe(RAW.reduce((s, r) => s + r.itemCount, 0));
    expect(byCustomer.reduce((s, r) => s + r.totalQty, 0)).toBe(RAW.reduce((s, r) => s + r.totalQty, 0));
  });

  it('a customer with several BOLs collapses into one row that feeds the footer sums', () => {
    const byCustomer = groupBolsByCustomer(RAW);
    const acme = byCustomer.find((r) => r.customer === 'Acme');
    expect(acme).toBeDefined();
    expect(acme?.bolCount).toBe(2);
    expect(acme?.totalItems).toBe(5);
    expect(acme?.totalQty).toBe(65);
    expect(acme?.totalWeight).toBeCloseTo(125.2, 10);
  });

  it('the other customer group carries its own share of the footer sums', () => {
    const byCustomer = groupBolsByCustomer(RAW);
    const beta = byCustomer.find((r) => r.customer === 'Beta');
    expect(beta).toBeDefined();
    expect(beta?.bolCount).toBe(2);
    expect(beta?.totalItems).toBe(4);
    expect(beta?.totalQty).toBe(35);
    expect(beta?.totalWeight).toBeCloseTo(60.5, 10);
  });

  it('an empty range groups to [] and every footer reduction is 0', () => {
    const byCustomer = groupBolsByCustomer([]);
    expect(byCustomer).toEqual([]);
    expect(byCustomer.reduce((s, r) => s + r.bolCount, 0)).toBe(0);
    expect(byCustomer.reduce((s, r) => s + r.totalItems, 0)).toBe(0);
    expect(byCustomer.reduce((s, r) => s + r.totalQty, 0)).toBe(0);
    expect(byCustomer.reduce((s, r) => s + r.totalWeight, 0)).toBe(0);
  });

  it('the footer weight keeps the pounds under imperial, formatted .toFixed(1)', () => {
    const sum = groupBolsByCustomer(RAW).reduce((s, r) => s + r.totalWeight, 0);
    expect(displayWeight(sum, 'imperial').toFixed(1)).toBe('185.7');
  });

  it('the footer weight converts the same aggregate to kg under metric, and no units means imperial', () => {
    const sum = groupBolsByCustomer(RAW).reduce((s, r) => s + r.totalWeight, 0);
    expect(displayWeight(sum, 'metric').toFixed(1)).toBe('84.2');
    expect(displayWeight(sum, undefined).toFixed(1)).toBe('185.7');
  });
});

describe('on-screen by-customer TOTAL footer (source checks)', () => {
  it('each footer form is present exactly once and the file now holds three footers', () => {
    expect(count(rep, 'byCustomer.reduce((s, r) => s + r.bolCount, 0)')).toBe(1);
    expect(count(rep, 'byCustomer.reduce((s, r) => s + r.totalItems, 0)')).toBe(1);
    expect(count(rep, '<tfoot>')).toBe(3);
    expect(count(rep, '<strong>TOTAL</strong>')).toBe(3);
  });

  it('the second footer sits after the By customer heading and its body, and the by-period footer stays intact', () => {
    const h2Idx = rep.indexOf('<h2>By customer</h2>');
    const firstFoot = rep.indexOf('<tfoot>');
    const secondFoot = rep.indexOf('<tfoot>', firstFoot + 1);
    expect(secondFoot).toBeGreaterThan(h2Idx);
    expect(secondFoot).toBeGreaterThan(rep.indexOf('<tr key={r.customer}>'));
    expect(rep).toContain('<tr key={r.period}>');
    expect(rep).toContain('<tr key={r.customer}>');
    expect(count(rep, 'byPeriod.reduce((s, r) => s + r.bolCount, 0)')).toBe(1);
    expect(firstFoot).toBeGreaterThan(rep.indexOf('<tr key={r.period}>'));
    expect(firstFoot).toBeLessThan(h2Idx);
  });
});
