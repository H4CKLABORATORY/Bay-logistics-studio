import { describe, expect, it } from 'vitest';
import { backupReminder } from '../src/shared/backups';
import { DEFAULT_SETTINGS } from '../src/shared/types';
import { Store } from '../src/main/db';

const NOW = new Date('2026-11-26T12:00:00Z');
const block = (over: Partial<{ autoBackup: boolean; intervalDays: number; lastBackupAt?: string }> = {}) => ({
  autoBackup: true,
  intervalDays: 7,
  ...over,
});

describe('backupReminder (bay-backup-reminder-consumer)', () => {
  it('is due when no backup was ever stamped', () => {
    const r = backupReminder(block(), NOW);
    expect(r.due).toBe(true);
    expect(r.daysSince).toBeNull();
    expect(r.lastBackupAt).toBeUndefined();
  });
  it('is not due inside the interval and due once it elapses', () => {
    expect(backupReminder(block({ lastBackupAt: '2026-11-23T08:00:00.000Z' }), NOW).due).toBe(false);
    expect(backupReminder(block({ lastBackupAt: '2026-11-23T08:00:00.000Z' }), NOW).daysSince).toBe(3);
    expect(backupReminder(block({ lastBackupAt: '2026-11-19T08:00:00.000Z' }), NOW).due).toBe(true);
    expect(backupReminder(block({ lastBackupAt: '2026-11-19T08:00:00.000Z' }), NOW).daysSince).toBe(7);
    expect(backupReminder(block({ lastBackupAt: '2026-10-27T08:00:00.000Z' }), NOW).daysSince).toBe(30);
  });
  it('accepts a date-only stamp and respects a custom interval', () => {
    const r = backupReminder(block({ intervalDays: 30, lastBackupAt: '2026-11-19' }), NOW);
    expect(r.due).toBe(false);
    expect(r.daysSince).toBe(7);
    expect(r.intervalDays).toBe(30);
  });
  it('never reminds when the reminder is off, even with no backup', () => {
    expect(backupReminder(block({ autoBackup: false }), NOW).due).toBe(false);
    expect(backupReminder(block({ autoBackup: false, lastBackupAt: '2020-01-01T00:00:00.000Z' }), NOW).due).toBe(false);
  });
  it('treats an unreadable stamp as never backed up', () => {
    const r = backupReminder(block({ lastBackupAt: 'not-a-date' }), NOW);
    expect(r.due).toBe(true);
    expect(r.daysSince).toBeNull();
    expect(r.lastBackupAt).toBeUndefined();
    expect(backupReminder(block({ lastBackupAt: '2026-02-30T00:00:00.000Z' }), NOW).daysSince).toBeNull();
  });
  it('a future stamp (clock moved back) counts as just backed up', () => {
    const r = backupReminder(block({ lastBackupAt: '2026-12-01T00:00:00.000Z' }), NOW);
    expect(r.due).toBe(false);
    expect(r.daysSince).toBe(0);
  });
  it('falls back to the default interval when the stored one is invalid, and to the default block when absent', () => {
    const r = backupReminder(block({ intervalDays: 0, lastBackupAt: '2026-11-19T08:00:00.000Z' }), NOW);
    expect(r.intervalDays).toBe(DEFAULT_SETTINGS.backups.intervalDays);
    expect(r.due).toBe(true); // 7 days >= default 7
    expect(backupReminder(undefined, NOW).due).toBe(true); // default block: reminder on, never backed up
  });
});

describe('Store.markBackupExported (bay-backup-reminder-consumer)', () => {
  it('stamps lastBackupAt, preserves the rest of the settings, and persists', () => {
    const store = new Store(':memory:');
    const before = store.getSettings();
    const stamped = store.markBackupExported('2026-11-26T05:35:05.000Z');
    expect(stamped.backups.lastBackupAt).toBe('2026-11-26T05:35:05.000Z');
    expect(stamped.backups.autoBackup).toBe(before.backups.autoBackup);
    expect(stamped.backups.intervalDays).toBe(before.backups.intervalDays);
    expect(stamped.brandName).toBe(before.brandName);
    expect(stamped.company).toEqual(before.company);
    expect(store.getSettings().backups.lastBackupAt).toBe('2026-11-26T05:35:05.000Z');
    store.close();
  });
  it('a fresh stamp makes the reminder not due; a second stamp overwrites the first', () => {
    const store = new Store(':memory:');
    store.markBackupExported('2026-11-19T00:00:00.000Z');
    expect(backupReminder(store.getSettings().backups, NOW).due).toBe(true);
    store.markBackupExported('2026-11-26T05:35:05.000Z');
    const r = backupReminder(store.getSettings().backups, NOW);
    expect(r.due).toBe(false);
    expect(r.daysSince).toBe(0);
    store.close();
  });
  it('defaults the stamp to the current time', () => {
    const store = new Store(':memory:');
    const stamped = store.markBackupExported();
    expect(typeof stamped.backups.lastBackupAt).toBe('string');
    expect(backupReminder(stamped.backups).due).toBe(false);
    store.close();
  });
});
