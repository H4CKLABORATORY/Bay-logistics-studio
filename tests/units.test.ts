import { describe, expect, it } from 'vitest';
import { displayWeight, weightUnitLabel, LB_PER_KG } from '../src/shared/reports';
import { DEFAULT_SETTINGS } from '../src/shared/types';

// bay-units-consumer: units was validated and chosen in Settings and the
// Setup Wizard but nothing read it — the Reports total (already canonical
// pounds via weightToLb) always rendered in lb. The frontier: imperial,
// the default, an unknown value or a missing one keeps the pound value
// exactly; only an explicit metric choice converts the aggregate to kg.
// Individual free-text weights ('150 lbs') are NOT reinterpreted.
describe('weightUnitLabel / displayWeight (bay-units-consumer)', () => {
  it('the label is kg only for an explicit metric choice', () => {
    expect(weightUnitLabel('metric')).toBe('kg');
    expect(weightUnitLabel('imperial')).toBe('lb');
    expect(weightUnitLabel(DEFAULT_SETTINGS.units)).toBe('lb');
  });
  it('an unknown or missing units value falls back to lb', () => {
    expect(weightUnitLabel('stone')).toBe('lb');
    expect(weightUnitLabel(undefined)).toBe('lb');
    expect(weightUnitLabel(null)).toBe('lb');
  });
  it('imperial keeps the pound value exactly', () => {
    expect(displayWeight(12.5, 'imperial')).toBe(12.5);
    expect(displayWeight(0, 'imperial')).toBe(0);
    expect(displayWeight(12.5, DEFAULT_SETTINGS.units)).toBe(12.5);
  });
  it('metric converts pounds to kilograms with LB_PER_KG', () => {
    expect(displayWeight(LB_PER_KG, 'metric')).toBeCloseTo(1, 10);
    expect(displayWeight(100, 'metric')).toBeCloseTo(100 / LB_PER_KG, 10);
    expect(displayWeight(0, 'metric')).toBe(0);
  });
  it('an unknown or missing units value keeps the pound value', () => {
    expect(displayWeight(12.5, 'stone')).toBe(12.5);
    expect(displayWeight(12.5, undefined)).toBe(12.5);
    expect(displayWeight(12.5, null)).toBe(12.5);
  });
  it('a non-finite total renders as 0 instead of NaN', () => {
    expect(displayWeight(Number.NaN, 'metric')).toBe(0);
    expect(displayWeight(Number.POSITIVE_INFINITY, 'imperial')).toBe(0);
  });
});
