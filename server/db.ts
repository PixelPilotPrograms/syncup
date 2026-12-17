import fs from 'node:fs';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { DB_PATH, ensureStorageDirs } from './config';

export type SqlParam = string | number | bigint | Uint8Array | null;

let database: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (!database) throw new Error('Database is not initialized');
  return database;
}

export function run(sql: string, ...params: SqlParam[]): { changes: number; lastInsertRowid: number } {
  const result = getDb().prepare(sql).run(...params);
  return { changes: Number(result.changes), lastInsertRowid: Number(result.lastInsertRowid) };
}

export function get<T = Record<string, unknown>>(sql: string, ...params: SqlParam[]): T | undefined {
  return getDb().prepare(sql).get(...params) as T | undefined;
}

export function all<T = Record<string, unknown>>(sql: string, ...params: SqlParam[]): T[] {
  return getDb().prepare(sql).all(...params) as T[];
}

export function transaction<T>(fn: () => T): T {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors so the original error surfaces.
    }
    throw error;
  }
}

const MIGRATION_VERSION = 1;

const SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT,
  avatar_color TEXT NOT NULL DEFAULT '#8B5CF6',
  avatar_emoji TEXT NOT NULL DEFAULT '🎧',
  avatar_url TEXT,
  bio TEXT NOT NULL DEFAULT '',
  favorite_genres TEXT NOT NULL DEFAULT '',
  theme TEXT NOT NULL DEFAULT 'nebula',
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  audio_json TEXT NOT NULL DEFAULT '{}',
  appearance_json TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS friends (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  friend_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, friend_id)
);
CREATE INDEX IF NOT EXISTS idx_friends_friend ON friends(friend_id);

CREATE TABLE IF NOT EXISTS friend_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_friend_requests_to ON friend_requests(to_user_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_friend_requests_pair ON friend_requests(from_user_id, to_user_id);

CREATE TABLE IF NOT EXISTS tracks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  artist TEXT NOT NULL DEFAULT 'Unknown Artist',
  album TEXT NOT NULL DEFAULT 'Singles',
  duration_ms INTEGER NOT NULL DEFAULT 0,
  filename TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  folder TEXT NOT NULL DEFAULT 'Imported',
  format TEXT NOT NULL DEFAULT 'mp3',
  bitrate INTEGER,
  sample_rate INTEGER,
  size INTEGER NOT NULL DEFAULT 0,
  artwork_path TEXT,
  added_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  play_count INTEGER NOT NULL DEFAULT 0,
  last_played_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_tracks_title ON tracks(title);
CREATE INDEX IF NOT EXISTS idx_tracks_artist ON tracks(artist);
CREATE INDEX IF NOT EXISTS idx_tracks_album ON tracks(album);
CREATE INDEX IF NOT EXISTS idx_tracks_folder ON tracks(folder);

CREATE TABLE IF NOT EXISTS favorites (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, track_id)
);
CREATE INDEX IF NOT EXISTS idx_favorites_track ON favorites(track_id);

CREATE TABLE IF NOT EXISTS playlists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  cover_theme TEXT NOT NULL DEFAULT 'nebula',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_playlists_owner ON playlists(owner_id);

CREATE TABLE IF NOT EXISTS playlist_tracks (
  playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (playlist_id, track_id)
);
CREATE INDEX IF NOT EXISTS idx_playlist_tracks_order ON playlist_tracks(playlist_id, position);

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  host_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  is_public INTEGER NOT NULL DEFAULT 0,
  password_hash TEXT,
  max_participants INTEGER NOT NULL DEFAULT 12,
  theme TEXT NOT NULL DEFAULT 'nebula',
  permissions_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  scheduled_for INTEGER,
  created_at INTEGER NOT NULL,
  closed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_rooms_status_public ON rooms(status, is_public);
CREATE INDEX IF NOT EXISTS idx_rooms_host ON rooms(host_id);
CREATE INDEX IF NOT EXISTS idx_rooms_code ON rooms(code);

CREATE TABLE IF NOT EXISTS room_participants (
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'guest',
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (room_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_room_participants_user ON room_participants(user_id);

CREATE TABLE IF NOT EXISTS room_permissions (
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  can_dj INTEGER NOT NULL DEFAULT 0,
  can_control_playback INTEGER NOT NULL DEFAULT 0,
  can_queue INTEGER NOT NULL DEFAULT 1,
  can_request INTEGER NOT NULL DEFAULT 1,
  can_chat INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (room_id, user_id)
);

CREATE TABLE IF NOT EXISTS queue_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  added_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL DEFAULT 'queue',
  status TEXT NOT NULL DEFAULT 'queued',
  position REAL NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_queue_room ON queue_items(room_id, status, position);

CREATE TABLE IF NOT EXISTS queue_votes (
  queue_item_id INTEGER NOT NULL REFERENCES queue_items(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (queue_item_id, user_id)
);

CREATE TABLE IF NOT EXISTS room_state (
  room_id TEXT PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
  current_queue_id INTEGER,
  is_playing INTEGER NOT NULL DEFAULT 0,
  position_ms INTEGER NOT NULL DEFAULT 0,
  started_at_ms INTEGER NOT NULL,
  rate REAL NOT NULL DEFAULT 1,
  volume REAL NOT NULL DEFAULT 0.85,
  muted INTEGER NOT NULL DEFAULT 0,
  shuffle INTEGER NOT NULL DEFAULT 0,
  repeat TEXT NOT NULL DEFAULT 'off',
  crossfade_sec INTEGER NOT NULL DEFAULT 0,
  rev INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  eq_json TEXT NOT NULL,
  effects_json TEXT NOT NULL,
  xfader REAL NOT NULL DEFAULT 0,
  cue_track_id INTEGER,
  cue_playing INTEGER NOT NULL DEFAULT 0,
  cue_position_ms INTEGER NOT NULL DEFAULT 0,
  cue_rev INTEGER NOT NULL DEFAULT 0,
  cue_action TEXT NOT NULL DEFAULT '',
  battle_json TEXT NOT NULL,
  party_mode INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS listening_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id TEXT,
  room_code TEXT,
  room_name TEXT,
  room_theme TEXT,
  track_id INTEGER,
  track_title TEXT NOT NULL,
  artist TEXT NOT NULL,
  album TEXT NOT NULL,
  artwork_url TEXT,
  played_at INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'local'
);
CREATE INDEX IF NOT EXISTS idx_history_user_played ON listening_history(user_id, played_at DESC);

CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL DEFAULT 'chat',
  content TEXT NOT NULL,
  track_id INTEGER,
  track_title TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_room_created ON chat_messages(room_id, created_at);

CREATE TABLE IF NOT EXISTS reactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reactions_room ON reactions(room_id, created_at);

CREATE TABLE IF NOT EXISTS dj_presets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  eq_json TEXT NOT NULL,
  effects_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dj_presets_owner ON dj_presets(owner_id);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

export const DEFAULT_AUDIO_SETTINGS = {
  defaultVolume: 0.85,
  defaultCrossfadeSec: 0,
  preferredOutput: 'default',
};

export const DEFAULT_APPEARANCE_SETTINGS = {
  theme: 'dark',
  reduceMotion: false,
  compactSidebar: false,
};

export function initDb(): void {
  ensureStorageDirs();
  database = new DatabaseSync(DB_PATH);
  database.exec('PRAGMA journal_mode = WAL;');
  database.exec('PRAGMA synchronous = NORMAL;');
  database.exec('PRAGMA foreign_keys = ON;');
  database.exec('PRAGMA busy_timeout = 5000;');
  database.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);`);
  const applied = database.prepare('SELECT MAX(version) AS version FROM schema_migrations').get() as { version: number | null } | undefined;
  const current = Number(applied?.version ?? 0);
  if (current < 1) {
    database.exec('BEGIN IMMEDIATE');
    try {
      database.exec(SCHEMA_V1);
      database.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(1, Date.now());
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }
  if (current < 2) {
    // Migration 2: record the last cue deck action so the host audio engine can resume or restart precisely.
    const columns = database.prepare('PRAGMA table_info(room_state)').all() as { name: string }[];
    if (!columns.some((c) => c.name === 'cue_action')) {
      database.exec(`ALTER TABLE room_state ADD COLUMN cue_action TEXT NOT NULL DEFAULT '';`);
    }
    database.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (2, ?)').run(Date.now());
  }
  database.prepare('INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)').run('server_name', `SyncUp on ${os.hostname().slice(0, 24)}`);
  database.prepare('INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)').run('schema_seeded_at', String(Date.now()));
  try {
    fs.chmodSync(DB_PATH, 0o600);
  } catch {
    // Some filesystems do not support chmod. The database still stays inside the local data directory.
  }
}

export function closeDb(): void {
  if (!database) return;
  try {
    database.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // Best effort checkpoint.
  }
  database.close();
  database = null;
}

export function getSetting(key: string, fallback = ''): string {
  const row = get<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', key);
  return row?.value ?? fallback;
}

export function setSetting(key: string, value: string): void {
  run('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
}

/** Ordered table lists used by backup and restore. Sessions are deliberately excluded. */
export const BACKUP_TABLES_PARENT_FIRST = [
  'users',
  'user_settings',
  'tracks',
  'favorites',
  'playlists',
  'playlist_tracks',
  'friends',
  'friend_requests',
  'rooms',
  'room_participants',
  'room_permissions',
  'queue_items',
  'queue_votes',
  'room_state',
  'listening_history',
  'chat_messages',
  'reactions',
  'dj_presets',
  'app_settings',
] as const;

export const BACKUP_TABLES_CHILD_FIRST = [...BACKUP_TABLES_PARENT_FIRST].reverse();

export function tableColumns(table: string): string[] {
  return all<{ name: string }>(`PRAGMA table_info(${JSON.stringify(table)})`).map((row) => row.name);
}
