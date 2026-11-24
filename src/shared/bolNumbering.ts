// Consecutive BOL numbering. Pure functions — covered by Vitest.
import type { BolTemplateKey, NumberingSettings } from './types';

export function formatBolNumber(prefix: string, n: number, padLength = 5): string {
  if (!Number.isInteger(n) || n < 0) throw new Error('BOL number must be a non-negative integer');
  return `${prefix}${String(n).padStart(Math.max(1, padLength), '0')}`;
}

/** Allocate the next unused BOL number, skipping any already in use. */
export function allocateBolNumber(
  used: ReadonlySet<string>,
  prefix: string,
  nextNumber: number,
  padLength = 5,
): { bolNumber: string; nextNumber: number } {
  let n = Math.max(1, Math.floor(nextNumber));
  for (let guard = 0; guard < 10000; guard++) {
    const candidate = formatBolNumber(prefix, n, padLength);
    if (!used.has(candidate)) return { bolNumber: candidate, nextNumber: n + 1 };
    n++;
  }
  throw new Error('Could not allocate a free BOL number after 10000 attempts');
}

/** The closed set of BOL template keys (types.ts BolTemplateKey). */
export const BOL_TEMPLATE_KEYS: readonly BolTemplateKey[] = [
  'warehouse', 'delivery', 'standard', 'return', 'transfer', 'pickup', 'custom',
];

export function isBolTemplateKey(v: unknown): v is BolTemplateKey {
  return typeof v === 'string' && (BOL_TEMPLATE_KEYS as readonly string[]).includes(v);
}

/** Allocate the next BOL number under a whole numbering block
 *  (pieza bay-numbering-per-template-consumer). Until this piece the
 *  block's 'per-template' mode — offered by the Settings and
 *  SetupWizard selects as "separate sequence per template" — had NO
 *  consumer: the type declared perTemplateNext, the counters could
 *  be stored, but bol:next-number and bol:duplicate always drew from
 *  the single global nextNumber, so the mode changed nothing (probe
 *  measured: perTemplateNext {warehouse: 100, delivery: 200} stored
 *  and read back verbatim while allocation ignored it). Semantics,
 *  from the type's own doc: in per-template mode WITH a valid
 *  template, the template's own counter rules — it starts at
 *  perTemplateNext[template], falling back to the global nextNumber
 *  for a template that has never allocated (the number Settings
 *  shows as next), and only that template's counter advances; the
 *  global nextNumber stays untouched. In global mode, or with no /
 *  an unknown template, allocation is exactly the historical global
 *  one and perTemplateNext is left untouched. Uniqueness is still
 *  global: allocateBolNumber skips every number already in use, so
 *  two templates can never mint the same BOL number (bol_number is
 *  UNIQUE) — the sequences are separate counters, not separate
 *  namespaces. Returns the possibly-updated block; the caller saves
 *  it, exactly as the handlers saved nextNumber before. */
export function allocateNumbering(
  used: ReadonlySet<string>,
  numbering: NumberingSettings,
  template?: unknown,
): { bolNumber: string; numbering: NumberingSettings } {
  if (numbering.mode === 'per-template' && isBolTemplateKey(template)) {
    const start = numbering.perTemplateNext?.[template] ?? numbering.nextNumber;
    const r = allocateBolNumber(used, numbering.prefix, start, numbering.padLength);
    return {
      bolNumber: r.bolNumber,
      numbering: {
        ...numbering,
        perTemplateNext: { ...(numbering.perTemplateNext ?? {}), [template]: r.nextNumber },
      },
    };
  }
  const r = allocateBolNumber(used, numbering.prefix, numbering.nextNumber, numbering.padLength);
  return { bolNumber: r.bolNumber, numbering: { ...numbering, nextNumber: r.nextNumber } };
}

/** The number a template's sequence will start from (pieza
 *  bay-numbering-per-template-preview). This is the exact start
 *  allocateNumbering uses: in per-template mode with a valid
 *  template, that template's own counter, falling back to the global
 *  nextNumber for a template that has never allocated; in every
 *  other case the global nextNumber. Settings' example line used to
 *  be built only from the global nextNumber, so in per-template mode
 *  it showed one number for every template while allocation really
 *  drew BOL-00100 for warehouse and BOL-00200 for delivery (probe
 *  measured, counters {warehouse: 100, delivery: 200}, global 7).
 *  NOTE: this is the sequence START, exactly what the old example
 *  showed in global mode; allocateNumbering may still skip ahead
 *  over numbers already in use, as it always has. */
export function effectiveNextNumber(numbering: NumberingSettings, template?: unknown): number {
  if (numbering.mode === 'per-template' && isBolTemplateKey(template)) {
    return numbering.perTemplateNext?.[template] ?? numbering.nextNumber;
  }
  return numbering.nextNumber;
}

/** The "example next BOL" lines Settings shows: one global entry
 *  (template null) in global mode — the historical single line — or
 *  one entry per template, in BOL_TEMPLATE_KEYS order, in
 *  per-template mode, each formatted from its effective counter. */
export function nextBolPreviews(
  numbering: NumberingSettings,
): { template: BolTemplateKey | null; bolNumber: string }[] {
  if (numbering.mode === 'per-template') {
    return BOL_TEMPLATE_KEYS.map((template) => ({
      template,
      bolNumber: formatBolNumber(numbering.prefix, effectiveNextNumber(numbering, template), numbering.padLength),
    }));
  }
  return [{ template: null, bolNumber: formatBolNumber(numbering.prefix, numbering.nextNumber, numbering.padLength) }];
}

/** Parse a formatted BOL number back to its numeric part (for the given prefix). */
export function parseBolNumber(bolNumber: string, prefix: string): number | null {
  if (!bolNumber.startsWith(prefix)) return null;
  const rest = bolNumber.slice(prefix.length);
  if (!/^\d+$/.test(rest)) return null;
  return parseInt(rest, 10);
}

/** Settings gate for the numbering block (prefix / nextNumber / padLength).
 *  The settings:set IPC handler used to check only that brandName was a
 *  string, so a corrupt numbering block was stored verbatim and only
 *  surfaced inside allocateBolNumber / formatBolNumber: nextNumber NaN
 *  made allocation THROW, 2.5 was silently floored and -7 silently reset
 *  to 1, padLength 100 produced a 104-character BOL number and NaN
 *  silently dropped all padding, and a non-string prefix was silently
 *  coerced into the number. The renderer already constrains these fields
 *  (next number min 1, zero padding min 1 / max 8 — Settings.tsx), so the
 *  gate applies exactly those bounds. An absent block is valid: the
 *  Store's getSettings falls back to the default numbering.
 *  The block's mode field was the one field this gate never checked:
 *  it is a closed choice in the renderer (the Settings and SetupWizard
 *  selects offer exactly 'global' and 'per-template', the two values
 *  of the NumberingSettings type), but any other value — 'garbage',
 *  a number, an object — was stored verbatim and read back verbatim
 *  by getSettings, and a select whose value matches no <option>
 *  renders BLANK, so the user cannot see which mode is set (probe
 *  measured against the real validator and Store). Within a PRESENT
 *  block the mode is required, like prefix / nextNumber / padLength
 *  already are: getSettings merges settings only at the top level,
 *  so a numbering block without a mode does NOT fall back to the
 *  default mode — it stays undefined and the select renders blank
 *  just the same.
 *  A NULL block is not an absent block either (probe measured 5/5
 *  against the real Store): this gate used to return [] for null,
 *  exactly as for undefined, but getSettings merges settings only
 *  at the top level, so a stored numbering:null REPLACES the whole
 *  block and every BOL allocation then throws reading .prefix /
 *  .nextNumber off null. Only an ABSENT (undefined) block falls
 *  back to the default; null is rejected, like the backups gate
 *  already does. The company block is the exception that proves
 *  the rule: getSettings deep-merges it with a ?? {} rescue, so a
 *  null company IS rescued and stays valid there. */
export function validateNumberingSettings(numbering: unknown): string[] {
  if (numbering === undefined) return [];
  if (numbering === null) return ['Numbering settings must be an object.'];
  if (typeof numbering !== 'object') return ['Numbering settings must be an object.'];
  const n = numbering as { mode?: unknown; prefix?: unknown; nextNumber?: unknown; padLength?: unknown; perTemplateNext?: unknown };
  const errors: string[] = [];
  if (n.mode !== 'global' && n.mode !== 'per-template') {
    errors.push('Numbering mode must be global or per-template.');
  }
  if (typeof n.prefix !== 'string') {
    errors.push('Numbering prefix must be text.');
  }
  if (!Number.isInteger(n.nextNumber) || (n.nextNumber as number) < 1) {
    errors.push('Next BOL number must be a whole number of 1 or more.');
  }
  if (!Number.isInteger(n.padLength) || (n.padLength as number) < 1 || (n.padLength as number) > 8) {
    errors.push('BOL number padding must be a whole number between 1 and 8.');
  }
  // The block's perTemplateNext map was the one part this gate never
  // checked (pieza bay-numbering-per-template-consumer, probe
  // measured): {warehouse: 2.5, delivery: -3, bogus: 'x',
  // standard: 'text'}, a null and an array all passed with zero
  // errors and restored verbatim from a backup. The map the house
  // writes (allocateNumbering) holds only real template keys with
  // whole-number counters of 1 or more — the same bound as
  // nextNumber. An absent map is valid: global mode never writes
  // one and getSettings does not invent one.
  if (n.perTemplateNext !== undefined) {
    if (n.perTemplateNext === null || typeof n.perTemplateNext !== 'object' || Array.isArray(n.perTemplateNext)) {
      errors.push('Per-template numbering must be an object.');
    } else {
      for (const [key, value] of Object.entries(n.perTemplateNext)) {
        if (!isBolTemplateKey(key)) {
          errors.push(`Per-template numbering has an unknown template "${key}".`);
        } else if (!Number.isInteger(value) || (value as number) < 1) {
          errors.push(`Per-template next number for "${key}" must be a whole number of 1 or more.`);
        }
      }
    }
  }
  return errors;
}
