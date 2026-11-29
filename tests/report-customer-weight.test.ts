import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  displayWeight, groupBolsByCustomer, LB_PER_KG, weightUnitLabel,
  type ReportBolRow,
} from '../src/shared/reports';

// bay-report-customer-weight: groupBolsByPeriod summed each BOL's
// weights (canonical lb via weightToLb) but groupBolsByCustomer
// dropped them (probe against the real sources:
// CUSTOMER_ENTRY_HAS_WEIGHT=false, CUSTOMER_FN_SUMS_WEIGHT=false),
// so the By customer table on the Reports page and the customer
// section of the BOLs CSV export could show counts and quantities
// per customer but never how much weight that customer shipped —
// the one number the by-period view already gave. Now the customer
// grouping sums the same canonical pounds, the page paints it
// through displayWeight/weightUnitLabel (the units consumer), and
// the CSV customer section carries it with the same unit header
// and 2-decimal rounding as its by-period section.

const rows: ReportBolRow[] = [
  { id: 1, date: '2026-11-02', customerName: 'Acme', itemCount: 2, totalQty: 5, weights: ['10', '2.5 lb'] },
  { id: 2, date: '2026-11-03', customerName: 'Acme', itemCount: 1, totalQty: 3, weights: ['1,200 lb'] },
  { id: 3, date: '2026-11-04', customerName: 'Beta', itemCount: 1, totalQty: 1, weights: ['7 kg'] },
  { id: 4, date: '2026-11-04', customerName: '  ', itemCount: 1, totalQty: 2, weights: [''] },
];

describe('groupBolsByCustomer weight (bay-report-customer-weight)', () => {
  it('sums weights per customer in canonical lb, converting kg and comma thousands', () => {
    const out = groupBolsByCustomer(rows);
    const acme = out.find((e) => e.customer === 'Acme')!;
    expect(acme.totalWeight).toBeCloseTo(1212.5, 10);
    const beta = out.find((e) => e.customer === 'Beta')!;
    expect(beta.totalWeight).toBeCloseTo(7 * LB_PER_KG, 10);
  });
  it('blank customer keeps its (no customer) bucket with zero weight for empty weights', () => {
    const out = groupBolsByCustomer(rows);
    const none = out.find((e) => e.customer === '(no customer)')!;
    expect(none.totalWeight).toBe(0);
  });
  it('per-customer weights add up to the same total regardless of grouping', () => {
    const out = groupBolsByCustomer(rows);
    const total = out.reduce((s, e) => s + e.totalWeight, 0);
    expect(total).toBeCloseTo(1212.5 + 7 * LB_PER_KG, 10);
  });
  it('returns [] for no rows', () => {
    expect(groupBolsByCustomer([])).toEqual([]);
  });
  it('display conversion honours the units setting on the customer total', () => {
    expect(displayWeight(1212.5, 'imperial')).toBe(1212.5);
    expect(displayWeight(1212.5, 'metric')).toBeCloseTo(1212.5 / LB_PER_KG, 10);
    expect(weightUnitLabel('metric')).toBe('kg');
    expect(weightUnitLabel(undefined)).toBe('lb');
  });
});

describe('consumers paint the customer weight (bay-report-customer-weight)', () => {
  const page = readFileSync(new URL('../src/renderer/pages/Reports.tsx', import.meta.url), 'utf8');
  const ipc = readFileSync(new URL('../src/main/ipc.ts', import.meta.url), 'utf8');
  it('Reports page By customer table has the weight column via displayWeight', () => {
    const seg = page.slice(page.indexOf('By customer'));
    expect(seg).toContain('Total weight ({weightUnitLabel(settings?.units)})');
    expect(seg).toContain('displayWeight(r.totalWeight, settings?.units).toFixed(1)');
  });
  it('BOLs CSV customer section has the weight column with the period rounding', () => {
    const seg = ipc.slice(ipc.indexOf("['Customer'"));
    expect(seg).toContain('Total weight (${weightUnitLabel(settings.units)})');
    expect(seg).toContain('Number(displayWeight(r.totalWeight, settings.units).toFixed(2))');
  });
});
