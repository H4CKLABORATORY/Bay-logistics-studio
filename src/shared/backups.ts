// Backup reminder (pieza bay-backup-reminder-consumer): the consumer of
// the backups settings block. Pure functions — covered by Vitest and
// usable from main, renderer and shared modules.
//
// Why this exists: the backups block (autoBackup / intervalDays /
// lastBackupAt) has been editable in Settings and the Setup Wizard and
// gated by validateBackupsSettings ("the backup-reminder settings")
// since bay-settings-backups-validation, but nothing ever CONSUMED it —
// measured against the real Store (probe 3/3, pieza
// bay-backup-reminder-consumer): no route wrote lastBackupAt (a backup
// export left the settings untouched), the Store had no way to stamp a
// completed backup, and no screen ever reminded anyone. The block was a
// setting with no effect. Now backup:export stamps lastBackupAt through
// Store.markBackupExported, and this module decides, from the same
// block, whether the reminder is due; the Dashboard shows it in its
// Alerts card and Settings shows the last-backup date.
import { isValidCalendarDate } from './dates';
import { DEFAULT_SETTINGS } from './types';
import type { AppSettings } from './types';

export interface BackupReminder {
  /** True when the reminder should be shown. */
  due: boolean;
  /** Whole days since the last backup, or null when there is no
   *  readable stamp (never backed up, or a stamp that is not a date). */
  daysSince: number | null;
  /** The stored stamp, when it is a readable calendar date. */
  lastBackupAt?: string;
  /** The interval in force (the stored one when valid, else the default). */
  intervalDays: number;
}

type BackupsBlock = AppSettings['backups'];

function utcDayMs(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/** Decide whether the backup reminder is due. `now` is injectable so the
 *  rule is testable without touching the clock. A stamp in the future
 *  (clock moved backwards) counts as a backup just made, never as due. */
export function backupReminder(backups: BackupsBlock | undefined, now: Date = new Date()): BackupReminder {
  const b = backups ?? DEFAULT_SETTINGS.backups;
  const intervalDays = Number.isInteger(b.intervalDays) && b.intervalDays >= 1 && b.intervalDays <= 90
    ? b.intervalDays
    : DEFAULT_SETTINGS.backups.intervalDays;
  // The stamp is an ISO timestamp ('2026-11-26T05:35:05.000Z'); its first
  // 10 chars are the calendar date. Anything else is not a stamp the
  // house wrote — treat it as "never backed up", like a missing one.
  const stampDate = typeof b.lastBackupAt === 'string' ? b.lastBackupAt.slice(0, 10) : '';
  const lastBackupAt = isValidCalendarDate(stampDate) ? b.lastBackupAt : undefined;
  let daysSince: number | null = null;
  if (lastBackupAt) {
    const today = now.toISOString().slice(0, 10);
    daysSince = Math.max(0, Math.floor((utcDayMs(today) - utcDayMs(stampDate)) / 86400000));
  }
  const due = b.autoBackup === true && (daysSince === null || daysSince >= intervalDays);
  return { due, daysSince, lastBackupAt, intervalDays };
}
