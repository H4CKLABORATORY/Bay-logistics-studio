// Consecutive BOL numbering. Pure functions — covered by Vitest.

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
  const n = numbering as { mode?: unknown; prefix?: unknown; nextNumber?: unknown; padLength?: unknown };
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
  return errors;
}
