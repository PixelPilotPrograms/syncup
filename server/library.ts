import fs from 'node:fs';
import path from 'node:path';
import { parseFile } from 'music-metadata';
import type { Express } from 'express';
import { ARTWORK_DIR, ALLOWED_AUDIO_EXT, MUSIC_DIR } from './config';
import { all, get, run } from './db';
import type { Track } from '../shared/types';
import { asNumber, makeId, relativeFolder, safeBasename } from './util';

type TrackRow = {
  id: number;
  title: string;
  artist: string;
  album: string;
  duration_ms: number;
  filename: string;
  original_name: string;
  folder: string;
  format: string;
  bitrate: number | null;
  sample_rate: number | null;
  size: number;
  artwork_path: string | null;
  added_by: string | null;
  created_at: number;
  play_count: number;
  last_played_at: number | null;
};

export function trackArtworkUrl(artworkPath: string | null): string | null {
  return artworkPath ? `/media/artwork/${encodeURIComponent(artworkPath)}` : null;
}

export function serializeTrack(row: TrackRow, opts?: { favorite?: boolean; viewerId?: string }): Track {
  let favorite = opts?.favorite;
  if (favorite === undefined && opts?.viewerId) {
    favorite = Boolean(get('SELECT 1 AS f FROM favorites WHERE user_id = ? AND track_id = ?', opts.viewerId, row.id));
  }
  return {
    id: row.id,
    title: row.title,
    artist: row.artist,
    album: row.album,
    durationMs: row.duration_ms,
    filename: row.filename,
    originalName: row.original_name,
    folder: row.folder,
    format: row.format,
    bitrate: row.bitrate,
    sampleRate: row.sample_rate,
    size: row.size,
    artworkPath: row.artwork_path,
    addedBy: row.added_by,
    createdAt: row.created_at,
    favorite: favorite ?? false,
    playCount: row.play_count,
    url: `/media/music/${encodeURIComponent(row.filename)}`,
    artworkUrl: trackArtworkUrl(row.artwork_path),
  };
}

export function getTrackRow(id: number): TrackRow | undefined {
  return get<TrackRow>('SELECT * FROM tracks WHERE id = ?', id);
}

export function getTrackById(id: number, viewerId?: string): Track | null {
  const row = getTrackRow(id);
  return row ? serializeTrack(row, { viewerId }) : null;
}

export function listTracks(viewerId: string, opts: { search?: string; sort?: string; folder?: string; favoritesOnly?: boolean }): Track[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (opts.search) {
    where.push(`(t.title LIKE ? ESCAPE '\\' OR t.artist LIKE ? ESCAPE '\\' OR t.album LIKE ? ESCAPE '\\' OR t.folder LIKE ? ESCAPE '\\')`);
    const escaped = opts.search.replace(/[\\%_]/g, (m) => `\\${m}`);
    const q = `%${escaped}%`;
    params.push(q, q, q, q);
  }
  if (opts.folder) {
    where.push('t.folder = ?');
    params.push(opts.folder);
  }
  if (opts.favoritesOnly) {
    where.push('f.track_id IS NOT NULL');
  }
  const sortMap: Record<string, string> = {
    title: 't.title COLLATE NOCASE ASC',
    artist: 't.artist COLLATE NOCASE ASC, t.album COLLATE NOCASE ASC, t.title COLLATE NOCASE ASC',
    album: 't.album COLLATE NOCASE ASC, t.title COLLATE NOCASE ASC',
    recent: 't.created_at DESC',
    duration: 't.duration_ms DESC',
    plays: 't.play_count DESC, t.last_played_at DESC',
  };
  const order = sortMap[opts.sort || 'title'] || sortMap.title;
  const rows = all<TrackRow & { favorite_id: number | null }>(
    `SELECT t.*, f.track_id AS favorite_id FROM tracks t
     LEFT JOIN favorites f ON f.track_id = t.id AND f.user_id = ?
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY ${order}`,
    viewerId,
    ...params,
  );
  return rows.map((row) => serializeTrack(row, { favorite: Boolean(row.favorite_id) }));
}

export function listFolders(viewerId: string): { folder: string; count: number; durationMs: number }[] {
  return all<{ folder: string; count: number; duration_ms: number }>(
    `SELECT folder, COUNT(*) AS count, COALESCE(SUM(duration_ms), 0) AS duration_ms FROM tracks GROUP BY folder ORDER BY folder COLLATE NOCASE ASC`,
  ).map((row) => ({ folder: row.folder, count: row.count, durationMs: row.duration_ms }));
}

async function parseAudioMetadata(filePath: string): Promise<{
  title?: string;
  artist?: string;
  album?: string;
  durationMs: number;
  bitrate: number | null;
  sampleRate: number | null;
  picture?: { data: Uint8Array; mime: string };
}> {
  try {
    const metadata = await parseFile(filePath, { duration: true, skipCovers: false });
    const common = metadata.common;
    return {
      title: common.title?.trim(),
      artist: (common.artist || common.albumartist)?.trim(),
      album: common.album?.trim(),
      durationMs: Math.round((metadata.format.duration || 0) * 1000),
      bitrate: metadata.format.bitrate ? Math.round(metadata.format.bitrate) : null,
      sampleRate: metadata.format.sampleRate ? Math.round(metadata.format.sampleRate) : null,
      picture: common.picture?.[0] ? { data: common.picture[0].data, mime: common.picture[0].format } : undefined,
    };
  } catch {
    // Some valid audio files have incomplete tags. They still import with filename-based metadata.
    return { durationMs: 0, bitrate: null, sampleRate: null };
  }
}

function artworkExtension(mime: string): string {
  const lower = (mime || '').toLowerCase();
  if (lower.includes('png')) return 'png';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('gif')) return 'gif';
  return 'jpg';
}

export type ImportResult = { track: Track | null; originalName: string; error?: string };

export async function importAudioFile(
  tempPath: string,
  originalNameRaw: string,
  options: { addedBy: string | null; relativePath?: string; folderFallback?: string },
): Promise<ImportResult> {
  const originalName = safeBasename(originalNameRaw);
  const ext = path.extname(originalName).toLowerCase();
  if (!ALLOWED_AUDIO_EXT.has(ext)) {
    try {
      fs.unlinkSync(tempPath);
    } catch {
      // ignore
    }
    return { track: null, originalName, error: 'Unsupported audio format' };
  }
  let finalName = `${makeId(12)}${ext}`;
  let finalPath = path.join(MUSIC_DIR, finalName);
  try {
    if (!fs.existsSync(tempPath)) return { track: null, originalName, error: 'Upload was not received' };
    const stat = fs.statSync(tempPath);
    if (stat.size === 0) {
      fs.unlinkSync(tempPath);
      return { track: null, originalName, error: 'File is empty' };
    }
    fs.renameSync(tempPath, finalPath);
  } catch (error) {
    // Cross-device fallback.
    try {
      fs.copyFileSync(tempPath, finalPath);
      fs.unlinkSync(tempPath);
    } catch {
      return { track: null, originalName, error: 'Could not store file' };
    }
  }

  try {
    const meta = await parseAudioMetadata(finalPath);
    const baseTitle = originalName.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || 'Untitled';
    const title = (meta.title || baseTitle).slice(0, 180);
    const artist = (meta.artist || 'Unknown Artist').slice(0, 160);
    const album = (meta.album || 'Singles').slice(0, 160);
    const folder = relativeFolder(options.relativePath || originalName, options.folderFallback || 'Imported');
    const stat = fs.statSync(finalPath);
    const inserted = run(
      `INSERT INTO tracks (title, artist, album, duration_ms, filename, original_name, folder, format, bitrate, sample_rate, size, artwork_path, added_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      title,
      artist,
      album,
      meta.durationMs,
      finalName,
      originalName,
      folder,
      ext.slice(1),
      meta.bitrate,
      meta.sampleRate,
      stat.size,
      options.addedBy,
      Date.now(),
    );
    const trackId = inserted.lastInsertRowid;
    let artworkPath: string | null = null;
    if (meta.picture && meta.picture.data?.length && meta.picture.data.length < 8 * 1024 * 1024) {
      const artName = `track-${trackId}-${makeId(4)}.${artworkExtension(meta.picture.mime)}`;
      try {
        fs.writeFileSync(path.join(ARTWORK_DIR, artName), Buffer.from(meta.picture.data));
        run('UPDATE tracks SET artwork_path = ? WHERE id = ?', artName, trackId);
        artworkPath = artName;
      } catch {
        artworkPath = null;
      }
    }
    const row = getTrackRow(trackId);
    return { track: row ? serializeTrack({ ...row, artwork_path: artworkPath }) : null, originalName };
  } catch (error) {
    // Roll back the stored file if the database insert fails.
    try {
      if (fs.existsSync(finalPath)) fs.unlinkSync(finalPath);
    } catch {
      // ignore
    }
    return { track: null, originalName, error: 'Could not read this audio file' };
  }
}

export async function handleUploadedFiles(
  files: Express.Multer.File[],
  paths: string[],
  addedBy: string,
): Promise<{ tracks: Track[]; failed: { name: string; error: string }[] }> {
  const tracks: Track[] = [];
  const failed: { name: string; error: string }[] = [];
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    const rel = paths[i] || file.originalname;
    const result = await importAudioFile(file.path, file.originalname, { addedBy, relativePath: rel });
    if (result.track) tracks.push(result.track);
    else failed.push({ name: result.originalName, error: result.error || 'Import failed' });
  }
  return { tracks, failed };
}

/** Scan the music directory for audio files that are not yet in the database. */
export async function scanMusicDirectory(addedBy: string | null): Promise<{ added: Track[]; skipped: number }> {
  const added: Track[] = [];
  let skipped = 0;
  const known = new Set(all<{ filename: string }>('SELECT filename FROM tracks').map((r) => r.filename));

  const walk = async (dir: string, relative: string): Promise<void> => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      const rel = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(full, rel);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!ALLOWED_AUDIO_EXT.has(ext)) continue;
      if (known.has(entry.name)) {
        skipped += 1;
        continue;
      }
      const meta = await parseAudioMetadata(full);
      const baseTitle = entry.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || 'Untitled';
      const stat = fs.statSync(full);
      const inserted = run(
        `INSERT INTO tracks (title, artist, album, duration_ms, filename, original_name, folder, format, bitrate, sample_rate, size, artwork_path, added_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
        (meta.title || baseTitle).slice(0, 180),
        (meta.artist || 'Unknown Artist').slice(0, 160),
        (meta.album || 'Singles').slice(0, 160),
        meta.durationMs,
        entry.name,
        safeBasename(entry.name),
        relativeFolder(rel, 'Local Library'),
        ext.slice(1),
        meta.bitrate,
        meta.sampleRate,
        stat.size,
        addedBy,
        Date.now(),
      );
      if (meta.picture?.data?.length) {
        const artName = `track-${inserted.lastInsertRowid}-${makeId(4)}.${artworkExtension(meta.picture.mime)}`;
        try {
          fs.writeFileSync(path.join(ARTWORK_DIR, artName), Buffer.from(meta.picture.data));
          run('UPDATE tracks SET artwork_path = ? WHERE id = ?', artName, inserted.lastInsertRowid);
        } catch {
          // ignore artwork failures
        }
      }
      known.add(entry.name);
      const row = getTrackRow(inserted.lastInsertRowid);
      if (row) added.push(serializeTrack(row));
    }
  };

  await walk(MUSIC_DIR, '');
  return { added, skipped };
}

export async function deleteTrack(trackId: number): Promise<boolean> {
  const row = getTrackRow(trackId);
  if (!row) return false;
  try {
    const file = path.join(MUSIC_DIR, row.filename);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch {
    // If the file is already gone, still remove the database row.
  }
  if (row.artwork_path) {
    try {
      const art = path.join(ARTWORK_DIR, row.artwork_path);
      if (fs.existsSync(art)) fs.unlinkSync(art);
    } catch {
      // ignore
    }
  }
  run('DELETE FROM tracks WHERE id = ?', trackId);
  return true;
}

export function parseDurationSeconds(value: unknown): number {
  return Math.max(0, Math.round(asNumber(value, 0) * 1000));
}
