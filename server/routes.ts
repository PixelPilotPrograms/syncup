import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import {
  ALLOWED_AUDIO_EXT,
  ARTWORK_DIR,
  AVATAR_DIR,
  DATA_DIR,
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_FILES,
  MUSIC_DIR,
  UPLOAD_TMP_DIR,
  VERSION,
  directorySize,
  getLanUrls,
} from './config';
import {
  DEFAULT_APPEARANCE_SETTINGS,
  DEFAULT_AUDIO_SETTINGS,
  all,
  get,
  getSetting,
  run,
  setSetting,
  transaction,
} from './db';
import { deleteTrack, handleUploadedFiles, listFolders, listTracks, scanMusicDirectory, serializeTrack, getTrackRow } from './library';
import { seedDemoLibrary } from './demoMusic';
import {
  ROOM_THEMES,
  closeRoom,
  createRoom,
  getDjPreset,
  getFriendRequests,
  getHistory,
  getPlaylistWithTracks,
  getPlaylists,
  getRoomRowByCode,
  getRoomState,
  getRoomSummary,
  getUserPublic,
  getUserRowById,
  getUserRowByUsername,
  getStateRow,
  isRoomParticipant,
  listDjPresets,
  listPublicRooms,
  listUserRooms,
  serializeAuthUser,
  serializeUser,
  type RoomRow,
  type UserRow,
} from './rooms';
import type { RoomHub } from './realtime';
import type { LanDiscovery } from './discovery';
import { probeHost } from './discovery';
import { BackupError, restoreBackupFromZip, streamBackup } from './backup';
import {
  clientIp,
  hashSecret,
  isValidUsername,
  limiters,
  normalizeRoomCode,
  randomToken,
  sanitizeText,
  sha256,
  verifySecret,
  type RateLimiter,
} from './security';
import { asNumber, detectImageExt, isPrivateNetworkHost, makeId, parseJson, round, safeBasename } from './util';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      authUser?: UserRow;
      authTokenHash?: string;
    }
  }
}

const SESSION_DAYS = 30;

function ah(handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown> | unknown) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function tooMany(res: Response, limiter: RateLimiter, key: string): boolean {
  const result = limiter.check(key);
  if (!result.ok) {
    res.status(429).json({ error: `Too many requests. Try again in ${Math.ceil(result.retryAfterMs / 1000)} seconds.`, code: 'RATE_LIMITED' });
    return true;
  }
  return false;
}

function createSession(userId: string): string {
  const token = randomToken(32);
  const now = Date.now();
  run('DELETE FROM sessions WHERE expires_at <= ?', now);
  run('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)', sha256(token), userId, now, now + SESSION_DAYS * 24 * 60 * 60 * 1000);
  return token;
}

function authUserRow(req: Request): UserRow {
  const user = req.authUser;
  if (!user) throw new Error('Auth middleware missing');
  return user;
}

type UserSettingsPayload = {
  audio: typeof DEFAULT_AUDIO_SETTINGS;
  appearance: typeof DEFAULT_APPEARANCE_SETTINGS;
};

function sanitizeAudioSettings(input: unknown, base: typeof DEFAULT_AUDIO_SETTINGS): typeof DEFAULT_AUDIO_SETTINGS {
  const src = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  return {
    defaultVolume: typeof src.defaultVolume === 'number' && Number.isFinite(src.defaultVolume) ? round(Math.min(1, Math.max(0, src.defaultVolume)), 2) : base.defaultVolume,
    defaultCrossfadeSec: typeof src.defaultCrossfadeSec === 'number' && Number.isFinite(src.defaultCrossfadeSec) ? Math.round(Math.min(12, Math.max(0, src.defaultCrossfadeSec))) : base.defaultCrossfadeSec,
    preferredOutput: typeof src.preferredOutput === 'string' ? src.preferredOutput.slice(0, 200) : base.preferredOutput,
  };
}

function sanitizeAppearanceSettings(input: unknown, base: typeof DEFAULT_APPEARANCE_SETTINGS): typeof DEFAULT_APPEARANCE_SETTINGS {
  const src = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  return {
    theme: src.theme === 'light' || src.theme === 'dark' ? src.theme : base.theme,
    reduceMotion: typeof src.reduceMotion === 'boolean' ? src.reduceMotion : base.reduceMotion,
    compactSidebar: typeof src.compactSidebar === 'boolean' ? src.compactSidebar : base.compactSidebar,
  };
}

function getUserSettings(userId: string): UserSettingsPayload {
  const row = get<{ audio_json: string; appearance_json: string }>('SELECT audio_json, appearance_json FROM user_settings WHERE user_id = ?', userId);
  return {
    audio: sanitizeAudioSettings(parseJson(row?.audio_json, {}), DEFAULT_AUDIO_SETTINGS),
    appearance: sanitizeAppearanceSettings(parseJson(row?.appearance_json, {}), DEFAULT_APPEARANCE_SETTINGS),
  };
}

function saveUserSettings(userId: string, next: UserSettingsPayload): void {
  run(
    `INSERT INTO user_settings (user_id, audio_json, appearance_json, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET audio_json = excluded.audio_json, appearance_json = excluded.appearance_json, updated_at = excluded.updated_at`,
    userId,
    JSON.stringify(next.audio),
    JSON.stringify(next.appearance),
    Date.now(),
  );
}

function cleanOldAvatar(avatarUrl: string | null): void {
  if (!avatarUrl || !avatarUrl.startsWith('/media/avatars/')) return;
  const file = path.basename(avatarUrl);
  if (!/^[a-zA-Z0-9._-]+$/.test(file)) return;
  try {
    const full = path.join(AVATAR_DIR, file);
    if (fs.existsSync(full)) fs.unlinkSync(full);
  } catch {
    // ignore
  }
}

function saveAvatarDataUrl(userId: string, dataUrl: string): string {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
  if (!match) throw new Error('Profile pictures must be PNG, JPEG or WebP.');
  const ext = detectImageExt(match[1]);
  if (!ext) throw new Error('Profile pictures must be PNG, JPEG or WebP.');
  const buffer = Buffer.from(match[2].replace(/\s/g, ''), 'base64');
  if (buffer.length === 0) throw new Error('The image is empty.');
  if (buffer.length > 2 * 1024 * 1024) throw new Error('Profile picture must be 2 MB or smaller.');
  const filename = `${userId.slice(0, 8)}-${Date.now()}.${ext}`;
  fs.writeFileSync(path.join(AVATAR_DIR, filename), buffer);
  return `/media/avatars/${filename}`;
}

async function buildInvite(req: Request, code: string): Promise<{ code: string; joinUrl: string; qrDataUrl: string; lanUrls: string[]; baseUrl: string }> {
  const hostHeader = req.get('host') || `localhost:${process.env.PORT || 3000}`;
  const portMatch = hostHeader.match(/:(\d+)$/);
  const port = Number(process.env.PORT || portMatch?.[1] || 3000);
  const proto = (req.get('x-forwarded-proto') || '').split(',')[0].trim() || req.protocol || 'http';
  const requestOrigin = `${proto}://${hostHeader}`;
  const lanUrls = getLanUrls(port);
  const hostOnly = hostHeader.replace(/^\[/, '').split(']')[0].split(':')[0].toLowerCase();
  const configured = process.env.SYNCUP_PUBLIC_URL?.replace(/\/+$/, '');
  // SyncUp's own server speaks plain HTTP on the LAN. Hosted previews and TLS
  // tunnels terminate HTTPS in front of it, so never advertise an https LAN URL.
  const isLoopback = hostOnly === 'localhost' || hostOnly === '127.0.0.1' || hostOnly === '::1';
  const isPrivateLan =
    /^10\./.test(hostOnly) ||
    /^192\.168\./.test(hostOnly) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(hostOnly) ||
    hostOnly.endsWith('.local');
  let baseUrl: string;
  if (configured) baseUrl = configured;
  else if (lanUrls.length > 0 && (isLoopback || !isPrivateLan || proto !== 'http')) baseUrl = lanUrls[0];
  else baseUrl = requestOrigin;
  const joinUrl = `${baseUrl}/join?code=${encodeURIComponent(code)}`;
  const qrDataUrl = await QRCode.toDataURL(joinUrl, {
    width: 460,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: { dark: '#09090Fff', light: '#FFFFFFFF' },
  });
  return { code, joinUrl, qrDataUrl, lanUrls, baseUrl };
}

function ownPlaylistOr404(id: number, userId: string, res: Response): { id: number; owner_id: string; name: string; description: string; cover_theme: string } | null {
  const playlist = get<{ id: number; owner_id: string; name: string; description: string; cover_theme: string }>('SELECT * FROM playlists WHERE id = ?', id);
  if (!playlist) {
    res.status(404).json({ error: 'Playlist not found.' });
    return null;
  }
  if (playlist.owner_id !== userId) {
    res.status(403).json({ error: 'This playlist belongs to another local profile.' });
    return null;
  }
  return playlist;
}

export function createApiRouter(hub: RoomHub, discovery: LanDiscovery): express.Router {
  const router = express.Router();

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, UPLOAD_TMP_DIR),
      filename: (_req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        cb(null, `${makeId(14)}${ALLOWED_AUDIO_EXT.has(ext) ? ext : '.bin'}`);
      },
    }),
    limits: { fileSize: MAX_UPLOAD_BYTES, files: MAX_UPLOAD_FILES },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      if (!ALLOWED_AUDIO_EXT.has(ext)) {
        cb(new Error('Unsupported audio format. Use MP3, WAV, FLAC, AAC, M4A, OGG or OPUS.'));
        return;
      }
      cb(null, true);
    },
  });

  const backupUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 600 * 1024 * 1024, files: 1 },
  });

  // -------------------------------------------------------------------------
  // Authentication middleware
  // -------------------------------------------------------------------------

  const requireAuth = (req: Request, res: Response, next: NextFunction): void => {
    const header = req.get('authorization') || '';
    const match = /^Bearer\s+(.+)$/i.exec(header);
    if (!match) {
      res.status(401).json({ error: 'Sign in with a local profile first.', code: 'AUTH_REQUIRED' });
      return;
    }
    const tokenHash = sha256(match[1]);
    const session = get<{ user_id: string; expires_at: number }>('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?', tokenHash);
    if (!session || session.expires_at <= Date.now()) {
      if (session) run('DELETE FROM sessions WHERE token_hash = ?', tokenHash);
      res.status(401).json({ error: 'Your session expired. Sign in again.', code: 'AUTH_REQUIRED' });
      return;
    }
    const user = getUserRowById(session.user_id);
    if (!user) {
      res.status(401).json({ error: 'Profile not found.', code: 'AUTH_REQUIRED' });
      return;
    }
    req.authUser = user;
    req.authTokenHash = tokenHash;
    next();
  };

  // Optional auth for public endpoints that want to include viewer context.
  const optionalAuth = (req: Request, _res: Response, next: NextFunction): void => {
    const header = req.get('authorization') || '';
    const match = /^Bearer\s+(.+)$/i.exec(header);
    if (match) {
      const tokenHash = sha256(match[1]);
      const session = get<{ user_id: string; expires_at: number }>('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?', tokenHash);
      if (session && session.expires_at > Date.now()) {
        const user = getUserRowById(session.user_id);
        if (user) {
          req.authUser = user;
          req.authTokenHash = tokenHash;
        }
      }
    }
    next();
  };

  // -------------------------------------------------------------------------
  // Health / app info
  // -------------------------------------------------------------------------

  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      app: 'syncup',
      version: VERSION,
      serverTime: Date.now(),
      serverName: getSetting('server_name', 'SyncUp'),
      offlineCore: true,
    });
  });

  router.get('/app-settings', requireAuth, ah((req, res) => {
    const port = Number(process.env.PORT || 3000);
    const trackCount = get<{ c: number }>('SELECT COUNT(*) AS c FROM tracks')?.c ?? 0;
    const storageBytes = directorySize(DATA_DIR) + directorySize(MUSIC_DIR);
    res.json({
      serverName: getSetting('server_name', 'SyncUp'),
      port,
      lanUrls: getLanUrls(port),
      dataDir: DATA_DIR,
      musicDir: MUSIC_DIR,
      libraryCount: trackCount,
      storageBytes,
      version: VERSION,
      offline: true,
    });
  }));

  router.patch('/app-settings', requireAuth, (req, res) => {
    const name = sanitizeText((req.body as Record<string, unknown>)?.serverName, 40);
    if (!name) {
      res.status(400).json({ error: 'Server name is required.' });
      return;
    }
    setSetting('server_name', name);
    res.json({ ok: true, serverName: name });
  });

  // -------------------------------------------------------------------------
  // Local profiles and sessions
  // -------------------------------------------------------------------------

  router.get('/auth/profiles', (_req, res) => {
    const rows = all<UserRow>('SELECT * FROM users ORDER BY last_seen_at DESC LIMIT 30');
    res.json({
      profiles: rows.map((row) => ({
        ...serializeUser(row),
        hasPasscode: Boolean(row.password_hash),
        online: hub.isOnline(row.id),
      })),
    });
  });

  router.post('/auth/register', ah((req, res) => {
    const ip = clientIp(req);
    if (tooMany(res, limiters.auth, `register:${ip}`)) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const username = sanitizeText(body.username, 24);
    if (!isValidUsername(username)) {
      res.status(400).json({ error: 'Use 2–24 letters, numbers, spaces, dots, dashes or underscores.' });
      return;
    }
    if (getUserRowByUsername(username)) {
      res.status(409).json({ error: 'That username is already taken on this host.' });
      return;
    }
    const passcode = typeof body.passcode === 'string' && body.passcode.length > 0 ? body.passcode : null;
    if (passcode && (passcode.length < 4 || passcode.length > 64)) {
      res.status(400).json({ error: 'Passcodes must be 4–64 characters.' });
      return;
    }
    const color = typeof body.avatarColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.avatarColor) ? body.avatarColor : '#8B5CF6';
    const emoji = typeof body.avatarEmoji === 'string' && body.avatarEmoji.trim().length > 0 && body.avatarEmoji.length <= 12 ? body.avatarEmoji.trim() : '🎧';
    const id = crypto.randomUUID();
    const now = Date.now();
    transaction(() => {
      run(
        `INSERT INTO users (id, username, password_hash, avatar_color, avatar_emoji, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        id,
        username,
        passcode ? hashSecret(passcode) : null,
        color,
        emoji,
        now,
        now,
      );
      run('INSERT INTO user_settings (user_id, audio_json, appearance_json, updated_at) VALUES (?, ?, ?, ?)', id, JSON.stringify(DEFAULT_AUDIO_SETTINGS), JSON.stringify(DEFAULT_APPEARANCE_SETTINGS), now);
      run(`INSERT INTO playlists (owner_id, name, description, cover_theme, created_at, updated_at) VALUES (?, 'My Mix', 'Your first SyncUp playlist', 'nebula', ?, ?)`, id, now, now);
    });
    const token = createSession(id);
    const user = getUserRowById(id)!;
    res.status(201).json({ token, user: serializeAuthUser(user), settings: getUserSettings(id) });
  }));

  router.post('/auth/login', (req, res) => {
    const ip = clientIp(req);
    if (tooMany(res, limiters.auth, `login:${ip}`)) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const userId = typeof body.userId === 'string' ? body.userId : '';
    const passcode = typeof body.passcode === 'string' ? body.passcode : '';
    const user = getUserRowById(userId);
    if (!user) {
      res.status(401).json({ error: 'Profile not found.' });
      return;
    }
    if (user.password_hash && !verifySecret(passcode, user.password_hash)) {
      res.status(401).json({ error: 'That passcode is not correct.' });
      return;
    }
    run('UPDATE users SET last_seen_at = ? WHERE id = ?', Date.now(), user.id);
    const token = createSession(user.id);
    res.json({ token, user: serializeAuthUser(user), settings: getUserSettings(user.id) });
  });

  router.post('/auth/logout', requireAuth, (req, res) => {
    if (req.authTokenHash) run('DELETE FROM sessions WHERE token_hash = ?', req.authTokenHash);
    res.json({ ok: true });
  });

  router.get('/auth/me', requireAuth, (req, res) => {
    const user = authUserRow(req);
    res.json({
      user: serializeAuthUser(user),
      settings: getUserSettings(user.id),
      online: hub.isOnline(user.id),
    });
  });

  router.patch('/auth/profile', requireAuth, (req, res) => {
    const user = authUserRow(req);
    const body = (req.body || {}) as Record<string, unknown>;
    const sets: string[] = [];
    const params: (string | number | null)[] = [];
    if (typeof body.username === 'string') {
      const username = sanitizeText(body.username, 24);
      if (!isValidUsername(username)) {
        res.status(400).json({ error: 'Use 2–24 letters, numbers, spaces, dots, dashes or underscores.' });
        return;
      }
      const existing = getUserRowByUsername(username);
      if (existing && existing.id !== user.id) {
        res.status(409).json({ error: 'That username is already taken on this host.' });
        return;
      }
      sets.push('username = ?');
      params.push(username);
    }
    if (typeof body.avatarColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.avatarColor)) {
      sets.push('avatar_color = ?');
      params.push(body.avatarColor);
    }
    if (typeof body.avatarEmoji === 'string' && body.avatarEmoji.trim().length > 0 && body.avatarEmoji.length <= 12) {
      sets.push('avatar_emoji = ?');
      params.push(body.avatarEmoji.trim());
    }
    if (typeof body.bio === 'string') {
      sets.push('bio = ?');
      params.push(sanitizeText(body.bio, 160, true));
    }
    if (typeof body.favoriteGenres === 'string') {
      sets.push('favorite_genres = ?');
      params.push(sanitizeText(body.favoriteGenres, 120));
    }
    if (typeof body.theme === 'string' && ROOM_THEMES.includes(body.theme as never)) {
      sets.push('theme = ?');
      params.push(body.theme);
    }
    if (typeof body.avatarDataUrl === 'string' && body.avatarDataUrl.length > 0) {
      try {
        const saved = saveAvatarDataUrl(user.id, body.avatarDataUrl);
        cleanOldAvatar(user.avatar_url);
        sets.push('avatar_url = ?');
        params.push(saved);
      } catch (error) {
        res.status(400).json({ error: error instanceof Error ? error.message : 'Could not save profile picture.' });
        return;
      }
    } else if (body.avatarUrl === null) {
      cleanOldAvatar(user.avatar_url);
      sets.push('avatar_url = NULL');
    }
    if (sets.length > 0) {
      params.push(user.id);
      run(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, ...params);
    }
    const updated = getUserRowById(user.id)!;
    hub.notifyFriendUpdate(user.id);
    res.json({ user: serializeAuthUser(updated), settings: getUserSettings(user.id) });
  });

  router.post('/auth/passcode', (req, res) => {
    const user = authUserRow(req);
    if (tooMany(res, limiters.auth, `passcode:${user.id}`)) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const current = typeof body.currentPasscode === 'string' ? body.currentPasscode : '';
    const next = typeof body.newPasscode === 'string' ? body.newPasscode : '';
    if (user.password_hash && !verifySecret(current, user.password_hash)) {
      res.status(403).json({ error: 'Current passcode is not correct.' });
      return;
    }
    if (next.length > 0 && (next.length < 4 || next.length > 64)) {
      res.status(400).json({ error: 'Passcodes must be 4–64 characters.' });
      return;
    }
    run('UPDATE users SET password_hash = ? WHERE id = ?', next ? hashSecret(next) : null, user.id);
    if (req.authTokenHash) run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', user.id, req.authTokenHash);
    const updated = getUserRowById(user.id)!;
    res.json({ ok: true, user: serializeAuthUser(updated) });
  });

  router.get('/auth/sessions', requireAuth, (req, res) => {
    const user = authUserRow(req);
    const rows = all<{ token_hash: string; created_at: number; expires_at: number }>('SELECT token_hash, created_at, expires_at FROM sessions WHERE user_id = ? ORDER BY created_at DESC', user.id);
    res.json({
      sessions: rows.map((row) => ({
        id: row.token_hash.slice(0, 10),
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        current: row.token_hash === req.authTokenHash,
      })),
    });
  });

  router.get('/settings', requireAuth, (req, res) => {
    res.json(getUserSettings(authUserRow(req).id));
  });

  router.patch('/settings', requireAuth, (req, res) => {
    const user = authUserRow(req);
    const body = (req.body || {}) as Record<string, unknown>;
    const current = getUserSettings(user.id);
    const next: UserSettingsPayload = {
      audio: sanitizeAudioSettings(body.audio, current.audio),
      appearance: sanitizeAppearanceSettings(body.appearance, current.appearance),
    };
    saveUserSettings(user.id, next);
    res.json(next);
  });

  // -------------------------------------------------------------------------
  // Home aggregate
  // -------------------------------------------------------------------------

  router.get('/home', requireAuth, (req, res) => {
    const user = authUserRow(req);
    const recentTrackRows = all<{ track_id: number }>(
      `SELECT track_id, MAX(played_at) AS last_played FROM listening_history WHERE user_id = ? AND track_id IS NOT NULL GROUP BY track_id ORDER BY last_played DESC LIMIT 8`,
      user.id,
    );
    const recentTracks = recentTrackRows
      .map((r) => getTrackRow(r.track_id))
      .filter((t): t is NonNullable<typeof t> => Boolean(t))
      .map((t) => serializeTrack(t, { viewerId: user.id }));
    const sessions = all<{
      key: string;
      room_code: string | null;
      room_name: string | null;
      room_theme: string | null;
      played_at: number;
      track_count: number;
      source: string;
    }>(
      `SELECT COALESCE(room_code, 'LOCAL') AS key, MAX(room_code) AS room_code, MAX(room_name) AS room_name, MAX(room_theme) AS room_theme,
              MAX(played_at) AS played_at, COUNT(*) AS track_count, MAX(source) AS source
       FROM listening_history WHERE user_id = ? GROUP BY COALESCE(room_code, 'LOCAL') ORDER BY played_at DESC LIMIT 6`,
      user.id,
    ).map((row) => ({
      key: row.key,
      roomCode: row.room_code,
      roomName: row.room_name,
      roomTheme: row.room_theme,
      playedAt: row.played_at,
      trackCount: row.track_count,
      source: row.room_code ? 'room' : 'local',
    }));
    const friends = hub.friendList(user.id);
    const libraryCount = get<{ c: number }>('SELECT COUNT(*) AS c FROM tracks')?.c ?? 0;
    const favoriteCount = get<{ c: number }>('SELECT COUNT(*) AS c FROM favorites WHERE user_id = ?', user.id)?.c ?? 0;
    res.json({
      recentTracks,
      recentHistory: getHistory(user.id, 8),
      sessions,
      playlists: getPlaylists(user.id).slice(0, 6),
      friends,
      friendsListening: friends.filter((f) => f.online && f.listeningRoomCode),
      recentRooms: listUserRooms(user.id, (roomId) => hub.onlineUsersInRoom(roomId)).slice(0, 5),
      libraryCount,
      favoriteCount,
    });
  });

  // -------------------------------------------------------------------------
  // Music library
  // -------------------------------------------------------------------------

  router.get('/tracks', requireAuth, (req, res) => {
    const user = authUserRow(req);
    const search = typeof req.query.search === 'string' ? sanitizeText(req.query.search, 80) : '';
    const sort = typeof req.query.sort === 'string' ? req.query.sort : 'title';
    const folder = typeof req.query.folder === 'string' ? req.query.folder.slice(0, 100) : '';
    const favoritesOnly = req.query.favorites === '1';
    const tracks = listTracks(user.id, { search, sort, folder, favoritesOnly });
    res.json({ tracks, folders: listFolders(user.id) });
  });

  router.post(
    '/tracks/import',
    requireAuth,
    (req, _res, next) => {
      if (tooMany(_res, limiters.uploads, `upload:${authUserRow(req).id}`)) return;
      next();
    },
    upload.array('files', MAX_UPLOAD_FILES),
    ah(async (req, res) => {
      const user = authUserRow(req);
      const files = (req.files as Express.Multer.File[] | undefined) || [];
      if (files.length === 0) {
        res.status(400).json({ error: 'Choose at least one audio file.' });
        return;
      }
      let paths: string[] = [];
      try {
        const parsed = JSON.parse(String((req.body as Record<string, unknown>)?.paths || '[]'));
        if (Array.isArray(parsed)) paths = parsed.map((p) => String(p).slice(0, 200));
      } catch {
        paths = [];
      }
      const result = await handleUploadedFiles(files, paths, user.id);
      res.status(201).json({ imported: result.tracks, failed: result.failed });
    }),
  );

  router.post('/tracks/scan', requireAuth, ah(async (req, res) => {
    const user = authUserRow(req);
    const result = await scanMusicDirectory(user.id);
    res.json({ added: result.added, skipped: result.skipped });
  }));

  router.patch('/tracks/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const track = getTrackRow(id);
    if (!track) {
      res.status(404).json({ error: 'Track not found.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const sets: string[] = [];
    const params: (string | number)[] = [];
    if (typeof body.title === 'string') {
      const title = sanitizeText(body.title, 180);
      if (title) {
        sets.push('title = ?');
        params.push(title);
      }
    }
    if (typeof body.artist === 'string') {
      sets.push('artist = ?');
      params.push(sanitizeText(body.artist, 160) || 'Unknown Artist');
    }
    if (typeof body.album === 'string') {
      sets.push('album = ?');
      params.push(sanitizeText(body.album, 160) || 'Singles');
    }
    if (typeof body.folder === 'string') {
      const folder = sanitizeText(body.folder, 80) || 'Imported';
      sets.push('folder = ?');
      params.push(folder);
    }
    if (sets.length > 0) {
      params.push(id);
      run(`UPDATE tracks SET ${sets.join(', ')} WHERE id = ?`, ...params);
    }
    res.json({ track: serializeTrack(getTrackRow(id)!, { viewerId: authUserRow(req).id }) });
  });

  router.post('/tracks/:id/favorite', requireAuth, (req, res) => {
    const user = authUserRow(req);
    const id = Number(req.params.id);
    if (!getTrackRow(id)) {
      res.status(404).json({ error: 'Track not found.' });
      return;
    }
    const existing = get('SELECT 1 AS x FROM favorites WHERE user_id = ? AND track_id = ?', user.id, id);
    if (existing) run('DELETE FROM favorites WHERE user_id = ? AND track_id = ?', user.id, id);
    else run('INSERT INTO favorites (user_id, track_id, created_at) VALUES (?, ?, ?)', user.id, id, Date.now());
    res.json({ favorite: !existing });
  });

  router.delete('/tracks/:id', requireAuth, ah(async (req, res) => {
    const user = authUserRow(req);
    const id = Number(req.params.id);
    const track = getTrackRow(id);
    if (!track) {
      res.status(404).json({ error: 'Track not found.' });
      return;
    }
    if (track.added_by && track.added_by !== user.id) {
      res.status(403).json({ error: 'Only the profile that imported this song can delete it.' });
      return;
    }
    await deleteTrack(id);
    res.json({ ok: true });
  }));

  // -------------------------------------------------------------------------
  // History
  // -------------------------------------------------------------------------

  router.get('/history', requireAuth, (req, res) => {
    const user = authUserRow(req);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
    res.json({ history: getHistory(user.id, limit) });
  });

  router.post('/history/local', requireAuth, (req, res) => {
    const user = authUserRow(req);
    const body = (req.body || {}) as Record<string, unknown>;
    const track = getTrackRow(Number(body.trackId));
    if (!track) {
      res.status(404).json({ error: 'Track not found.' });
      return;
    }
    const last = get<{ played_at: number }>('SELECT played_at FROM listening_history WHERE user_id = ? AND track_id = ? ORDER BY played_at DESC LIMIT 1', user.id, track.id);
    if (last && Date.now() - last.played_at < 4000) {
      res.json({ ok: true, skipped: true });
      return;
    }
    run(
      `INSERT INTO listening_history (user_id, room_id, room_code, room_name, room_theme, track_id, track_title, artist, album, artwork_url, played_at, duration_ms, source)
       VALUES (?, NULL, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, 'local')`,
      user.id,
      track.id,
      track.title,
      track.artist,
      track.album,
      track.artwork_path ? `/media/artwork/${encodeURIComponent(track.artwork_path)}` : null,
      Date.now(),
      track.duration_ms,
    );
    run('UPDATE tracks SET play_count = play_count + 1, last_played_at = ? WHERE id = ?', Date.now(), track.id);
    res.json({ ok: true });
  });

  router.delete('/history', requireAuth, (req, res) => {
    const user = authUserRow(req);
    run('DELETE FROM listening_history WHERE user_id = ?', user.id);
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Playlists
  // -------------------------------------------------------------------------

  router.get('/playlists', requireAuth, (req, res) => {
    res.json({ playlists: getPlaylists(authUserRow(req).id) });
  });

  router.post('/playlists', requireAuth, (req, res) => {
    const user = authUserRow(req);
    const body = (req.body || {}) as Record<string, unknown>;
    const name = sanitizeText(body.name, 60);
    if (!name) {
      res.status(400).json({ error: 'Playlist name is required.' });
      return;
    }
    const theme = ROOM_THEMES.includes(body.coverTheme as never) ? String(body.coverTheme) : 'nebula';
    const now = Date.now();
    const result = run(
      'INSERT INTO playlists (owner_id, name, description, cover_theme, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      user.id,
      name,
      sanitizeText(body.description, 200, true),
      theme,
      now,
      now,
    );
    const playlist = getPlaylistWithTracks(result.lastInsertRowid, user.id);
    res.status(201).json({ playlist });
  });

  router.get('/playlists/:id', requireAuth, (req, res) => {
    const user = authUserRow(req);
    const id = Number(req.params.id);
    const playlist = getPlaylistWithTracks(id, user.id);
    if (!playlist) {
      res.status(404).json({ error: 'Playlist not found.' });
      return;
    }
    if (playlist.ownerId !== user.id) {
      res.status(403).json({ error: 'This playlist belongs to another local profile.' });
      return;
    }
    res.json({ playlist });
  });

  router.patch('/playlists/:id', requireAuth, (req, res) => {
    const user = authUserRow(req);
    const playlist = ownPlaylistOr404(Number(req.params.id), user.id, res);
    if (!playlist) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const sets: string[] = [];
    const params: (string | number)[] = [];
    if (typeof body.name === 'string') {
      const name = sanitizeText(body.name, 60);
      if (!name) {
        res.status(400).json({ error: 'Playlist name is required.' });
        return;
      }
      sets.push('name = ?');
      params.push(name);
    }
    if (typeof body.description === 'string') {
      sets.push('description = ?');
      params.push(sanitizeText(body.description, 200, true));
    }
    if (typeof body.coverTheme === 'string' && ROOM_THEMES.includes(body.coverTheme as never)) {
      sets.push('cover_theme = ?');
      params.push(body.coverTheme);
    }
    if (sets.length > 0) {
      sets.push('updated_at = ?');
      params.push(Date.now(), playlist.id);
      run(`UPDATE playlists SET ${sets.join(', ')} WHERE id = ?`, ...params);
    }
    res.json({ playlist: getPlaylistWithTracks(playlist.id, user.id) });
  });

  router.delete('/playlists/:id', requireAuth, (req, res) => {
    const user = authUserRow(req);
    const playlist = ownPlaylistOr404(Number(req.params.id), user.id, res);
    if (!playlist) return;
    run('DELETE FROM playlists WHERE id = ?', playlist.id);
    res.json({ ok: true });
  });

  router.post('/playlists/:id/tracks', requireAuth, (req, res) => {
    const user = authUserRow(req);
    const playlist = ownPlaylistOr404(Number(req.params.id), user.id, res);
    if (!playlist) return;
    const trackId = Number((req.body as Record<string, unknown>)?.trackId);
    if (!getTrackRow(trackId)) {
      res.status(404).json({ error: 'Track not found.' });
      return;
    }
    const existing = get('SELECT 1 AS x FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?', playlist.id, trackId);
    if (!existing) {
      const max = get<{ m: number | null }>('SELECT MAX(position) AS m FROM playlist_tracks WHERE playlist_id = ?', playlist.id)?.m ?? 0;
      run('INSERT INTO playlist_tracks (playlist_id, track_id, position, added_at) VALUES (?, ?, ?, ?)', playlist.id, trackId, max + 1, Date.now());
      run('UPDATE playlists SET updated_at = ? WHERE id = ?', Date.now(), playlist.id);
    }
    res.status(201).json({ playlist: getPlaylistWithTracks(playlist.id, user.id), duplicate: Boolean(existing) });
  });

  router.delete('/playlists/:id/tracks/:trackId', requireAuth, (req, res) => {
    const user = authUserRow(req);
    const playlist = ownPlaylistOr404(Number(req.params.id), user.id, res);
    if (!playlist) return;
    run('DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?', playlist.id, Number(req.params.trackId));
    run('UPDATE playlists SET updated_at = ? WHERE id = ?', Date.now(), playlist.id);
    res.json({ playlist: getPlaylistWithTracks(playlist.id, user.id) });
  });

  router.patch('/playlists/:id/reorder', requireAuth, (req, res) => {
    const user = authUserRow(req);
    const playlist = ownPlaylistOr404(Number(req.params.id), user.id, res);
    if (!playlist) return;
    const ids = (req.body as Record<string, unknown>)?.trackIds;
    if (!Array.isArray(ids)) {
      res.status(400).json({ error: 'trackIds must be an array.' });
      return;
    }
    const existing = new Set(all<{ track_id: number }>('SELECT track_id FROM playlist_tracks WHERE playlist_id = ?', playlist.id).map((r) => r.track_id));
    const ordered = ids.map(Number).filter((id) => existing.has(id));
    transaction(() => {
      ordered.forEach((id, index) => run('UPDATE playlist_tracks SET position = ? WHERE playlist_id = ? AND track_id = ?', index + 1, playlist.id, id));
      run('UPDATE playlists SET updated_at = ? WHERE id = ?', Date.now(), playlist.id);
    });
    res.json({ playlist: getPlaylistWithTracks(playlist.id, user.id) });
  });

  // -------------------------------------------------------------------------
  // Rooms
  // -------------------------------------------------------------------------

  router.post('/rooms', requireAuth, ah(async (req, res) => {
    const user = authUserRow(req);
    if (tooMany(res, limiters.join, `create-room:${user.id}`)) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const password = typeof body.password === 'string' ? body.password : null;
    if (password && password.length > 0 && (password.length < 4 || password.length > 64)) {
      res.status(400).json({ error: 'Room passwords must be 4–64 characters.' });
      return;
    }
    const scheduledFor = typeof body.scheduledFor === 'number' && Number.isFinite(body.scheduledFor) ? body.scheduledFor : null;
    let room: RoomRow;
    try {
      room = createRoom(user.id, {
        name: typeof body.name === 'string' ? body.name : '',
        description: typeof body.description === 'string' ? body.description : '',
        isPublic: Boolean(body.isPublic),
        password: password || null,
        maxParticipants: Number(body.maxParticipants) || 12,
        theme: typeof body.theme === 'string' ? body.theme : 'nebula',
        permissions: body.permissions && typeof body.permissions === 'object' ? (body.permissions as Record<string, boolean>) : undefined,
        scheduledFor,
      });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Could not create room.' });
      return;
    }
    const online = new Set<string>([user.id]);
    const invite = await buildInvite(req, room.code);
    res.status(201).json({ room: getRoomSummary(room, online), invite });
  }));

  router.get('/rooms/public', optionalAuth, (_req, res) => {
    res.json({ rooms: listPublicRooms((roomId) => hub.onlineUsersInRoom(roomId)) });
  });

  router.get('/rooms/mine', requireAuth, (req, res) => {
    res.json({ rooms: listUserRooms(authUserRow(req).id, (roomId) => hub.onlineUsersInRoom(roomId)) });
  });

  router.get('/rooms/:code/info', requireAuth, (req, res) => {
    if (tooMany(res, limiters.info, `info:${authUserRow(req).id}`)) return;
    const code = normalizeRoomCode(req.params.code);
    const room = getRoomRowByCode(code);
    if (!room) {
      res.status(404).json({ error: 'Room not found. Check the code.', code: 'ROOM_NOT_FOUND' });
      return;
    }
    if (room.status === 'closed') {
      res.status(410).json({ error: 'This room has ended.', code: 'ROOM_CLOSED' });
      return;
    }
    const user = authUserRow(req);
    res.json({
      room: getRoomSummary(room, hub.onlineUsersInRoom(room.id)),
      isMember: isRoomParticipant(room.id, user.id),
      isHost: room.host_id === user.id,
    });
  });

  router.get('/rooms/:code/invite', requireAuth, ah(async (req, res) => {
    const code = normalizeRoomCode(req.params.code);
    const room = getRoomRowByCode(code);
    if (!room) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }
    if (!isRoomParticipant(room.id, authUserRow(req).id)) {
      res.status(403).json({ error: 'Join the room to see its invitation.' });
      return;
    }
    res.json({ invite: await buildInvite(req, room.code), room: getRoomSummary(room, hub.onlineUsersInRoom(room.id)) });
  }));

  // -------------------------------------------------------------------------
  // DJ presets (room state endpoints are handled over WebSocket)
  // -------------------------------------------------------------------------

  router.get('/dj/presets', requireAuth, (req, res) => {
    res.json({ presets: listDjPresets(authUserRow(req).id) });
  });

  router.get('/dj/presets/:id', requireAuth, (req, res) => {
    const preset = getDjPreset(authUserRow(req).id, Number(req.params.id));
    if (!preset) {
      res.status(404).json({ error: 'Preset not found.' });
      return;
    }
    res.json({ preset });
  });

  router.delete('/dj/presets/:id', requireAuth, (req, res) => {
    const user = authUserRow(req);
    const preset = getDjPreset(user.id, Number(req.params.id));
    if (!preset) {
      res.status(404).json({ error: 'Preset not found.' });
      return;
    }
    run('DELETE FROM dj_presets WHERE id = ? AND owner_id = ?', preset.id, user.id);
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Friends
  // -------------------------------------------------------------------------

  router.get('/friends', requireAuth, (req, res) => {
    const user = authUserRow(req);
    const friends = hub.friendList(user.id);
    const requests = getFriendRequests(user.id);
    const pendingIds = new Set<string>([user.id, ...friends.map((f) => f.id), ...requests.incoming.map((r) => r.from.id), ...requests.outgoing.map((r) => r.to.id)]);
    const suggestions = all<UserRow>('SELECT * FROM users ORDER BY last_seen_at DESC LIMIT 40')
      .filter((row) => !pendingIds.has(row.id))
      .slice(0, 12)
      .map((row) => ({ ...serializeUser(row), online: hub.isOnline(row.id) }));
    res.json({ friends, incoming: requests.incoming, outgoing: requests.outgoing, suggestions });
  });

  router.post('/friends/request', requireAuth, (req, res) => {
    const user = authUserRow(req);
    if (tooMany(res, limiters.friends, `friend-req:${user.id}`)) return;
    const username = sanitizeText((req.body as Record<string, unknown>)?.username, 24);
    if (!username) {
      res.status(400).json({ error: 'Enter a username.' });
      return;
    }
    const target = getUserRowByUsername(username);
    if (!target) {
      res.status(404).json({ error: 'No local profile has that username.' });
      return;
    }
    if (target.id === user.id) {
      res.status(400).json({ error: 'You cannot add yourself.' });
      return;
    }
    if (get('SELECT 1 AS x FROM friends WHERE user_id = ? AND friend_id = ?', user.id, target.id)) {
      res.status(409).json({ error: 'You are already friends.' });
      return;
    }
    const reverse = get<{ id: number }>(`SELECT id FROM friend_requests WHERE from_user_id = ? AND to_user_id = ? AND status = 'pending'`, target.id, user.id);
    if (reverse) {
      transaction(() => {
        run(`DELETE FROM friend_requests WHERE id = ?`, reverse.id);
        run('INSERT OR IGNORE INTO friends (user_id, friend_id, created_at) VALUES (?, ?, ?)', user.id, target.id, Date.now());
        run('INSERT OR IGNORE INTO friends (user_id, friend_id, created_at) VALUES (?, ?, ?)', target.id, user.id, Date.now());
      });
      hub.notifyFriendUpdate(user.id);
      hub.notifyFriendUpdate(target.id);
      res.json({ ok: true, autoAccepted: true, message: `You and ${target.username} are now friends.` });
      return;
    }
    if (get('SELECT 1 AS x FROM friend_requests WHERE from_user_id = ? AND to_user_id = ?', user.id, target.id)) {
      res.status(409).json({ error: 'Friend request already sent.' });
      return;
    }
    run(`INSERT INTO friend_requests (from_user_id, to_user_id, status, created_at) VALUES (?, ?, 'pending', ?)`, user.id, target.id, Date.now());
    hub.notifyFriendUpdate(target.id);
    hub.notifyUser(target.id, { type: 'notification', level: 'info', message: `${user.username} sent you a friend request.` });
    res.status(201).json({ ok: true, message: `Friend request sent to ${target.username}.` });
  });

  router.post('/friends/respond', requireAuth, (req, res) => {
    const user = authUserRow(req);
    const body = (req.body || {}) as Record<string, unknown>;
    const requestId = Number(body.requestId);
    const accept = Boolean(body.accept);
    const request = get<{ id: number; from_user_id: string; to_user_id: string }>(`SELECT * FROM friend_requests WHERE id = ? AND to_user_id = ? AND status = 'pending'`, requestId, user.id);
    if (!request) {
      res.status(404).json({ error: 'Friend request not found.' });
      return;
    }
    transaction(() => {
      run('DELETE FROM friend_requests WHERE id = ?', request.id);
      if (accept) {
        run('INSERT OR IGNORE INTO friends (user_id, friend_id, created_at) VALUES (?, ?, ?)', user.id, request.from_user_id, Date.now());
        run('INSERT OR IGNORE INTO friends (user_id, friend_id, created_at) VALUES (?, ?, ?)', request.from_user_id, user.id, Date.now());
      }
    });
    hub.notifyFriendUpdate(user.id);
    hub.notifyFriendUpdate(request.from_user_id);
    hub.notifyUser(request.from_user_id, {
      type: 'notification',
      level: accept ? 'success' : 'info',
      message: accept ? `${user.username} accepted your friend request.` : `${user.username} declined your friend request.`,
    });
    res.json({ ok: true });
  });

  router.delete('/friends/:userId', requireAuth, (req, res) => {
    const user = authUserRow(req);
    const targetId = req.params.userId;
    if (!getUserRowById(targetId)) {
      res.status(404).json({ error: 'Profile not found.' });
      return;
    }
    run('DELETE FROM friends WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)', user.id, targetId, targetId, user.id);
    hub.notifyFriendUpdate(user.id);
    hub.notifyFriendUpdate(targetId);
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // Network / discovery
  // -------------------------------------------------------------------------

  router.get('/network/status', requireAuth, (_req, res) => {
    const port = Number(process.env.PORT || 3000);
    res.json({
      serverName: getSetting('server_name', 'SyncUp'),
      port,
      lanUrls: getLanUrls(port),
      nearbyHosts: discovery.getHosts(),
      remoteAccess: 'disabled',
      offlineCore: true,
    });
  });

  router.get('/network/nearby', requireAuth, ah(async (req, res) => {
    if (tooMany(res, limiters.probe, `nearby:${authUserRow(req).id}`)) return;
    const hosts = discovery.getHosts();
    const probes = await Promise.allSettled(hosts.map((host) => probeHost(host.url)));
    const remoteHosts = probes.filter((p): p is PromiseFulfilledResult<Awaited<ReturnType<typeof probeHost>>> => p.status === 'fulfilled').map((p) => p.value);
    res.json({ nearbyHosts: hosts, remoteHosts });
  }));

  router.post('/network/probe', requireAuth, ah(async (req, res) => {
    const user = authUserRow(req);
    if (tooMany(res, limiters.probe, `probe:${user.id}`)) return;
    const raw = (req.body as Record<string, unknown>)?.url;
    if (typeof raw !== 'string' || raw.length > 300) {
      res.status(400).json({ error: 'Enter a local host URL.' });
      return;
    }
    try {
      const host = await probeHost(raw);
      res.json({ host });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Could not reach that host.' });
    }
  }));

  // -------------------------------------------------------------------------
  // Backup and restore
  // -------------------------------------------------------------------------

  router.get('/backup/download', requireAuth, ah(async (req, res) => {
    const user = authUserRow(req);
    if (tooMany(res, limiters.backup, `backup-download:${user.id}`)) return;
    const includeMusic = req.query.includeMusic !== '0';
    await streamBackup(res, includeMusic);
  }));

  router.post('/backup/restore', requireAuth, (req, res, next) => {
    if (tooMany(res, limiters.backup, `backup-restore:${authUserRow(req).id}`)) return;
    next();
  }, backupUpload.single('backup'), (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Choose a SyncUp backup ZIP file.' });
      return;
    }
    try {
      const result = restoreBackupFromZip(req.file.buffer);
      res.json({ ok: true, ...result, note: 'Backup restored. Reload the app to see the restored data.' });
    } catch (error) {
      if (error instanceof BackupError) {
        res.status(400).json({ error: error.message });
      } else {
        console.error('[backup] restore failed', error);
        res.status(500).json({ error: 'Restore failed. Your existing data was kept where possible.' });
      }
    }
  });

  return router;
}
