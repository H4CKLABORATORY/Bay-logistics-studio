// Print form defaults (pieza bay-print-defaults-consumer): the consumer
// that seeds the BOL form's print controls from the print settings.
// Pure functions — covered by Vitest and usable from main, renderer and
// shared modules.
//
// Why this exists: the print block's copies / silent / defaultPrinter
// fields are editable in Settings ("Default copies", "Silent print by
// default", "Default printer") and gated by validatePrintSettings, and
// the bol:print IPC handler already falls back to them when a caller
// passes no options — the BOL list prints that way. But the BOL form,
// the main print path, hardcoded its controls to 1 copy / not silent /
// no printer and ALWAYS passed copies and silent, so the IPC fallback
// could never trigger from the form: measured against the real code
// (probe 3/3, pieza bay-print-defaults-consumer), BolForm never called
// settingsGet, its useState initial values were the literals 1 and
// false, and its doPrint sent { copies: printCopies, silent:
// printSilent } on every print. The two Settings defaults were dead on
// the form while alive on the list. Now the form seeds its controls
// from this resolver when it loads the settings; the user can still
// change every control per print, exactly as before.
//
// The resolver is defensive in the house style: a stored value the
// settings gate would reject (copies outside the integer 1..99 range
// the gate and the renderer both use, a non-boolean silent, a
// non-text printer) falls back to the factory default, so a corrupt
// block can never seed a broken control. An absent block yields the
// factory defaults — identical to the form's old hardcoded start.
import { DEFAULT_SETTINGS } from './types';
import type { PrintSettings } from './types';

export interface PrintFormDefaults {
  /** Initial value of the form's Copies control (integer 1..99). */
  copies: number;
  /** Initial value of the form's Silent print checkbox. */
  silent: boolean;
  /** Initial value of the form's printer select ('' = default printer). */
  printerName: string;
}

/** Resolve the BOL form's initial print controls from the stored print
 *  settings. Only values the settings gate itself accepts survive;
 *  anything else falls back to the factory default for that field. */
export function printFormDefaults(print: PrintSettings | undefined | null): PrintFormDefaults {
  const d = DEFAULT_SETTINGS.print;
  if (!print || typeof print !== 'object') {
    return { copies: d.copies, silent: d.silent, printerName: '' };
  }
  const copies = Number.isInteger(print.copies) && print.copies >= 1 && print.copies <= 99
    ? print.copies
    : d.copies;
  const silent = typeof print.silent === 'boolean' ? print.silent : d.silent;
  const printerName = typeof print.defaultPrinter === 'string' ? print.defaultPrinter : '';
  return { copies, silent, printerName };
}
