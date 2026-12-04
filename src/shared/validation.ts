// Field validation for BOL documents. Pure functions — covered by Vitest.
import type { BolDocument } from './types';
import { isValidCalendarDate } from './dates';
import { validateFiniteCoords, validateInvItem, validateLocationCapacity, validateLocationCode, validateMovementInput, validateOptionalPositiveId, validateSku, validateWarehouseDims } from './inventory';
import { isValidWeight } from './reports';
import { BASE_TEMPLATES } from './templates';
import { validateNumberingSettings } from './bolNumbering';
import { validatePrintSettings } from './pdf';

export { validateNumberingSettings };
export { validatePrintSettings };

export { validateFiniteCoords, validateInvItem, validateLocationCapacity, validateLocationCode, validateMovementInput, validateOptionalPositiveId, validateSku, validateWarehouseDims };
export type { InvItemInput, MovementInput, WarehouseDimsInput } from './inventory';

export function validateBol(doc: Partial<BolDocument>): string[] {
  const errors: string[] = [];
  if (!doc.bolNumber || !doc.bolNumber.trim()) errors.push('BOL NUMBER is required.');
  if (!doc.template || !BASE_TEMPLATES.some((t) => t.key === doc.template)) {
    // The template key selects the document's field set, its PDF layout and
    // which of the rules below apply (warehouse / delivery), but validateBol
    // never checked it: an unknown or missing key was stored verbatim, the
    // template-specific rules silently skipped, and getTemplate() silently
    // fell back to the first base template (warehouse), so the BOL printed
    // as a warehouse document no matter what the caller asked for. The valid
    // keys are read from BASE_TEMPLATES itself, so this rule cannot drift
    // from the canonical list.
    errors.push(`TEMPLATE must be one of: ${BASE_TEMPLATES.map((t) => t.key).join(', ')}.`);
  }
  if (!doc.date || !/^\d{4}-\d{2}-\d{2}$/.test(doc.date)) {
    errors.push('DATE is required (YYYY-MM-DD).');
  } else if (!isValidCalendarDate(doc.date)) {
    // Round-trip check, not a NaN check: JS Date rolls 2026-02-30 over to
    // Mar 2 instead of failing, so impossible dates used to pass here.
    errors.push('DATE is not a valid calendar date.');
  }
  if (!doc.shipFrom || !doc.shipFrom.trim()) errors.push('SHIP FROM is required.');
  if (!doc.deliveryAddress || !doc.deliveryAddress.trim()) {
    errors.push('DELIVERY ADDRESS is required.');
  }
  if (!doc.requestBy || !doc.requestBy.trim()) errors.push('REQUEST BY is required.');
  if (!doc.items || doc.items.length === 0) {
    errors.push('At least one line item is required.');
  } else {
    doc.items.forEach((it, i) => {
      const n = i + 1;
      if (!Number.isInteger(it.quantity) || it.quantity <= 0) {
        // Whole units only, the same rule validateMovementInput applies to
        // inventory movements: the DB column is INTEGER, the form and both
        // parsers (CSV / email) produce integers, and a fractional 2.5 used
        // to pass here, be stored in the INTEGER column and print / total
        // as a fraction of a unit that does not exist.
        errors.push(`Line ${n}: QUANTITY must be a whole number greater than 0.`);
      }
      if (!it.modelDescription || !it.modelDescription.trim()) {
        errors.push(`Line ${n}: MODEL/DESCRIPTION is required.`);
      }
      if (it.weight && !isValidWeight(it.weight)) {
        errors.push(`Line ${n}: WEIGHT must be a number, optionally followed by lb/lbs/kg.`);
      }
    });
  }
  // Customer/project ids are optional links to catalog records, but when
  // given they must be POSITIVE INTEGERS — the same rule
  // validateOptionalPositiveId already applies to the pallet/box ids.
  // validateBol used to check neither field at all: -3 and 2.5 were stored
  // verbatim in the INTEGER columns as dangling references (bol_documents
  // declares no FK on customer_id/project_id, so nothing downstream ever
  // complained), and NaN was bound by SQLite as NULL, so the caller's
  // link silently vanished.
  errors.push(...validateOptionalPositiveId('Customer id', doc.customerId));
  errors.push(...validateOptionalPositiveId('Project id', doc.projectId));
  if (doc.template === 'warehouse') {
    // Internal signatures are optional until the job is complete, but if one is
    // filled the others are expected to be filled at print time — warn, don't block.
  }
  if (doc.template === 'delivery' && doc.receiverName && !doc.receiverDate) {
    errors.push('Delivery: RECEIVER DATE is required when a receiver name is given.');
  }
  if (doc.receiverDate && !isValidCalendarDate(doc.receiverDate)) {
    // Same round-trip rule as the main DATE above: the receiver date is a
    // date field (the form uses a date input), but via IPC / import a raw
    // string reaches this validator, and '2026-02-30' or 'not-a-date' used
    // to pass because only its PRESENCE was ever checked, never its
    // validity — the impossible date was then stored and printed as-is.
    errors.push('RECEIVER DATE is not a valid calendar date.');
  }
  return errors;
}

/** US ZIP code: 5 digits, optionally followed by - and 4 more digits. */
export const ZIP_RE = /^\d{5}(-\d{4})?$/;

export function validateZip(zip: unknown): string[] {
  if (typeof zip !== 'string' || !ZIP_RE.test(zip.trim())) {
    return ['ZIP must be 5 digits, optionally followed by - and 4 more digits (e.g. 21201 or 21201-1234).'];
  }
  return [];
}

/** US state code: exactly 2 letters (e.g. MD, VA, DC). */
export const STATE_RE = /^[A-Za-z]{2}$/;

export function validateState(state: unknown): string[] {
  if (typeof state !== 'string' || !STATE_RE.test(state.trim())) {
    return ['STATE must be a 2-letter US state code (e.g. MD).'];
  }
  return [];
}

/** US phone: 10 digits with an optional +1/1 country code, in any of the
 *  common written forms ((202) 529-6100, 202-529-6100, 202.529.6100,
 *  2025296100, +1 202-529-6100), optionally followed by an extension
 *  (x123 / ext. 123). */
export const PHONE_RE = /^\+?1?[\s.-]?(\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}(\s*(x|ext\.?)\s*\d{1,6})?$/i;

export function validatePhone(phone: unknown): string[] {
  if (typeof phone !== 'string' || !PHONE_RE.test(phone.trim())) {
    return ['PHONE must be a US phone number (e.g. (202) 529-6100 or 202-529-6100).'];
  }
  return [];
}

/** Email address: local part, @, domain with a dot (the shape the catalog
 *  email check has always required, now named and reusable like
 *  ZIP_RE / STATE_RE / PHONE_RE). */
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateEmail(email: unknown): string[] {
  if (typeof email !== 'string' || !EMAIL_RE.test(email.trim())) {
    return ['EMAIL must look like an email address (e.g. name@example.com).'];
  }
  return [];
}

export function validateCatalogRecord(kind: string, rec: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const name = rec.name ?? rec.model ?? rec.label;
  if (!name || String(name).trim() === '') {
    errors.push(`${kind}: a name/label is required.`);
  }
  // Only four catalog kinds carry an email column (companies, customers,
  // requesters, carriers — the same four that carry phone), but this check
  // used to run for EVERY kind: a stray email field on an address, project,
  // item or material was rejected even though the Store only binds the
  // columns its kind actually has, so that email would never have been
  // stored at all. Every sister rule in this validator (customer_id,
  // weights, SKU, ZIP, state, phone) is scoped to the kinds that carry
  // the column; email now is too, through the named validateEmail rule.
  // Absent / null / '' / whitespace-only means no email recorded (valid;
  // the column defaults to '') — a whitespace-only value used to fail
  // while '' passed. Anything given must pass validateEmail.
  const EMAIL_KINDS = ['companies', 'customers', 'requesters', 'carriers'];
  if (EMAIL_KINDS.includes(kind) && rec.email !== undefined && rec.email !== null && String(rec.email).trim() !== '') {
    errors.push(...validateEmail(String(rec.email)).map((e) => `${kind}: ${e}`));
  }
  if (kind === 'projects' && 'customer_id' in rec) {
    // A project's customer_id is an optional FK to customers(id), but
    // validateCatalogRecord never checked it: the Catalogs form sends every
    // field as a string, so an unassigned customer arrives as '' — which is
    // not NULL, matches no customer and exploded as a raw "FOREIGN KEY
    // constraint failed" (a project with no customer could not be created
    // from the form at all); -3, 2.5 and 'abc' hit the same raw FK error,
    // and NaN was bound by SQLite as NULL so the link silently vanished.
    // '' / null / absent mean unassigned (valid); a number or a numeric
    // string must be a positive integer — the same rule
    // validateOptionalPositiveId applies to the BOL and pallet/box ids.
    const v = rec.customer_id;
    if (v !== undefined && v !== null && v !== '') {
      if (typeof v === 'string') {
        if (!/^\d+$/.test(v.trim()) || Number(v) <= 0) {
          errors.push(`${kind}: customer_id must be a positive integer when given.`);
        }
      } else {
        errors.push(...validateOptionalPositiveId('customer_id', v).map((e) => `${kind}: ${e}`));
      }
    }
  }
  // The two catalog kinds that carry a weight — items (default_weight)
  // and materials (weight) — never had it checked: 'heavy!!', 'abc' and
  // '-5 lb' were stored verbatim as a catalog weight, while the same
  // strings are rejected on a BOL line and on an inventory item. Empty /
  // absent means no weight recorded (valid; the columns default to '');
  // anything given must pass isValidWeight, the same rule validateBol
  // and validateInvItem already apply.
  const weightField = kind === 'items' ? 'default_weight' : kind === 'materials' ? 'weight' : null;
  if (weightField && rec[weightField] && !isValidWeight(rec[weightField])) {
    errors.push(`${kind}: ${weightField} must be a number, optionally followed by lb/lbs/kg.`);
  }
  // Materials carry the catalog's only SKU column, and it never had a
  // rule either: 'bad sku!', 'SKU/1', a 33-char string and '-ABC' were
  // stored verbatim, while an inventory item's SKU must pass SKU_RE
  // (validateSku / validateInvItem). Absent / '' means no SKU recorded
  // (valid; the column defaults to ''); anything given must pass
  // validateSku, the same rule the inventory items already follow.
  if (kind === 'materials' && rec.sku !== undefined && rec.sku !== null && String(rec.sku).trim() !== '') {
    errors.push(...validateSku(rec.sku).map((e) => `${kind}: ${e}`));
  }
  // Addresses carry the catalog's only ZIP column, and it never had a
  // rule either: 'ABCDE', '2120', '212011', '21201-' and '21 201' were
  // stored verbatim, while every other formatted catalog field (email,
  // weight, SKU, customer_id) is checked before it is stored. Absent /
  // '' means no ZIP recorded (valid; the column defaults to '');
  // anything given must be a US ZIP: 5 digits, optionally - plus 4.
  if (kind === 'addresses' && rec.zip !== undefined && rec.zip !== null && String(rec.zip).trim() !== '') {
    errors.push(...validateZip(String(rec.zip)).map((e) => `${kind}: ${e}`));
  }
  // Addresses also carry the catalog's only state column, and it never
  // had a rule either: 'Marylandd', 'M', '123', 'M D' and 'MD1' were
  // stored verbatim, while its paired formatted column (zip, above) is
  // checked before it is stored and every address the house itself
  // writes uses the 2-letter code ('MD' in the seed address and the
  // parsed delivery addresses). Absent / '' means no state recorded
  // (valid; the column defaults to ''); anything given must be exactly
  // 2 letters. The rule checks the code's shape only, not membership
  // in the USPS list, so it cannot drift from that list.
  if (kind === 'addresses' && rec.state !== undefined && rec.state !== null && String(rec.state).trim() !== '') {
    errors.push(...validateState(String(rec.state)).map((e) => `${kind}: ${e}`));
  }
  // Four catalog kinds carry a phone column (companies, customers,
  // requesters, carriers) and it never had a rule either: 'abc!!',
  // 'call me', '123' and '555-1234' were stored verbatim, while its
  // paired formatted column (email, same tables) is checked before it
  // is stored and the only phone the house itself writes uses the
  // full 10-digit form ('(202) 529-6100', the default company phone).
  // Absent / '' means no phone recorded (valid; the column defaults
  // to ''); anything given must be a 10-digit US number, with an
  // optional +1/1 country code and an optional extension.
  const PHONE_KINDS = ['companies', 'customers', 'requesters', 'carriers'];
  if (PHONE_KINDS.includes(kind) && rec.phone !== undefined && rec.phone !== null && String(rec.phone).trim() !== '') {
    errors.push(...validatePhone(String(rec.phone)).map((e) => `${kind}: ${e}`));
  }
  return errors;
}

/** Settings gate for the company block (name / address / phone / email /
 *  website) — the data printed in the header and SHIP FROM block of every
 *  BOL PDF. The settings:set IPC handler used to check only brandName
 *  and the numbering / print blocks, so a corrupt company block was
 *  stored verbatim and only surfaced in its consumers (measured against
 *  the real Store): a numeric name or phone makes getSettings itself
 *  THROW "merged.company[k]?.trim is not a function", so every later
 *  settings read fails; a non-object block (a raw string) is spread by
 *  getSettings into character-index keys that pollute the company data;
 *  and garbage phone / email strings are stored verbatim and printed on
 *  every BOL. Unlike the print block, an ABSENT or PARTIAL company block
 *  is safe — getSettings merges company deeply over the defaults and
 *  backfills blank fields from them — so only the fields actually given
 *  are checked: each must be text, and a non-blank phone / email must
 *  pass the same validatePhone / validateEmail rules the catalog
 *  records already follow. Blank means "fall back to the default"
 *  (valid), exactly as getSettings treats it. */
export function validateCompanySettings(company: unknown): string[] {
  if (company === undefined || company === null) return [];
  if (typeof company !== 'object' || Array.isArray(company)) {
    return ['Company settings must be an object.'];
  }
  const c = company as {
    name?: unknown; address?: unknown; phone?: unknown;
    email?: unknown; website?: unknown;
  };
  const errors: string[] = [];
  for (const field of ['name', 'address', 'website'] as const) {
    if (c[field] !== undefined && typeof c[field] !== 'string') {
      errors.push(`Company ${field} must be text.`);
    }
  }
  if (c.phone !== undefined && typeof c.phone !== 'string') {
    errors.push('Company phone must be text.');
  } else if (typeof c.phone === 'string' && c.phone.trim() !== '') {
    errors.push(...validatePhone(c.phone).map((e) => `Company: ${e}`));
  }
  if (c.email !== undefined && typeof c.email !== 'string') {
    errors.push('Company email must be text.');
  } else if (typeof c.email === 'string' && c.email.trim() !== '') {
    errors.push(...validateEmail(c.email).map((e) => `Company: ${e}`));
  }
  return errors;
}

/** Settings gate for the backups block (autoBackup / intervalDays /
 *  lastBackupAt) — the backup-reminder settings. The settings:set IPC
 *  handler used to check only brandName and the numbering / print /
 *  company blocks, so a corrupt backups block was stored verbatim and
 *  only surfaced in its consumers (measured against the real Store):
 *  a NULL block makes the Settings and SetupWizard reads THROW
 *  "Cannot read properties of null (reading 'autoBackup')", a raw
 *  string block leaves both fields undefined, a non-boolean autoBackup
 *  and a non-number intervalDays are stored verbatim, and intervalDays
 *  -500, 99999 and 2.5 are stored verbatim although the renderer
 *  constrains the interval to whole days 1..90 (SetupWizard). Like
 *  print — and unlike company — a PARTIAL block is NOT safe:
 *  getSettings merges settings only at the top level, so a stored
 *  { autoBackup: false } replaces the whole block and intervalDays is
 *  undefined for the wizard (measured); a present block must therefore
 *  be complete. An ABSENT block is valid: getSettings falls back to
 *  the default backups block. A null block is NOT valid here (unlike
 *  company, whose deep merge rescues null): nothing rescues a stored
 *  null backups block, it is exactly the case that throws. */
export function validateBackupsSettings(backups: unknown): string[] {
  if (backups === undefined) return [];
  if (typeof backups !== 'object' || backups === null || Array.isArray(backups)) {
    return ['Backups settings must be an object.'];
  }
  const b = backups as {
    autoBackup?: unknown; intervalDays?: unknown; lastBackupAt?: unknown;
  };
  const errors: string[] = [];
  if (typeof b.autoBackup !== 'boolean') {
    errors.push('Backup reminder must be on or off.');
  }
  if (!Number.isInteger(b.intervalDays) || (b.intervalDays as number) < 1 || (b.intervalDays as number) > 90) {
    errors.push('Backup reminder interval must be a whole number of days between 1 and 90.');
  }
  if (b.lastBackupAt !== undefined && typeof b.lastBackupAt !== 'string') {
    errors.push('Last backup time must be text.');
  }
  return errors;
}

/** The three display scalars of AppSettings — units, dateFormat, theme —
 *  are the last settings fields settings:set stored verbatim. Each one
 *  is a closed choice in the renderer (Settings / SetupWizard selects
 *  offer exactly imperial|metric, YYYY-MM-DD|MM/DD/YYYY|DD/MM/YYYY and
 *  light|dark), and a stored value outside the set degrades every
 *  consumer silently (probe measured 8/8 against the real Store): the
 *  selects render BLANK so the user cannot see what is set, a garbage
 *  theme is written verbatim into the data-theme attribute App.tsx sets
 *  on the document element ('garbage', or '[object Object]' for an
 *  object value, matching no CSS rule), and the theme toggle's first
 *  click becomes a no-op that sets 'light' while offering 'Dark mode'.
 *  An ABSENT field is valid: getSettings falls back to the default. A
 *  present field must be exactly one of the renderer's own options. */
export function validateDisplaySettings(settings: unknown): string[] {
  if (settings === undefined) return [];
  if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) {
    return ['Display settings must be an object.'];
  }
  const s = settings as { units?: unknown; dateFormat?: unknown; theme?: unknown };
  const errors: string[] = [];
  if (s.units !== undefined && s.units !== 'imperial' && s.units !== 'metric') {
    errors.push('Units must be imperial or metric.');
  }
  if (
    s.dateFormat !== undefined &&
    s.dateFormat !== 'YYYY-MM-DD' &&
    s.dateFormat !== 'MM/DD/YYYY' &&
    s.dateFormat !== 'DD/MM/YYYY'
  ) {
    errors.push('Date format must be one of: YYYY-MM-DD, MM/DD/YYYY, DD/MM/YYYY.');
  }
  if (s.theme !== undefined && s.theme !== 'light' && s.theme !== 'dark') {
    errors.push('Theme must be light or dark.');
  }
  return errors;
}

/** The whole AppSettings object under EVERY gate settings:set applies —
 *  the brandName text check plus numbering, print, company, backups and
 *  display — as one pure function. settings:set runs the gates one by one
 *  in its handler; the backup restore path (Store.restoreAll) inserted
 *  the settings rows verbatim, bypassing all of them, so a crafted or
 *  corrupt backup could restore settings that settings:set itself would
 *  never accept (probe measured 6/6 against the real Store): a non-JSON
 *  'app' value makes every later getSettings THROW in JSON.parse, a
 *  numeric company name makes getSettings throw on .trim, a null backups
 *  block and garbage units / dateFormat / theme / numbering values are
 *  stored verbatim and degrade their consumers exactly as the sister
 *  pieces measured. restoreAll runs this gate on the parsed 'app' row
 *  BEFORE its transaction opens, so a rejected backup leaves the
 *  destination untouched. No new rules live here: the messages are the
 *  sister gates' own, in the handler's order. */
/** Settings gate for the setupComplete flag — the last AppSettings
 *  field with a declared type (boolean in types.ts) and a truthiness
 *  consumer but no gate. App.tsx renders the first-run SetupWizard
 *  only `if (!settings.setupComplete)`, and settings:set stored any
 *  value verbatim (probe measured 5/5 against the real Store): the
 *  STRING 'false' is truthy in JS, so it was stored, read back
 *  verbatim by getSettings, and the wizard was SKIPPED although
 *  setup was never completed — the same silent skip for 1, {} and
 *  []. An ABSENT flag is valid: getSettings merges settings over
 *  the defaults at the top level, so an absent flag falls back to
 *  the default false and the wizard runs. A present flag must be
 *  a real boolean. */
export function validateSetupComplete(setupComplete: unknown): string[] {
  if (setupComplete === undefined) return [];
  if (typeof setupComplete !== 'boolean') {
    return ['Setup complete must be true or false.'];
  }
  return [];
}

export function validateAppSettings(settings: unknown): string[] {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    return ['Settings must be an object.'];
  }
  const s = settings as {
    brandName?: unknown; numbering?: unknown; print?: unknown;
    company?: unknown; backups?: unknown; setupComplete?: unknown;
  };
  if (typeof s.brandName !== 'string') {
    return ['Brand name must be text.'];
  }
  const errors: string[] = [];
  errors.push(...validateNumberingSettings(s.numbering));
  errors.push(...validatePrintSettings(s.print));
  errors.push(...validateCompanySettings(s.company));
  errors.push(...validateBackupsSettings(s.backups));
  errors.push(...validateDisplaySettings(settings));
  errors.push(...validateSetupComplete(s.setupComplete));
  return errors;
}

/** One row of the templates table (restore shape: snake_case columns).
 *  Templates had NO content validator at all: neither restoreAll nor
 *  Store.updateTemplate checked a template row beyond the column
 *  whitelist, so a crafted or corrupt backup — and a crafted
 *  templates:update patch — stored verbatim an unknown key, a blank
 *  name, a fields_json that is not JSON / not a list / an empty list /
 *  a list of half-shaped fields / duplicate field keys, and flag
 *  values like 2 or the TEXT 'false' (SQLite stores it as text in the
 *  INTEGER column, and Settings reads any truthy value as "Yes", so a
 *  template marked NO printed as YES). The rules below are the shape
 *  the house itself writes: the key is one of BASE_TEMPLATES (the same
 *  list validateBol checks a BOL's template against), the name is
 *  non-blank text, the description is text, fields_json parses to a
 *  non-empty list of {key, label, required} fields with unique keys
 *  (the TemplateField interface in shared/templates), and each of the
 *  three flags is exactly 0 or 1. */
/** One catalog row of a backup: its TEXT content columns,
 *  checked by the restore gate (bay-restore-catalog-text-fields).
 *  The restore loop maps each catalog row only into
 *  validateCatalogRecord, and that validator reads its fields
 *  through String(...) (the required name/label, email, phone,
 *  ZIP, state, the catalog weights and the materials SKU), so a
 *  NUMBER is converted to text BEFORE validation and passes (a
 *  name of 42 validates as '42'); the remaining text columns
 *  (contact / address / company / description / city / notes /
 *  unit / model) are mapped by NOBODY and were covered only by
 *  the column whitelist. The normal route only ever writes text
 *  here: createCatalog inserts the form values (text) as they
 *  are. Measured against the real Store: a real customer (name
 *  'Probe Customer', contact 'Jane', address '1 Main St') whose
 *  dump was mutated to name 42, contact 7.5, address 99 restored
 *  WITHOUT rejection and read back as name '42.0', contact '7.5',
 *  address '99.0' — SQLite TEXT affinity converts a number bound
 *  as REAL to its decimal form, so a crafted or corrupt backup
 *  silently degrades every catalog text field. Absent / null
 *  text fields stay valid for THIS gate: the restore insert
 *  binds only present columns, so they fall to the schema
 *  defaults (''), and a missing required name is already
 *  rejected by validateCatalogRecord in the same loop. A
 *  project's customer_id is NOT covered here — it is an integer
 *  foreign key already covered by validateCatalogRecord;
 *  created_at is a house timestamp and stays out, as in the
 *  sister gates. */
export function validateCatalogTextRecord(kind: string, rec: Record<string, unknown>): string[] {
  const TEXT_FIELDS: Record<string, string[]> = {
    companies: ['name', 'address', 'phone', 'email'],
    customers: ['name', 'contact', 'phone', 'email', 'address'],
    projects: ['name', 'description'],
    addresses: ['label', 'address', 'city', 'state', 'zip', 'notes'],
    requesters: ['name', 'company', 'phone', 'email'],
    carriers: ['name', 'contact', 'phone', 'email'],
    items: ['model', 'description', 'default_weight'],
    materials: ['name', 'sku', 'unit', 'weight'],
  };
  const errors: string[] = [];
  for (const field of TEXT_FIELDS[kind] ?? []) {
    if (rec[field] !== undefined && rec[field] !== null && typeof rec[field] !== 'string') {
      errors.push(`${kind}: ${field} must be text.`);
    }
  }
  return errors;
}

/** One templates row of a backup, checked by the restore gate
 *  (bay-restore-templates-validation) and by the template
 *  update route. Explicit null is NOT absent (pieza
 *  bay-restore-explicit-null-notnull): a present null flag
 *  (has_warehouse_checks / has_internal_signatures /
 *  has_delivery_receipt) is bound by the insert and fell only
 *  to the raw "NOT NULL constraint failed" error — measured
 *  against the real Store for all three flags. A null flag now
 *  fails the flag check below as a value other than 0 or 1;
 *  only a truly absent flag falls to the schema default (0). */
export function validateTemplateRecord(rec: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (typeof rec.key !== 'string' || !BASE_TEMPLATES.some((t) => t.key === rec.key)) {
    errors.push(`Template key must be one of: ${BASE_TEMPLATES.map((t) => t.key).join(', ')}.`);
  }
  if (typeof rec.name !== 'string' || !rec.name.trim()) {
    errors.push('Template name is required.');
  }
  if (rec.description !== undefined && rec.description !== null && typeof rec.description !== 'string') {
    errors.push('Template description must be text.');
  }
  if (typeof rec.fields_json !== 'string') {
    errors.push('Template fields must be JSON text.');
  } else {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rec.fields_json);
    } catch {
      errors.push('Template fields must be valid JSON.');
    }
    if (parsed !== undefined) {
      if (!Array.isArray(parsed) || parsed.length === 0) {
        errors.push('Template fields must be a non-empty list.');
      } else {
        const seen = new Set<string>();
        parsed.forEach((f, i) => {
          const n = i + 1;
          if (!f || typeof f !== 'object' || Array.isArray(f)) {
            errors.push(`Template field ${n} must be an object.`);
            return;
          }
          const field = f as Record<string, unknown>;
          if (typeof field.key !== 'string' || !field.key.trim()) {
            errors.push(`Template field ${n}: a key is required.`);
          } else if (seen.has(field.key)) {
            errors.push('Template field keys must be unique.');
          } else {
            seen.add(field.key);
          }
          if (typeof field.label !== 'string' || !field.label.trim()) {
            errors.push(`Template field ${n}: a label is required.`);
          }
          if (typeof field.required !== 'boolean') {
            errors.push(`Template field ${n}: required must be true or false.`);
          }
        });
      }
    }
  }
  const FLAGS: [string, string][] = [
    ['has_warehouse_checks', 'Warehouse checks'],
    ['has_internal_signatures', 'Internal signatures'],
    ['has_delivery_receipt', 'Delivery receipt'],
  ];
  for (const [col, label] of FLAGS) {
    const v = rec[col];
    if (v !== undefined && v !== 0 && v !== 1) {
      errors.push(`Template ${label} flag must be 0 or 1.`);
    }
  }
  return errors;
}

/** One inv_stock row of a backup, checked by the restore gate
 *  (bay-restore-stock-validation). Until now a stock row had NO
 *  validator anywhere: recordMovement builds stock only from a
 *  validated movement (whole quantity > 0 through applyStock, which
 *  refuses to take a row below 0), so the shape the house writes is
 *  positive-integer item/location ids, the 0 sentinel (or a positive
 *  integer) for pallet/box, and a whole quantity of 0 or more (a row
 *  emptied by an exit stays at 0). A crafted or corrupt backup broke
 *  every part of that shape — measured against the real Store: a
 *  quantity of 2.5 and the TEXT 'garbage' restored verbatim (the
 *  schema CHECK passes for text, which sorts above numbers in
 *  SQLite), a pallet_id of -1 and of 2.5 and a box_id of 'garbage'
 *  restored verbatim (those two columns have no foreign key at all),
 *  while a quantity of -5, an item_id of -3 or 2.5, a location_id of
 *  'garbage' and a duplicated (item, location, pallet, box) tuple
 *  were stopped only by raw CHECK / FOREIGN KEY / UNIQUE errors
 *  inside the transaction. Absent quantity/pallet/box stay valid:
 *  the restore insert binds only present columns, so they fall to
 *  the schema defaults (0). Existence of a positive pallet/box id is
 *  NOT checked — no house route checks it either (applyStock stores
 *  the ids a movement carries); this gate fixes the SHAPE only.
 *  Explicit null is NOT absent (pieza
 *  bay-restore-explicit-null-notnull): the restore insert binds
 *  a present null, so a null quantity / pallet_id / box_id fell
 *  only to the raw "NOT NULL constraint failed" error inside
 *  the transaction — measured against the real Store for all
 *  three columns. This gate now rejects an explicit null with
 *  the same message as any other invalid value for the field;
 *  only a truly absent column falls to the schema default. */
export function validateStockRecord(rec: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (!Number.isInteger(rec.item_id) || (rec.item_id as number) <= 0) {
    errors.push('Stock item id must be a positive integer.');
  }
  if (!Number.isInteger(rec.location_id) || (rec.location_id as number) <= 0) {
    errors.push('Stock location id must be a positive integer.');
  }
  if (rec.quantity === null
    || (rec.quantity !== undefined && (!Number.isInteger(rec.quantity) || (rec.quantity as number) < 0))) {
    errors.push('Stock quantity must be a whole number of 0 or more.');
  }
  if (rec.pallet_id === null
    || (rec.pallet_id !== undefined && (!Number.isInteger(rec.pallet_id) || (rec.pallet_id as number) < 0))) {
    errors.push('Stock pallet id must be a whole number of 0 or more when given.');
  }
  if (rec.box_id === null
    || (rec.box_id !== undefined && (!Number.isInteger(rec.box_id) || (rec.box_id as number) < 0))) {
    errors.push('Stock box id must be a whole number of 0 or more when given.');
  }
  return errors;
}

/** One bol_history row of a backup, checked by the restore gate
 *  (bay-restore-history-validation). History rows had NO content
 *  validator: restoreAll left both history tables with only the
 *  column whitelist, so a crafted or corrupt backup restored audit
 *  rows the house itself never writes — measured against the real
 *  Store: a bol_id of 2.5, of -3 and of the TEXT 'garbage', a blank
 *  or whitespace bol_number, a blank action, and numeric
 *  bol_number / action / detail / username (which SQLite TEXT
 *  affinity stored as the text '123.0') all restored verbatim and
 *  read back verbatim through listHistory and the dashboard's
 *  recent-activity feed, while a null bol_number or action fell
 *  only to the raw NOT NULL error inside the transaction. The
 *  shape the house writes (logHistory, called only from the BOL
 *  create / update / delete / duplicate routes) is: a positive
 *  integer BOL id, a non-blank BOL number, a non-blank action and
 *  text detail / username. Absent detail / username stay valid:
 *  the restore insert binds only present columns, so they fall to
 *  the schema defaults (''). Existence of the BOL id is NOT
 *  checked — a deleted BOL's history rows legitimately outlive
 *  the BOL itself (the 'deleted' action), so this gate fixes the
 *  SHAPE only, exactly as the stock gate does. Explicit null
 *  is NOT absent (pieza bay-restore-explicit-null-notnull): a
 *  present null username is bound by the restore insert and
 *  fell only to the raw "NOT NULL constraint failed:
 *  bol_history.username" error — measured against the real
 *  Store. A null username now fails this gate as non-text;
 *  only a truly absent username falls to the schema
 *  default (''). */
export function validateBolHistoryRecord(rec: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (!Number.isInteger(rec.bol_id) || (rec.bol_id as number) <= 0) {
    errors.push('BOL history bol id must be a positive integer.');
  }
  if (typeof rec.bol_number !== 'string' || !rec.bol_number.trim()) {
    errors.push('BOL history BOL number is required.');
  }
  if (typeof rec.action !== 'string' || !rec.action.trim()) {
    errors.push('BOL history action is required.');
  }
  if (rec.detail !== undefined && rec.detail !== null && typeof rec.detail !== 'string') {
    errors.push('BOL history detail must be text.');
  }
  if (rec.username === null || (rec.username !== undefined && typeof rec.username !== 'string')) {
    errors.push('BOL history username must be text.');
  }
  return errors;
}

/** One bol_history row of a backup: the exact SET of its
 *  action, checked by the restore gate
 *  (bay-restore-bol-history-action-set). The restore loop
 *  checks the action with validateBolHistoryRecord, which
 *  only requires non-blank text, so an action the house
 *  never writes was never checked: measured against the
 *  real Store, an action of 'teleported', a case variant
 *  'Created' and a padded 'created ' all restored with NO
 *  rejection and read back verbatim through listHistory
 *  and the dashboard's recent-activity feed. The house
 *  writes exactly four actions: logHistory is called only
 *  from the BOL create / update / delete / duplicate
 *  routes, with 'created', 'updated', 'deleted' and
 *  'duplicated', so no backup the house produces can
 *  carry another action — and the action is what the
 *  history views and the recent-activity feed show, so a
 *  foreign action reads as an event the house never
 *  recorded. A non-text / absent / null / blank action
 *  stays valid for THIS gate: validateBolHistoryRecord
 *  in the same loop already rejects those with its own
 *  message. created_at is a house timestamp and stays
 *  out, as in the sister gates. */
export function validateBolHistoryActionRecord(rec: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const ACTIONS = ['created', 'updated', 'deleted', 'duplicated'];
  if (typeof rec.action === 'string' && rec.action.trim() !== ''
    && !ACTIONS.includes(rec.action)) {
    errors.push(`BOL history action must be one of: ${ACTIONS.join(', ')}.`);
  }
  return errors;
}

/** One inv_history row of a backup, checked by the restore gate
 *  (bay-restore-history-validation). The inventory twin of the BOL
 *  history gate above: measured against the real Store, a blank
 *  entity_type, an entity_id of 2.5, of -3 and of the TEXT
 *  'garbage', a blank action and numeric entity_type / action /
 *  detail / username (stored as the text '123.0') all restored
 *  verbatim and read back verbatim through listInvHistory and the
 *  dashboard's recent-activity feed, while a null entity_id fell
 *  only to the raw NOT NULL error inside the transaction. The
 *  shape the house writes (logInvHistory, called only from the
 *  location-create and recordMovement routes) is: a non-blank
 *  entity type, a positive integer entity id, a non-blank action
 *  and text detail / username. Absent detail / username stay
 *  valid (schema defaults ''), and existence of the entity id is
 *  NOT checked — history rows outlive the entities they describe;
 *  this gate fixes the SHAPE only. Explicit null is NOT
 *  absent (pieza bay-restore-explicit-null-notnull): a present
 *  null username is bound by the restore insert and fell only
 *  to the raw "NOT NULL constraint failed: inv_history.username"
 *  error — measured against the real Store. A null username
 *  now fails this gate as non-text; only a truly absent
 *  username falls to the schema default (''). */
export function validateInvHistoryRecord(rec: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (typeof rec.entity_type !== 'string' || !rec.entity_type.trim()) {
    errors.push('Inventory history entity type is required.');
  }
  if (!Number.isInteger(rec.entity_id) || (rec.entity_id as number) <= 0) {
    errors.push('Inventory history entity id must be a positive integer.');
  }
  if (typeof rec.action !== 'string' || !rec.action.trim()) {
    errors.push('Inventory history action is required.');
  }
  if (rec.detail !== undefined && rec.detail !== null && typeof rec.detail !== 'string') {
    errors.push('Inventory history detail must be text.');
  }
  if (rec.username === null || (rec.username !== undefined && typeof rec.username !== 'string')) {
    errors.push('Inventory history username must be text.');
  }
  return errors;
}

/** One inv_history row of a backup: the exact PAIRS of its
 *  (entity_type, action), checked by the restore gate
 *  (bay-restore-inv-history-action-set). The restore loop
 *  checks the row with validateInvHistoryRecord, which only
 *  requires non-blank text for entity_type and action, so a
 *  pair the house never writes was never checked: measured
 *  against the real Store, an entity_type of 'warehouse'
 *  with action 'created', a 'movement' with action
 *  'created', a 'location' with action 'entry' and a
 *  'movement' with action 'teleported' all restored with
 *  NO rejection and read back verbatim through
 *  listInvHistory. The house writes exactly two pairs:
 *  logInvHistory is called only from createLocation, with
 *  entity_type 'location' and action 'created', and from
 *  recordMovement, with entity_type 'movement' and action
 *  the movement type ('entry', 'exit' or 'move'), so no
 *  backup the house produces can carry another pair — and
 *  the pair is what the history views and the dashboard's
 *  recent-activity feed show, so a foreign pair reads as
 *  an event the house never recorded. A non-text / absent /
 *  null / blank entity_type or action stays valid for THIS
 *  gate: validateInvHistoryRecord in the same loop already
 *  rejects those with its own message. created_at is a
 *  house timestamp and stays out, as in the sister gates. */
export function validateInvHistoryActionRecord(rec: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const ENTITY_TYPES = ['location', 'movement'];
  const MOVEMENT_ACTIONS = ['entry', 'exit', 'move'];
  if (typeof rec.entity_type === 'string' && rec.entity_type.trim() !== ''
    && !ENTITY_TYPES.includes(rec.entity_type)) {
    errors.push(`Inventory history entity type must be one of: ${ENTITY_TYPES.join(', ')}.`);
  }
  if (rec.entity_type === 'location'
    && typeof rec.action === 'string' && rec.action.trim() !== ''
    && rec.action !== 'created') {
    errors.push('Inventory history action for a location must be: created.');
  }
  if (rec.entity_type === 'movement'
    && typeof rec.action === 'string' && rec.action.trim() !== ''
    && !MOVEMENT_ACTIONS.includes(rec.action)) {
    errors.push(`Inventory history action for a movement must be one of: ${MOVEMENT_ACTIONS.join(', ')}.`);
  }
  return errors;
}

/** One inv_movements row of a backup: its three TEXT columns
 *  (rr_number / user / note), checked by the restore gate
 *  (bay-restore-movement-text-fields). The restore loop maps
 *  each movement row only into validateMovementInput (type /
 *  item_id / quantity / from / to / bol) and its reference
 *  checks — these three text columns were covered by NOTHING
 *  but the column whitelist. The normal route only ever
 *  writes text here: the IPC coerces with String(m?.rrNumber
 *  ?? '') / String(m?.note ?? '') and the user comes from the
 *  session user, and recordMovement inserts those values as
 *  they are. Measured against the real Store: a real entry
 *  movement (rr '9912', user 'jane', note 'dock 3') whose dump
 *  was mutated to rr_number 9912, user 42, note 7.5 restored
 *  WITHOUT rejection and read back as rr '9912.0', user
 *  '42.0', note '7.5' — SQLite TEXT affinity converts a
 *  number bound as REAL to its decimal form, so the restored
 *  RR is no longer the searchable RR (searchInventory looks
 *  up rr_number, as does idx_inv_movements_rr): a crafted or
 *  corrupt backup silently degrades the data. Absent / null
 *  text fields stay valid: the restore insert binds only
 *  present columns, so they fall to the schema default ('').
 *  The SHAPE of the other fields is already covered by
 *  validateMovementInput in the same loop — this gate covers
 *  only the three text fields. */
export function validateMovementRecord(rec: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (rec.rr_number !== undefined && rec.rr_number !== null && typeof rec.rr_number !== 'string') {
    errors.push('Movement RR number must be text.');
  }
  if (rec.user !== undefined && rec.user !== null && typeof rec.user !== 'string') {
    errors.push('Movement user must be text.');
  }
  if (rec.note !== undefined && rec.note !== null && typeof rec.note !== 'string') {
    errors.push('Movement note must be text.');
  }
  return errors;
}

/** One inv_items row of a backup: its six TEXT columns
 *  (name / description / unit / weight / customer / project),
 *  checked by the restore gate (bay-restore-item-text-fields).
 *  The restore loop maps each item row only into
 *  validateInvItem ({sku, name, weight}), and that validator
 *  checks the name only as non-empty via String(it.name).trim()
 *  and the weight only as shape via isValidWeight(String(
 *  it.weight)), so a NUMBER passes both; description / unit /
 *  customer / project are mapped by NOBODY and were covered
 *  only by the column whitelist. The normal route only ever
 *  writes text here: createInvItem inserts the form values
 *  (text) as they are. Measured against the real Store: a
 *  real item (name 'Probe Item', description 'fragile', unit
 *  'box', weight '10 lb', customer 'Acme', project 'Alpha')
 *  whose dump was mutated to name 42, description 7.5, unit
 *  3, weight 9912, customer 55, project 9 restored WITHOUT
 *  rejection and read back as name '42.0', description
 *  '7.5', unit '3.0', weight '9912.0', customer '55.0',
 *  project '9.0' — SQLite TEXT affinity converts a number
 *  bound as REAL to its decimal form, so a crafted or corrupt
 *  backup silently degrades all six fields (the restored
 *  weight '9912.0' is not even the recorded weight). Absent /
 *  null text fields stay valid: the restore insert binds
 *  only present columns, so they fall to the schema default
 *  (''). The SKU is already covered by validateSku via
 *  validateInvItem in the same loop — this gate covers only
 *  the six text fields. */
export function validateInvItemRecord(rec: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (rec.name !== undefined && rec.name !== null && typeof rec.name !== 'string') {
    errors.push('Item name must be text.');
  }
  if (rec.description !== undefined && rec.description !== null && typeof rec.description !== 'string') {
    errors.push('Item description must be text.');
  }
  if (rec.unit !== undefined && rec.unit !== null && typeof rec.unit !== 'string') {
    errors.push('Item unit must be text.');
  }
  if (rec.weight !== undefined && rec.weight !== null && typeof rec.weight !== 'string') {
    errors.push('Item weight must be text.');
  }
  if (rec.customer !== undefined && rec.customer !== null && typeof rec.customer !== 'string') {
    errors.push('Item customer must be text.');
  }
  if (rec.project !== undefined && rec.project !== null && typeof rec.project !== 'string') {
    errors.push('Item project must be text.');
  }
  return errors;
}

/** One inv_items row of a backup: the exact FORM of its
 *  SKU, checked by the restore gate
 *  (bay-restore-item-sku-form). The restore loop checks
 *  the SKU with validateInvItem / validateSku, but that
 *  validator trims BEFORE testing the format
 *  (SKU_RE.test(sku.trim())), so the SKU's own exact
 *  shape was never checked: measured against the real
 *  Store, a PADDED SKU ' IT-1 ', a leading-space SKU
 *  ' IT-1' and a trailing-tab SKU restored with NO
 *  rejection and read back verbatim with their padding.
 *  The house writes exactly one SKU shape: the IPC
 *  route trims it (String(it.sku).trim()) before
 *  createInvItem stores it, so no backup the house
 *  produces can carry a padded SKU — and the SKU is
 *  the table's UNIQUE key and the item's search key,
 *  so a padded copy is a different key that the
 *  house's own lookups never find. A non-text / absent
 *  / null / blank SKU stays valid for THIS gate:
 *  validateSku in the same loop already rejects those
 *  with its own message. created_at is a house
 *  timestamp and stays out, as in the sister gates. */
export function validateInvItemSkuRecord(rec: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (typeof rec.sku === 'string' && rec.sku.trim() !== ''
    && rec.sku !== rec.sku.trim()) {
    errors.push('Item SKU must be trimmed text.');
  }
  return errors;
}

/** One inv_items row of a backup: the exact FORM of its
 *  name, checked by the restore gate
 *  (bay-restore-item-name-form). The restore loop
 *  checks the name with validateInvItem, which only
 *  requires non-blank text after trimming
 *  (!String(name).trim()), and with
 *  validateInvItemRecord, which checks only the TYPE,
 *  so the name's own exact shape was never checked:
 *  measured against the real Store, a PADDED name
 *  ' Probe Item ', a leading-space name and a
 *  trailing-tab name all restored with NO rejection
 *  and read back verbatim with their padding. The house
 *  writes exactly one name shape: the IPC route trims
 *  the name (String(it.name).trim() in
 *  inventory:item-create) before createInvItem stores
 *  it, so no backup the house produces can carry a
 *  padded name — and the name is what the item lists
 *  and searches show, so a padded copy reads as a
 *  different item from the one the house wrote. A
 *  non-text / absent / null / blank name stays valid
 *  for THIS gate: validateInvItemRecord and
 *  validateInvItem in the same loop already reject
 *  those with their own messages. created_at is a
 *  house timestamp and stays out, as in the sister
 *  gates. */
export function validateInvItemNameRecord(rec: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (typeof rec.name === 'string' && rec.name.trim() !== ''
    && rec.name !== rec.name.trim()) {
    errors.push('Item name must be trimmed text.');
  }
  return errors;
}

/** One inv_pallets / inv_boxes row of a backup: the exact
 *  FORM of its code, checked by the restore gate
 *  (bay-restore-pallet-box-code-form). The restore loops
 *  check the code only as required text (typeof string and
 *  non-blank after trim), so the code's own exact shape was
 *  never checked: measured against the real Store, a PADDED
 *  pallet code ' PLT-1 ', a leading-space code and a
 *  trailing-tab code, and a PADDED box code ' BOX-1 ' and a
 *  trailing-tab box code, all restored with NO rejection
 *  and read back verbatim with their padding. The house
 *  writes exactly one code shape: the IPC routes trim the
 *  code (code.trim() in pallet:create / box:create) before
 *  createPallet / createBox store it, so no backup the house
 *  produces can carry a padded code — and the code is each
 *  table's UNIQUE key and its lookup key, so a padded copy
 *  is a different key that the house's own lookups never
 *  find. A non-text / absent / null / blank code stays
 *  valid for THIS gate: the required check in the same loop
 *  already rejects those with its own message. created_at
 *  is a house timestamp and stays out, as in the sister
 *  gates. */
export function validatePalletBoxCodeRecord(rec: Record<string, unknown>, label: 'Pallet' | 'Box'): string[] {
  const errors: string[] = [];
  if (typeof rec.code === 'string' && rec.code.trim() !== ''
    && rec.code !== rec.code.trim()) {
    errors.push(`${label} code must be trimmed text.`);
  }
  return errors;
}

/** One warehouses row of a backup: the exact FORM of its
 *  name, checked by the restore gate
 *  (bay-restore-warehouse-name-form). The restore loop
 *  checks the name with validateWarehouseDims, which only
 *  requires non-blank text after trimming
 *  (!String(name).trim()), and with
 *  validateWarehouseTextRecord, which checks only the
 *  TYPE, so the name's own exact shape was never checked:
 *  measured against the real Store, a PADDED name
 *  ' Main Warehouse ', a leading-space name and a
 *  trailing-tab name all restored with NO rejection and
 *  read back verbatim with their padding. The house
 *  writes exactly one name shape: the IPC route trims
 *  the name (String(w.name).trim() in warehouse:create)
 *  before createWarehouse stores it and the seed writes
 *  'Main Warehouse', so no backup the house produces can
 *  carry a padded name — and the name is the table's
 *  UNIQUE key, so a padded copy is a different key that
 *  the house's own duplicate check never matches. A
 *  non-text / absent / null / blank name stays valid for
 *  THIS gate: validateWarehouseTextRecord and
 *  validateWarehouseDims in the same loop already reject
 *  those with their own messages. created_at is a house
 *  timestamp and stays out, as in the sister gates. */
export function validateWarehouseNameRecord(rec: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (typeof rec.name === 'string' && rec.name.trim() !== ''
    && rec.name !== rec.name.trim()) {
    errors.push('Warehouse name must be trimmed text.');
  }
  return errors;
}

/** One bol_documents row of a backup: its sixteen TEXT
 *  content columns (bol_number / date / job_number / ship_from /
 *  delivery_address / request_by / truck_trailer / bill_to /
 *  requested_delivery / delivery_notes / found_by / checked_by /
 *  loaded_by / receiver_name / receiver_date / driver_signature),
 *  checked by the restore gate (bay-restore-bol-text-fields).
 *  The restore loop maps each document row into validateBol
 *  with String(row.xxx ?? '') for the fields it maps, so a
 *  NUMBER is converted to text BEFORE validation and passes
 *  (a ship_from of 42 validates as '42'); job_number /
 *  truck_trailer / bill_to / requested_delivery /
 *  delivery_notes / found_by / checked_by / loaded_by /
 *  driver_signature are mapped by NOBODY and were covered
 *  only by the column whitelist, the restore insert binding
 *  their values verbatim. The normal route only ever writes
 *  text here: createBol inserts the document values (text)
 *  as they are. Measured against the real Store: a real BOL
 *  (bol_number 'BOL-00091', job_number 'JOB-77', ship_from
 *  'Warehouse A', truck_trailer 'TRK-9', bill_to 'Acme
 *  Billing', delivery_notes 'dock door 4', found_by 'fred',
 *  checked_by 'carol', loaded_by 'larry', receiver_name
 *  'Rita', driver_signature 'rita-sig') whose dump was
 *  mutated to bol_number 12345, ship_from 42, job_number 77,
 *  truck_trailer 9, bill_to 4242, delivery_notes 7.5,
 *  found_by 11, checked_by 12, loaded_by 13, receiver_name
 *  55, driver_signature 99 restored WITHOUT rejection and
 *  read back as bolNumber '12345.0', shipFrom '42.0',
 *  jobNumber '77.0', truckTrailer '9.0', billTo '4242.0',
 *  deliveryNotes '7.5', foundBy '11.0', checkedBy '12.0',
 *  loadedBy '13.0', receiverName '55.0', driverSignature
 *  '99.0' — SQLite TEXT affinity converts a number bound as
 *  REAL to its decimal form, so a crafted or corrupt backup
 *  silently degrades even the BOL number itself (no longer
 *  the searchable one: searchBols / getBolByNumber look up
 *  by bol_number). Absent / null text fields stay valid: the
 *  restore insert binds only present columns, so they fall
 *  to the schema default (''), and for the required fields a
 *  null is already rejected by validateBol via the String(??
 *  '') mapping in the same loop. The template is NOT covered
 *  here — validateBol already requires it to be one of the
 *  BASE_TEMPLATES keys, so a non-text template is already
 *  rejected — and customer_id / project_id are integers
 *  already covered by validateOptionalPositiveId via
 *  validateBol; created_at / updated_at are house timestamps
 *  and stay out, as in the history gates. */
export function validateBolDocumentRecord(rec: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (rec.bol_number !== undefined && rec.bol_number !== null && typeof rec.bol_number !== 'string') {
    errors.push('BOL number must be text.');
  }
  if (rec.date !== undefined && rec.date !== null && typeof rec.date !== 'string') {
    errors.push('BOL date must be text.');
  }
  if (rec.job_number !== undefined && rec.job_number !== null && typeof rec.job_number !== 'string') {
    errors.push('BOL job number must be text.');
  }
  if (rec.ship_from !== undefined && rec.ship_from !== null && typeof rec.ship_from !== 'string') {
    errors.push('BOL ship from must be text.');
  }
  if (rec.delivery_address !== undefined && rec.delivery_address !== null && typeof rec.delivery_address !== 'string') {
    errors.push('BOL delivery address must be text.');
  }
  if (rec.request_by !== undefined && rec.request_by !== null && typeof rec.request_by !== 'string') {
    errors.push('BOL request by must be text.');
  }
  if (rec.truck_trailer !== undefined && rec.truck_trailer !== null && typeof rec.truck_trailer !== 'string') {
    errors.push('BOL truck/trailer must be text.');
  }
  if (rec.bill_to !== undefined && rec.bill_to !== null && typeof rec.bill_to !== 'string') {
    errors.push('BOL bill to must be text.');
  }
  if (rec.requested_delivery !== undefined && rec.requested_delivery !== null && typeof rec.requested_delivery !== 'string') {
    errors.push('BOL requested delivery must be text.');
  }
  if (rec.delivery_notes !== undefined && rec.delivery_notes !== null && typeof rec.delivery_notes !== 'string') {
    errors.push('BOL delivery notes must be text.');
  }
  if (rec.found_by !== undefined && rec.found_by !== null && typeof rec.found_by !== 'string') {
    errors.push('BOL found by must be text.');
  }
  if (rec.checked_by !== undefined && rec.checked_by !== null && typeof rec.checked_by !== 'string') {
    errors.push('BOL checked by must be text.');
  }
  if (rec.loaded_by !== undefined && rec.loaded_by !== null && typeof rec.loaded_by !== 'string') {
    errors.push('BOL loaded by must be text.');
  }
  if (rec.receiver_name !== undefined && rec.receiver_name !== null && typeof rec.receiver_name !== 'string') {
    errors.push('BOL receiver name must be text.');
  }
  if (rec.receiver_date !== undefined && rec.receiver_date !== null && typeof rec.receiver_date !== 'string') {
    errors.push('BOL receiver date must be text.');
  }
  if (rec.driver_signature !== undefined && rec.driver_signature !== null && typeof rec.driver_signature !== 'string') {
    errors.push('BOL driver signature must be text.');
  }
  return errors;
}

/** One bol_items row of a backup: its three TEXT content
 *  columns (model_description / rr_number / weight), checked by
 *  the restore gate (bay-restore-bol-item-text-fields). The
 *  restore loop maps each item row into validateBol through its
 *  document, with String(it.model_description ?? '') /
 *  String(it.rr_number ?? '') / String(it.weight ?? '') for the
 *  fields it maps, so a NUMBER is converted to text BEFORE
 *  validation and passes (a model_description of 42 validates
 *  as '42'); validateBolItemRecord covers bol_id / flags /
 *  position and expressly does NOT recheck these three fields.
 *  The normal route only ever writes text here: createBol
 *  inserts the line values (text) as they are. Measured
 *  against the real Store: a real BOL line (model_description
 *  'Widget X', rr_number '9912', weight '10 lb') whose dump was
 *  mutated to model_description 42, rr_number 9912, weight 7.5
 *  restored WITHOUT rejection and read back as modelDescription
 *  '42.0', rrNumber '9912.0', weight '7.5' — SQLite TEXT
 *  affinity converts a number bound as REAL to its decimal
 *  form, so a crafted or corrupt backup silently degrades the
 *  line, and the restored RR is no longer the searchable RR
 *  (idx_bol_items_rr). Absent / null text fields stay valid:
 *  the restore insert binds only present columns, so they fall
 *  to the schema default (''). Quantity is already covered by
 *  validateBol as a whole number and bol_id / flags / position
 *  by validateBolItemRecord in the same loop — this gate
 *  covers only the three text fields. */
export function validateBolItemTextRecord(rec: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (rec.model_description !== undefined && rec.model_description !== null && typeof rec.model_description !== 'string') {
    errors.push('BOL item model/description must be text.');
  }
  if (rec.rr_number !== undefined && rec.rr_number !== null && typeof rec.rr_number !== 'string') {
    errors.push('BOL item RR number must be text.');
  }
  if (rec.weight !== undefined && rec.weight !== null && typeof rec.weight !== 'string') {
    errors.push('BOL item weight must be text.');
  }
  return errors;
}

/** One bol_items row of a backup, checked by the restore gate
 *  (bay-restore-bol-items-validation). The BOL content gate above
 *  maps each document's items into validateBol, but that mapping
 *  carries only quantity / modelDescription / rrNumber / weight —
 *  the row's checklist flags, its position and its bol_id itself
 *  were checked by NOTHING, so a crafted or corrupt backup
 *  restored them verbatim (probe measured 14 cases against the
 *  real Store): a found of 2, of -1 and of the TEXT 'false', a
 *  picked of 'garbage' and a loaded of 1.5 all restored verbatim
 *  and read back as CHECKED, because rowToBol maps each flag
 *  through Boolean(...) — a line nobody checked prints as
 *  checked; a position of -1 restored verbatim and moved its
 *  line BEFORE the first line (rowToBol orders by position),
 *  and positions of 2.5 and 'garbage' restored verbatim too;
 *  a null found or position and a bol_id of 9999 / 2.5 /
 *  'garbage' fell only to raw NOT NULL / FOREIGN KEY errors
 *  inside the transaction. The shape the house writes (the
 *  create / update / duplicate inserts in Store) is: a positive
 *  integer bol_id, each flag exactly 0 or 1 (written from a
 *  boolean as `? 1 : 0`) and a position that is the line's
 *  zero-based index. Absent flags / position stay valid: the
 *  restore insert binds only present columns, so they fall to
 *  the schema defaults (0). A present null is NOT valid — the
 *  columns are NOT NULL, so a null is exactly the raw-error
 *  case this gate replaces. Quantity / description / rrNumber /
 *  weight are NOT rechecked here: validateBol already gates
 *  them for every item attached to a document, and the restore
 *  loop below rejects an item whose bol_id matches no document
 *  in the backup, so no item escapes both gates. */
export function validateBolItemRecord(rec: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (!Number.isInteger(rec.bol_id) || (rec.bol_id as number) <= 0) {
    errors.push('BOL item bol id must be a positive integer.');
  }
  for (const flag of ['found', 'picked', 'loaded'] as const) {
    if (rec[flag] !== undefined && rec[flag] !== 0 && rec[flag] !== 1) {
      errors.push(`BOL item ${flag} flag must be 0 or 1.`);
    }
  }
  if (rec.position !== undefined && (!Number.isInteger(rec.position) || (rec.position as number) < 0)) {
    errors.push('BOL item position must be a whole number of 0 or more.');
  }
  return errors;
}

/** One warehouses row of a backup: its one TEXT content column
 *  (name), checked by the restore gate
 *  (bay-restore-warehouse-name-text). The restore loop maps each
 *  warehouse row only into validateWarehouseDims, and that
 *  validator checks the name only as non-empty via
 *  String(w.name).trim(), so a NUMBER passes (a name of 42
 *  validates as '42'); the dims themselves are checked as
 *  numbers there. The normal route only ever writes text here:
 *  createWarehouse inserts the name (text) as it is. Measured
 *  against the real Store: a real warehouse ('Probe Warehouse')
 *  whose dump was mutated to name 42 restored WITHOUT rejection
 *  and read back as '42.0' — SQLite TEXT affinity converts a
 *  number bound as REAL to its decimal form, so a crafted or
 *  corrupt backup silently degrades the warehouse name (the
 *  table's UNIQUE key and the name shown across the house).
 *  Absent / null name stays valid for THIS gate: the restore
 *  insert binds only present columns, and a missing or null
 *  name is already rejected by validateWarehouseDims as
 *  required in the same loop. created_at is a house timestamp
 *  and stays out, as in the sister gates. */
export function validateWarehouseTextRecord(rec: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (rec.name !== undefined && rec.name !== null && typeof rec.name !== 'string') {
    errors.push('Warehouse name must be text.');
  }
  return errors;
}

/** One inv_locations row of a backup: its one TEXT content column
 *  not already type-checked (zone), checked by the restore gate
 *  (bay-restore-location-zone-text). The restore loop checks the
 *  code with validateLocationCode (which type-checks the code
 *  itself) and then compares the parsed code against the row's
 *  zone only through String(row.zone ?? '').toUpperCase(), so the
 *  zone's own shape was never checked: measured against the real
 *  Store, a zone given as the ARRAY ['A'] restored with NO
 *  rejection (the String(...) coercion made it read back as 'A')
 *  and a LOWERCASE zone 'a' restored verbatim and read back as
 *  'a', while a numeric or boolean zone was rejected only by the
 *  code-mismatch message, which blames the code. The house writes
 *  exactly one zone shape: buildLocationCode trims and uppercases
 *  it and the seed writes 'A', so no backup the house produces can
 *  carry another shape. Absent / null zone stays valid for THIS
 *  gate: the restore insert binds only present columns, and a
 *  missing or null zone is already rejected by the code-mismatch
 *  check in the same loop. A blank zone likewise stays to that
 *  same check. created_at is a house timestamp and stays out, as
 *  in the sister gates. */
export function validateLocationTextRecord(rec: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (rec.zone !== undefined && rec.zone !== null) {
    if (typeof rec.zone !== 'string') {
      errors.push('Location zone must be text.');
    } else if (rec.zone.trim() !== '' && rec.zone !== rec.zone.trim().toUpperCase()) {
      errors.push('Location zone must be uppercase text.');
    }
  }
  return errors;
}

/** One inv_locations row of a backup: the exact FORM of its
 *  code, checked by the restore gate
 *  (bay-restore-location-code-case). The restore loop checks
 *  the code with validateLocationCode, but that validator
 *  trims and uppercases BEFORE testing the format
 *  (code.trim().toUpperCase()), and parseLocationCode does
 *  the same, so the code's own exact shape was never checked:
 *  measured against the real Store, a LOWERCASE code
 *  'a-01-01-01' restored with NO rejection and read back
 *  verbatim as 'a-01-01-01', and a code padded with spaces
 *  ' A-01-01-01 ' restored with NO rejection and read back
 *  verbatim with its spaces. The house writes exactly one
 *  code shape: buildLocationCode builds it trimmed and
 *  uppercased and the seed writes 'A-01-01-01', so no backup
 *  the house produces can carry another shape — and the code
 *  is the table's UNIQUE key and the lookup key of
 *  getLocationByCode, so a lowercase or padded copy is a
 *  different key that the house's own lookups never find.
 *  A non-text / absent / null / blank code stays valid for
 *  THIS gate: validateLocationCode in the same loop already
 *  rejects those with its own message. created_at is a
 *  house timestamp and stays out, as in the sister gates. */
export function validateLocationCodeRecord(rec: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (typeof rec.code === 'string' && rec.code.trim() !== ''
    && rec.code !== rec.code.trim().toUpperCase()) {
    errors.push('Location code must be uppercase text.');
  }
  return errors;
}
