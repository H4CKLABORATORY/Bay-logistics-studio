import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { displayBrandName } from '../src/shared/types';

// bay-brandname-window-title-consumer: brandName was editable in
// Settings and the Setup Wizard ("shown in the app & PDFs") and was
// honoured by the sidebar, the wizard heading, the PDF generators and
// (pieza bay-brandname-auth-consumer) the sign-in screen — but the
// Electron window title in main.ts stayed hardcoded to
// 'Logistics Studio' (probe against the real sources:
// MAIN_TITLE_HARDCODED=true, MAIN_USES_HELPER=false,
// STORE_CREATED_BEFORE_WINDOW=true). The Store is created before the
// first window, so createWindow now resolves the title through
// windowTitle(): the saved brand via displayBrandName, with any
// settings-read failure falling back to the factory default instead
// of blocking startup — on a fresh database the title reads exactly
// as before.
describe('window title wiring (bay-brandname-window-title-consumer)', () => {
  const main = readFileSync('src/main/main.ts', 'utf8');

  it('the BrowserWindow title comes from windowTitle(), never the hardcoded name', () => {
    expect(main).toContain('title: windowTitle(),');
    expect(main).not.toContain("title: 'Logistics Studio'");
  });

  it('windowTitle resolves the saved brand through displayBrandName', () => {
    expect(main).toContain("import { displayBrandName } from '../shared/types';");
    expect(main).toContain('return displayBrandName(store?.getSettings().brandName);');
  });

  it('a failed settings read falls back to the factory default title', () => {
    expect(main).toContain('return displayBrandName(undefined);');
    expect(displayBrandName(undefined)).toBe('Logistics Studio');
  });

  it('the brand the window would show matches the sign-in screen rule', () => {
    expect(displayBrandName('Bay Crane Studio')).toBe('Bay Crane Studio');
    expect(displayBrandName('   ')).toBe('Logistics Studio');
  });
});
