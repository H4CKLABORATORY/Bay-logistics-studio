import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rowsToCsv, summarizeMovements } from '../src/shared/reports';
import type { ReportMovementRow } from '../src/shared/reports';

const HEADERS = ['SKU', 'Item', 'Entries', 'Entry qty', 'Exits', 'Exit qty', 'Moves', 'Move qty'];

const RAW: ReportMovementRow[] = [
  { type: 'entry', sku: 'SKU-1', name: 'Widget', quantity: 12, date: '2026-11-02' },
  { type: 'entry', sku: 'SKU-1', name: 'Widget', quantity: 8, date: '2026-11-03' },
  { type: 'exit', sku: 'SKU-1', name: 'Widget', quantity: 5, date: '2026-11-04' },
  { type: 'entry', sku: 'SKU-2', name: 'Gadget', quantity: 10, date: '2026-11-02' },
  { type: 'move', sku: 'SKU-2', name: 'Gadget', quantity: 4, date: '2026-11-05' },
  { type: 'move', sku: 'SKU-2', name: 'Gadget', quantity: 5, date: '2026-11-06' },
];

/** Compose the movements CSV exactly as the ipc route does after this
 *  piece: per-SKU rows, blank line, then a TOTAL block whose row sums
 *  every column of the summary. */
function movementsCsv(raw: ReportMovementRow[]): string {
  const summary = summarizeMovements(raw);
  const moveTotals = summary.reduce((t, r) => ({
    entries: t.entries + r.entries, entryQty: t.entryQty + r.entryQty,
    exits: t.exits + r.exits, exitQty: t.exitQty + r.exitQty,
    moves: t.moves + r.moves, moveQty: t.moveQty + r.moveQty,
  }), { entries: 0, entryQty: 0, exits: 0, exitQty: 0, moves: 0, moveQty: 0 });
  return rowsToCsv(HEADERS, summary.map((r) => [r.sku, r.name, r.entries, r.entryQty, r.exits, r.exitQty, r.moves, r.moveQty]))
    + '\r\n'
    + rowsToCsv(['Total', '', '', '', '', '', '', ''], [['TOTAL', '', moveTotals.entries, moveTotals.entryQty, moveTotals.exits, moveTotals.exitQty, moveTotals.moves, moveTotals.moveQty]]);
}

/** Pieza bay-report-movements-csv-total: the movements CSV export now
 *  closes with the same TOTAL row its PDF twin gained in
 *  bay-report-movements-pdf-total (and that the inventory CSV always
 *  had): the column sums of the per-SKU summary — entries, exits, moves
 *  and their quantities, the totals the Reports page shows as stats.
 *  Before, the movements CSV route passed only the per-SKU rows, so the
 *  spreadsheet carried no totals at all. The block mirrors the
 *  inventory CSV exactly: blank line, 'Total' header block, one TOTAL
 *  row aligned to the eight data columns. */
describe('movements CSV TOTAL row (bay-report-movements-csv-total)', () => {
  it('the per-SKU CSV alone carries no TOTAL row', () => {
    const summary = summarizeMovements(RAW);
    const csv = rowsToCsv(HEADERS, summary.map((r) => [r.sku, r.name, r.entries, r.entryQty, r.exits, r.exitQty, r.moves, r.moveQty]));
    expect(csv).not.toContain('TOTAL');
  });

  it('the composed CSV closes with a TOTAL row of the column sums', () => {
    const lines = movementsCsv(RAW).trimEnd().split('\r\n');
    // header, 2 SKU rows, blank, Total header, TOTAL row
    expect(lines).toHaveLength(6);
    expect(lines[5]).toBe('TOTAL,,3,30,1,5,2,9');
  });

  it('the TOTAL header block mirrors the inventory CSV shape', () => {
    const lines = movementsCsv(RAW).trimEnd().split('\r\n');
    expect(lines[3]).toBe('');
    expect(lines[4]).toBe('Total,,,,,,,');
  });

  it('the TOTAL row sums match the per-SKU rows above it', () => {
    const lines = movementsCsv(RAW).trimEnd().split('\r\n');
    const data = lines.slice(1, 3).map((l) => l.split(',').slice(2).map(Number));
    const total = lines[5].split(',').slice(2).map(Number);
    for (let c = 0; c < 6; c++) expect(total[c]).toBe(data[0][c] + data[1][c]);
  });

  it('an empty summary still closes with an all-zero TOTAL row', () => {
    const lines = movementsCsv([]).trimEnd().split('\r\n');
    expect(lines[lines.length - 1]).toBe('TOTAL,,0,0,0,0,0,0');
  });

  it('the TOTAL row keeps all eight columns aligned', () => {
    const lines = movementsCsv(RAW).trimEnd().split('\r\n');
    expect(lines[5].split(',')).toHaveLength(8);
    expect(lines[0].split(',')).toHaveLength(8);
  });
});

describe('reports:export-csv movements wiring (bay-report-movements-csv-total)', () => {
  const ipc = readFileSync(join(__dirname, '..', 'src', 'main', 'ipc.ts'), 'utf8');
  const csvBlock = ipc.slice(ipc.indexOf('reports:export-csv'), ipc.indexOf('reports:export-pdf'));
  const moveBlock = csvBlock.slice(csvBlock.indexOf("kind === 'movements'"), csvBlock.indexOf("kind === 'inventory'"));

  it('the movements CSV route appends the TOTAL block after the per-SKU rows', () => {
    expect(moveBlock).toContain("rowsToCsv(['Total', '', '', '', '', '', '', ''], [['TOTAL', '', moveTotals.entries, moveTotals.entryQty, moveTotals.exits, moveTotals.exitQty, moveTotals.moves, moveTotals.moveQty]])");
  });

  it('the CSV totals are summed from the per-SKU summary rows', () => {
    expect(moveBlock).toContain('const moveTotals = summary.reduce(');
    expect(moveBlock).toContain('entries: t.entries + r.entries, entryQty: t.entryQty + r.entryQty');
    expect(moveBlock).toContain('moves: t.moves + r.moves, moveQty: t.moveQty + r.moveQty');
  });

  it('the inventory CSV TOTAL row stays untouched (the source of the mirror)', () => {
    expect(csvBlock).toContain("['TOTAL', '', summary.totalUnits, summary.locationsUsed]");
  });
});
