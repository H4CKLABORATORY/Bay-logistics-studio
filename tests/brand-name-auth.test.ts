import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { DEFAULT_SETTINGS, displayBrandName } from '../src/shared/types';

// bay-brandname-auth-consumer: brandName was editable in Settings and the
// Setup Wizard ("shown in the app & PDFs") and was honoured by the app
// sidebar, the wizard heading and the PDF generators, but the sign-in /
// first-run screen — the first surface a returning user sees — hardcoded
// '<h1>Logistics Studio</h1>' (probe against the real sources:
// HELPER_EXISTS=false, AUTH_HARDCODED=true, AUTH_USES_BRAND=false,
// APP_LOADS_SETTINGS_FIRST=true, APP_PASSES_BRAND=false). App already
// loads settings before rendering AuthScreen, so the brand now flows in
// as a prop; displayBrandName is the shared fallback gate (verbatim for
// a real name, the factory default for absent/non-text/blank values),
// so on a fresh database the screen reads exactly as before.
describe('displayBrandName (bay-brandname-auth-consumer)', () => {
  it('a stored brand name is shown verbatim', () => {
    expect(displayBrandName('Bay Crane Studio')).toBe('Bay Crane Studio');
    expect(displayBrandName('  Padded Co  ')).toBe('  Padded Co  ');
    expect(displayBrandName(DEFAULT_SETTINGS.brandName)).toBe('Logistics Studio');
  });

  it('absent, non-text and blank-only values fall back to the factory default', () => {
    expect(displayBrandName(undefined)).toBe('Logistics Studio');
    expect(displayBrandName(null)).toBe('Logistics Studio');
    expect(displayBrandName(42)).toBe('Logistics Studio');
    expect(displayBrandName('')).toBe('Logistics Studio');
    expect(displayBrandName('   ')).toBe('Logistics Studio');
  });
});

describe('brandName wiring (bay-brandname-auth-consumer)', () => {
  const auth = readFileSync('src/renderer/pages/AuthScreen.tsx', 'utf8');
  const app = readFileSync('src/renderer/App.tsx', 'utf8');

  it('the sign-in screen renders the brand through the helper, with no hardcoded title', () => {
    expect(auth).toContain('<h1>{displayBrandName(brandName)}</h1>');
    expect(auth).not.toContain('<h1>Logistics Studio</h1>');
    expect(auth).toContain('brandName?: unknown');
  });

  it('App passes the loaded settings brand to both AuthScreen renders', () => {
    expect(app.split('brandName={settings.brandName}').length - 1).toBe(2);
  });
});
