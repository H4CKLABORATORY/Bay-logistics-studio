import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { summarizeMovements, type ReportMovementRow } from '../src/shared/reports';

// bay-reports-onscreen-movements-total-row: the on-screen "Movements per
// SKU" table was the only movements table with no TOTAL row — its CSV
// twin closes with a TOTAL row (rowsToCsv(['Total',…], [['TOTAL', '',
// moveTotals.…]]) in src/main/ipc.ts, bay-report-movements-csv-total),
// its PDF twin draws one too (bay-report-movements-pdf-total), and both
// on-screen BOLs tables already close with a <tfoot> TOTAL
// (bay-reports-onscreen-bols-total-row and
// bay-reports-onscreen-customer-total-row). The table now closes with a
// <tfoot> TOTAL row of eight cells aligned with its eight columns (SKU,
// Item, Entries, Entry qty, Exits, Exit qty, Moves, Move qty); the Item
// cell is empty, exactly like the CSV TOTAL row ('TOTAL', ''). Frontier:
// the table only renders when moveSummary.length > 0 (the empty branch
// stays the "No movements in this range." card), so the footer never
// appears over an empty table; the sums come from the already-computed
// moveSummary (summarizeMovements(movements)) — nothing is re-grouped.
const RAW: ReportMovementRow[] = [
  { type: 'entry', sku: 'SKU-1', name: 'Widget', quantity: 12, date: '2026-11-02' },
  { type: 'entry', sku: 'SKU-1', name: 'Widget', quantity: 8, date: '2026-11-03' },
  { type: 'exit', sku: 'SKU-1', name: 'Widget', quantity: 5, date: '2026-11-04' },
  { type: 'entry', sku: 'SKU-2', name: 'Gadget', quantity: 10, date: '2026-11-02' },
  { type: 'move', sku: 'SKU-2', name: 'Gadget', quantity: 4, date: '2026-11-05' },
  { type: 'move', sku: 'SKU-2', name: 'Gadget', quantity: 5, date: '2026-11-06' },
];
// The same raw rows as the CSV twin (report-movements-csv-total): its
// TOTAL row is 'TOTAL,,3,30,1,5,2,9'.

const rep = readFileSync(new URL('../src/renderer/pages/Reports.tsx', import.meta.url), 'utf8');
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

describe('movements footer sums (bay-reports-onscreen-movements-total-row)', () => {
  it('the per-SKU summary has 2 rows and the footer column sums equal the CSV TOTAL row', () => {
    const moveSummary = summarizeMovements(RAW);
    expect(moveSummary).toHaveLength(2);
    expect(moveSummary.reduce((s, r) => s + r.entries, 0)).toBe(3);
    expect(moveSummary.reduce((s, r) => s + r.entryQty, 0)).toBe(30);
    expect(moveSummary.reduce((s, r) => s + r.exits, 0)).toBe(1);
    expect(moveSummary.reduce((s, r) => s + r.exitQty, 0)).toBe(5);
    expect(moveSummary.reduce((s, r) => s + r.moves, 0)).toBe(2);
    expect(moveSummary.reduce((s, r) => s + r.moveQty, 0)).toBe(9);
  });

  it('SKU-1 collapses into one row that feeds the footer sums', () => {
    const sku1 = summarizeMovements(RAW).find((r) => r.sku === 'SKU-1');
    expect(sku1).toBeDefined();
    expect(sku1?.entries).toBe(2);
    expect(sku1?.entryQty).toBe(20);
    expect(sku1?.exits).toBe(1);
    expect(sku1?.exitQty).toBe(5);
    expect(sku1?.moves).toBe(0);
    expect(sku1?.moveQty).toBe(0);
  });

  it('SKU-2 carries its own share of the footer sums', () => {
    const sku2 = summarizeMovements(RAW).find((r) => r.sku === 'SKU-2');
    expect(sku2).toBeDefined();
    expect(sku2?.entries).toBe(1);
    expect(sku2?.entryQty).toBe(10);
    expect(sku2?.exits).toBe(0);
    expect(sku2?.exitQty).toBe(0);
    expect(sku2?.moves).toBe(2);
    expect(sku2?.moveQty).toBe(9);
  });

  it('an empty range summarizes to [] and every footer reduction is 0', () => {
    const moveSummary = summarizeMovements([]);
    expect(moveSummary).toEqual([]);
    expect(moveSummary.reduce((s, r) => s + r.entries, 0)).toBe(0);
    expect(moveSummary.reduce((s, r) => s + r.entryQty, 0)).toBe(0);
    expect(moveSummary.reduce((s, r) => s + r.exits, 0)).toBe(0);
    expect(moveSummary.reduce((s, r) => s + r.exitQty, 0)).toBe(0);
    expect(moveSummary.reduce((s, r) => s + r.moves, 0)).toBe(0);
    expect(moveSummary.reduce((s, r) => s + r.moveQty, 0)).toBe(0);
  });

  it('the footer sums equal the direct counts and quantity sums over the raw rows', () => {
    const moveSummary = summarizeMovements(RAW);
    const byType = (t: ReportMovementRow['type']) => RAW.filter((r) => r.type === t);
    const qtyOf = (rows: ReportMovementRow[]) => rows.reduce((s, r) => s + r.quantity, 0);
    expect(moveSummary.reduce((s, r) => s + r.entries, 0)).toBe(byType('entry').length);
    expect(moveSummary.reduce((s, r) => s + r.entryQty, 0)).toBe(qtyOf(byType('entry')));
    expect(moveSummary.reduce((s, r) => s + r.exits, 0)).toBe(byType('exit').length);
    expect(moveSummary.reduce((s, r) => s + r.exitQty, 0)).toBe(qtyOf(byType('exit')));
    expect(moveSummary.reduce((s, r) => s + r.moves, 0)).toBe(byType('move').length);
    expect(moveSummary.reduce((s, r) => s + r.moveQty, 0)).toBe(qtyOf(byType('move')));
  });
});

describe('on-screen movements TOTAL footer (source checks)', () => {
  it('each footer reduction form is present exactly once in Reports.tsx', () => {
    expect(count(rep, 'moveSummary.reduce((s, r) => s + r.entries, 0)')).toBe(1);
    expect(count(rep, 'moveSummary.reduce((s, r) => s + r.entryQty, 0)')).toBe(1);
    expect(count(rep, 'moveSummary.reduce((s, r) => s + r.moves, 0)')).toBe(1);
    expect(count(rep, 'moveSummary.reduce((s, r) => s + r.moveQty, 0)')).toBe(1);
  });

  it('the file now holds three footers and three TOTAL labels', () => {
    expect(count(rep, '<tfoot>')).toBe(3);
    expect(count(rep, '<strong>TOTAL</strong>')).toBe(3);
  });

  it('the third footer sits after the Movements per SKU heading and its moveSummary body, and the BOLs footers stay intact', () => {
    const h2Idx = rep.indexOf('<h2>Movements per SKU');
    const firstFoot = rep.indexOf('<tfoot>');
    const secondFoot = rep.indexOf('<tfoot>', firstFoot + 1);
    const thirdFoot = rep.indexOf('<tfoot>', secondFoot + 1);
    expect(thirdFoot).toBeGreaterThan(h2Idx);
    expect(thirdFoot).toBeGreaterThan(rep.indexOf('moveSummary.map'));
    expect(rep).toContain('<tr key={r.period}>');
    expect(rep).toContain('<tr key={r.customer}>');
    expect(count(rep, 'byPeriod.reduce((s, r) => s + r.bolCount, 0)')).toBe(1);
    expect(count(rep, 'byCustomer.reduce((s, r) => s + r.bolCount, 0)')).toBe(1);
    expect(firstFoot).toBeGreaterThan(rep.indexOf('<tr key={r.period}>'));
    expect(firstFoot).toBeLessThan(rep.indexOf('<h2>By customer</h2>'));
    expect(secondFoot).toBeGreaterThan(rep.indexOf('<h2>By customer</h2>'));
    expect(secondFoot).toBeGreaterThan(rep.indexOf('<tr key={r.customer}>'));
  });
});
