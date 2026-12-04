// SQLite layer (better-sqlite3, synchronous, parameterized queries only).
// Database lives in the OS user-data dir (app.getPath('userData')), never in
// the install folder. Choice note: better-sqlite3 was chosen over sql.js
// because it ships prebuilt native binaries for the target platforms and
// gives real file-backed persistence + UNIQUE constraints for BOL numbering.
// If a platform lacks a prebuild, `npm rebuild better-sqlite3` builds it.
import Database from 'better-sqlite3';
import path from 'node:path';
import fs from 'node:fs';
import type { AppSettings, BolDocument, BolHistoryEntry, CatalogKind, CatalogRecord, DashboardStats, InvBox, InvHistoryEntry, InvItem, InvLocation, InvMovement, InvMovementType, InvPallet, InvStockRow, InventorySearchResult, PublicUser, UserRole, Warehouse } from '../shared/types';
import { weekStart } from '../shared/reports';
import type { ReportBolRow, ReportInventoryResult, ReportMovementRow } from '../shared/reports';
import { DEFAULT_SETTINGS } from '../shared/types';
import { BASE_TEMPLATES } from '../shared/templates';
import { DEFAULT_WAREHOUSE_DIMS } from '../shared/warehouse3d';
import { validateAppSettings, validateBol, validateBolDocumentRecord, validateBolHistoryActionRecord, validateBolHistoryRecord, validateBolItemRecord, validateBolItemTextRecord, validateCatalogRecord, validateCatalogTextRecord, validateFiniteCoords, validateInvHistoryActionRecord, validateInvHistoryRecord, validateInvItem, validateInvItemNameRecord, validateInvItemRecord, validateInvItemSkuRecord, validateLocationCapacity, validateLocationCode, validateLocationCodeRecord, validateLocationTextRecord, validateMovementRecord, validateMovementInput, validateOptionalPositiveId, validatePalletBoxCodeRecord, validateStockRecord, validateTemplateRecord, validateWarehouseDims, validateWarehouseNameRecord, validateWarehouseTextRecord } from '../shared/validation';
import { parseLocationCode } from '../shared/inventory';

export const INVENTORY_TABLES = ['warehouses', 'inv_locations', 'inv_items', 'inv_pallets', 'inv_boxes', 'inv_stock', 'inv_movements', 'inv_history'];

export const CATALOG_TABLES: Record<CatalogKind, { columns: string[]; create: string }> = {
  companies: {
    columns: ['name', 'address', 'phone', 'email'],
    create: `CREATE TABLE IF NOT EXISTS companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, address TEXT DEFAULT '',
      phone TEXT DEFAULT '', email TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
  },
  customers: {
    columns: ['name', 'contact', 'phone', 'email', 'address'],
    create: `CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, contact TEXT DEFAULT '',
      phone TEXT DEFAULT '', email TEXT DEFAULT '', address TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')))`,
  },
  projects: {
    columns: ['name', 'customer_id', 'description'],
    create: `CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, customer_id INTEGER,
      description TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (customer_id) REFERENCES customers(id))`,
  },
  addresses: {
    columns: ['label', 'address', 'city', 'state', 'zip', 'notes'],
    create: `CREATE TABLE IF NOT EXISTS addresses (
      id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL, address TEXT DEFAULT '',
      city TEXT DEFAULT '', state TEXT DEFAULT '', zip TEXT DEFAULT '', notes TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')))`,
  },
  requesters: {
    columns: ['name', 'company', 'phone', 'email'],
    create: `CREATE TABLE IF NOT EXISTS requesters (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, company TEXT DEFAULT '',
      phone TEXT DEFAULT '', email TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
  },
  carriers: {
    columns: ['name', 'contact', 'phone', 'email'],
    create: `CREATE TABLE IF NOT EXISTS carriers (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, contact TEXT DEFAULT '',
      phone TEXT DEFAULT '', email TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
  },
  items: {
    columns: ['model', 'description', 'default_weight'],
    create: `CREATE TABLE IF NOT EXISTS items (
      id INTEGER PRIMARY KEY AUTOINCREMENT, model TEXT NOT NULL, description TEXT DEFAULT '',
      default_weight TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
  },
  materials: {
    columns: ['name', 'sku', 'unit', 'weight'],
    create: `CREATE TABLE IF NOT EXISTS materials (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, sku TEXT DEFAULT '',
      unit TEXT DEFAULT '', weight TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
  },
};

/** Value bound for a catalog column. Text columns default a missing value
 *  to '', as before — but customer_id (projects -> customers.id) is a
 *  nullable INTEGER foreign key: '' is not NULL, matches no customer and
 *  made the INSERT/UPDATE explode as a raw "FOREIGN KEY constraint
 *  failed", so an unassigned customer ('' / null / absent — the Catalogs
 *  form sends '') must bind a real NULL, and a numeric string from the
 *  form must bind as a number. */
function catalogColumnValue(column: string, value: unknown): string | number | null {
  if (column === 'customer_id') {
    if (value === '' || value === null || value === undefined) return null;
    return typeof value === 'string' ? Number(value) : (value as number);
  }
  return (value ?? '') as string | number;
}

const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  // ---- Accounts (Phase 9): local username + bcrypt password hash. No
  // plaintext password is ever stored. username is UNIQUE case-insensitively.
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
    created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS templates (
    key TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT DEFAULT '',
    fields_json TEXT NOT NULL, has_warehouse_checks INTEGER NOT NULL DEFAULT 0,
    has_internal_signatures INTEGER NOT NULL DEFAULT 0, has_delivery_receipt INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS bol_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bol_number TEXT NOT NULL UNIQUE, template TEXT NOT NULL DEFAULT 'warehouse',
    date TEXT NOT NULL, job_number TEXT DEFAULT '', ship_from TEXT NOT NULL,
    delivery_address TEXT NOT NULL, request_by TEXT NOT NULL, truck_trailer TEXT DEFAULT '',
    bill_to TEXT DEFAULT '', requested_delivery TEXT DEFAULT '', delivery_notes TEXT DEFAULT '',
    found_by TEXT DEFAULT '', checked_by TEXT DEFAULT '', loaded_by TEXT DEFAULT '',
    receiver_name TEXT DEFAULT '', receiver_date TEXT DEFAULT '', driver_signature TEXT DEFAULT '',
    customer_id INTEGER, project_id INTEGER,
    created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS bol_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT, bol_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL, model_description TEXT NOT NULL DEFAULT '',
    rr_number TEXT DEFAULT '', weight TEXT DEFAULT '',
    found INTEGER NOT NULL DEFAULT 0, picked INTEGER NOT NULL DEFAULT 0, loaded INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (bol_id) REFERENCES bol_documents(id) ON DELETE CASCADE)`,
  `CREATE TABLE IF NOT EXISTS bol_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT, bol_id INTEGER NOT NULL, bol_number TEXT NOT NULL,
    action TEXT NOT NULL, detail TEXT DEFAULT '', username TEXT NOT NULL DEFAULT '',
    created_at TEXT DEFAULT (datetime('now')))`,
  // ---- Inventory (Phase 4) ----
  `CREATE TABLE IF NOT EXISTS warehouses (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE,
    width_m REAL NOT NULL DEFAULT 30, depth_m REAL NOT NULL DEFAULT 20, height_m REAL NOT NULL DEFAULT 6,
    created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS inv_locations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, warehouse_id INTEGER NOT NULL,
    code TEXT NOT NULL UNIQUE, zone TEXT NOT NULL, aisle INTEGER NOT NULL, shelf INTEGER NOT NULL,
    position INTEGER NOT NULL, x REAL NOT NULL DEFAULT 0, y REAL NOT NULL DEFAULT 0, z REAL NOT NULL DEFAULT 0,
    capacity INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (warehouse_id) REFERENCES warehouses(id))`,
  `CREATE TABLE IF NOT EXISTS inv_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT, sku TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
    description TEXT DEFAULT '', unit TEXT DEFAULT '', weight TEXT DEFAULT '',
    customer TEXT DEFAULT '', project TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS inv_pallets (
    id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE,
    location_id INTEGER, x REAL NOT NULL DEFAULT 0, y REAL NOT NULL DEFAULT 0, z REAL NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')), FOREIGN KEY (location_id) REFERENCES inv_locations(id))`,
  `CREATE TABLE IF NOT EXISTS inv_boxes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE,
    pallet_id INTEGER, location_id INTEGER,
    x REAL NOT NULL DEFAULT 0, y REAL NOT NULL DEFAULT 0, z REAL NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (pallet_id) REFERENCES inv_pallets(id), FOREIGN KEY (location_id) REFERENCES inv_locations(id))`,
  `CREATE TABLE IF NOT EXISTS inv_stock (
    id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL, location_id INTEGER NOT NULL,
    pallet_id INTEGER NOT NULL DEFAULT 0, box_id INTEGER NOT NULL DEFAULT 0,
    quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
    created_at TEXT DEFAULT (datetime('now')),
    UNIQUE (item_id, location_id, pallet_id, box_id),
    FOREIGN KEY (item_id) REFERENCES inv_items(id), FOREIGN KEY (location_id) REFERENCES inv_locations(id))`,
  `CREATE TABLE IF NOT EXISTS inv_movements (
    id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL CHECK (type IN ('entry','exit','move')),
    item_id INTEGER NOT NULL, quantity INTEGER NOT NULL CHECK (quantity > 0),
    from_location_id INTEGER, to_location_id INTEGER, bol_id INTEGER,
    rr_number TEXT DEFAULT '', user TEXT DEFAULT '', note TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (item_id) REFERENCES inv_items(id),
    FOREIGN KEY (from_location_id) REFERENCES inv_locations(id),
    FOREIGN KEY (to_location_id) REFERENCES inv_locations(id),
    FOREIGN KEY (bol_id) REFERENCES bol_documents(id))`,
  `CREATE TABLE IF NOT EXISTS inv_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT, entity_type TEXT NOT NULL, entity_id INTEGER NOT NULL,
    action TEXT NOT NULL, detail TEXT DEFAULT '', username TEXT NOT NULL DEFAULT '',
    created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE INDEX IF NOT EXISTS idx_inv_stock_item ON inv_stock(item_id)`,
  `CREATE INDEX IF NOT EXISTS idx_inv_stock_location ON inv_stock(location_id)`,
  `CREATE INDEX IF NOT EXISTS idx_inv_movements_bol ON inv_movements(bol_id)`,
  `CREATE INDEX IF NOT EXISTS idx_inv_movements_rr ON inv_movements(rr_number)`,
  `CREATE INDEX IF NOT EXISTS idx_bol_items_rr ON bol_items(rr_number)`,
  ...Object.values(CATALOG_TABLES).map((t) => t.create),
];

/** Escape user search text for a SQL LIKE pattern used with ESCAPE '\':
 *  backslash first, then the LIKE wildcards % and _, so the typed text is
 *  matched literally — a search for '%' must not return every row, and the
 *  SKU HOOK_5T (underscores are legal in SKUs, see SKU_RE) must not also
 *  match HOOK-5T. */
export function escapeLike(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

/** LIKE contains-pattern for user search text (see escapeLike). */
export function likeContains(text: string): string {
  return `%${escapeLike(text)}%`;
}

export class Store {
  private db: Database.Database;

  constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('journal_mode = WAL');
    this.migrate();
    this.seed();
  }

  private migrate() {
    const run = this.db.transaction(() => {
      for (const sql of MIGRATIONS) this.db.exec(sql);
      this.db.prepare(`INSERT INTO meta (key, value) VALUES ('schema_version', '3') ON CONFLICT(key) DO UPDATE SET value = '3'`).run();
    });
    run();
    // Upgrade path: databases created before accounts existed (v0.3.0) gain
    // the username audit column; CREATE TABLE IF NOT EXISTS above covers
    // the users table itself on fresh and upgraded databases alike.
    this.ensureColumn('bol_history', 'username', `username TEXT NOT NULL DEFAULT ''`);
    this.ensureColumn('inv_history', 'username', `username TEXT NOT NULL DEFAULT ''`);
  }

  private ensureColumn(table: string, column: string, ddl: string) {
    const cols = this.db.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[];
    if (!cols.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE "${table}" ADD COLUMN ${ddl}`);
    }
  }

  private seed() {
    const insertTemplate = this.db.prepare(
      `INSERT OR IGNORE INTO templates
       (key, name, description, fields_json, has_warehouse_checks, has_internal_signatures, has_delivery_receipt)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const t of BASE_TEMPLATES) {
      insertTemplate.run(
        t.key, t.name, t.description, JSON.stringify(t.fields),
        t.hasWarehouseChecks ? 1 : 0, t.hasInternalSignatures ? 1 : 0, t.hasDeliveryReceipt ? 1 : 0,
      );
    }
    this.db.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES ('app', ?)`).run(JSON.stringify(DEFAULT_SETTINGS));
    // Default warehouse (Phase 4/5) + a small starter location grid so the
    // 3D map has real rows on a fresh database. INSERT OR IGNORE: safe on upgrade.
    const wh = this.db.prepare(`INSERT OR IGNORE INTO warehouses (name, width_m, depth_m, height_m) VALUES (?, ?, ?, ?)`)
      .run('Main Warehouse', DEFAULT_WAREHOUSE_DIMS.widthM, DEFAULT_WAREHOUSE_DIMS.depthM, DEFAULT_WAREHOUSE_DIMS.heightM);
    const whRow = this.db.prepare(`SELECT id FROM warehouses WHERE name = 'Main Warehouse'`).get() as { id: number } | undefined;
    const whId = whRow?.id ?? Number(wh.lastInsertRowid);
    if (whId) {
      const insLoc = this.db.prepare(
        `INSERT OR IGNORE INTO inv_locations (warehouse_id, code, zone, aisle, shelf, position, x, y, z, capacity)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 100)`,
      );
      for (const aisle of [1, 2]) {
        for (const shelf of [1, 2]) {
          for (const pos of [1, 2, 3]) {
            insLoc.run(whId, `A-${String(aisle).padStart(2, '0')}-${String(shelf).padStart(2, '0')}-${String(pos).padStart(2, '0')}`,
              'A', aisle, shelf, pos, 2 + aisle * 4, 0.6 + shelf * 1.2, 2 + pos * 2);
          }
        }
      }
    }
  }

  // ---- Settings ----
  getSettings(): AppSettings {
    const row = this.db.prepare(`SELECT value FROM settings WHERE key = 'app'`).get() as { value: string } | undefined;
    if (!row) return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    const merged: AppSettings = { ...JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), ...JSON.parse(row.value) };
    // Company fields left blank fall back to the default company data, so
    // the PDF header / SHIP FROM block always has company data to show.
    // Any value the user enters wins over the default.
    merged.company = { ...DEFAULT_SETTINGS.company, ...(merged.company ?? {}) };
    for (const k of ['name', 'address', 'phone', 'email', 'website'] as const) {
      if (!merged.company[k]?.trim()) merged.company[k] = DEFAULT_SETTINGS.company[k] ?? '';
    }
    return merged;
  }
  saveSettings(s: AppSettings) {
    // Input gate (pieza bay-settings-store-gate): this was the last
    // live write route whose content gate ran only in the IPC layer
    // (settings:set checks each block by hand) and in the restore
    // gate in this same file (validateAppSettings on the parsed
    // backup) — never in the Store itself. Measured against the real
    // Store (probe 10/10): a numeric brandName, a garbage theme and
    // units, null numbering/print/backups blocks, a numeric company
    // name, a text setupComplete, a null settings value and a garbage
    // string were ALL stored verbatim — and the numeric company name
    // then made every later getSettings() throw
    // ("merged.company[k]?.trim is not a function"). The internal
    // callers (bol:next-number, bol:duplicate) save back getSettings()
    // output, which the defaults merge keeps valid, so they are
    // unaffected. Apply the aggregate validator first, with the same
    // messages the IPC layer shows; valid settings do not change.
    const settingsErrors = validateAppSettings(s);
    if (settingsErrors.length) throw new Error(settingsErrors.join(' '));
    this.db.prepare(`INSERT INTO settings (key, value) VALUES ('app', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(JSON.stringify(s));
  }

  /** Stamp a completed backup export (pieza bay-backup-reminder-consumer):
   *  the backups block is the backup-REMINDER settings (autoBackup /
   *  intervalDays / lastBackupAt, gated by validateBackupsSettings), but
   *  no route ever wrote lastBackupAt — a backup export left the settings
   *  untouched, so the reminder had no data and no consumer (probe 3/3
   *  against the real Store). This is the stamp: it goes through
   *  getSettings/saveSettings, so the rest of the settings are preserved
   *  exactly and the write passes the bay-settings-store-gate like any
   *  other. The reminder itself is decided by shared/backups.ts. */
  markBackupExported(at: string = new Date().toISOString()): AppSettings {
    const s = this.getSettings();
    s.backups = { ...s.backups, lastBackupAt: at };
    this.saveSettings(s);
    return s;
  }

  // ---- Users (Phase 9) ----
  // Only bcrypt hashes are stored. getUserAuth is the single place the hash
  // leaves the database, and only to the login check in accounts.ts.
  countUsers(): number {
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM users`).get() as { n: number }).n;
  }

  createUser(username: string, passwordHash: string, role: UserRole): PublicUser {
    try {
      const info = this.db.prepare(
        `INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)`,
      ).run(username, passwordHash, role);
      const created = this.getPublicUser(Number(info.lastInsertRowid));
      if (!created) throw new Error('Failed to read back created user');
      return created;
    } catch (err) {
      if (err instanceof Error && /UNIQUE constraint failed: users\.username/i.test(err.message)) {
        throw new Error(`Username "${username}" is already taken.`);
      }
      throw err;
    }
  }

  getUserAuth(username: string): { id: number; username: string; role: UserRole; passwordHash: string } | null {
    // username is COLLATE NOCASE, so login is case-insensitive, matching the
    // UNIQUE constraint (no 'Ana' vs 'ana' duplicates).
    const row = this.db.prepare(`SELECT * FROM users WHERE username = ?`).get(username) as Record<string, unknown> | undefined;
    return row
      ? { id: row.id as number, username: String(row.username), role: row.role as UserRole, passwordHash: String(row.password_hash) }
      : null;
  }

  listUsers(): PublicUser[] {
    const rows = this.db.prepare(`SELECT id, username, role, created_at FROM users ORDER BY username ASC`).all() as Record<string, unknown>[];
    return rows.map((r) => this.rowToPublicUser(r));
  }

  private getPublicUser(id: number): PublicUser | null {
    const row = this.db.prepare(`SELECT id, username, role, created_at FROM users WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    return row ? this.rowToPublicUser(row) : null;
  }

  private rowToPublicUser(r: Record<string, unknown>): PublicUser {
    return { id: r.id as number, username: String(r.username), role: r.role as UserRole, createdAt: String(r.created_at ?? '') };
  }

  deleteUser(id: number): void {
    const target = this.getPublicUser(id);
    if (!target) throw new Error(`User id ${id} not found`);
    if (target.role === 'admin') {
      const admins = (this.db.prepare(`SELECT COUNT(*) AS n FROM users WHERE role = 'admin'`).get() as { n: number }).n;
      if (admins <= 1) throw new Error('Cannot delete the last admin account.');
    }
    this.db.prepare(`DELETE FROM users WHERE id = ?`).run(id);
  }

  // ---- BOL ----
  listBols(search = ''): BolDocument[] {
    const q = likeContains(search);
    // The list search promises BOL / RR / customer / project (BolList
    // placeholder, README). Header fields match directly; the other three
    // live outside bol_documents — RR # on line items (bol_items, indexed
    // by idx_bol_items_rr; same join idea as searchInventory), customer and
    // project names in their catalog tables behind customer_id/project_id.
    // EXISTS (not JOIN) keeps one row per BOL even when several items
    // match, and avoids column collisions with SELECT *.
    const rows = (search
      ? this.db.prepare(
          `SELECT * FROM bol_documents WHERE bol_number LIKE ? ESCAPE '\\' OR job_number LIKE ? ESCAPE '\\' OR ship_from LIKE ? ESCAPE '\\'
           OR delivery_address LIKE ? ESCAPE '\\' OR request_by LIKE ? ESCAPE '\\'
           OR EXISTS (SELECT 1 FROM bol_items bi WHERE bi.bol_id = bol_documents.id AND bi.rr_number LIKE ? ESCAPE '\\')
           OR EXISTS (SELECT 1 FROM customers c WHERE c.id = bol_documents.customer_id AND c.name LIKE ? ESCAPE '\\')
           OR EXISTS (SELECT 1 FROM projects p WHERE p.id = bol_documents.project_id AND p.name LIKE ? ESCAPE '\\')
           ORDER BY updated_at DESC, id DESC`,
        ).all(q, q, q, q, q, q, q, q)
      : this.db.prepare(`SELECT * FROM bol_documents ORDER BY updated_at DESC, id DESC`).all()) as Record<string, unknown>[];
    return rows.map((r) => this.rowToBol(r));
  }

  getBol(id: number): BolDocument | null {
    const row = this.db.prepare(`SELECT * FROM bol_documents WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    return row ? this.rowToBol(row) : null;
  }

  getBolByNumber(bolNumber: string): BolDocument | null {
    const row = this.db.prepare(`SELECT * FROM bol_documents WHERE bol_number = ?`).get(bolNumber) as Record<string, unknown> | undefined;
    return row ? this.rowToBol(row) : null;
  }

  private rowToBol(r: Record<string, unknown>): BolDocument {
    const items = this.db.prepare(`SELECT * FROM bol_items WHERE bol_id = ? ORDER BY position ASC, id ASC`).all(r.id) as Record<string, unknown>[];
    return {
      id: r.id as number,
      bolNumber: String(r.bol_number),
      template: r.template as BolDocument['template'],
      date: String(r.date),
      jobNumber: String(r.job_number ?? ''),
      shipFrom: String(r.ship_from),
      deliveryAddress: String(r.delivery_address),
      requestBy: String(r.request_by),
      truckTrailer: String(r.truck_trailer ?? ''),
      billTo: String(r.bill_to ?? ''),
      requestedDelivery: String(r.requested_delivery ?? ''),
      deliveryNotes: String(r.delivery_notes ?? ''),
      foundBy: String(r.found_by ?? ''),
      checkedBy: String(r.checked_by ?? ''),
      loadedBy: String(r.loaded_by ?? ''),
      receiverName: String(r.receiver_name ?? ''),
      receiverDate: String(r.receiver_date ?? ''),
      driverSignature: String(r.driver_signature ?? ''),
      customerId: (r.customer_id as number | null) ?? null,
      projectId: (r.project_id as number | null) ?? null,
      createdAt: String(r.created_at ?? ''),
      updatedAt: String(r.updated_at ?? ''),
      items: items.map((it) => ({
        id: it.id as number,
        quantity: it.quantity as number,
        modelDescription: String(it.model_description ?? ''),
        rrNumber: String(it.rr_number ?? ''),
        weight: String(it.weight ?? ''),
        found: Boolean(it.found),
        picked: Boolean(it.picked),
        loaded: Boolean(it.loaded),
      })),
    };
  }

  createBol(doc: BolDocument, actor = ''): BolDocument {
    // Input gate (pieza bay-bol-store-gate): the BOL content gate
    // (validateBol: number required, template key read from
    // BASE_TEMPLATES, real calendar date, ship-from / delivery-address
    // / request-by required, at least one line item with a whole
    // quantity > 0, a description and a well-formed weight, and
    // positive-integer customer/project ids) ran only in the IPC
    // handlers and in the restore gate, never in the Store itself —
    // measured against the real Store, bypassing the handler stored an
    // empty number, an unknown template, a bad-format and an
    // impossible date (2026-02-30), blank required fields, a BOL with
    // no items, fractional/zero quantities, a bad weight and dangling
    // -3 / 2.5 customer/project ids verbatim (15/15 probe attempts),
    // and an update stored a blank ship-from with the impossible date.
    // createWarehouse, createLocation, createInvItem, createPallet,
    // createBox and createCatalog already apply their own gates in the
    // Store; this route now applies its gate first, with the same
    // messages the IPC layer shows, before the duplicate check below
    // (a duplicate number with valid content keeps its "already
    // taken").
    const bolErrors = validateBol(doc);
    if (bolErrors.length) throw new Error(bolErrors.join(' '));
    // Unique-key duplicate (pieza bay-bol-number-duplicate-live):
    // bol_documents.bol_number is UNIQUE and this route (also used by
    // duplicateBol) never checked it up front — measured against the
    // real Store, a second create, a duplicate or an update to another
    // BOL's number fell only to the raw "UNIQUE constraint failed:
    // bol_documents.bol_number". The automatic numbering already skips
    // used numbers (usedBolNumbers/allocateBolNumber); a MANUAL number
    // gets the same clear rejection the other live create routes give
    // their UNIQUE keys ("is already taken."), BEFORE inserting.
    // Comparison is exact, like SQLite's UNIQUE on this column (no
    // COLLATE NOCASE): a case variant is a different number and stays
    // allowed. getBolByNumber is the existing reader for this check.
    if (this.getBolByNumber(doc.bolNumber)) throw new Error(`BOL number "${doc.bolNumber}" is already taken.`);
    const now = new Date().toISOString();
    const run = this.db.transaction(() => {
      const info = this.db.prepare(
        `INSERT INTO bol_documents (bol_number, template, date, job_number, ship_from, delivery_address,
         request_by, truck_trailer, bill_to, requested_delivery, delivery_notes,
         found_by, checked_by, loaded_by, receiver_name, receiver_date, driver_signature,
         customer_id, project_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        doc.bolNumber, doc.template, doc.date, doc.jobNumber, doc.shipFrom, doc.deliveryAddress,
        doc.requestBy, doc.truckTrailer, doc.billTo, doc.requestedDelivery, doc.deliveryNotes,
        doc.foundBy ?? '', doc.checkedBy ?? '', doc.loadedBy ?? '',
        doc.receiverName ?? '', doc.receiverDate ?? '', doc.driverSignature ?? '',
        doc.customerId ?? null, doc.projectId ?? null, now, now,
      );
      const bolId = Number(info.lastInsertRowid);
      this.insertItems(bolId, doc.items);
      this.logHistory(bolId, doc.bolNumber, 'created', `BOL ${doc.bolNumber} created (${doc.template}).`, actor);
      return bolId;
    });
    const id = run();
    const created = this.getBol(id);
    if (!created) throw new Error('Failed to read back created BOL');
    return created;
  }

  updateBol(id: number, doc: BolDocument, actor = ''): BolDocument {
    const existing = this.getBol(id);
    if (!existing) throw new Error(`BOL id ${id} not found`);
    // Input gate (pieza bay-bol-store-gate, see createBol): the same
    // content gate runs here too — measured against the real Store, an
    // update stored a blank ship-from and the impossible date
    // 2026-02-30 verbatim. Existence stays first (a missing row keeps
    // its "BOL id N not found"), then content, then the duplicate
    // check below.
    const bolErrors = validateBol(doc);
    if (bolErrors.length) throw new Error(bolErrors.join(' '));
    // Unique-key duplicate (pieza bay-bol-number-duplicate-live, see
    // createBol): renaming this BOL to ANOTHER BOL's number is rejected
    // up front; keeping its own number is not a duplicate.
    if (doc.bolNumber !== existing.bolNumber && this.getBolByNumber(doc.bolNumber)) throw new Error(`BOL number "${doc.bolNumber}" is already taken.`);
    const now = new Date().toISOString();
    const run = this.db.transaction(() => {
      this.db.prepare(
        `UPDATE bol_documents SET bol_number = ?, template = ?, date = ?, job_number = ?, ship_from = ?,
         delivery_address = ?, request_by = ?, truck_trailer = ?, bill_to = ?, requested_delivery = ?,
         delivery_notes = ?, found_by = ?, checked_by = ?, loaded_by = ?, receiver_name = ?,
         receiver_date = ?, driver_signature = ?, customer_id = ?, project_id = ?, updated_at = ? WHERE id = ?`,
      ).run(
        doc.bolNumber, doc.template, doc.date, doc.jobNumber, doc.shipFrom, doc.deliveryAddress,
        doc.requestBy, doc.truckTrailer, doc.billTo, doc.requestedDelivery, doc.deliveryNotes,
        doc.foundBy ?? '', doc.checkedBy ?? '', doc.loadedBy ?? '',
        doc.receiverName ?? '', doc.receiverDate ?? '', doc.driverSignature ?? '',
        doc.customerId ?? null, doc.projectId ?? null, now, id,
      );
      this.db.prepare(`DELETE FROM bol_items WHERE bol_id = ?`).run(id);
      this.insertItems(id, doc.items);
      this.logHistory(id, doc.bolNumber, 'updated', `BOL ${doc.bolNumber} updated.`, actor);
    });
    run();
    const updated = this.getBol(id);
    if (!updated) throw new Error('Failed to read back updated BOL');
    return updated;
  }

  deleteBol(id: number, actor = '') {
    const existing = this.getBol(id);
    if (!existing) throw new Error(`BOL id ${id} not found`);
    this.db.prepare(`DELETE FROM bol_documents WHERE id = ?`).run(id);
    this.logHistory(id, existing.bolNumber, 'deleted', `BOL ${existing.bolNumber} deleted.`, actor);
  }

  duplicateBol(id: number, newNumber: string, actor = ''): BolDocument {
    const src = this.getBol(id);
    if (!src) throw new Error(`BOL id ${id} not found`);
    const copy: BolDocument = { ...src, id: undefined, bolNumber: newNumber, items: src.items.map((i) => ({ ...i, id: undefined })) };
    const created = this.createBol(copy, actor);
    this.logHistory(created.id!, newNumber, 'duplicated', `Duplicated from ${src.bolNumber}.`, actor);
    return created;
  }

  private insertItems(bolId: number, items: BolDocument['items']) {
    const stmt = this.db.prepare(
      `INSERT INTO bol_items (bol_id, quantity, model_description, rr_number, weight, found, picked, loaded, position)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    items.forEach((it, idx) => {
      stmt.run(bolId, it.quantity, it.modelDescription, it.rrNumber, it.weight,
        it.found ? 1 : 0, it.picked ? 1 : 0, it.loaded ? 1 : 0, idx);
    });
  }

  private logHistory(bolId: number, bolNumber: string, action: string, detail: string, username = '') {
    this.db.prepare(`INSERT INTO bol_history (bol_id, bol_number, action, detail, username) VALUES (?, ?, ?, ?, ?)`).run(bolId, bolNumber, action, detail, username);
  }

  listHistory(bolId?: number): BolHistoryEntry[] {
    const rows = (bolId
      ? this.db.prepare(`SELECT * FROM bol_history WHERE bol_id = ? ORDER BY created_at DESC, id DESC`).all(bolId)
      : this.db.prepare(`SELECT * FROM bol_history ORDER BY created_at DESC, id DESC LIMIT 200`).all()) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: r.id as number, bolId: r.bol_id as number, bolNumber: String(r.bol_number),
      action: String(r.action), detail: String(r.detail ?? ''), username: String(r.username ?? ''),
      createdAt: String(r.created_at ?? ''),
    }));
  }

  usedBolNumbers(): Set<string> {
    const rows = this.db.prepare(`SELECT bol_number FROM bol_documents`).all() as { bol_number: string }[];
    return new Set(rows.map((r) => r.bol_number));
  }

  // ---- Catalogs (generic, table name whitelisted — never from raw user input) ----
  listCatalog(kind: CatalogKind, search = ''): CatalogRecord[] {
    const cols = CATALOG_TABLES[kind].columns;
    const nameCol = kind === 'items' ? 'model' : kind === 'addresses' ? 'label' : 'name';
    const q = likeContains(search);
    const rows = (search
      ? this.db.prepare(`SELECT * FROM ${kind} WHERE ${nameCol} LIKE ? ESCAPE '\\' ORDER BY ${nameCol} ASC`).all(q)
      : this.db.prepare(`SELECT * FROM ${kind} ORDER BY ${nameCol} ASC`).all()) as Record<string, unknown>[];
    return rows.map((r) => ({ ...r }));
  }

  // Reference existence for the one catalog FK (pieza
  // bay-catalog-project-customer-reference-live): projects.customer_id
  // is a real FOREIGN KEY to customers(id) and the IPC validator checks
  // only its SHAPE (positive integer when given) — measured against the
  // real Store, creating or updating a project with customer_id 999
  // fell only to the raw "FOREIGN KEY constraint failed", the same
  // failure the restore gate already rejects in a backup. The live
  // routes get the same treatment the structure create routes got
  // (bay-create-structure-references): check the reference against the
  // live database BEFORE writing, with that piece's message shape. The
  // unassigned value the Catalogs form sends ('' / null / absent,
  // normalized to NULL by catalogColumnValue) stays allowed.
  private checkProjectCustomer(kind: CatalogKind, rec: CatalogRecord): void {
    if (kind !== 'projects') return;
    const cid = catalogColumnValue('customer_id', rec.customer_id);
    if (cid === null) return;
    const found = this.db.prepare(`SELECT id FROM customers WHERE id = ?`).get(cid);
    if (!found) throw new Error(`Customer id ${cid} not found`);
  }

  // Missing row (pieza bay-catalog-update-delete-not-found): every other
  // live update/delete route in this Store rejects a missing id up front
  // ("BOL id N not found", "Warehouse id N not found", "User id N not
  // found", "Template K not found"), but updateCatalog/deleteCatalog ran
  // their UPDATE/DELETE blind: measured against the real Store, updating
  // or deleting catalog id 999 threw nothing and changed nothing, so the
  // IPC layer still answered ok(true) for a save/delete that never
  // happened. Both routes now check the row exists BEFORE acting, with
  // that same message shape.
  private checkCatalogExists(kind: CatalogKind, id: number): void {
    const found = this.db.prepare(`SELECT id FROM ${kind} WHERE id = ?`).get(id);
    if (!found) throw new Error(`Catalog ${kind} id ${id} not found`);
  }

  createCatalog(kind: CatalogKind, rec: CatalogRecord): CatalogRecord {
    // Input gate (pieza bay-catalog-store-gate): the catalog content
    // gate (validateCatalogRecord: name/label required, email / phone /
    // ZIP / state shapes, catalog weights and the materials SKU, and
    // the shape of a project's customer_id) ran only in the IPC handler
    // and in the restore gate, never in the Store itself — measured
    // against the real Store, bypassing the handler stored an empty
    // customer name, a bad email, a bad phone, a bad address ZIP and
    // state, a bad materials SKU and bad catalog weights verbatim, and
    // a project customer_id of 'abc' or 2.5 was misread as a missing
    // customer ("Customer id NaN not found"). createWarehouse,
    // createLocation, createInvItem, createPallet and createBox
    // already apply their own gates in the Store; this route now
    // applies its gate first, with the same messages the IPC layer
    // shows, before the reference check below (a dangling customer
    // with a valid shape keeps its "Customer id N not found").
    const catErrors = validateCatalogRecord(kind, rec ?? {});
    if (catErrors.length) throw new Error(catErrors.join(' '));
    this.checkProjectCustomer(kind, rec);
    const cols = CATALOG_TABLES[kind].columns;
    const placeholders = cols.map(() => '?').join(', ');
    const info = this.db.prepare(`INSERT INTO ${kind} (${cols.join(', ')}) VALUES (${placeholders})`)
      .run(...cols.map((c) => catalogColumnValue(c, rec[c])));
    return { ...rec, id: Number(info.lastInsertRowid) };
  }

  updateCatalog(kind: CatalogKind, id: number, rec: CatalogRecord): void {
    this.checkCatalogExists(kind, id);
    // Input gate (pieza bay-catalog-store-gate, see createCatalog):
    // the same content gate runs here too — measured against the real
    // Store, an update stored a blank name and a junk email verbatim.
    // Existence stays first (a missing row keeps its "Catalog <kind>
    // id N not found", as bay-catalog-update-delete-not-found pinned),
    // then content, then the project->customer reference below.
    const catErrors = validateCatalogRecord(kind, rec ?? {});
    if (catErrors.length) throw new Error(catErrors.join(' '));
    this.checkProjectCustomer(kind, rec);
    const cols = CATALOG_TABLES[kind].columns;
    const setClause = cols.map((c) => `${c} = ?`).join(', ');
    this.db.prepare(`UPDATE ${kind} SET ${setClause} WHERE id = ?`)
      .run(...cols.map((c) => catalogColumnValue(c, rec[c])), id);
  }

  deleteCatalog(kind: CatalogKind, id: number): void {
    this.checkCatalogExists(kind, id);
    // In-use customer (pieza bay-catalog-delete-customer-in-use):
    // projects.customer_id is the one catalog FOREIGN KEY, so deleting
    // a customer a project still points at fell only to the raw
    // "FOREIGN KEY constraint failed" in the Store (the IPC sanitizer
    // then showed only a generic "Database error") — measured against
    // the real Store. The create/update routes already guard this same
    // reference up front (bay-catalog-project-customer-reference-live);
    // the delete route gets the same treatment: reject BEFORE deleting,
    // saying how many projects use the customer, and leave both rows
    // intact. Deleting an unused customer, and deleting any other
    // catalog kind, is unchanged (bol_documents.customer_id/project_id
    // declare no FK — a BOL stays a legitimate historical document).
    if (kind === 'customers') {
      const row = this.db.prepare(`SELECT COUNT(*) AS n FROM projects WHERE customer_id = ?`).get(id) as { n: number };
      if (row.n > 0) throw new Error(`Customer id ${id} is in use by ${row.n} project${row.n === 1 ? '' : 's'} and cannot be deleted.`);
    }
    this.db.prepare(`DELETE FROM ${kind} WHERE id = ?`).run(id);
  }

  listTemplates() {
    return this.db.prepare(`SELECT * FROM templates ORDER BY key ASC`).all() as Record<string, unknown>[];
  }

  updateTemplate(key: string, patch: { name?: string; description?: string; fieldsJson?: string; hasWarehouseChecks?: boolean; hasInternalSignatures?: boolean; hasDeliveryReceipt?: boolean }) {
    const cur = this.db.prepare(`SELECT * FROM templates WHERE key = ?`).get(key) as Record<string, unknown> | undefined;
    if (!cur) throw new Error(`Template ${key} not found`);
    // The merged row must pass the same content gate restoreAll applies
    // (validateTemplateRecord): this route used to store a blank name or
    // a fieldsJson of 'not json{{{' verbatim — measured against the real
    // Store (pieza bay-restore-templates-validation).
    const merged: Record<string, unknown> = {
      key,
      name: patch.name ?? cur.name,
      description: patch.description ?? cur.description,
      fields_json: patch.fieldsJson ?? cur.fields_json,
      has_warehouse_checks: patch.hasWarehouseChecks !== undefined ? (patch.hasWarehouseChecks ? 1 : 0) : cur.has_warehouse_checks,
      has_internal_signatures: patch.hasInternalSignatures !== undefined ? (patch.hasInternalSignatures ? 1 : 0) : cur.has_internal_signatures,
      has_delivery_receipt: patch.hasDeliveryReceipt !== undefined ? (patch.hasDeliveryReceipt ? 1 : 0) : cur.has_delivery_receipt,
    };
    const tplErrors = validateTemplateRecord(merged);
    if (tplErrors.length) throw new Error(tplErrors.join(' '));
    this.db.prepare(
      `UPDATE templates SET name = ?, description = ?, fields_json = ?, has_warehouse_checks = ?, has_internal_signatures = ?, has_delivery_receipt = ? WHERE key = ?`,
    ).run(
      merged.name, merged.description, merged.fields_json,
      merged.has_warehouse_checks, merged.has_internal_signatures, merged.has_delivery_receipt,
      key,
    );
  }

  // ---- Inventory (Phase 4) ----
  // All queries parameterized; moves run in a single transaction so a
  // decrement, an increment, the movement row and the audit row are atomic.
  listWarehouses(): Warehouse[] {
    const rows = this.db.prepare(`SELECT * FROM warehouses ORDER BY id ASC`).all() as Record<string, unknown>[];
    return rows.map((r) => ({ id: r.id as number, name: String(r.name), widthM: r.width_m as number, depthM: r.depth_m as number, heightM: r.height_m as number, createdAt: String(r.created_at ?? '') }));
  }

  getWarehouse(id: number): Warehouse | null {
    const r = this.db.prepare(`SELECT * FROM warehouses WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    return r ? { id: r.id as number, name: String(r.name), widthM: r.width_m as number, depthM: r.depth_m as number, heightM: r.height_m as number, createdAt: String(r.created_at ?? '') } : null;
  }

  createWarehouse(name: string, widthM: number, depthM: number, heightM: number): Warehouse {
    // Input gate (pieza bay-warehouse-store-gate): validateWarehouseDims
    // ran only in the IPC handlers, never in the Store itself — measured
    // against the real Store, bypassing the handler stored a blank name
    // and negative, zero and over-1000 dimensions verbatim, and a NaN
    // dimension fell only to a raw "NOT NULL constraint failed" error.
    // recordMovement already applies its own gate in the Store (pieza
    // bay-movement-store-gate); this route now applies its gate first,
    // with the same messages the IPC layer shows, before the duplicate
    // check below. Valid warehouses are unchanged.
    const dimsErrors = validateWarehouseDims({ name, widthM, depthM, heightM });
    if (dimsErrors.length) throw new Error(dimsErrors.join(' '));
    // Unique-key duplicates (pieza bay-create-unique-duplicates):
    // warehouses.name, inv_locations.code, inv_items.sku,
    // inv_pallets.code and inv_boxes.code are the schema's UNIQUE keys
    // on the live create routes, and none of them was checked up
    // front — measured against the real Store, creating any of the
    // five twice fell only to the raw "UNIQUE constraint failed: ..."
    // inside the INSERT. createUser already translates that same
    // error for usernames ("is already taken."); give these five the
    // same treatment BEFORE inserting, with the restore gate's labels.
    // The comparison is exact, like SQLite's own UNIQUE on these
    // columns (no COLLATE NOCASE): a case variant is a different
    // value for the schema and for these routes, and stays allowed.
    if (this.db.prepare(`SELECT id FROM warehouses WHERE name = ?`).get(name)) throw new Error(`Warehouse name "${name}" is already taken.`);
    const info = this.db.prepare(`INSERT INTO warehouses (name, width_m, depth_m, height_m) VALUES (?, ?, ?, ?)`).run(name, widthM, depthM, heightM);
    const w = this.getWarehouse(Number(info.lastInsertRowid));
    if (!w) throw new Error('Failed to read back warehouse');
    return w;
  }

  updateWarehouse(id: number, widthM: number, depthM: number, heightM: number): Warehouse {
    const existing = this.getWarehouse(id);
    if (!existing) throw new Error(`Warehouse id ${id} not found`);
    // Input gate (pieza bay-warehouse-store-gate, see createWarehouse):
    // measured against the real Store, this route stored a negative
    // dimension on a real warehouse. The route carries no name, so the
    // existing row's name feeds the shared validator and only the
    // dimensions are judged; the not-found check above still comes first.
    const dimsErrors = validateWarehouseDims({ name: existing.name, widthM, depthM, heightM });
    if (dimsErrors.length) throw new Error(dimsErrors.join(' '));
    this.db.prepare(`UPDATE warehouses SET width_m = ?, depth_m = ?, height_m = ? WHERE id = ?`).run(widthM, depthM, heightM, id);
    const w = this.getWarehouse(id);
    if (!w) throw new Error('Failed to read back warehouse');
    return w;
  }

  private rowToLocation(r: Record<string, unknown>): InvLocation {
    return { id: r.id as number, warehouseId: r.warehouse_id as number, code: String(r.code), zone: String(r.zone), aisle: r.aisle as number, shelf: r.shelf as number, position: r.position as number, x: r.x as number, y: r.y as number, z: r.z as number, capacity: r.capacity as number, createdAt: String(r.created_at ?? '') };
  }

  listLocations(warehouseId?: number): InvLocation[] {
    const rows = (warehouseId
      ? this.db.prepare(`SELECT * FROM inv_locations WHERE warehouse_id = ? ORDER BY code ASC`).all(warehouseId)
      : this.db.prepare(`SELECT * FROM inv_locations ORDER BY code ASC`).all()) as Record<string, unknown>[];
    return rows.map((r) => this.rowToLocation(r));
  }

  listLocationsWithStock(warehouseId?: number): Array<InvLocation & { stockQty: number }> {
    const locs = this.listLocations(warehouseId);
    return locs.map((l) => {
      const row = this.db.prepare(`SELECT COALESCE(SUM(quantity), 0) AS qty FROM inv_stock WHERE location_id = ?`).get(l.id) as { qty: number };
      return { ...l, stockQty: row.qty };
    });
  }

  getLocation(id: number): InvLocation | null {
    const r = this.db.prepare(`SELECT * FROM inv_locations WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    return r ? this.rowToLocation(r) : null;
  }

  getLocationByCode(code: string): InvLocation | null {
    const r = this.db.prepare(`SELECT * FROM inv_locations WHERE code = ?`).get(code) as Record<string, unknown> | undefined;
    return r ? this.rowToLocation(r) : null;
  }

  createLocation(loc: Omit<InvLocation, 'id' | 'createdAt'>, actor = ''): InvLocation {
    // Input gate (pieza bay-location-store-gate): the location content
    // gate (validateLocationCode / validateLocationCapacity and the
    // finite-coordinate rule) ran only in the IPC handler and in the
    // restore gate, never in the Store itself — measured against the
    // real Store, bypassing the handler stored a malformed code
    // ("not-a-code"), a capacity of -5 and a code whose fields disagreed
    // with it verbatim, and a NaN coordinate fell only to the raw
    // "NOT NULL constraint failed" error. createWarehouse and
    // recordMovement already apply their own gates in the Store; this
    // route now applies its gate first, with the same messages the IPC
    // layer shows. The code/fields match check below runs AFTER the
    // duplicate check, so a duplicate code keeps its "already taken"
    // message even when the caller's fields also disagree with it.
    // Valid locations are unchanged.
    const locErrors: string[] = [...validateLocationCode(loc.code), ...validateLocationCapacity(loc.capacity)];
    for (const k of ['x', 'y', 'z'] as const) {
      if (typeof loc[k] !== 'number' || !Number.isFinite(loc[k])) locErrors.push(`Location ${k} coordinate must be a number.`);
    }
    if (locErrors.length) throw new Error(locErrors.join(' '));
    // Reference existence (pieza bay-create-structure-references):
    // the IPC gate checks the warehouse id's SHAPE (positive integer)
    // but not its existence, so a dangling id fell only to the raw
    // "FOREIGN KEY constraint failed" inside the INSERT — measured
    // against the real Store (warehouse 999, and the same for a
    // pallet's location and a box's pallet/location below).
    // recordMovement already checks every reference it carries
    // against the live database before inserting; give the three
    // structure create routes that same treatment, with its messages.
    if (!this.getWarehouse(loc.warehouseId)) throw new Error(`Warehouse id ${loc.warehouseId} not found`);
    // Unique-key duplicate (pieza bay-create-unique-duplicates, see createWarehouse).
    if (this.getLocationByCode(loc.code)) throw new Error(`Location code "${loc.code}" is already taken.`);
    // Code/fields match (pieza bay-location-store-gate, see above): the
    // IPC handler and the restore gate both reject a code that disagrees
    // with its own zone/aisle/shelf/position; the Store now does too.
    const parsedLoc = parseLocationCode(String(loc.code ?? ''));
    if (parsedLoc && (parsedLoc.aisle !== loc.aisle || parsedLoc.shelf !== loc.shelf || parsedLoc.position !== loc.position || parsedLoc.zone !== String(loc.zone ?? '').toUpperCase())) {
      throw new Error('Location code does not match its zone/aisle/shelf/position.');
    }
    const info = this.db.prepare(
      `INSERT INTO inv_locations (warehouse_id, code, zone, aisle, shelf, position, x, y, z, capacity)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(loc.warehouseId, loc.code, loc.zone, loc.aisle, loc.shelf, loc.position, loc.x, loc.y, loc.z, loc.capacity ?? 0);
    const created = this.getLocation(Number(info.lastInsertRowid));
    if (!created) throw new Error('Failed to read back location');
    this.logInvHistory('location', created.id!, 'created', `Location ${created.code} created.`, actor);
    return created;
  }

  private rowToInvItem(r: Record<string, unknown>): InvItem {
    return { id: r.id as number, sku: String(r.sku), name: String(r.name), description: String(r.description ?? ''), unit: String(r.unit ?? ''), weight: String(r.weight ?? ''), customer: String(r.customer ?? ''), project: String(r.project ?? ''), createdAt: String(r.created_at ?? '') };
  }

  listInvItems(search = ''): InvItem[] {
    const q = likeContains(search);
    const rows = (search
      ? this.db.prepare(`SELECT * FROM inv_items WHERE sku LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\' OR customer LIKE ? ESCAPE '\\' OR project LIKE ? ESCAPE '\\' ORDER BY name ASC`).all(q, q, q, q)
      : this.db.prepare(`SELECT * FROM inv_items ORDER BY name ASC`).all()) as Record<string, unknown>[];
    return rows.map((r) => this.rowToInvItem(r));
  }

  getInvItem(id: number): InvItem | null {
    const r = this.db.prepare(`SELECT * FROM inv_items WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    return r ? this.rowToInvItem(r) : null;
  }

  createInvItem(it: Omit<InvItem, 'id' | 'createdAt'>): InvItem {
    // Input gate (pieza bay-inv-item-store-gate): the item content gate
    // (validateInvItem: SKU shape, name required, weight shape) ran only
    // in the IPC handler and in the restore gate, never in the Store
    // itself — measured against the real Store, bypassing the handler
    // stored a SKU of "bad sku!", an empty name, a weight of "heavy!!"
    // and even an empty SKU verbatim. createWarehouse, createLocation
    // and recordMovement already apply their own gates in the Store;
    // this route now applies its gate first, with the same messages the
    // IPC layer shows, before the duplicate check (a duplicate SKU keeps
    // its "already taken" message for valid content). Valid items are
    // unchanged.
    const itemErrors = validateInvItem(it ?? {});
    if (itemErrors.length) throw new Error(itemErrors.join(' '));
    // Unique-key duplicate (pieza bay-create-unique-duplicates, see createWarehouse).
    if (this.db.prepare(`SELECT id FROM inv_items WHERE sku = ?`).get(it.sku)) throw new Error(`Inventory item SKU "${it.sku}" is already taken.`);
    const info = this.db.prepare(
      `INSERT INTO inv_items (sku, name, description, unit, weight, customer, project) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(it.sku, it.name, it.description ?? '', it.unit ?? '', it.weight ?? '', it.customer ?? '', it.project ?? '');
    const created = this.getInvItem(Number(info.lastInsertRowid));
    if (!created) throw new Error('Failed to read back inventory item');
    return created;
  }

  listPallets(): InvPallet[] {
    const rows = this.db.prepare(`SELECT * FROM inv_pallets ORDER BY code ASC`).all() as Record<string, unknown>[];
    return rows.map((r) => ({ id: r.id as number, code: String(r.code), locationId: (r.location_id as number | null) ?? null, x: r.x as number, y: r.y as number, z: r.z as number, createdAt: String(r.created_at ?? '') }));
  }

  getPallet(id: number): InvPallet | null {
    const r = this.db.prepare(`SELECT * FROM inv_pallets WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    return r ? { id: r.id as number, code: String(r.code), locationId: (r.location_id as number | null) ?? null, x: r.x as number, y: r.y as number, z: r.z as number, createdAt: String(r.created_at ?? '') } : null;
  }

  createPallet(code: string, locationId: number | null, x: number, y: number, z: number): InvPallet {
    // Input gate (pieza bay-pallet-box-store-gate): the pallet content
    // gate (code required, finite coordinates via validateFiniteCoords
    // and the optional-id shape via validateOptionalPositiveId) ran
    // only in the IPC handler and in the restore gate, never in the
    // Store itself — measured against the real Store, bypassing the
    // handler stored an empty code and an Infinity coordinate verbatim,
    // a NaN coordinate fell only to the raw "NOT NULL constraint
    // failed" error, and a fractional location id (2.5) was misread as
    // a missing location. createWarehouse, createLocation and
    // createInvItem already apply their own gates in the Store; this
    // route now applies its gate first, with the same messages the IPC
    // layer shows, before the reference and duplicate checks below (a
    // duplicate code with valid content keeps its "already taken"
    // message, and a dangling id with valid shape keeps its "not
    // found"). Valid pallets are unchanged, including a null location.
    const palletErrors: string[] = [];
    if (typeof code !== 'string' || !code.trim()) palletErrors.push('Pallet code is required.');
    palletErrors.push(...validateFiniteCoords('Pallet', x, y, z));
    palletErrors.push(...validateOptionalPositiveId('Pallet location id', locationId));
    if (palletErrors.length) throw new Error(palletErrors.join(' '));
    // Reference existence (pieza bay-create-structure-references, see
    // createLocation): a null location is the unassigned state the
    // house itself writes and stays allowed.
    if (locationId != null && !this.getLocation(locationId)) throw new Error(`Location id ${locationId} not found`);
    // Unique-key duplicate (pieza bay-create-unique-duplicates, see createWarehouse).
    if (this.db.prepare(`SELECT id FROM inv_pallets WHERE code = ?`).get(code)) throw new Error(`Pallet code "${code}" is already taken.`);
    const info = this.db.prepare(`INSERT INTO inv_pallets (code, location_id, x, y, z) VALUES (?, ?, ?, ?, ?)`).run(code, locationId, x, y, z);
    const row = this.db.prepare(`SELECT * FROM inv_pallets WHERE id = ?`).get(Number(info.lastInsertRowid)) as Record<string, unknown>;
    return { id: row.id as number, code: String(row.code), locationId: (row.location_id as number | null) ?? null, x: row.x as number, y: row.y as number, z: row.z as number };
  }

  listBoxes(): InvBox[] {
    const rows = this.db.prepare(`SELECT * FROM inv_boxes ORDER BY code ASC`).all() as Record<string, unknown>[];
    return rows.map((r) => ({ id: r.id as number, code: String(r.code), palletId: (r.pallet_id as number | null) ?? null, locationId: (r.location_id as number | null) ?? null, x: r.x as number, y: r.y as number, z: r.z as number, createdAt: String(r.created_at ?? '') }));
  }

  getBox(id: number): InvBox | null {
    const r = this.db.prepare(`SELECT * FROM inv_boxes WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    return r ? { id: r.id as number, code: String(r.code), palletId: (r.pallet_id as number | null) ?? null, locationId: (r.location_id as number | null) ?? null, x: r.x as number, y: r.y as number, z: r.z as number, createdAt: String(r.created_at ?? '') } : null;
  }

  createBox(code: string, palletId: number | null, locationId: number | null, x: number, y: number, z: number): InvBox {
    // Input gate (pieza bay-pallet-box-store-gate, see createPallet):
    // the box content gate (code required, finite coordinates and the
    // optional-id shapes for pallet and location) ran only in the IPC
    // handler and in the restore gate, never in the Store itself —
    // measured against the real Store, bypassing the handler stored an
    // empty code and an Infinity coordinate verbatim, a NaN coordinate
    // fell only to the raw "NOT NULL constraint failed" error, and a
    // negative pallet id (-3) was misread as a missing pallet. This
    // route now applies its gate first, with the same messages the IPC
    // layer shows, before the reference and duplicate checks below.
    // Valid boxes are unchanged, including null pallet/location.
    const boxErrors: string[] = [];
    if (typeof code !== 'string' || !code.trim()) boxErrors.push('Box code is required.');
    boxErrors.push(...validateFiniteCoords('Box', x, y, z));
    boxErrors.push(...validateOptionalPositiveId('Box pallet id', palletId));
    boxErrors.push(...validateOptionalPositiveId('Box location id', locationId));
    if (boxErrors.length) throw new Error(boxErrors.join(' '));
    // Reference existence (pieza bay-create-structure-references, see
    // createLocation): null pallet/location stay allowed.
    if (palletId != null && !this.getPallet(palletId)) throw new Error(`Pallet id ${palletId} not found`);
    if (locationId != null && !this.getLocation(locationId)) throw new Error(`Location id ${locationId} not found`);
    // Unique-key duplicate (pieza bay-create-unique-duplicates, see createWarehouse).
    if (this.db.prepare(`SELECT id FROM inv_boxes WHERE code = ?`).get(code)) throw new Error(`Box code "${code}" is already taken.`);
    const info = this.db.prepare(`INSERT INTO inv_boxes (code, pallet_id, location_id, x, y, z) VALUES (?, ?, ?, ?, ?, ?)`).run(code, palletId, locationId, x, y, z);
    const row = this.db.prepare(`SELECT * FROM inv_boxes WHERE id = ?`).get(Number(info.lastInsertRowid)) as Record<string, unknown>;
    return { id: row.id as number, code: String(row.code), palletId: (row.pallet_id as number | null) ?? null, locationId: (row.location_id as number | null) ?? null, x: row.x as number, y: row.y as number, z: row.z as number };
  }

  getStockQty(itemId: number, locationId: number, palletId = 0, boxId = 0): number {
    const row = this.db.prepare(`SELECT quantity FROM inv_stock WHERE item_id = ? AND location_id = ? AND pallet_id = ? AND box_id = ?`).get(itemId, locationId, palletId, boxId) as { quantity: number } | undefined;
    return row?.quantity ?? 0;
  }

  listStock(locationId?: number): InvStockRow[] {
    const rows = (locationId
      ? this.db.prepare(
          `SELECT s.*, i.sku, i.name AS item_name, l.code AS location_code FROM inv_stock s
           JOIN inv_items i ON i.id = s.item_id JOIN inv_locations l ON l.id = s.location_id
           WHERE s.location_id = ? AND s.quantity > 0 ORDER BY l.code ASC, i.name ASC`,
        ).all(locationId)
      : this.db.prepare(
          `SELECT s.*, i.sku, i.name AS item_name, l.code AS location_code FROM inv_stock s
           JOIN inv_items i ON i.id = s.item_id JOIN inv_locations l ON l.id = s.location_id
           WHERE s.quantity > 0 ORDER BY l.code ASC, i.name ASC`,
        ).all()) as Record<string, unknown>[];
    return rows.map((r) => ({ id: r.id as number, itemId: r.item_id as number, sku: String(r.sku), itemName: String(r.item_name), locationId: r.location_id as number, locationCode: String(r.location_code), palletId: r.pallet_id as number, boxId: r.box_id as number, quantity: r.quantity as number }));
  }

  private adjustStock(itemId: number, locationId: number, palletId: number, boxId: number, delta: number) {
    if (delta === 0) return;
    const cur = this.getStockQty(itemId, locationId, palletId, boxId);
    const next = cur + delta;
    if (next < 0) throw new Error('Insufficient stock at the source location.');
    if (cur === 0 && next > 0) {
      this.db.prepare(`INSERT INTO inv_stock (item_id, location_id, pallet_id, box_id, quantity) VALUES (?, ?, ?, ?, ?)`).run(itemId, locationId, palletId, boxId, next);
    } else {
      this.db.prepare(`UPDATE inv_stock SET quantity = ? WHERE item_id = ? AND location_id = ? AND pallet_id = ? AND box_id = ?`).run(next, itemId, locationId, palletId, boxId);
    }
  }

  private logInvHistory(entityType: string, entityId: number, action: string, detail: string, username = '') {
    this.db.prepare(`INSERT INTO inv_history (entity_type, entity_id, action, detail, username) VALUES (?, ?, ?, ?, ?)`).run(entityType, entityId, action, detail, username);
  }

  recordMovement(m: { type: InvMovementType; itemId: number; quantity: number; fromLocationId?: number | null; toLocationId?: number | null; bolId?: number | null; rrNumber?: string; user?: string; note?: string }): InvMovement {
    // Input gate (pieza bay-movement-store-gate): this was the one live
    // write route whose pure input gate (validateMovementInput) ran only
    // in the IPC handler, never in the Store itself — measured against
    // the real Store, bypassing that handler stored a fractional
    // quantity (2.5) as fractional stock (SQLite keeps 2.5 in the
    // INTEGER column and the movement CHECK is only quantity > 0),
    // wrote a phantom movement row for an entry with no destination
    // and for a move from a location to itself, and let quantity 0 and
    // a bogus type fall only to raw SQLite CHECK errors. Every other
    // live route re-checks in the Store (references, unique keys, BOL
    // number); this route now applies its own already-existing gate
    // first, with the same messages the IPC layer shows. Valid
    // movements are unchanged.
    const inputErrors = validateMovementInput(m);
    if (inputErrors.length) throw new Error(inputErrors.join(' '));
    const item = this.getInvItem(m.itemId);
    if (!item) throw new Error(`Inventory item id ${m.itemId} not found`);
    if (m.bolId) {
      const bol = this.getBol(m.bolId);
      if (!bol) throw new Error(`BOL id ${m.bolId} not found`);
    }
    if (m.fromLocationId) {
      const from = this.getLocation(m.fromLocationId);
      if (!from) throw new Error(`Source location id ${m.fromLocationId} not found`);
    }
    if (m.toLocationId) {
      const to = this.getLocation(m.toLocationId);
      if (!to) throw new Error(`Destination location id ${m.toLocationId} not found`);
    }
    if (m.type !== 'entry' && m.fromLocationId) {
      const available = this.getStockQty(m.itemId, m.fromLocationId);
      if (available < m.quantity) {
        throw new Error(`Insufficient stock at the source location: have ${available}, need ${m.quantity}.`);
      }
    }
    const run = this.db.transaction(() => {
      if (m.type === 'entry' && m.toLocationId) this.adjustStock(m.itemId, m.toLocationId, 0, 0, m.quantity);
      if (m.type === 'exit' && m.fromLocationId) this.adjustStock(m.itemId, m.fromLocationId, 0, 0, -m.quantity);
      if (m.type === 'move' && m.fromLocationId && m.toLocationId) {
        this.adjustStock(m.itemId, m.fromLocationId, 0, 0, -m.quantity);
        this.adjustStock(m.itemId, m.toLocationId, 0, 0, m.quantity);
      }
      const info = this.db.prepare(
        `INSERT INTO inv_movements (type, item_id, quantity, from_location_id, to_location_id, bol_id, rr_number, user, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(m.type, m.itemId, m.quantity, m.fromLocationId ?? null, m.toLocationId ?? null, m.bolId ?? null, m.rrNumber ?? '', m.user ?? '', m.note ?? '');
      const id = Number(info.lastInsertRowid);
      const bol = m.bolId ? this.getBol(m.bolId) : null;
      this.logInvHistory('movement', id, m.type,
        `${m.type} ${m.quantity} x ${item.sku} (${item.name})` +
        (m.fromLocationId ? ` from location ${m.fromLocationId}` : '') +
        (m.toLocationId ? ` to location ${m.toLocationId}` : '') +
        (bol ? ` — BOL ${bol.bolNumber}` : '') +
        (m.rrNumber ? ` — RR ${m.rrNumber}` : ''), m.user ?? '');
      return id;
    });
    const id = run();
    const created = this.listMovements(1000).find((x) => x.id === id);
    if (!created) throw new Error('Failed to read back movement');
    return created;
  }

  listMovements(limit = 200): InvMovement[] {
    const rows = this.db.prepare(
      `SELECT mv.*, i.sku, i.name AS item_name, b.bol_number,
              fl.code AS from_code, tl.code AS to_code
       FROM inv_movements mv
       JOIN inv_items i ON i.id = mv.item_id
       LEFT JOIN bol_documents b ON b.id = mv.bol_id
       LEFT JOIN inv_locations fl ON fl.id = mv.from_location_id
       LEFT JOIN inv_locations tl ON tl.id = mv.to_location_id
       ORDER BY mv.created_at DESC, mv.id DESC LIMIT ?`,
    ).all(limit) as Record<string, unknown>[];
    return rows.map((r) => this.rowToMovement(r));
  }

  private rowToMovement(r: Record<string, unknown>): InvMovement {
    return { id: r.id as number, type: r.type as InvMovementType, itemId: r.item_id as number, sku: String(r.sku ?? ''), itemName: String(r.item_name ?? ''), quantity: r.quantity as number, fromLocationId: (r.from_location_id as number | null) ?? null, fromLocationCode: (r.from_code as string | null) ?? null, toLocationId: (r.to_location_id as number | null) ?? null, toLocationCode: (r.to_code as string | null) ?? null, bolId: (r.bol_id as number | null) ?? null, bolNumber: (r.bol_number as string | null) ?? null, rrNumber: String(r.rr_number ?? ''), user: String(r.user ?? ''), note: String(r.note ?? ''), createdAt: String(r.created_at ?? '') };
  }

  listInvHistory(limit = 200): InvHistoryEntry[] {
    const rows = this.db.prepare(`SELECT * FROM inv_history ORDER BY created_at DESC, id DESC LIMIT ?`).all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({ id: r.id as number, entityType: String(r.entity_type), entityId: r.entity_id as number, action: String(r.action), detail: String(r.detail ?? ''), username: String(r.username ?? ''), createdAt: String(r.created_at ?? '') }));
  }

  /** Search inventory by SKU / name / customer / project, and by RR number:
   *  an RR search finds BOL line items with that RR, the BOLs they belong to,
   *  and every inventory movement linked to those BOLs (or carrying that RR). */
  searchInventory(query: string): InventorySearchResult {
    const q = likeContains(query.trim());
    const items = this.listInvItems(query.trim());
    const bolRows = this.db.prepare(
      `SELECT DISTINCT b.id AS bol_id, b.bol_number, bi.rr_number FROM bol_items bi
       JOIN bol_documents b ON b.id = bi.bol_id WHERE bi.rr_number LIKE ? ESCAPE '\\' ORDER BY b.bol_number ASC`,
    ).all(q) as Record<string, unknown>[];
    const bols = bolRows.map((r) => ({ id: r.bol_id as number, bolNumber: String(r.bol_number), rrNumber: String(r.rr_number ?? '') }));
    const bolIds = [...new Set(bols.map((b) => b.id))];
    let movements: InvMovement[] = [];
    if (bolIds.length) {
      const placeholders = bolIds.map(() => '?').join(', ');
      const rows = this.db.prepare(
        `SELECT mv.*, i.sku, i.name AS item_name, b.bol_number, fl.code AS from_code, tl.code AS to_code
         FROM inv_movements mv JOIN inv_items i ON i.id = mv.item_id
         LEFT JOIN bol_documents b ON b.id = mv.bol_id
         LEFT JOIN inv_locations fl ON fl.id = mv.from_location_id
         LEFT JOIN inv_locations tl ON tl.id = mv.to_location_id
         WHERE mv.bol_id IN (${placeholders}) OR mv.rr_number LIKE ? ESCAPE '\\'
         ORDER BY mv.created_at DESC, mv.id DESC`,
      ).all(...bolIds, q) as Record<string, unknown>[];
      movements = rows.map((r) => this.rowToMovement(r));
    } else {
      const rows = this.db.prepare(
        `SELECT mv.*, i.sku, i.name AS item_name, b.bol_number, fl.code AS from_code, tl.code AS to_code
         FROM inv_movements mv JOIN inv_items i ON i.id = mv.item_id
         LEFT JOIN bol_documents b ON b.id = mv.bol_id
         LEFT JOIN inv_locations fl ON fl.id = mv.from_location_id
         LEFT JOIN inv_locations tl ON tl.id = mv.to_location_id
         WHERE mv.rr_number LIKE ? ESCAPE '\\' OR i.sku LIKE ? ESCAPE '\\'
         ORDER BY mv.created_at DESC, mv.id DESC`,
      ).all(q, q) as Record<string, unknown>[];
      movements = rows.map((r) => this.rowToMovement(r));
    }
    return { items, movements, bols };
  }

  // ---- Dashboard (Phase 8): one aggregated object, SQL-side. ----
  getDashboardStats(): DashboardStats {
    const today = new Date().toISOString().slice(0, 10);
    const weekAgo = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);
    const one = <T>(sql: string, ...args: unknown[]): T =>
      this.db.prepare(sql).get(...args) as T;
    const totalBols = one<{ n: number }>(`SELECT COUNT(*) AS n FROM bol_documents`).n;
    const bolsToday = one<{ n: number }>(`SELECT COUNT(*) AS n FROM bol_documents WHERE date = ?`, today).n;
    const bolsThisWeek = one<{ n: number }>(`SELECT COUNT(*) AS n FROM bol_documents WHERE date >= ?`, weekAgo).n;
    const totalStockUnits = one<{ n: number }>(`SELECT COALESCE(SUM(quantity), 0) AS n FROM inv_stock`).n;
    const distinctSkusInStock = one<{ n: number }>(
      `SELECT COUNT(DISTINCT item_id) AS n FROM inv_stock WHERE quantity > 0`).n;
    const locationsOccupied = one<{ n: number }>(
      `SELECT COUNT(DISTINCT location_id) AS n FROM inv_stock WHERE quantity > 0`).n;
    const locationsTotal = one<{ n: number }>(`SELECT COUNT(*) AS n FROM inv_locations`).n;
    const overCapacity = this.db.prepare(
      `SELECT l.code AS code, l.capacity AS capacity, COALESCE(SUM(s.quantity), 0) AS stockQty
       FROM inv_locations l LEFT JOIN inv_stock s ON s.location_id = l.id
       GROUP BY l.id HAVING l.capacity > 0 AND stockQty >= l.capacity ORDER BY l.code ASC`,
    ).all() as DashboardStats['overCapacity'];
    const zeroStockItems = this.db.prepare(
      `SELECT i.sku AS sku, i.name AS name FROM inv_items i
       LEFT JOIN inv_stock s ON s.item_id = i.id AND s.quantity > 0
       WHERE s.id IS NULL ORDER BY i.sku ASC`,
    ).all() as DashboardStats['zeroStockItems'];
    // Weekly BOL counts for the last 8 weeks (Mondays), zero-filled.
    const daily = this.db.prepare(
      `SELECT date, COUNT(*) AS count FROM bol_documents
       WHERE date >= date('now', '-55 days') GROUP BY date ORDER BY date ASC`,
    ).all() as { date: string; count: number }[];
    const byWeek = new Map<string, number>();
    for (const d of daily) {
      const w = weekStart(d.date);
      byWeek.set(w, (byWeek.get(w) ?? 0) + d.count);
    }
    const curMonday = weekStart(today);
    const weekly: DashboardStats['weekly'] = [];
    for (let i = 7; i >= 0; i--) {
      const monday = new Date(`${curMonday}T00:00:00Z`);
      monday.setUTCDate(monday.getUTCDate() - 7 * i);
      const label = monday.toISOString().slice(0, 10);
      weekly.push({ week: label, label, count: byWeek.get(label) ?? 0 });
    }
    const recentActivity = this.db.prepare(
      `SELECT id, 'bol' AS source, bol_number AS ref, action, detail, username, created_at FROM bol_history
       UNION ALL
       SELECT id, 'inventory' AS source, entity_type AS ref, action, detail, username, created_at FROM inv_history
       ORDER BY created_at DESC, id DESC LIMIT 8`,
    ).all() as Record<string, unknown>[];
    return {
      totalBols, bolsToday, bolsThisWeek, totalStockUnits, distinctSkusInStock,
      locationsOccupied, locationsTotal, overCapacity, zeroStockItems, weekly,
      recentActivity: recentActivity.map((r) => ({
        id: r.id as number,
        source: r.source as 'bol' | 'inventory',
        ref: String(r.ref ?? ''),
        action: String(r.action ?? ''),
        detail: String(r.detail ?? ''),
        username: String(r.username ?? ''),
        createdAt: String(r.created_at ?? ''),
      })),
    };
  }

  // ---- Reports (Phase 8): raw rows; grouping/summing lives in
  // src/shared/reports.ts so it is unit-testable without Electron. ----
  getReportBols(from: string, to: string): ReportBolRow[] {
    const rows = this.db.prepare(
      `SELECT b.id AS id, b.date AS date, COALESCE(c.name, '') AS customerName,
              COUNT(bi.id) AS itemCount, COALESCE(SUM(bi.quantity), 0) AS totalQty,
              GROUP_CONCAT(bi.weight, char(31)) AS weights
       FROM bol_documents b
       LEFT JOIN bol_items bi ON bi.bol_id = b.id
       LEFT JOIN customers c ON c.id = b.customer_id
       WHERE b.date BETWEEN ? AND ?
       GROUP BY b.id ORDER BY b.date ASC, b.id ASC`,
    ).all(from, to) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: r.id as number,
      date: String(r.date),
      customerName: String(r.customerName ?? ''),
      itemCount: r.itemCount as number,
      totalQty: r.totalQty as number,
      // char(31) (unit separator) joins the weights above: a comma is DATA
      // inside a weight ("1,200 lb"), so the old comma join/split cut it
      // into two weights ('1' and '200 lb') and reports totalled 201
      // instead of 1200.
      weights: r.weights == null ? [] : String(r.weights).split('\u001f'),
    }));
  }

  getReportMovements(from: string, to: string): ReportMovementRow[] {
    const rows = this.db.prepare(
      `SELECT mv.type AS type, i.sku AS sku, i.name AS name,
              mv.quantity AS quantity, date(mv.created_at) AS date
       FROM inv_movements mv JOIN inv_items i ON i.id = mv.item_id
       WHERE date(mv.created_at) BETWEEN ? AND ?
       ORDER BY mv.created_at ASC, mv.id ASC`,
    ).all(from, to) as Record<string, unknown>[];
    return rows.map((r) => ({
      type: r.type as ReportMovementRow['type'],
      sku: String(r.sku),
      name: String(r.name),
      quantity: r.quantity as number,
      date: String(r.date),
    }));
  }

  getReportInventory(): ReportInventoryResult {
    const rows = this.db.prepare(
      `SELECT i.id AS itemId, i.sku AS sku, i.name AS name, COALESCE(SUM(s.quantity), 0) AS totalQty,
              COUNT(DISTINCT CASE WHEN s.quantity > 0 THEN s.location_id END) AS locationsUsed
       FROM inv_items i LEFT JOIN inv_stock s ON s.item_id = i.id
       GROUP BY i.id ORDER BY i.name ASC`,
    ).all() as Record<string, unknown>[];
    // Distinct location ids per item (stock > 0 only), so the report summary
    // can count distinct locations across SKUs without double-counting a
    // location shared by two SKUs.
    const locRows = this.db.prepare(
      `SELECT item_id AS itemId, location_id AS locationId FROM inv_stock WHERE quantity > 0`,
    ).all() as Record<string, unknown>[];
    const idsByItem = new Map<number, number[]>();
    for (const lr of locRows) {
      const itemId = lr.itemId as number;
      const arr = idsByItem.get(itemId) ?? [];
      arr.push(lr.locationId as number);
      idsByItem.set(itemId, arr);
    }
    const palletCount = (this.db.prepare(`SELECT COUNT(*) AS n FROM inv_pallets`).get() as { n: number }).n;
    const boxCount = (this.db.prepare(`SELECT COUNT(*) AS n FROM inv_boxes`).get() as { n: number }).n;
    return {
      rows: rows.map((r) => ({
        sku: String(r.sku), name: String(r.name),
        totalQty: r.totalQty as number, locationsUsed: r.locationsUsed as number,
        locationIds: idsByItem.get(r.itemId as number) ?? [],
      })),
      palletCount, boxCount,
    };
  }

  /** Full JSON dump for backup. */
  dumpAll(): Record<string, unknown> {
    const out: Record<string, unknown> = { exportedAt: new Date().toISOString(), app: 'logistics-studio', version: 3 };
    const tables = ['bol_documents', 'bol_items', 'bol_history', 'settings', 'templates', 'users',
      ...Object.keys(CATALOG_TABLES), ...INVENTORY_TABLES];
    for (const t of tables) out[t] = this.db.prepare(`SELECT * FROM ${t}`).all();
    return out;
  }

  /** Restore from a JSON dump. Replaces all data. Runs in a transaction.
   *  Inventory tables are optional so pre-Phase-4 (v1) backups still restore.
   *  Deletes run child-first and inserts parent-first so FK constraints hold. */
  restoreAll(dump: Record<string, unknown>) {
    const required = ['bol_documents', 'bol_items', 'bol_history', 'settings', 'templates',
      ...Object.keys(CATALOG_TABLES)];
    for (const t of required) {
      if (!Array.isArray(dump[t])) throw new Error(`Backup is missing table "${t}"`);
    }
    // The required tables above reject a non-array value outright,
    // but the OPTIONAL inventory tables never got that check -
    // measured against the real Store (pieza
    // bay-restore-optional-table-shape): a backup whose warehouses
    // value was the TEXT 'garbage' restored with NO error at all,
    // and because invRows()/present() treat a non-array as absent,
    // the destination kept its OWN warehouse while every other table
    // was replaced from the backup - a silent mix of two datasets
    // presented as a successful restore; an inv_stock object, a null
    // inv_history and a numeric inv_movements behaved the same way.
    // A pre-Phase-4 (v1) backup OMITS these keys entirely and must
    // keep restoring, so only a PRESENT non-array value rejects,
    // here, BEFORE the transaction opens, with the table named.
    // The users table stays out (security fence of this route).
    for (const t of INVENTORY_TABLES) {
      if (dump[t] !== undefined && !Array.isArray(dump[t])) {
        throw new Error(`Backup rejected: table "${t}" in backup must be an array of rows.`);
      }
    }
    // The settings table carries the whole AppSettings object as JSON
    // text in its 'app' row. Inserting it verbatim would bypass every
    // gate settings:set applies (brandName, numbering, print, company,
    // backups, display) — and a value that is not valid JSON, or whose
    // company name is not text, makes every later getSettings throw.
    // Run the same gates here, BEFORE the transaction opens, so a
    // rejected backup leaves the destination untouched. Other settings
    // keys are inert (only 'app' is ever read) and stay untouched.
    // The gate below reaches only the 'app' row's value, but a
    // settings row's SHAPE was never checked - measured against the
    // real Store (pieza bay-restore-settings-row-shape): a row with
    // a key but NO value fell only to the raw "NOT NULL constraint
    // failed: settings.value" inside the transaction, a row with a
    // NUMERIC key or a numeric value on a non-'app' key restored
    // with NO error and was stored by SQLite TEXT affinity as text
    // ('123' / '12345'), and an EMPTY row was silently dropped by
    // the insert loop (a column-less row is skipped) while the
    // restore reported success. The house writes exactly one
    // settings shape (the seed and setSettings): a text key with a
    // text value. Require that shape for EVERY settings row here,
    // BEFORE the transaction opens; a non-'app' key with a proper
    // text key/value stays allowed (inert, as before), and for the
    // 'app' row the value message below is the one it always had.
    for (const row of dump.settings as Record<string, unknown>[]) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
      if (typeof row.key !== 'string' || row.key === '') {
        throw new Error('Backup rejected: settings row key must be text.');
      }
      if (typeof row.value !== 'string') {
        throw new Error(`Backup rejected: settings "${row.key}" value must be text.`);
      }
      if (row.key !== 'app') continue;
      let parsedSettings: unknown;
      try {
        parsedSettings = JSON.parse(row.value);
      } catch {
        throw new Error('Backup rejected: settings "app" value is not valid JSON.');
      }
      const settingsErrors = validateAppSettings(parsedSettings);
      if (settingsErrors.length) {
        throw new Error(`Backup rejected: invalid settings in backup: ${settingsErrors.join(' ')}`);
      }
    }
    // The loop above checks every settings row's SHAPE and the
    // 'app' row's CONTENT when it is there, but never that an
    // 'app' row is PRESENT at all — measured against the real
    // Store (pieza bay-restore-settings-app-row): a backup whose
    // settings were an empty array, whose only row's key was
    // padded (' app '), renamed ('config') or uppercased
    // ('APP'), or which carried only an inert key, restored with
    // NO rejection, and because the insert loop deletes the
    // destination's settings first, the destination silently
    // fell back to the DEFAULT settings (getSettings reads only
    // the exact 'app' key and reseeds the defaults when it is
    // absent) — a restore that reports success while discarding
    // every setting the backup was supposed to carry. The house
    // writes exactly one settings shape: the seed and
    // saveSettings write only the 'app' key, so every backup
    // dumpAll produces carries that row. Require it here,
    // BEFORE the transaction opens, the same presence treatment
    // the templates gate below gives every base template key;
    // extra non-'app' keys stay allowed (inert, as above).
    const hasAppSettingsRow = (dump.settings as Record<string, unknown>[]).some(
      (row) => !!row && typeof row === 'object' && !Array.isArray(row) && row.key === 'app',
    );
    if (!hasAppSettingsRow) {
      throw new Error('Backup rejected: settings "app" row is missing from the backup.');
    }

    // The same bypass existed for CONTENT: the column whitelist below
    // checks only the SHAPE of the other tables, so a crafted or corrupt
    // backup restored BOLs and catalog records that the normal write
    // routes (createBol / createCatalog, behind validateBol /
    // validateCatalogRecord) would never accept — measured against the
    // real Store: a garbage template, the impossible date 2026-02-30, a
    // fractional quantity 2.5, a garbage line weight, customer_id -3, a
    // bad materials SKU, a bad address ZIP and a bad customer email all
    // restored verbatim and read back verbatim. Run those same
    // validators here, BEFORE the transaction opens, so a rejected
    // backup leaves the destination untouched. BOL rows are mapped
    // snake_case -> BolDocument exactly as rowToBol reads them, with
    // their bol_items grouped by bol_id; catalog rows already use the
    // validator's snake_case shape. Inventory tables keep only the
    // whitelist: their validators take UI-shaped inputs, not row shape,
    // and no consumer damage from a restored inventory row is measured.
    const itemsByBol = new Map<unknown, Record<string, unknown>[]>();
    if (Array.isArray(dump.bol_items)) {
      for (const it of dump.bol_items as Record<string, unknown>[]) {
        if (!it || typeof it !== 'object' || Array.isArray(it)) continue;
        const list = itemsByBol.get(it.bol_id) ?? [];
        list.push(it);
        itemsByBol.set(it.bol_id, list);
      }
    }
    for (const row of dump.bol_documents as Record<string, unknown>[]) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
      const doc = {
        bolNumber: String(row.bol_number ?? ''),
        template: row.template as BolDocument['template'],
        date: String(row.date ?? ''),
        shipFrom: String(row.ship_from ?? ''),
        deliveryAddress: String(row.delivery_address ?? ''),
        requestBy: String(row.request_by ?? ''),
        receiverName: String(row.receiver_name ?? ''),
        receiverDate: String(row.receiver_date ?? ''),
        customerId: (row.customer_id as number | null) ?? null,
        projectId: (row.project_id as number | null) ?? null,
        items: (itemsByBol.get(row.id) ?? []).map((it) => ({
          quantity: it.quantity as number,
          modelDescription: String(it.model_description ?? ''),
          rrNumber: String(it.rr_number ?? ''),
          weight: String(it.weight ?? ''),
        })),
      };
      const bolErrors = [...validateBol(doc), ...validateBolDocumentRecord(row)];
      if (bolErrors.length) {
        throw new Error(`Backup rejected: invalid BOL in backup: ${bolErrors.join(' ')}`);
      }
    }
    // The same bypass existed for the bol_items rows themselves,
    // which the gate above reaches only through each document's
    // mapped items (quantity / description / rr / weight): their
    // checklist flags, position and bol_id stayed whitelist-only —
    // measured against the real Store, a found of 2 / -1 / the
    // TEXT 'false', a picked of 'garbage' and a loaded of 1.5 all
    // restored verbatim and read back as checked (rowToBol maps
    // the flags through Boolean(...)), a position of -1 moved
    // its line before the first line, and a null flag / position
    // or an orphan bol_id fell only to raw NOT NULL / FOREIGN KEY
    // errors inside the transaction. Run validateBolItemRecord
    // here, BEFORE the transaction opens, and reject an item
    // whose bol_id matches no document IN THE BACKUP too:
    // bol_items declares FOREIGN KEY ... ON DELETE CASCADE, so
    // unlike the history tables an item can never legitimately
    // outlive its document — an orphan is corruption, not data.
    const bolDocIds = new Set<unknown>(
      (dump.bol_documents as Record<string, unknown>[]).map((r) => (r && typeof r === 'object' ? r.id : undefined)),
    );
    for (const row of dump.bol_items as Record<string, unknown>[]) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
      const itemErrors = [...validateBolItemRecord(row), ...validateBolItemTextRecord(row)];
      if (!itemErrors.length && !bolDocIds.has(row.bol_id)) {
        itemErrors.push('BOL item bol id must match a BOL document in the backup.');
      }
      if (itemErrors.length) {
        throw new Error(`Backup rejected: invalid BOL item in backup: ${itemErrors.join(' ')}`);
      }
    }
    // The catalog gate below validates each row's SHAPE, but not the
    // one catalog REFERENCE: measured against the real Store (pieza
    // bay-restore-project-customer-reference), a project whose
    // customer_id matched no customer in the backup fell only to a
    // raw "FOREIGN KEY constraint failed" inside the transaction.
    // projects declares FOREIGN KEY (customer_id) REFERENCES
    // customers(id) with no cascade, and deleting a customer a
    // project references fails with that same FK error, so no backup
    // the house produces can carry a dangling project customer.
    // Require it to match a customer IN THE BACKUP, the same
    // treatment the stock, movement and structure gates give their
    // references; a null / '' customer_id is the unassigned state
    // the Catalogs form itself writes and stays allowed. The BOL
    // documents' customer_id / project_id are deliberately NOT
    // gated here: bol_documents declares no foreign key for them,
    // and deleting a customer or project a BOL references succeeds
    // and leaves the BOL pointing at the deleted row (measured in
    // the same probe) - a BOL is a historical document, so a house
    // backup can legitimately carry those ids dangling.
    const catalogCustomerIds = new Set<number>(
      (Array.isArray(dump.customers) ? (dump.customers as Record<string, unknown>[]) : [])
        .map((r) => (r && typeof r === 'object' ? Number(r.id) : NaN))
        .filter((n) => Number.isFinite(n)),
    );
    for (const kind of Object.keys(CATALOG_TABLES) as CatalogKind[]) {
      if (!Array.isArray(dump[kind])) continue;
      for (const row of dump[kind] as Record<string, unknown>[]) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
        const catErrors = [...validateCatalogRecord(kind, row), ...validateCatalogTextRecord(kind, row)];
        if (!catErrors.length && kind === 'projects') {
          const custId = row.customer_id;
          if (custId !== undefined && custId !== null && custId !== ''
            && !catalogCustomerIds.has(Number(custId))) {
            catErrors.push('projects: customer_id must match a customer in the backup.');
          }
        }
        if (catErrors.length) {
          throw new Error(`Backup rejected: invalid catalog record in backup: ${catErrors.join(' ')}`);
        }
      }
    }
    // The same bypass existed for INVENTORY, which the content gate above
    // left only with the whitelist: measured against the real Store, a
    // warehouse with width -5 or a blank name, a location with code
    // 'bad code!', capacity 2.5 or -5, or a code that disagrees with its
    // own zone/aisle/shelf/position, an item with SKU 'bad sku!', a
    // garbage weight or an empty name, a movement with quantity 2.5 and
    // a pallet with a non-numeric x all restored verbatim and read back
    // verbatim — every one rejected by the normal create routes. (Five
    // more corrupt values — warehouse_id -3, movement item_id -3 and
    // type 'teleport', pallet location_id -3, box pallet_id 2.5 — were
    // stopped only by raw FK/CHECK errors inside the transaction; the
    // gates below reject them up front with the routes' own messages.)
    // Run the create routes' validators here, BEFORE the transaction
    // opens, mapping each row snake_case -> the validator's input shape
    // exactly as the BOL gate above maps its rows. Inventory tables are
    // OPTIONAL in a backup (pre-Phase-4 dumps omit them), so an absent
    // table is skipped, never rejected. inv_history and inv_stock
    // get their own gates further below
    // (bay-restore-history-validation / bay-restore-stock-validation).
    const invRows = (t: string): Record<string, unknown>[] =>
      (Array.isArray(dump[t]) ? (dump[t] as Record<string, unknown>[]) : []);
    for (const row of invRows('warehouses')) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
      const whErrors = [...validateWarehouseDims({
        name: row.name as string, widthM: row.width_m as number,
        depthM: row.depth_m as number, heightM: row.height_m as number,
      }), ...validateWarehouseTextRecord(row), ...validateWarehouseNameRecord(row)];
      if (whErrors.length) {
        throw new Error(`Backup rejected: invalid warehouse in backup: ${whErrors.join(' ')}`);
      }
    }
    // The location gate below validates each row's SHAPE, but not its
    // warehouse REFERENCE - measured against the real Store (pieza
    // bay-restore-structure-references), a location whose warehouse_id
    // matched no warehouse in the backup fell only to a raw "FOREIGN KEY
    // constraint failed" inside the transaction, and the same held for a
    // pallet's location_id and a box's pallet_id / location_id. Those
    // foreign keys declare no cascade, so a referenced warehouse,
    // location or pallet can never be deleted afterwards: no backup the
    // house produces can carry one dangling. Require every structure
    // reference to match a row IN THE BACKUP, the same treatment the
    // stock and movement gates give their references; a null pallet/box
    // link is the unassigned state the house itself writes and stays
    // allowed. When the parent table is absent from the dump (legacy
    // partial backups), that check is skipped rather than guessed.
    const locWarehouseIds = Array.isArray(dump.warehouses)
      ? new Set<unknown>(invRows('warehouses').map((r) => (r && typeof r === 'object' ? r.id : undefined)))
      : null;
    for (const row of invRows('inv_locations')) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
      const locErrors: string[] = [...validateLocationCode(row.code), ...validateLocationCodeRecord(row), ...validateLocationTextRecord(row)];
      if (!Number.isInteger(row.warehouse_id) || (row.warehouse_id as number) <= 0) {
        locErrors.push('A valid warehouse is required.');
      }
      locErrors.push(...validateLocationCapacity(row.capacity));
      // Explicit null is NOT absent (pieza
      // bay-restore-explicit-null-notnull): validateLocationCapacity
      // is the input gate, where null means "no limit given", but a
      // present null in a backup is bound by the restore insert and
      // fell only to the raw "NOT NULL constraint failed:
      // inv_locations.capacity" error — measured against the real
      // Store. Reject it here with the capacity message; only a
      // truly absent capacity falls to the schema default (0).
      if (row.capacity === null) {
        locErrors.push('Location capacity must be a whole number of 0 or more (0 means no limit).');
      }
      if (locWarehouseIds && Number.isInteger(row.warehouse_id) && (row.warehouse_id as number) > 0
        && !locWarehouseIds.has(row.warehouse_id)) {
        locErrors.push('Location warehouse id must match a warehouse in the backup.');
      }
      const parsedLoc = parseLocationCode(String(row.code ?? ''));
      if (parsedLoc && (parsedLoc.aisle !== row.aisle || parsedLoc.shelf !== row.shelf
        || parsedLoc.position !== row.position
        || parsedLoc.zone !== String(row.zone ?? '').toUpperCase())) {
        locErrors.push('Location code does not match its zone/aisle/shelf/position.');
      }
      for (const k of ['x', 'y', 'z'] as const) {
        if (typeof row[k] !== 'number' || !Number.isFinite(row[k] as number)) {
          locErrors.push(`Location ${k} coordinate must be a number.`);
        }
      }
      if (locErrors.length) {
        throw new Error(`Backup rejected: invalid location in backup: ${locErrors.join(' ')}`);
      }
    }
    for (const row of invRows('inv_items')) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
      const itemErrors = [...validateInvItem({
        sku: row.sku as string, name: row.name as string, weight: row.weight as string,
      }), ...validateInvItemRecord(row), ...validateInvItemSkuRecord(row), ...validateInvItemNameRecord(row)];
      if (itemErrors.length) {
        throw new Error(`Backup rejected: invalid inventory item in backup: ${itemErrors.join(' ')}`);
      }
    }
    // The per-row gate above validates each movement's SHAPE, but not
    // its REFERENCES — measured against the real Store (pieza
    // bay-restore-movement-references), a movement whose item_id,
    // from_location_id, to_location_id or bol_id matched no row in the
    // backup fell only to a raw "FOREIGN KEY constraint failed" inside
    // the transaction, with no message saying which reference dangles.
    // The normal write route (recordMovement) checks every one of
    // those references against the live database before inserting, and
    // the schema's foreign keys (no cascade on inv_movements) mean a
    // referenced item, location or BOL can never be deleted afterwards,
    // so no backup the house produces can carry a dangling movement
    // reference. Require every reference to match a row IN THE BACKUP,
    // the same treatment the stock gate gives its references; a null
    // from/to/bol is the unlinked state recordMovement itself writes
    // and stays allowed (validateMovementInput decides which links
    // each movement type must carry).
    const movItemIds = new Set<unknown>(invRows('inv_items').map((r) => (r && typeof r === 'object' ? r.id : undefined)));
    const movLocationIds = new Set<unknown>(invRows('inv_locations').map((r) => (r && typeof r === 'object' ? r.id : undefined)));
    for (const row of invRows('inv_movements')) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
      const movErrors = [...validateMovementInput({
        type: row.type as 'entry' | 'exit' | 'move',
        itemId: row.item_id as number, quantity: row.quantity as number,
        fromLocationId: (row.from_location_id as number | null) ?? null,
        toLocationId: (row.to_location_id as number | null) ?? null,
        bolId: (row.bol_id as number | null) ?? null,
      }), ...validateMovementRecord(row)];
      if (!movErrors.length) {
        if (!movItemIds.has(row.item_id)) {
          movErrors.push('Movement item id must match an inventory item in the backup.');
        }
        const movFromId = (row.from_location_id as number | null | undefined) ?? null;
        if (movFromId !== null && !movLocationIds.has(movFromId)) {
          movErrors.push('Movement source location id must match a location in the backup.');
        }
        const movToId = (row.to_location_id as number | null | undefined) ?? null;
        if (movToId !== null && !movLocationIds.has(movToId)) {
          movErrors.push('Movement destination location id must match a location in the backup.');
        }
        const movBolId = (row.bol_id as number | null | undefined) ?? null;
        if (movBolId !== null && !bolDocIds.has(movBolId)) {
          movErrors.push('Movement BOL id must match a BOL document in the backup.');
        }
      }
      if (movErrors.length) {
        throw new Error(`Backup rejected: invalid movement in backup: ${movErrors.join(' ')}`);
      }
    }
    const structLocationIds = Array.isArray(dump.inv_locations)
      ? new Set<unknown>(invRows('inv_locations').map((r) => (r && typeof r === 'object' ? r.id : undefined)))
      : null;
    const structPalletIds = Array.isArray(dump.inv_pallets)
      ? new Set<unknown>(invRows('inv_pallets').map((r) => (r && typeof r === 'object' ? r.id : undefined)))
      : null;
    for (const row of invRows('inv_pallets')) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
      const palletErrors: string[] = [];
      if (typeof row.code !== 'string' || !row.code.trim()) palletErrors.push('Pallet code is required.');
      palletErrors.push(...validatePalletBoxCodeRecord(row, 'Pallet'));
      palletErrors.push(...validateFiniteCoords('Pallet', row.x, row.y, row.z));
      palletErrors.push(...validateOptionalPositiveId('Pallet location id', row.location_id));
      if (structLocationIds && Number.isInteger(row.location_id) && (row.location_id as number) > 0
        && !structLocationIds.has(row.location_id)) {
        palletErrors.push('Pallet location id must match a location in the backup.');
      }
      if (palletErrors.length) {
        throw new Error(`Backup rejected: invalid pallet in backup: ${palletErrors.join(' ')}`);
      }
    }
    for (const row of invRows('inv_boxes')) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
      const boxErrors: string[] = [];
      if (typeof row.code !== 'string' || !row.code.trim()) boxErrors.push('Box code is required.');
      boxErrors.push(...validatePalletBoxCodeRecord(row, 'Box'));
      boxErrors.push(...validateFiniteCoords('Box', row.x, row.y, row.z));
      boxErrors.push(...validateOptionalPositiveId('Box pallet id', row.pallet_id));
      boxErrors.push(...validateOptionalPositiveId('Box location id', row.location_id));
      if (structPalletIds && Number.isInteger(row.pallet_id) && (row.pallet_id as number) > 0
        && !structPalletIds.has(row.pallet_id)) {
        boxErrors.push('Box pallet id must match a pallet in the backup.');
      }
      if (structLocationIds && Number.isInteger(row.location_id) && (row.location_id as number) > 0
        && !structLocationIds.has(row.location_id)) {
        boxErrors.push('Box location id must match a location in the backup.');
      }
      if (boxErrors.length) {
        throw new Error(`Backup rejected: invalid box in backup: ${boxErrors.join(' ')}`);
      }
    }
    // The same bypass existed for inv_stock, the one inventory table
    // the gates above left whitelist-only: measured against the real
    // Store, a quantity of 2.5 and the TEXT 'garbage', a pallet_id of
    // -1 and of 2.5 and a box_id of 'garbage' all restored verbatim
    // and read back verbatim (the quantity CHECK passes for text and
    // the pallet/box columns have no foreign key), while a quantity
    // of -5, an item_id of -3 or 2.5, a location_id of 'garbage' and
    // a duplicated stock tuple fell only to raw CHECK / FOREIGN KEY /
    // UNIQUE errors inside the transaction. Run validateStockRecord
    // here, BEFORE the transaction opens, and reject a repeated
    // (item, location, pallet, box) tuple with a clear message too,
    // so a rejected backup leaves the destination untouched.
    // The per-row gate also left the stock row's REFERENCES unchecked —
    // measured against the real Store (pieza
    // bay-restore-stock-references), a stock row whose pallet_id or
    // box_id matched no pallet/box restored verbatim and read back
    // verbatim through listStock (those two columns declare no FOREIGN
    // KEY, and the house's only stock writer, adjustStock via
    // recordMovement, always writes 0/0, so no backup the house
    // produces can carry a dangling pallet/box id), while an item_id or
    // location_id matching nothing fell only to a raw "FOREIGN KEY
    // constraint failed" inside the transaction. Require every
    // reference to match a row IN THE BACKUP, the same treatment the
    // bol_items gate gives an orphan bol_id; pallet/box 0 (or absent)
    // is the unassigned sentinel the house itself writes and stays
    // allowed.
    const stockItemIds = new Set<unknown>(invRows('inv_items').map((r) => (r && typeof r === 'object' ? r.id : undefined)));
    const stockLocationIds = new Set<unknown>(invRows('inv_locations').map((r) => (r && typeof r === 'object' ? r.id : undefined)));
    const stockPalletIds = new Set<unknown>(invRows('inv_pallets').map((r) => (r && typeof r === 'object' ? r.id : undefined)));
    const stockBoxIds = new Set<unknown>(invRows('inv_boxes').map((r) => (r && typeof r === 'object' ? r.id : undefined)));
    const seenStockKeys = new Set<string>();
    for (const row of invRows('inv_stock')) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
      const stockKey = JSON.stringify([row.item_id, row.location_id, row.pallet_id ?? 0, row.box_id ?? 0]);
      if (seenStockKeys.has(stockKey)) {
        throw new Error('Backup rejected: invalid stock row in backup: Stock rows must be unique per item/location/pallet/box.');
      }
      seenStockKeys.add(stockKey);
      const stockErrors = validateStockRecord(row);
      if (stockErrors.length) {
        throw new Error(`Backup rejected: invalid stock row in backup: ${stockErrors.join(' ')}`);
      }
      if (!stockItemIds.has(row.item_id)) {
        throw new Error('Backup rejected: invalid stock row in backup: Stock item id must match an inventory item in the backup.');
      }
      if (!stockLocationIds.has(row.location_id)) {
        throw new Error('Backup rejected: invalid stock row in backup: Stock location id must match a location in the backup.');
      }
      const stockPalletId = (row.pallet_id as number | null | undefined) ?? 0;
      if (stockPalletId !== 0 && !stockPalletIds.has(stockPalletId)) {
        throw new Error('Backup rejected: invalid stock row in backup: Stock pallet id must match a pallet in the backup.');
      }
      const stockBoxId = (row.box_id as number | null | undefined) ?? 0;
      if (stockBoxId !== 0 && !stockBoxIds.has(stockBoxId)) {
        throw new Error('Backup rejected: invalid stock row in backup: Stock box id must match a box in the backup.');
      }
    }
    // The same bypass existed for TEMPLATES, the one required table the
    // gates above left whitelist-only: measured against the real Store,
    // a template with key 'garbage', a blank or whitespace name, a
    // fields_json of 'not json{{{', a non-list, an empty list, a field
    // missing its label/required, a 'required' of 'yes', duplicate field
    // keys, a flag of 2 and a flag stored as the TEXT 'false' (which
    // Settings reads as truthy, i.e. "Yes") all restored verbatim and
    // read back verbatim; a duplicated template key fell only to the
    // raw PRIMARY KEY error inside the transaction. Run
    // validateTemplateRecord here, BEFORE the transaction opens, and
    // reject a repeated key with a clear message too, so a rejected
    // backup leaves the destination untouched.
    const seenTemplateKeys = new Set<unknown>();
    for (const row of dump.templates as Record<string, unknown>[]) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
      if (seenTemplateKeys.has(row.key)) {
        throw new Error(`Backup rejected: invalid template in backup: Template keys must be unique in the backup.`);
      }
      seenTemplateKeys.add(row.key);
      const tplErrors = validateTemplateRecord(row);
      if (tplErrors.length) {
        throw new Error(`Backup rejected: invalid template in backup: ${tplErrors.join(' ')}`);
      }
    }
    // The per-row gate above still let a backup carrying only a SUBSET
    // of the templates through (pieza bay-restore-templates-complete-set):
    // measured against the real Store, a backup whose templates array
    // held only the valid 'warehouse' row restored with no error and
    // left the destination with 1 of the 7 templates (an empty array
    // left 0), and updateTemplate('delivery', ...) then failed with
    // "Template delivery not found" — the restore transaction deletes
    // every template row and inserts only what the backup carries,
    // and nothing re-seeds afterwards. The templates table is a fixed
    // seeded set: the Store seeds exactly the BASE_TEMPLATES keys on
    // creation and no route deletes a template, so no backup the house
    // itself produces can be missing one. Require the complete set
    // here, BEFORE the transaction opens, so a rejected backup leaves
    // the destination untouched.
    for (const t of BASE_TEMPLATES) {
      if (!seenTemplateKeys.has(t.key)) {
        throw new Error(`Backup rejected: invalid template in backup: Template "${t.key}" is missing from the backup.`);
      }
    }
    // The same bypass existed for the two HISTORY tables, the last
    // tables restoreAll left whitelist-only: measured against the
    // real Store, a bol_history row with bol_id 2.5 / -3 / 'garbage',
    // a blank bol_number or action, and numeric text fields (stored
    // by SQLite TEXT affinity as '123.0'), and an inv_history row
    // with a blank entity_type, an entity_id of 2.5 / -3 / 'garbage'
    // or a blank action, all restored verbatim and read back
    // verbatim through listHistory / listInvHistory and the
    // dashboard recent-activity feed; null key fields fell only to
    // raw NOT NULL errors inside the transaction. Run
    // validateBolHistoryRecord / validateInvHistoryRecord here,
    // BEFORE the transaction opens, so a rejected backup leaves the
    // destination untouched. bol_history is a required table;
    // inv_history is optional (pre-Phase-4 dumps omit it), so an
    // absent inv_history is skipped, never rejected.
    for (const row of dump.bol_history as Record<string, unknown>[]) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
      const bolHistErrors = [...validateBolHistoryRecord(row), ...validateBolHistoryActionRecord(row)];
      if (bolHistErrors.length) {
        throw new Error(`Backup rejected: invalid BOL history row in backup: ${bolHistErrors.join(' ')}`);
      }
    }
    for (const row of invRows('inv_history')) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
      const invHistErrors = [...validateInvHistoryRecord(row), ...validateInvHistoryActionRecord(row)];
      if (invHistErrors.length) {
        throw new Error(`Backup rejected: invalid inventory history row in backup: ${invHistErrors.join(' ')}`);
      }
    }
    // The per-row gates above validate each row on its own, but a
    // backup can still carry the SAME unique value twice — measured
    // against the real Store (pieza bay-restore-duplicate-unique-keys),
    // a duplicated bol_number, location code, item SKU, pallet code or
    // row id all passed every per-row gate and fell only to a raw
    // "UNIQUE constraint failed: ..." error inside the transaction.
    // Templates (key) and inv_stock (tuple) already reject duplicates
    // up front with a clear message; extend that same treatment here,
    // BEFORE the transaction opens, to every unique key the schema
    // declares and to the primary-key id of every restored table, so a
    // rejected backup leaves the destination untouched and says what
    // is duplicated. The users table stays out (security fence of this
    // route: account rows are never gated here).
    // The duplicate loop below checks that a present row id does not
    // repeat, but never its SHAPE - measured against the real Store
    // (pieza bay-restore-row-id-shape): a customer id of -3 and of 0
    // restored WITHOUT rejection and read back verbatim (every id the
    // house writes comes from AUTOINCREMENT, so it is always >= 1; no
    // backup the house produces can carry a zero or negative id),
    // while a TEXT id ('garbage') and a fractional id (2.5) fell only
    // to the raw "datatype mismatch" inside the transaction, naming
    // neither the table nor the row. Require a present id to be a
    // positive integer here, BEFORE the transaction opens, with the
    // table named; an absent / null id stays valid (the restore
    // insert binds only present columns and AUTOINCREMENT assigns
    // one, as legacy partial dumps rely on).
    const dupTables = [...required, ...INVENTORY_TABLES, ...Object.keys(CATALOG_TABLES)];
    for (const t of dupTables) {
      const seenIds = new Set<unknown>();
      for (const row of invRows(t)) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
        if (row.id === undefined || row.id === null) continue;
        if (!Number.isInteger(row.id) || (row.id as number) <= 0) {
          throw new Error(`Backup rejected: invalid row in backup: Table "${t}" row id must be a positive integer.`);
        }
        if (seenIds.has(row.id)) {
          throw new Error(`Backup rejected: invalid row in backup: Table "${t}" has a duplicated id ${String(row.id)} in the backup.`);
        }
        seenIds.add(row.id);
      }
    }
    // warehouses.name is the one schema UNIQUE key the list below
    // originally missed (pieza bay-restore-warehouse-name-duplicate):
    // measured against the real Store, two warehouses sharing a name
    // passed every per-row gate (validateWarehouseDims checks each
    // row alone) and fell only to the raw "UNIQUE constraint failed:
    // warehouses.name" inside the transaction; the normal route
    // cannot produce such a backup either (createWarehouse with the
    // same name fails with that same raw error). The comparison is
    // exact, like SQLite's own UNIQUE on this column: a case variant
    // ('main warehouse' vs 'Main Warehouse') is a different name to
    // the schema and restores today, so it must keep restoring.
    const uniqueKeys: [string, string, string][] = [
      ['warehouses', 'name', 'Warehouse name'],
      ['bol_documents', 'bol_number', 'BOL number'],
      ['settings', 'key', 'Settings key'],
      ['inv_locations', 'code', 'Location code'],
      ['inv_items', 'sku', 'Inventory item SKU'],
      ['inv_pallets', 'code', 'Pallet code'],
      ['inv_boxes', 'code', 'Box code'],
    ];
    for (const [t, col, label] of uniqueKeys) {
      const seenVals = new Set<unknown>();
      for (const row of invRows(t)) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
        const v = row[col];
        if (v === undefined || v === null) continue;
        if (seenVals.has(v)) {
          throw new Error(`Backup rejected: invalid row in backup: ${label} "${String(v)}" is duplicated in the backup.`);
        }
        seenVals.add(v);
      }
    }
    // The per-row gate above validates each item's position on its
    // own (a whole number of 0 or more), but never the SET of
    // positions within one BOL — measured against the real Store
    // (pieza bay-restore-bol-item-position-set), a second line
    // carrying position 0, a third line carrying position 5 and two
    // lines carrying NO position (both falling to the schema
    // DEFAULT 0) all restored with NO rejection and were stored
    // verbatim as 0/0/2, 0/1/5 and 0/0/0. The house writes exactly
    // one position set per BOL: insertItems is the only writer of
    // bol_items.position and stores each line's zero-based index
    // (items.forEach((it, idx) => ... idx)), so a BOL with n lines
    // always carries exactly 0..n-1 — and rowToBol reads the lines
    // back ORDER BY position, so the stored set IS the printed
    // order's declared source. Require that exact set here, BEFORE
    // the transaction opens, with the row's EFFECTIVE position
    // (an absent position binds the schema default 0 at insert,
    // exactly as the stored rows above measured; a null position
    // is already rejected by validateBolItemRecord in the loop
    // above). Orphan rows never reach this check: the loop above
    // already rejected any bol_id matching no document.
    const positionsByBol = new Map<unknown, number[]>();
    for (const row of dump.bol_items as Record<string, unknown>[]) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
      const list = positionsByBol.get(row.bol_id) ?? [];
      list.push((row.position as number | null | undefined) ?? 0);
      positionsByBol.set(row.bol_id, list);
    }
    for (const [bolId, positions] of positionsByBol) {
      const sorted = [...positions].sort((x, y) => x - y);
      const exact = sorted.every((p, i) => p === i);
      if (!exact) {
        throw new Error(`Backup rejected: invalid BOL item in backup: BOL item positions for BOL id ${String(bolId)} must be exactly 0 to ${positions.length - 1} with no duplicates or gaps.`);
      }
    }
    const present = (t: string) => Array.isArray(dump[t]);
    // Parent-first insert order.
    const insertOrder = ['settings', 'templates', 'users', 'warehouses', 'inv_locations', 'inv_items',
      'inv_pallets', 'inv_boxes', 'bol_documents', 'bol_items', 'bol_history',
      'inv_stock', 'inv_movements', 'inv_history', ...Object.keys(CATALOG_TABLES)];
    // Phase 8: column whitelist from the LIVE schema. Column names in a
    // backup file are untrusted input — interpolating them into INSERT would
    // let a crafted backup run arbitrary SQL. Any key that is not a real
    // column of the target table rejects the whole restore (transaction).
    const allowed = new Map<string, Set<string>>();
    for (const t of insertOrder) {
      const cols = this.db.prepare(`PRAGMA table_info("${t}")`).all() as { name: string }[];
      allowed.set(t, new Set(cols.map((c) => c.name)));
    }
    const run = this.db.transaction(() => {
      for (const t of [...insertOrder].reverse()) {
        if (present(t)) this.db.exec(`DELETE FROM ${t}`);
      }
      for (const t of insertOrder) {
        if (!present(t)) continue;
        const rows = dump[t] as Record<string, unknown>[];
        const colsAllowed = allowed.get(t)!;
        for (const row of rows) {
          if (!row || typeof row !== 'object' || Array.isArray(row)) {
            throw new Error(`Backup rejected: invalid row in table "${t}"`);
          }
          const cols = Object.keys(row);
          for (const c of cols) {
            if (!colsAllowed.has(c)) {
              throw new Error(`Backup rejected: unknown column "${c}" in table "${t}"`);
            }
          }
          if (!cols.length) continue;
          const placeholders = cols.map(() => '?').join(', ');
          const quoted = cols.map((c) => `"${c}"`).join(', ');
          this.db.prepare(`INSERT INTO ${t} (${quoted}) VALUES (${placeholders})`)
            .run(...cols.map((c) => row[c] as string | number | null));
        }
      }
    });
    run();
  }

  close() {
    this.db.close();
  }
}
