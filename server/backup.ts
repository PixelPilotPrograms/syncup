import fs from 'node:fs';
import path from 'node:path';
import type { Response } from 'express';
import archiver from 'archiver';
import AdmZip from 'adm-zip';
import { ARTWORK_DIR, DATA_DIR, MUSIC_DIR, VERSION } from './config';
import {
  BACKUP_TABLES_CHILD_FIRST,
  BACKUP_TABLES_PARENT_FIRST,
  all,
  getDb,
  run,
  tableColumns,
} from './db';

const MAX_ROWS_PER_TABLE = 100_000;
const MAX_ZIP_ENTRIES = 5_000;
const MAX_ZIP_UNCOMPRESSED = 2 * 1024 * 1024 * 1024;

type BackupPayload = {
  app: 'syncup';
  version: string;
  exportedAt: string;
  includeMusic: boolean;
  tables: Record<string, Record<string, unknown>[]>;
};

export class BackupError extends Error {}

function createPayload(includeMusic: boolean): BackupPayload {
  const tables: Record<string, Record<string, unknown>[]> = {};
  for (const table of BACKUP_TABLES_PARENT_FIRST) {
    tables[table] = all<Record<string, unknown>>(`SELECT * FROM ${table}`);
  }
  return { app: 'syncup', version: VERSION, exportedAt: new Date().toISOString(), includeMusic, tables };
}

export async function streamBackup(res: Response, includeMusic: boolean): Promise<void> {
  const payload = createPayload(includeMusic);
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="syncup-backup-${stamp}.zip"`);
  res.setHeader('Cache-Control', 'no-store');

  const archive = archiver('zip', { zlib: { level: 6 } });
  archive.on('warning', (error) => {
    if (error.code !== 'ENOENT') res.destroy(error);
  });
  archive.on('error', (error) => res.destroy(error));
  archive.pipe(res);
  archive.append(JSON.stringify(payload, null, 2), { name: 'syncup-backup.json' });
  if (includeMusic) {
    if (fs.existsSync(MUSIC_DIR)) archive.directory(MUSIC_DIR, 'music');
    if (fs.existsSync(ARTWORK_DIR)) archive.directory(ARTWORK_DIR, 'artwork');
  }
  await archive.finalize();
}

function isSafeEntry(entryName: string): boolean {
  const normalized = entryName.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return false;
  return !normalized.split('/').some((part) => part === '..' || part === '');
}

function restoreFileEntries(zip: AdmZip): { files: number; bytes: number } {
  const entries = zip.getEntries();
  if (entries.length > MAX_ZIP_ENTRIES) throw new BackupError('Backup contains too many files.');
  let totalBytes = 0;
  let files = 0;
  for (const entry of entries) {
    const name = entry.entryName.replace(/\\/g, '/');
    if (entry.isDirectory) continue;
    if (name === 'syncup-backup.json') continue;
    if (!isSafeEntry(name)) throw new BackupError('Backup contains an unsafe file path.');
    let root: string | null = null;
    let relative = '';
    if (name.startsWith('music/')) {
      root = MUSIC_DIR;
      relative = name.slice('music/'.length);
    } else if (name.startsWith('artwork/')) {
      root = ARTWORK_DIR;
      relative = name.slice('artwork/'.length);
    } else {
      continue;
    }
    if (!relative) continue;
    totalBytes += entry.header.size;
    if (totalBytes > MAX_ZIP_UNCOMPRESSED) throw new BackupError('Backup is too large to restore.');
    const destination = path.resolve(root, relative);
    if (!destination.startsWith(path.resolve(root) + path.sep)) throw new BackupError('Backup contains an unsafe file path.');
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, entry.getData());
    files += 1;
  }
  return { files, bytes: totalBytes };
}

function restoreTables(payload: BackupPayload): Record<string, number> {
  if (!payload || payload.app !== 'syncup' || typeof payload.tables !== 'object') {
    throw new BackupError('This file is not a SyncUp backup.');
  }
  const db = getDb();
  const counts: Record<string, number> = {};
  for (const table of BACKUP_TABLES_PARENT_FIRST) {
    const rows = payload.tables[table] ?? [];
    if (!Array.isArray(rows)) throw new BackupError(`Backup table “${table}” is invalid.`);
    if (rows.length > MAX_ROWS_PER_TABLE) throw new BackupError(`Backup table “${table}” is too large.`);
  }
  if (!Array.isArray(payload.tables.users)) throw new BackupError('Backup is missing local profiles.');

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const table of BACKUP_TABLES_CHILD_FIRST) {
      db.prepare(`DELETE FROM ${table}`).run();
    }
    for (const table of BACKUP_TABLES_PARENT_FIRST) {
      const rows = payload.tables[table] ?? [];
      const allowed = new Set(tableColumns(table));
      let inserted = 0;
      for (const raw of rows) {
        if (!raw || typeof raw !== 'object') continue;
        const row = raw as Record<string, unknown>;
        const cols = Object.keys(row).filter((key) => allowed.has(key));
        if (cols.length === 0) continue;
        const values = cols.map((key) => {
          const value = row[key];
          if (value === null || value === undefined) return null;
          if (typeof value === 'boolean') return value ? 1 : 0;
          if (typeof value === 'number' || typeof value === 'string') return value;
          if (value instanceof Uint8Array) return value;
          return JSON.stringify(value);
        });
        const placeholders = cols.map(() => '?').join(', ');
        const colSql = cols.map((c) => `"${c}"`).join(', ');
        db.prepare(`INSERT INTO "${table}" (${colSql}) VALUES (${placeholders})`).run(...values);
        inserted += 1;
      }
      counts[table] = inserted;
    }
    // Keep valid local sessions, drop any that point at a profile not present in the backup.
    db.exec('DELETE FROM sessions WHERE user_id NOT IN (SELECT id FROM users)');
    db.prepare(`INSERT OR IGNORE INTO app_settings (key, value) VALUES ('server_name', ?)`).run('SyncUp');
    db.exec('COMMIT');
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    db.exec('PRAGMA foreign_keys = ON;');
    throw error;
  }
  db.exec('PRAGMA foreign_keys = ON;');
  const violations = db.prepare('PRAGMA foreign_key_check').all();
  if (violations.length > 0) {
    throw new BackupError('Backup restore left invalid references. The local database may need to be restored again.');
  }
  return counts;
}

export function restoreBackupFromZip(buffer: Buffer): { tables: Record<string, number>; files: number; bytes: number } {
  let zip: AdmZip;
  try {
    zip = new AdmZip(buffer);
  } catch {
    throw new BackupError('The uploaded file is not a valid ZIP backup.');
  }
  const manifest = zip.getEntry('syncup-backup.json');
  if (!manifest) throw new BackupError('The ZIP does not contain syncup-backup.json.');
  let payload: BackupPayload;
  try {
    payload = JSON.parse(manifest.getData().toString('utf8')) as BackupPayload;
  } catch {
    throw new BackupError('The backup manifest could not be read.');
  }
  // Validate the manifest and paths before touching the database.
  if (!payload || payload.app !== 'syncup' || typeof payload.tables !== 'object') {
    throw new BackupError('This file is not a SyncUp backup.');
  }
  for (const table of BACKUP_TABLES_PARENT_FIRST) {
    const rows = payload.tables[table] ?? [];
    if (!Array.isArray(rows)) throw new BackupError(`Backup table “${table}” is invalid.`);
    if (rows.length > MAX_ROWS_PER_TABLE) throw new BackupError(`Backup table “${table}” is too large.`);
  }
  const entries = zip.getEntries();
  if (entries.length > MAX_ZIP_ENTRIES) throw new BackupError('Backup contains too many files.');
  let archiveBytes = 0;
  for (const entry of entries) {
    const name = entry.entryName.replace(/\\/g, '/');
    if (entry.isDirectory || name === 'syncup-backup.json') continue;
    if (name.startsWith('music/') || name.startsWith('artwork/')) {
      if (!isSafeEntry(name)) throw new BackupError('Backup contains an unsafe file path.');
      archiveBytes += entry.header.size;
    }
  }
  if (archiveBytes > MAX_ZIP_UNCOMPRESSED) throw new BackupError('Backup is too large to restore.');

  const tables = restoreTables(payload);
  const files = restoreFileEntries(zip);
  // Ensure defaults exist in case the imported settings came from an older version.
  run(`INSERT OR IGNORE INTO app_settings (key, value) VALUES ('server_name', ?)`, 'SyncUp');
  return { tables, files: files.files, bytes: files.bytes };
}

export function backupInfo(): { dataDir: string; musicDir: string } {
  return { dataDir: DATA_DIR, musicDir: MUSIC_DIR };
}
