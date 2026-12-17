import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const ROOT = process.cwd();
export const VERSION = '1.0.0';
export const IS_PROD = process.env.NODE_ENV === 'production';
export const PORT = Number(process.env.PORT || (IS_PROD ? 3000 : 3001));

export const DATA_DIR = path.resolve(process.env.SYNCUP_DATA_DIR || path.join(ROOT, 'storage', 'data'));
export const MUSIC_DIR = path.resolve(process.env.SYNCUP_MUSIC_DIR || path.join(ROOT, 'storage', 'music'));
export const ARTWORK_DIR = path.join(DATA_DIR, 'artwork');
export const AVATAR_DIR = path.join(DATA_DIR, 'avatars');
export const UPLOAD_TMP_DIR = path.join(DATA_DIR, 'tmp');
export const DB_PATH = process.env.SYNCUP_DB_PATH
  ? path.resolve(process.env.SYNCUP_DB_PATH)
  : path.join(DATA_DIR, 'syncup.db');

export const ALLOWED_AUDIO_EXT = new Set(['.mp3', '.wav', '.flac', '.aac', '.m4a', '.ogg', '.oga', '.opus', '.weba', '.webm']);
export const MAX_UPLOAD_BYTES = 300 * 1024 * 1024;
export const MAX_UPLOAD_FILES = 60;
export const DISCOVERY_PORT = Number(process.env.SYNCUP_DISCOVERY_PORT || 41234);

export function ensureStorageDirs(): void {
  for (const dir of [DATA_DIR, MUSIC_DIR, ARTWORK_DIR, AVATAR_DIR, UPLOAD_TMP_DIR]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
}

export function getLanUrls(port?: number): string[] {
  const actualPort = port ?? Number(process.env.PORT || 3001);
  const urls: string[] = [];
  const interfaces = os.networkInterfaces();
  for (const list of Object.values(interfaces)) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) {
        urls.push(`http://${net.address}:${actualPort}`);
      }
    }
  }
  return [...new Set(urls)];
}

export function directorySize(dir: string): number {
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) total += directorySize(full);
      else if (entry.isFile()) total += fs.statSync(full).size;
    }
  } catch {
    // Missing directory counts as zero bytes.
  }
  return total;
}
