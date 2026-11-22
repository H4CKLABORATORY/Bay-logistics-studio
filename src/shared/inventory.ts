import { isValidWeight } from './reports';

// Inventory — pure helpers shared by main, renderer and tests.
// No Electron/Node imports here. Location codes are ZONE-AISLE-SHELF-POSITION,
// e.g. "A-01-02-03": zone A, aisle 01, shelf 02, position 03.

export type MovementType = 'entry' | 'exit' | 'move';

/** Location code: 1-3 uppercase letters, then three 2-digit groups. */
export const LOCATION_CODE_RE = /^[A-Z]{1,3}-\d{2}-\d{2}-\d{2}$/;

/** SKU: 1-32 chars, letters/digits/dash/underscore/dot. */
export const SKU_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;

export interface ParsedLocationCode {
  zone: string;
  aisle: number;
  shelf: number;
  position: number;
}

export function validateLocationCode(code: unknown): string[] {
  if (typeof code !== 'string' || !code.trim()) return ['Location code is required (e.g. A-01-02-03).'];
  if (!LOCATION_CODE_RE.test(code.trim().toUpperCase())) {
    return ['Location code must look like A-01-02-03 (zone-aisle-shelf-position).'];
  }
  return [];
}

export function parseLocationCode(code: string): ParsedLocationCode | null {
  const m = LOCATION_CODE_RE.exec(code.trim().toUpperCase());
  if (!m) return null;
  const [zone, aisle, shelf, position] = code.trim().toUpperCase().split('-');
  return { zone, aisle: Number(aisle), shelf: Number(shelf), position: Number(position) };
}

export function buildLocationCode(zone: string, aisle: number, shelf: number, position: number): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${zone.trim().toUpperCase()}-${pad(aisle)}-${pad(shelf)}-${pad(position)}`;
}

export function validateSku(sku: unknown): string[] {
  if (typeof sku !== 'string' || !sku.trim()) return ['SKU is required.'];
  if (!SKU_RE.test(sku.trim())) return ['SKU may only contain letters, digits, dash, underscore and dot (max 32 chars).'];
  return [];
}

export interface InvItemInput {
  sku: string;
  name: string;
  description?: string;
  unit?: string;
  weight?: string;
  customer?: string;
  project?: string;
}

export function validateInvItem(it: Partial<InvItemInput>): string[] {
  const errors: string[] = [...validateSku(it.sku)];
  if (!it.name || !String(it.name).trim()) errors.push('Item name is required.');
  if (it.weight && !isValidWeight(String(it.weight))) {
    errors.push('Weight must be a number, optionally followed by lb/lbs/kg.');
  }
  return errors;
}

export interface MovementInput {
  type: MovementType;
  itemId: number;
  quantity: number;
  fromLocationId?: number | null;
  toLocationId?: number | null;
  bolId?: number | null;
  rrNumber?: string;
  user?: string;
  note?: string;
}

/** Pure input checks for a movement. Stock-availability is checked in the
 *  Store transaction (it needs live DB state) — see Store.recordMovement. */
export function validateMovementInput(m: Partial<MovementInput>): string[] {
  const errors: string[] = [];
  if (m.type !== 'entry' && m.type !== 'exit' && m.type !== 'move') {
    errors.push('Movement type must be entry, exit or move.');
  }
  if (!Number.isInteger(m.itemId) || (m.itemId as number) <= 0) errors.push('A valid item is required.');
  if (!Number.isInteger(m.quantity) || (m.quantity as number) <= 0) errors.push('Quantity must be a whole number greater than 0.');
  if (m.type === 'entry' && !m.toLocationId) errors.push('Entry needs a destination location.');
  if (m.type === 'exit' && !m.fromLocationId) errors.push('Exit needs a source location.');
  if (m.type === 'move' && (!m.fromLocationId || !m.toLocationId)) errors.push('Move needs both a source and a destination location.');
  if (m.type === 'move' && m.fromLocationId && m.fromLocationId === m.toLocationId) {
    errors.push('Move source and destination must be different locations.');
  }
  if (m.bolId !== undefined && m.bolId !== null && (!Number.isInteger(m.bolId) || m.bolId <= 0)) {
    errors.push('BOL id must be a positive integer when given.');
  }
  // Location ids get the same positive-integer rule as itemId and bolId
  // above: until now they were only checked for PRESENCE, so a negative
  // (-3) or fractional (2.5) id passed this gate and only failed later
  // inside the Store as a misleading "location id not found".
  if (m.fromLocationId !== undefined && m.fromLocationId !== null && (!Number.isInteger(m.fromLocationId) || m.fromLocationId <= 0)) {
    errors.push('Source location id must be a positive integer when given.');
  }
  if (m.toLocationId !== undefined && m.toLocationId !== null && (!Number.isInteger(m.toLocationId) || m.toLocationId <= 0)) {
    errors.push('Destination location id must be a positive integer when given.');
  }
  return errors;
}

/** Coordinates for a pallet/box in the 3D warehouse view. They must be
 *  FINITE numbers: the pallet/box IPC handlers used to check only
 *  `typeof x !== 'number'`, but NaN and Infinity are numbers by typeof, so
 *  they passed that gate — Infinity was stored and read back as a
 *  non-finite position, and NaN was bound by SQLite as NULL and exploded
 *  as a raw "NOT NULL constraint failed" error instead of a validation
 *  message. Location creation in the same IPC file already required
 *  Number.isFinite for its coordinates; pallets and boxes now share
 *  that rule through this pure validator. */
export function validateFiniteCoords(label: string, x: unknown, y: unknown, z: unknown): string[] {
  const errors: string[] = [];
  for (const [axis, v] of [['x', x], ['y', y], ['z', z]] as const) {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      errors.push(`${label} ${axis} coordinate must be a finite number.`);
    }
  }
  return errors;
}

/** Optional foreign-key ids on pallet/box creation (locationId, palletId).
 *  They may be null (unassigned), but when given they must be POSITIVE
 *  INTEGERS — the same rule validateMovementInput applies to its bolId and
 *  location ids. The IPC handlers used to pass them through Number(...)
 *  with no rule at all: a negative (-3) or fractional (2.5) id reached the
 *  Store and exploded as a raw "FOREIGN KEY constraint failed", and NaN
 *  (Number of a non-numeric IPC value) was bound by SQLite as NULL, so the
 *  caller's reference silently vanished. */
export function validateOptionalPositiveId(label: string, value: unknown): string[] {
  if (value === null || value === undefined) return [];
  if (!Number.isInteger(value) || (value as number) <= 0) {
    return [`${label} must be a positive integer when given.`];
  }
  return [];
}

/** Location capacity (units a location may hold; 0 = no limit, the
 *  dashboard only flags locations with capacity > 0). It is optional —
 *  the Store defaults a missing capacity to 0 — but when given it must be
 *  a WHOLE NUMBER of 0 or more. The location-create IPC handler used to
 *  pass it through with no rule at all: -5, 2.5 and Infinity were stored
 *  verbatim as the capacity of a real location (2.5 survives the INTEGER
 *  column because SQLite affinity only converts lossless values), and
 *  NaN was bound as NULL and exploded as a raw "NOT NULL constraint
 *  failed" instead of a validation message. */
export function validateLocationCapacity(value: unknown): string[] {
  if (value === null || value === undefined) return [];
  if (!Number.isInteger(value) || (value as number) < 0) {
    return ['Location capacity must be a whole number of 0 or more (0 means no limit).'];
  }
  return [];
}

export interface WarehouseDimsInput {
  name: string;
  widthM: number;
  depthM: number;
  heightM: number;
}

export function validateWarehouseDims(w: Partial<WarehouseDimsInput>): string[] {
  const errors: string[] = [];
  if (!w.name || !String(w.name).trim()) errors.push('Warehouse name is required.');
  for (const [k, v] of [['widthM', w.widthM], ['depthM', w.depthM], ['heightM', w.heightM]] as const) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > 1000) {
      errors.push(`${k} must be a number between 0 and 1000 metres.`);
    }
  }
  return errors;
}
