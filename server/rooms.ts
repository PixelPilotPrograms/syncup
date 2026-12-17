import crypto from 'node:crypto';
import type {
  AuthUser,
  BattleState,
  ChatMessage,
  DjPreset,
  DjState,
  EffectsState,
  EqState,
  FriendInfo,
  FriendRequest,
  HistoryEntry,
  PlaybackState,
  Playlist,
  QueueItem,
  RoomParticipant,
  RoomPermissions,
  RoomState,
  RoomSummary,
  RoomTheme,
  Track,
  UserPublic,
  UserRoomPermissions,
} from '../shared/types';
import { all, get, run, transaction } from './db';
import { getTrackRow, serializeTrack, trackArtworkUrl } from './library';
import { hashSecret, sanitizeText, verifySecret } from './security';
import { clamp, parseJson, round } from './util';

export type UserRow = {
  id: string;
  username: string;
  password_hash: string | null;
  avatar_color: string;
  avatar_emoji: string;
  avatar_url: string | null;
  bio: string;
  favorite_genres: string;
  theme: string;
  created_at: number;
  last_seen_at: number;
};

export type RoomRow = {
  id: string;
  code: string;
  name: string;
  description: string;
  host_id: string;
  is_public: number;
  password_hash: string | null;
  max_participants: number;
  theme: RoomTheme;
  permissions_json: string;
  status: 'open' | 'scheduled' | 'closed';
  scheduled_for: number | null;
  created_at: number;
  closed_at: number | null;
};

export type QueueRow = {
  id: number;
  room_id: string;
  track_id: number;
  added_by: string | null;
  kind: 'queue' | 'request';
  status: 'pending' | 'queued' | 'playing' | 'played';
  position: number;
  created_at: number;
};

export type RoomStateRow = {
  room_id: string;
  current_queue_id: number | null;
  is_playing: number;
  position_ms: number;
  started_at_ms: number;
  rate: number;
  volume: number;
  muted: number;
  shuffle: number;
  repeat: 'off' | 'all' | 'one';
  crossfade_sec: number;
  rev: number;
  updated_by: string | null;
  updated_at: number;
  eq_json: string;
  effects_json: string;
  xfader: number;
  cue_track_id: number | null;
  cue_playing: number;
  cue_position_ms: number;
  cue_rev: number;
  cue_action: string;
  battle_json: string;
  party_mode: number;
};

type PermitRow = {
  room_id: string;
  user_id: string;
  can_dj: number;
  can_control_playback: number;
  can_queue: number;
  can_request: number;
  can_chat: number;
  updated_at: number;
};

export const ROOM_THEMES: RoomTheme[] = ['nebula', 'ember', 'ocean', 'forest', 'rose', 'midnight'];
export const REACTION_EMOJIS = ['🔥', '❤️', '😂', '🎉', '🤯', '👏', '💜', '🕺', '🙌', '😍', '🥶', '🎧'];
export const SOUNDBOARD_IDS = ['airhorn', 'applause', 'rimshot', 'laser', 'ding', 'drumroll', 'drop', 'boo'];

export const DEFAULT_PERMISSIONS: RoomPermissions = {
  everyoneQueue: true,
  everyoneControl: false,
  requestApproval: true,
  allowChat: true,
  allowSoundboard: true,
  allowVoting: true,
  allowDJ: false,
};

export const DEFAULT_EQ: EqState = { bands: [0, 0, 0, 0, 0] };

export const DEFAULT_EFFECTS: EffectsState = {
  echo: { enabled: false, mix: 0.3, time: 0.28, feedback: 0.35 },
  reverb: { enabled: false, mix: 0.25, decay: 2.2 },
  lowpass: { enabled: false, freq: 12000 },
  highpass: { enabled: false, freq: 30 },
  distortion: { enabled: false, drive: 0.35, mix: 0.35 },
  chorus: { enabled: false, mix: 0.35, rate: 0.8, depth: 0.4 },
};

export const DEFAULT_BATTLE: BattleState = {
  active: false,
  participants: [],
  currentIndex: 0,
  turnSeconds: 45,
  turnEndsAt: null,
};

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function makeRoomCode(): string {
  let suffix = '';
  for (let i = 0; i < 3; i += 1) suffix += ROOM_CODE_CHARS[crypto.randomInt(0, ROOM_CODE_CHARS.length)];
  return `SYNC${suffix}`;
}

export function uniqueRoomCode(): string {
  for (let i = 0; i < 50; i += 1) {
    const code = makeRoomCode();
    if (!get('SELECT 1 AS x FROM rooms WHERE code = ?', code)) return code;
  }
  return `SYNC${crypto.randomInt(100, 999)}`;
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

export function serializeUser(row: UserRow): UserPublic {
  return {
    id: row.id,
    username: row.username,
    avatarColor: row.avatar_color,
    avatarEmoji: row.avatar_emoji,
    avatarUrl: row.avatar_url,
    bio: row.bio,
    favoriteGenres: row.favorite_genres,
    theme: row.theme,
    createdAt: row.created_at,
  };
}

export function serializeAuthUser(row: UserRow): AuthUser {
  return { ...serializeUser(row), hasPasscode: Boolean(row.password_hash) };
}

export function getUserRowById(id: string): UserRow | undefined {
  return get<UserRow>('SELECT * FROM users WHERE id = ?', id);
}

export function getUserRowByUsername(username: string): UserRow | undefined {
  return get<UserRow>('SELECT * FROM users WHERE username = ? COLLATE NOCASE', username);
}

export function getUserPublic(id: string): UserPublic | null {
  const row = getUserRowById(id);
  return row ? serializeUser(row) : null;
}

// ---------------------------------------------------------------------------
// Sanitizers
// ---------------------------------------------------------------------------

export function sanitizePermissions(input: unknown, base: RoomPermissions = DEFAULT_PERMISSIONS): RoomPermissions {
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const merged: RoomPermissions = { ...base };
  for (const key of Object.keys(DEFAULT_PERMISSIONS) as (keyof RoomPermissions)[]) {
    if (typeof src[key] === 'boolean') merged[key] = src[key] as boolean;
  }
  return merged;
}

export function parsePermissions(raw: string | null | undefined): RoomPermissions {
  return sanitizePermissions(parseJson<Record<string, unknown>>(raw, {}), DEFAULT_PERMISSIONS);
}

export function sanitizeEq(input: unknown, base: EqState = DEFAULT_EQ): EqState {
  const src = (input && typeof input === 'object' ? input : {}) as { bands?: unknown };
  const bands = Array.isArray(src.bands) ? src.bands : [];
  const next = [...base.bands] as EqState['bands'];
  for (let i = 0; i < 5; i += 1) {
    if (typeof bands[i] === 'number' && Number.isFinite(bands[i])) next[i] = round(clamp(bands[i], -12, 12), 2);
  }
  return { bands: next };
}

export function sanitizeEffects(input: unknown, base: EffectsState = DEFAULT_EFFECTS): EffectsState {
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const num = (value: unknown, fallback: number, min: number, max: number): number =>
    typeof value === 'number' && Number.isFinite(value) ? round(clamp(value, min, max), 4) : fallback;
  const bool = (value: unknown, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback);
  const group = (key: keyof EffectsState): Record<string, unknown> => {
    const value = src[key];
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  };
  const echo = group('echo');
  const reverb = group('reverb');
  const lowpass = group('lowpass');
  const highpass = group('highpass');
  const distortion = group('distortion');
  const chorus = group('chorus');
  return {
    echo: {
      enabled: bool(echo.enabled, base.echo.enabled),
      mix: num(echo.mix, base.echo.mix, 0, 0.8),
      time: num(echo.time, base.echo.time, 0.05, 0.75),
      feedback: num(echo.feedback, base.echo.feedback, 0, 0.75),
    },
    reverb: {
      enabled: bool(reverb.enabled, base.reverb.enabled),
      mix: num(reverb.mix, base.reverb.mix, 0, 0.8),
      decay: num(reverb.decay, base.reverb.decay, 0.3, 4),
    },
    lowpass: {
      enabled: bool(lowpass.enabled, base.lowpass.enabled),
      freq: num(lowpass.freq, base.lowpass.freq, 150, 16000),
    },
    highpass: {
      enabled: bool(highpass.enabled, base.highpass.enabled),
      freq: num(highpass.freq, base.highpass.freq, 20, 6000),
    },
    distortion: {
      enabled: bool(distortion.enabled, base.distortion.enabled),
      drive: num(distortion.drive, base.distortion.drive, 0, 1),
      mix: num(distortion.mix, base.distortion.mix, 0, 0.8),
    },
    chorus: {
      enabled: bool(chorus.enabled, base.chorus.enabled),
      mix: num(chorus.mix, base.chorus.mix, 0, 0.8),
      rate: num(chorus.rate, base.chorus.rate, 0.1, 5),
      depth: num(chorus.depth, base.chorus.depth, 0, 1),
    },
  };
}

function parseBattle(raw: string | null | undefined): BattleState {
  const value = parseJson<Partial<BattleState>>(raw, {});
  if (!value || typeof value !== 'object' || !Array.isArray(value.participants)) return { ...DEFAULT_BATTLE };
  const participants = value.participants.filter((p) => p && typeof p.userId === 'string' && typeof p.username === 'string').slice(0, 8);
  return {
    active: Boolean(value.active),
    participants: participants.map((p) => ({
      userId: p.userId,
      username: String(p.username).slice(0, 24),
      avatarColor: typeof p.avatarColor === 'string' ? p.avatarColor : '#8B5CF6',
      avatarEmoji: typeof p.avatarEmoji === 'string' ? p.avatarEmoji : '🎧',
    })),
    currentIndex: Math.min(Math.max(0, Number(value.currentIndex) || 0), Math.max(0, participants.length - 1)),
    turnSeconds: clamp(Number(value.turnSeconds) || 45, 15, 300),
    turnEndsAt: typeof value.turnEndsAt === 'number' ? value.turnEndsAt : null,
  };
}

export function getStateRow(roomId: string): RoomStateRow {
  const row = get<RoomStateRow>('SELECT * FROM room_state WHERE room_id = ?', roomId);
  if (row) return row;
  const now = Date.now();
  run(
    `INSERT INTO room_state (room_id, started_at_ms, updated_at, eq_json, effects_json, battle_json)
     VALUES (?, ?, ?, ?, ?, ?)`,
    roomId,
    now,
    now,
    JSON.stringify(DEFAULT_EQ),
    JSON.stringify(DEFAULT_EFFECTS),
    JSON.stringify(DEFAULT_BATTLE),
  );
  return get<RoomStateRow>('SELECT * FROM room_state WHERE room_id = ?', roomId)!;
}

function parseDjState(row: RoomStateRow): DjState {
  const eq = sanitizeEq(parseJson<Partial<EqState>>(row.eq_json, DEFAULT_EQ), DEFAULT_EQ);
  const effects = parseJson<Partial<EffectsState>>(row.effects_json, DEFAULT_EFFECTS);
  return {
    eq,
    effects: sanitizeEffects(effects, DEFAULT_EFFECTS),
    xfader: clamp(row.xfader, 0, 1),
    cueTrackId: row.cue_track_id ?? null,
    cuePlaying: Boolean(row.cue_playing),
    cuePositionMs: row.cue_position_ms || 0,
    cueRev: row.cue_rev || 0,
    cueAction: (['play', 'pause', 'restart', 'seek', 'load'].includes(row.cue_action) ? row.cue_action : '') as DjState['cueAction'],
  };
}

export function getPlaybackState(row: RoomStateRow): PlaybackState {
  return {
    queueItemId: row.current_queue_id ?? null,
    isPlaying: Boolean(row.is_playing),
    positionMs: row.position_ms,
    startedAt: row.started_at_ms,
    rate: row.rate,
    volume: clamp(row.volume, 0, 1),
    muted: Boolean(row.muted),
    shuffle: Boolean(row.shuffle),
    repeat: row.repeat,
    crossfadeSec: row.crossfade_sec,
    rev: row.rev,
    updatedBy: row.updated_by,
  };
}

export function effectivePositionMs(row: RoomStateRow, at = Date.now()): number {
  if (!row.is_playing) return Math.max(0, row.position_ms);
  return Math.max(0, row.position_ms + (at - row.started_at_ms) * row.rate);
}

// ---------------------------------------------------------------------------
// Rooms and authorization
// ---------------------------------------------------------------------------

export function getRoomRowByCode(code: string): RoomRow | undefined {
  return get<RoomRow>('SELECT * FROM rooms WHERE code = ?', code);
}

export function getRoomRowById(id: string): RoomRow | undefined {
  return get<RoomRow>('SELECT * FROM rooms WHERE id = ?', id);
}

export function isRoomParticipant(roomId: string, userId: string): boolean {
  return Boolean(get('SELECT 1 AS x FROM room_participants WHERE room_id = ? AND user_id = ?', roomId, userId));
}

function getPermitRow(roomId: string, userId: string): PermitRow | undefined {
  return get<PermitRow>('SELECT * FROM room_permissions WHERE room_id = ? AND user_id = ?', roomId, userId);
}

function battleTurn(room: RoomRow, userId: string): boolean {
  const state = getStateRow(room.id);
  const battle = parseBattle(state.battle_json);
  if (!battle.active || battle.participants.length === 0) return false;
  return battle.participants[battle.currentIndex]?.userId === userId;
}

export type Authz = {
  isHost: boolean;
  isParticipant: boolean;
  canManageRoom: boolean;
  canControlPlayback: boolean;
  canControlDJ: boolean;
  canQueue: boolean;
  canRequest: boolean;
  canChat: boolean;
  canSoundboard: boolean;
  canVote: boolean;
  effective: UserRoomPermissions & { isHost: boolean };
};

export function computeAuthz(room: RoomRow, userId: string): Authz {
  const state = getStateRow(room.id);
  if (!isRoomParticipant(room.id, userId)) {
    return {
      isHost: false,
      isParticipant: false,
      canManageRoom: false,
      canControlPlayback: false,
      canControlDJ: false,
      canQueue: false,
      canRequest: false,
      canChat: false,
      canSoundboard: false,
      canVote: false,
      effective: { isHost: false, canDj: false, canControlPlayback: false, canQueue: false, canRequest: false, canChat: false },
    };
  }
  const isHost = room.host_id === userId;
  const permissions = parsePermissions(room.permissions_json);
  const permit = getPermitRow(room.id, userId);
  const onTurn = battleTurn(room, userId);
  const partyMode = Boolean(state.party_mode);
  const allowDj = isHost || permissions.allowDJ || Boolean(permit?.can_dj) || onTurn;
  const allowPlayback = isHost || permissions.everyoneControl || Boolean(permit?.can_control_playback) || partyMode || onTurn;
  const allowQueue = isHost || permissions.everyoneQueue || Boolean(permit?.can_queue) || partyMode;
  const allowRequest = isHost || Boolean(permit?.can_request ?? 1);
  const allowChat = isHost || (permissions.allowChat && Boolean(permit?.can_chat ?? 1));
  const allowSoundboard = isHost || permissions.allowSoundboard;
  const canVote = isHost || permissions.allowVoting;
  return {
    isHost,
    isParticipant: true,
    canManageRoom: isHost,
    canControlPlayback: allowPlayback,
    canControlDJ: allowDj,
    canQueue: allowQueue,
    canRequest: allowRequest,
    canChat: allowChat,
    canSoundboard: allowSoundboard,
    canVote,
    effective: {
      isHost,
      canDj: allowDj,
      canControlPlayback: allowPlayback,
      canQueue: allowQueue,
      canRequest: allowRequest,
      canChat: allowChat,
    },
  };
}

export function getRoomSummary(row: RoomRow, onlineIds?: Set<string>): RoomSummary {
  const host = getUserRowById(row.host_id);
  const counts = get<{ total: number }>('SELECT COUNT(*) AS total FROM room_participants WHERE room_id = ?', row.id);
  let onlineCount = 0;
  if (onlineIds) {
    for (const participant of all<{ user_id: string }>('SELECT user_id FROM room_participants WHERE room_id = ?', row.id)) {
      if (onlineIds.has(participant.user_id)) onlineCount += 1;
    }
  }
  const state = getStateRow(row.id);
  let nowPlaying: RoomSummary['nowPlaying'] = null;
  if (state.current_queue_id) {
    const item = get<QueueRow>('SELECT * FROM queue_items WHERE id = ?', state.current_queue_id);
    const track = item ? getTrackRow(item.track_id) : null;
    if (track) nowPlaying = { title: track.title, artist: track.artist, artworkUrl: trackArtworkUrl(track.artwork_path) };
  }
  const battle = parseBattle(state.battle_json);
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    hostId: row.host_id,
    hostName: host?.username || 'Unknown host',
    hostAvatarColor: host?.avatar_color || '#8B5CF6',
    hostAvatarEmoji: host?.avatar_emoji || '🎧',
    isPublic: Boolean(row.is_public),
    hasPassword: Boolean(row.password_hash),
    maxParticipants: row.max_participants,
    participantCount: counts?.total ?? 0,
    onlineCount,
    theme: row.theme,
    status: row.status,
    scheduledFor: row.scheduled_for,
    createdAt: row.created_at,
    permissions: parsePermissions(row.permissions_json),
    nowPlaying,
    isPlaying: Boolean(state.is_playing),
    djBattle: battle.active,
    partyMode: Boolean(state.party_mode),
  };
}

export function listPublicRooms(onlineForRoom?: (roomId: string) => Set<string>): RoomSummary[] {
  const rows = all<RoomRow>(
    `SELECT * FROM rooms WHERE is_public = 1 AND status IN ('open', 'scheduled') ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, created_at DESC LIMIT 60`,
  );
  return rows.map((row) => getRoomSummary(row, onlineForRoom?.(row.id)));
}

export function listUserRooms(userId: string, onlineForRoom?: (roomId: string) => Set<string>): RoomSummary[] {
  const rows = all<RoomRow>(
    `SELECT r.* FROM rooms r JOIN room_participants p ON p.room_id = r.id
     WHERE p.user_id = ?
     ORDER BY CASE r.status WHEN 'open' THEN 0 WHEN 'scheduled' THEN 1 ELSE 2 END, r.created_at DESC LIMIT 40`,
    userId,
  );
  return rows.map((row) => getRoomSummary(row, onlineForRoom?.(row.id)));
}

export type CreateRoomInput = {
  name: string;
  description?: string;
  isPublic?: boolean;
  password?: string | null;
  maxParticipants?: number;
  theme?: string;
  permissions?: Partial<RoomPermissions>;
  scheduledFor?: number | null;
};

export function createRoom(hostId: string, input: CreateRoomInput): RoomRow {
  const name = sanitizeText(input.name, 50);
  if (!name) throw new Error('Room name is required');
  const description = sanitizeText(input.description || '', 240, true);
  const theme = (ROOM_THEMES.includes(input.theme as RoomTheme) ? input.theme : 'nebula') as RoomTheme;
  const maxParticipants = Math.round(clamp(Number(input.maxParticipants) || 12, 2, 50));
  const password = typeof input.password === 'string' && input.password.length >= 4 ? input.password.slice(0, 64) : null;
  const permissions = sanitizePermissions(input.permissions, DEFAULT_PERMISSIONS);
  const now = Date.now();
  let scheduledFor: number | null = null;
  if (typeof input.scheduledFor === 'number' && Number.isFinite(input.scheduledFor) && input.scheduledFor > now + 15_000) {
    scheduledFor = Math.min(input.scheduledFor, now + 365 * 24 * 60 * 60 * 1000);
  }
  const status: RoomRow['status'] = scheduledFor ? 'scheduled' : 'open';
  const id = crypto.randomUUID();
  const code = uniqueRoomCode();
  transaction(() => {
    run(
      `INSERT INTO rooms (id, code, name, description, host_id, is_public, password_hash, max_participants, theme, permissions_json, status, scheduled_for, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      code,
      name,
      description,
      hostId,
      input.isPublic ? 1 : 0,
      password ? hashSecret(password) : null,
      maxParticipants,
      theme,
      JSON.stringify(permissions),
      status,
      scheduledFor,
      now,
    );
    run(`INSERT INTO room_participants (room_id, user_id, role, joined_at) VALUES (?, ?, 'host', ?)`, id, hostId, now);
    run(
      `INSERT INTO room_permissions (room_id, user_id, can_dj, can_control_playback, can_queue, can_request, can_chat, updated_at)
       VALUES (?, ?, 1, 1, 1, 1, 1, ?)`,
      id,
      hostId,
      now,
    );
    run(
      `INSERT INTO room_state (room_id, started_at_ms, updated_at, eq_json, effects_json, battle_json)
       VALUES (?, ?, ?, ?, ?, ?)`,
      id,
      now,
      now,
      JSON.stringify(DEFAULT_EQ),
      JSON.stringify(DEFAULT_EFFECTS),
      JSON.stringify(DEFAULT_BATTLE),
    );
  });
  return getRoomRowById(id)!;
}

export type JoinRoomResult = { ok: true; room: RoomRow } | { ok: false; code: string; error: string };

export function joinRoom(code: string, userId: string, password?: string): JoinRoomResult {
  const room = getRoomRowByCode(code);
  if (!room) return { ok: false, code: 'ROOM_NOT_FOUND', error: 'Room not found. Check the code.' };
  if (room.status === 'closed') return { ok: false, code: 'ROOM_CLOSED', error: 'This room has ended.' };
  if (room.status === 'scheduled' && (room.scheduled_for ?? 0) > Date.now()) {
    return { ok: false, code: 'ROOM_SCHEDULED', error: 'This room has not started yet.' };
  }
  if (isRoomParticipant(room.id, userId)) return { ok: true, room };
  const count = get<{ c: number }>('SELECT COUNT(*) AS c FROM room_participants WHERE room_id = ?', room.id)?.c ?? 0;
  if (count >= room.max_participants) return { ok: false, code: 'ROOM_FULL', error: 'This room is full.' };
  if (room.password_hash && !verifySecret(password || '', room.password_hash)) {
    return { ok: false, code: 'BAD_PASSWORD', error: 'This room needs a password.' };
  }
  const user = getUserRowById(userId);
  const now = Date.now();
  transaction(() => {
    run(`INSERT INTO room_participants (room_id, user_id, role, joined_at) VALUES (?, ?, 'guest', ?)`, room.id, userId, now);
    run(
      `INSERT OR IGNORE INTO room_permissions (room_id, user_id, can_dj, can_control_playback, can_queue, can_request, can_chat, updated_at)
       VALUES (?, ?, 0, 0, 1, 1, 1, ?)`,
      room.id,
      userId,
      now,
    );
    if (room.status === 'scheduled') run(`UPDATE rooms SET status = 'open', scheduled_for = NULL WHERE id = ?`, room.id);
    run(
      `INSERT INTO chat_messages (room_id, user_id, kind, content, created_at) VALUES (?, NULL, 'system', ?, ?)`,
      room.id,
      `${user?.username || 'Someone'} joined the room`,
      now,
    );
  });
  return { ok: true, room: getRoomRowById(room.id)! };
}

export function openDueScheduledRooms(at = Date.now()): RoomRow[] {
  const due = all<RoomRow>(`SELECT * FROM rooms WHERE status = 'scheduled' AND scheduled_for IS NOT NULL AND scheduled_for <= ?`, at);
  for (const room of due) {
    run(`UPDATE rooms SET status = 'open', scheduled_for = NULL WHERE id = ?`, room.id);
  }
  return due;
}

export function startRoom(room: RoomRow): RoomRow {
  if (room.status === 'closed') throw new Error('Room is closed');
  run(`UPDATE rooms SET status = 'open', scheduled_for = NULL WHERE id = ?`, room.id);
  return getRoomRowById(room.id)!;
}

export function closeRoom(room: RoomRow): void {
  run(`UPDATE rooms SET status = 'closed', closed_at = ? WHERE id = ?`, Date.now(), room.id);
}

export function updateRoom(room: RoomRow, patch: Record<string, unknown>): RoomRow {
  const sets: string[] = [];
  const params: (string | number | null)[] = [];
  if (typeof patch.name === 'string') {
    const name = sanitizeText(patch.name, 50);
    if (!name) throw new Error('Room name is required');
    sets.push('name = ?');
    params.push(name);
  }
  if (typeof patch.description === 'string') {
    sets.push('description = ?');
    params.push(sanitizeText(patch.description, 240, true));
  }
  if (typeof patch.theme === 'string' && ROOM_THEMES.includes(patch.theme as RoomTheme)) {
    sets.push('theme = ?');
    params.push(patch.theme);
  }
  if (typeof patch.isPublic === 'boolean') {
    sets.push('is_public = ?');
    params.push(patch.isPublic ? 1 : 0);
  }
  if (typeof patch.maxParticipants === 'number') {
    sets.push('max_participants = ?');
    params.push(Math.round(clamp(patch.maxParticipants, 2, 50)));
  }
  if (patch.removePassword === true) {
    sets.push('password_hash = NULL');
  } else if (typeof patch.password === 'string' && patch.password.length >= 4) {
    sets.push('password_hash = ?');
    params.push(hashSecret(patch.password.slice(0, 64)));
  }
  if (patch.permissions && typeof patch.permissions === 'object') {
    sets.push('permissions_json = ?');
    params.push(JSON.stringify(sanitizePermissions(patch.permissions, parsePermissions(room.permissions_json))));
  }
  if (sets.length > 0) {
    params.push(room.id);
    run(`UPDATE rooms SET ${sets.join(', ')} WHERE id = ?`, ...params);
  }
  return getRoomRowById(room.id)!;
}

export function removeParticipant(roomId: string, userId: string): boolean {
  const participant = get<{ role: string }>('SELECT role FROM room_participants WHERE room_id = ? AND user_id = ?', roomId, userId);
  if (!participant) return false;
  transaction(() => {
    run('DELETE FROM room_permissions WHERE room_id = ? AND user_id = ?', roomId, userId);
    run('DELETE FROM room_participants WHERE room_id = ? AND user_id = ?', roomId, userId);
    const state = getStateRow(roomId);
    const battle = parseBattle(state.battle_json);
    if (battle.participants.some((p) => p.userId === userId)) {
      const participants = battle.participants.filter((p) => p.userId !== userId);
      const nextBattle: BattleState = { ...battle, participants, currentIndex: Math.min(battle.currentIndex, Math.max(0, participants.length - 1)) };
      run('UPDATE room_state SET battle_json = ? WHERE room_id = ?', JSON.stringify(nextBattle), roomId);
    }
  });
  return true;
}

export function setParticipantPermissions(
  room: RoomRow,
  targetUserId: string,
  patch: Partial<UserRoomPermissions>,
): PermitRow {
  if (!isRoomParticipant(room.id, targetUserId)) throw new Error('That listener is not in this room');
  const existing = getPermitRow(room.id, targetUserId) || {
    room_id: room.id,
    user_id: targetUserId,
    can_dj: 0,
    can_control_playback: 0,
    can_queue: 1,
    can_request: 1,
    can_chat: 1,
    updated_at: Date.now(),
  };
  const next: PermitRow = {
    ...existing,
    can_dj: typeof patch.canDj === 'boolean' ? (patch.canDj ? 1 : 0) : existing.can_dj,
    can_control_playback: typeof patch.canControlPlayback === 'boolean' ? (patch.canControlPlayback ? 1 : 0) : existing.can_control_playback,
    can_queue: typeof patch.canQueue === 'boolean' ? (patch.canQueue ? 1 : 0) : existing.can_queue,
    can_request: typeof patch.canRequest === 'boolean' ? (patch.canRequest ? 1 : 0) : existing.can_request,
    can_chat: typeof patch.canChat === 'boolean' ? (patch.canChat ? 1 : 0) : existing.can_chat,
    updated_at: Date.now(),
  };
  run(
    `INSERT INTO room_permissions (room_id, user_id, can_dj, can_control_playback, can_queue, can_request, can_chat, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(room_id, user_id) DO UPDATE SET
       can_dj = excluded.can_dj, can_control_playback = excluded.can_control_playback,
       can_queue = excluded.can_queue, can_request = excluded.can_request,
       can_chat = excluded.can_chat, updated_at = excluded.updated_at`,
    next.room_id,
    next.user_id,
    next.can_dj,
    next.can_control_playback,
    next.can_queue,
    next.can_request,
    next.can_chat,
    next.updated_at,
  );
  return next;
}

// ---------------------------------------------------------------------------
// Queue, messages, reactions
// ---------------------------------------------------------------------------

export function serializeQueueRow(row: QueueRow, viewerId?: string): QueueItem | null {
  const trackRow = getTrackRow(row.track_id);
  if (!trackRow) return null;
  const votes = get<{ c: number }>('SELECT COUNT(*) AS c FROM queue_votes WHERE queue_item_id = ?', row.id)?.c ?? 0;
  const votedByMe = viewerId
    ? Boolean(get('SELECT 1 AS x FROM queue_votes WHERE queue_item_id = ? AND user_id = ?', row.id, viewerId))
    : false;
  const addedBy = row.added_by ? getUserPublic(row.added_by) : null;
  return {
    id: row.id,
    roomId: row.room_id,
    track: serializeTrack(trackRow, { viewerId }),
    addedBy,
    kind: row.kind,
    status: row.status,
    position: row.position,
    votes,
    votedByMe,
    createdAt: row.created_at,
  };
}

export function sortedQueueRows(roomId: string, statuses: QueueRow['status'][]): QueueRow[] {
  const placeholders = statuses.map(() => '?').join(',');
  const rows = all<QueueRow>(
    `SELECT * FROM queue_items WHERE room_id = ? AND status IN (${placeholders}) ORDER BY position ASC, id ASC`,
    roomId,
    ...statuses,
  );
  const withVotes = rows.map((row) => ({
    row,
    votes: get<{ c: number }>('SELECT COUNT(*) AS c FROM queue_votes WHERE queue_item_id = ?', row.id)?.c ?? 0,
  }));
  withVotes.sort((a, b) => b.votes - a.votes || a.row.position - b.row.position || a.row.id - b.row.id);
  return withVotes.map((x) => x.row);
}

export function insertMessage(
  roomId: string,
  userId: string | null,
  kind: ChatMessage['kind'],
  content: string,
  trackId: number | null = null,
  trackTitle: string | null = null,
): ChatMessage | null {
  const clean = sanitizeText(content, 500, true);
  if (!clean) return null;
  const result = run(
    `INSERT INTO chat_messages (room_id, user_id, kind, content, track_id, track_title, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    roomId,
    userId,
    kind,
    clean,
    trackId,
    trackTitle,
    Date.now(),
  );
  return getChatMessage(result.lastInsertRowid);
}

export function getChatMessage(id: number): ChatMessage | null {
  const row = get<{
    id: number;
    room_id: string;
    user_id: string | null;
    kind: ChatMessage['kind'];
    content: string;
    track_id: number | null;
    track_title: string | null;
    created_at: number;
  }>('SELECT * FROM chat_messages WHERE id = ?', id);
  if (!row) return null;
  return {
    id: row.id,
    roomId: row.room_id,
    user: row.user_id ? getUserPublic(row.user_id) : null,
    kind: row.kind,
    content: row.content,
    trackId: row.track_id,
    trackTitle: row.track_title,
    createdAt: row.created_at,
  };
}

export function getRecentMessages(roomId: string, limit = 80): ChatMessage[] {
  const rows = all<{ id: number }>(
    `SELECT id FROM chat_messages WHERE room_id = ? ORDER BY created_at DESC, id DESC LIMIT ?`,
    roomId,
    limit,
  ).reverse();
  return rows.map((r) => getChatMessage(r.id)).filter((m): m is ChatMessage => Boolean(m));
}

export function addQueueItem(room: RoomRow, userId: string, trackId: number, kindInput?: string): { ok: boolean; item?: QueueItem; error?: string } {
  const authz = computeAuthz(room, userId);
  if (!authz.isParticipant) return { ok: false, error: 'Join the room first.' };
  const track = getTrackRow(trackId);
  if (!track) return { ok: false, error: 'Track not found in this library.' };
  const wantsRequest = kindInput === 'request' || !authz.canQueue;
  if (wantsRequest && !authz.canRequest) return { ok: false, error: 'You do not have permission to request songs.' };
  if (!wantsRequest && !authz.canQueue) return { ok: false, error: 'You do not have permission to add songs.' };
  const permissions = parsePermissions(room.permissions_json);
  const needsApproval = wantsRequest && permissions.requestApproval && !authz.isHost;
  const status: QueueRow['status'] = needsApproval ? 'pending' : 'queued';
  const kind: QueueRow['kind'] = wantsRequest ? 'request' : 'queue';
  const maxPos = get<{ m: number | null }>('SELECT MAX(position) AS m FROM queue_items WHERE room_id = ?', room.id)?.m ?? 0;
  const result = run(
    `INSERT INTO queue_items (room_id, track_id, added_by, kind, status, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    room.id,
    trackId,
    userId,
    kind,
    status,
    maxPos + 1,
    Date.now(),
  );
  const row = get<QueueRow>('SELECT * FROM queue_items WHERE id = ?', result.lastInsertRowid)!;
  return { ok: true, item: serializeQueueRow(row, userId) || undefined };
}

export function removeQueueItem(room: RoomRow, userId: string, itemId: number): { ok: boolean; error?: string; wasPlaying?: boolean; item?: QueueItem } {
  const authz = computeAuthz(room, userId);
  const row = get<QueueRow>('SELECT * FROM queue_items WHERE id = ? AND room_id = ?', itemId, room.id);
  if (!row) return { ok: false, error: 'Queue item not found.' };
  const ownPending = row.added_by === userId && row.status === 'pending';
  const ownQueued = row.added_by === userId && row.status === 'queued' && authz.canQueue;
  if (!authz.isHost && !ownPending && !ownQueued) return { ok: false, error: 'You cannot remove this song.' };
  const wasPlaying = row.status === 'playing';
  const serialized = serializeQueueRow(row, userId) || undefined;
  run('DELETE FROM queue_items WHERE id = ?', itemId);
  if (wasPlaying) {
    run('UPDATE room_state SET current_queue_id = NULL WHERE room_id = ? AND current_queue_id = ?', room.id, itemId);
    const next = sortedQueueRows(room.id, ['queued'])[0];
    if (next) beginQueueItem(room, next.id, userId);
    else stopQueue(room.id, userId);
  }
  return { ok: true, wasPlaying, item: serialized };
}

export function voteQueueItem(room: RoomRow, userId: string, itemId: number): { ok: boolean; error?: string; voted?: boolean } {
  const authz = computeAuthz(room, userId);
  if (!authz.canVote) return { ok: false, error: 'Voting is turned off in this room.' };
  const row = get<QueueRow>('SELECT * FROM queue_items WHERE id = ? AND room_id = ?', itemId, room.id);
  if (!row || row.status !== 'queued') return { ok: false, error: 'This song is not open for voting.' };
  const existing = get('SELECT 1 AS x FROM queue_votes WHERE queue_item_id = ? AND user_id = ?', itemId, userId);
  if (existing) run('DELETE FROM queue_votes WHERE queue_item_id = ? AND user_id = ?', itemId, userId);
  else run('INSERT INTO queue_votes (queue_item_id, user_id, created_at) VALUES (?, ?, ?)', itemId, userId, Date.now());
  return { ok: true, voted: !existing };
}

export function approveQueueItem(room: RoomRow, actorId: string, itemId: number, approve: boolean): { ok: boolean; error?: string } {
  const row = get<QueueRow>('SELECT * FROM queue_items WHERE id = ? AND room_id = ?', itemId, room.id);
  if (!row) return { ok: false, error: 'Request not found.' };
  if (row.status !== 'pending') return { ok: false, error: 'This request was already handled.' };
  const track = getTrackRow(row.track_id);
  if (approve) {
    run(`UPDATE queue_items SET kind = 'queue', status = 'queued' WHERE id = ?`, itemId);
    insertMessage(room.id, null, 'system', `Host approved “${track?.title || 'a request'}”`, row.track_id, track?.title || null);
  } else {
    run('DELETE FROM queue_items WHERE id = ?', itemId);
    insertMessage(room.id, null, 'system', `Host declined “${track?.title || 'a request'}”`, row.track_id, track?.title || null);
  }
  return { ok: true };
}

export function reorderQueue(room: RoomRow, itemIds: number[]): { ok: boolean; error?: string } {
  const queued = all<QueueRow>(`SELECT * FROM queue_items WHERE room_id = ? AND status = 'queued'`, room.id);
  const queuedIds = new Set(queued.map((q) => q.id));
  const filtered = itemIds.filter((id) => queuedIds.has(id));
  if (filtered.length === 0) return { ok: false, error: 'No queued songs to reorder.' };
  transaction(() => {
    filtered.forEach((id, index) => run('UPDATE queue_items SET position = ? WHERE id = ?', index + 1, id));
    let nextPos = filtered.length + 1;
    for (const row of queued) {
      if (!filtered.includes(row.id)) run('UPDATE queue_items SET position = ? WHERE id = ?', nextPos++, row.id);
    }
  });
  return { ok: true };
}

export function recordRoomHistory(room: RoomRow, trackRow: ReturnType<typeof getTrackRow>, trackId: number): void {
  if (!trackRow) return;
  const participants = all<{ user_id: string }>('SELECT user_id FROM room_participants WHERE room_id = ?', room.id);
  const playedAt = Date.now();
  const artworkUrl = trackArtworkUrl(trackRow.artwork_path);
  for (const participant of participants) {
    run(
      `INSERT INTO listening_history (user_id, room_id, room_code, room_name, room_theme, track_id, track_title, artist, album, artwork_url, played_at, duration_ms, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'room')`,
      participant.user_id,
      room.id,
      room.code,
      room.name,
      room.theme,
      trackId,
      trackRow.title,
      trackRow.artist,
      trackRow.album,
      artworkUrl,
      playedAt,
      trackRow.duration_ms,
    );
  }
}

export function beginQueueItem(room: RoomRow, queueItemId: number, actorId: string | null): boolean {
  const item = get<QueueRow>('SELECT * FROM queue_items WHERE id = ? AND room_id = ?', queueItemId, room.id);
  if (!item) return false;
  const track = getTrackRow(item.track_id);
  if (!track) return false;
  const now = Date.now();
  transaction(() => {
    run(`UPDATE queue_items SET status = 'played' WHERE room_id = ? AND status = 'playing' AND id != ?`, room.id, queueItemId);
    run(`UPDATE queue_items SET status = 'playing' WHERE id = ?`, queueItemId);
  });
  run(
    `UPDATE room_state SET current_queue_id = ?, is_playing = 1, position_ms = 0, started_at_ms = ?, rev = rev + 1,
       updated_by = ?, updated_at = ? WHERE room_id = ?`,
    queueItemId,
    now,
    actorId,
    now,
    room.id,
  );
  recordRoomHistory(room, track, item.track_id);
  return true;
}

export function stopQueue(roomId: string, actorId: string | null): void {
  const now = Date.now();
  run(
    `UPDATE room_state SET current_queue_id = NULL, is_playing = 0, position_ms = 0, started_at_ms = ?, rev = rev + 1, updated_by = ?, updated_at = ? WHERE room_id = ?`,
    now,
    actorId,
    now,
    roomId,
  );
}

export function advanceQueue(room: RoomRow, actorId: string, opts: { auto?: boolean; direction?: 1 | -1 } = {}): boolean {
  const state = getStateRow(room.id);
  const direction = opts.direction ?? 1;
  const auto = Boolean(opts.auto);
  const now = Date.now();
  if (direction === -1) {
    if (state.current_queue_id) {
      const current = get<QueueRow>('SELECT * FROM queue_items WHERE id = ?', state.current_queue_id);
      if (current && current.status === 'playing') {
        const pos = effectivePositionMs(state, now);
        const track = getTrackRow(current.track_id);
        if (pos > 3000 || !track) {
          run(
            `UPDATE room_state SET position_ms = 0, started_at_ms = ?, rev = rev + 1, is_playing = CASE WHEN current_queue_id IS NULL THEN 0 ELSE 1 END, updated_by = ?, updated_at = ? WHERE room_id = ?`,
            now,
            actorId,
            now,
            room.id,
          );
          return true;
        }
        const previous = get<QueueRow>(
          `SELECT * FROM queue_items WHERE room_id = ? AND status = 'played' AND id != ? ORDER BY id DESC LIMIT 1`,
          room.id,
          current.id,
        );
        if (previous) {
          // Put the old current back at the front of the queue after starting the previous song.
          run(`UPDATE queue_items SET status = 'queued' WHERE id = ?`, current.id);
          return beginQueueItem(room, previous.id, actorId);
        }
        run(
          `UPDATE room_state SET position_ms = 0, started_at_ms = ?, rev = rev + 1, updated_by = ?, updated_at = ? WHERE room_id = ?`,
          now,
          actorId,
          now,
          room.id,
        );
        return true;
      }
    }
    return false;
  }

  // Repeat-one applies only to natural track completion.
  if (auto && state.repeat === 'one' && state.current_queue_id) {
    const current = get<QueueRow>('SELECT * FROM queue_items WHERE id = ?', state.current_queue_id);
    if (current) {
      run(
        `UPDATE room_state SET position_ms = 0, started_at_ms = ?, is_playing = 1, rev = rev + 1, updated_by = ?, updated_at = ? WHERE room_id = ?`,
        now,
        actorId,
        now,
        room.id,
      );
      run(`UPDATE queue_items SET status = 'played' WHERE room_id = ? AND status = 'playing' AND id != ?`, room.id, current.id);
      run(`UPDATE queue_items SET status = 'playing' WHERE id = ?`, current.id);
      return true;
    }
  }

  let candidates = sortedQueueRows(room.id, ['queued']);
  if (candidates.length === 0 && (state.repeat === 'all' || !auto) && state.current_queue_id) {
    // Manual "next" wraps the played list when repeat-all is on. When repeat is off and the queue is empty, stop.
    if (state.repeat === 'all') {
      run(`UPDATE queue_items SET status = 'queued' WHERE room_id = ? AND status = 'played'`, room.id);
      candidates = sortedQueueRows(room.id, ['queued']);
    }
  }
  if (candidates.length === 0 && auto && state.repeat === 'all') {
    run(`UPDATE queue_items SET status = 'queued' WHERE room_id = ? AND status = 'played'`, room.id);
    candidates = sortedQueueRows(room.id, ['queued']);
  }
  if (candidates.length === 0) {
    if (state.current_queue_id) run(`UPDATE queue_items SET status = 'played' WHERE room_id = ? AND status = 'playing'`, room.id);
    stopQueue(room.id, actorId);
    return false;
  }
  let next = candidates[0];
  if (state.shuffle && candidates.length > 1) {
    next = candidates[crypto.randomInt(0, candidates.length)];
  }
  return beginQueueItem(room, next.id, actorId);
}

export function playQueueItem(room: RoomRow, userId: string, itemId: number): { ok: boolean; error?: string } {
  const authz = computeAuthz(room, userId);
  if (!authz.canControlPlayback) return { ok: false, error: 'You do not have permission to control playback.' };
  const item = get<QueueRow>('SELECT * FROM queue_items WHERE id = ? AND room_id = ?', itemId, room.id);
  if (!item) return { ok: false, error: 'Queue item not found.' };
  if (item.status === 'pending') return { ok: false, error: 'The host must approve this request first.' };
  beginQueueItem(room, itemId, userId);
  return { ok: true };
}

export type PlaybackCommandResult = { ok: boolean; error?: string; changed?: boolean };

export function executePlaybackCommand(room: RoomRow, userId: string, action: string, value?: number | string | boolean): PlaybackCommandResult {
  const authz = computeAuthz(room, userId);
  if (!authz.canControlPlayback) return { ok: false, error: 'You do not have permission to control playback.' };
  const state = getStateRow(room.id);
  const now = Date.now();
  const update = (fields: string[], params: (string | number | null)[]) => {
    run(`UPDATE room_state SET ${fields.join(', ')}, updated_by = ?, updated_at = ? WHERE room_id = ?`, ...params, userId, now, room.id);
  };

  switch (action) {
    case 'play': {
      if (state.is_playing) return { ok: true, changed: false };
      if (!state.current_queue_id) {
        const next = sortedQueueRows(room.id, ['queued'])[0];
        if (!next) return { ok: false, error: 'Add a song to the queue first.' };
        beginQueueItem(room, next.id, userId);
        return { ok: true, changed: true };
      }
      const current = get<QueueRow>('SELECT * FROM queue_items WHERE id = ?', state.current_queue_id);
      if (!current) {
        const next = sortedQueueRows(room.id, ['queued'])[0];
        if (next) beginQueueItem(room, next.id, userId);
        else return { ok: false, error: 'Add a song to the queue first.' };
        return { ok: true, changed: true };
      }
      run(`UPDATE queue_items SET status = 'playing' WHERE id = ?`, current.id);
      update(['is_playing = 1', 'started_at_ms = ?', 'rev = rev + 1'], [now]);
      return { ok: true, changed: true };
    }
    case 'pause': {
      if (!state.is_playing) return { ok: true, changed: false };
      const pos = effectivePositionMs(state, now);
      update(['is_playing = 0', 'position_ms = ?', 'started_at_ms = ?', 'rev = rev + 1'], [Math.round(pos), now]);
      return { ok: true, changed: true };
    }
    case 'toggle': {
      return executePlaybackCommand(room, userId, state.is_playing ? 'pause' : 'play');
    }
    case 'next': {
      advanceQueue(room, userId, { auto: false, direction: 1 });
      return { ok: true, changed: true };
    }
    case 'prev': {
      advanceQueue(room, userId, { auto: false, direction: -1 });
      return { ok: true, changed: true };
    }
    case 'seek': {
      if (!state.current_queue_id) return { ok: false, error: 'Nothing is playing.' };
      const current = get<QueueRow>('SELECT * FROM queue_items WHERE id = ?', state.current_queue_id);
      const track = current ? getTrackRow(current.track_id) : null;
      const pos = clamp(typeof value === 'number' ? value : Number(value) || 0, 0, Math.max(0, (track?.duration_ms || 0) - 50));
      update(['position_ms = ?', 'started_at_ms = ?', 'rev = rev + 1'], [Math.round(pos), now]);
      return { ok: true, changed: true };
    }
    case 'volume': {
      const volume = round(clamp(typeof value === 'number' ? value : Number(value), 0, 1), 3);
      update(['volume = ?'], [volume]);
      return { ok: true, changed: true };
    }
    case 'mute': {
      const muted = typeof value === 'boolean' ? value : !state.muted;
      update(['muted = ?'], [muted ? 1 : 0]);
      return { ok: true, changed: true };
    }
    case 'shuffle': {
      const shuffle = typeof value === 'boolean' ? value : !state.shuffle;
      update(['shuffle = ?'], [shuffle ? 1 : 0]);
      return { ok: true, changed: true };
    }
    case 'repeat': {
      const repeat = value === 'all' || value === 'one' || value === 'off' ? value : null;
      if (!repeat) return { ok: false, error: 'Invalid repeat mode.' };
      update(['repeat = ?'], [repeat]);
      return { ok: true, changed: true };
    }
    case 'crossfade': {
      const seconds = Math.round(clamp(typeof value === 'number' ? value : Number(value), 0, 12));
      update(['crossfade_sec = ?'], [seconds]);
      return { ok: true, changed: true };
    }
    case 'rate': {
      const rate = round(clamp(typeof value === 'number' ? value : Number(value), 0.5, 1.5), 3);
      const pos = effectivePositionMs(state, now);
      update(['position_ms = ?', 'started_at_ms = ?', 'rate = ?', 'rev = rev + 1'], [Math.round(pos), now, rate]);
      return { ok: true, changed: true };
    }
    default:
      return { ok: false, error: 'Unknown playback command.' };
  }
}

/** Host reports the real audio element position. We only correct meaningful drift. */
export function hostSyncPlayback(room: RoomRow, positionMs: number): boolean {
  const state = getStateRow(room.id);
  if (!state.is_playing || !state.current_queue_id) return false;
  const now = Date.now();
  const expected = effectivePositionMs(state, now);
  const reported = Math.max(0, positionMs);
  if (Math.abs(expected - reported) < 650) return false;
  run(
    `UPDATE room_state SET position_ms = ?, started_at_ms = ?, rev = rev + 1, updated_at = ? WHERE room_id = ?`,
    Math.round(reported),
    now,
    now,
    room.id,
  );
  return true;
}

export function handleTrackEnded(room: RoomRow, userId: string, queueItemId: number): boolean {
  if (room.host_id !== userId) return false;
  const state = getStateRow(room.id);
  if (state.current_queue_id !== queueItemId) return false;
  advanceQueue(room, userId, { auto: true, direction: 1 });
  return true;
}

// ---------------------------------------------------------------------------
// DJ, battle, party, reactions
// ---------------------------------------------------------------------------

export function updateDj(room: RoomRow, userId: string, patch: Record<string, unknown>): { ok: boolean; error?: string; dj?: DjState } {
  const authz = computeAuthz(room, userId);
  if (!authz.canControlDJ) return { ok: false, error: 'You do not have DJ permission in this room.' };
  const state = getStateRow(room.id);
  const current = parseDjState(state);
  let eq = current.eq;
  let effects = current.effects;
  let xfader = current.xfader;
  if (patch.eq && typeof patch.eq === 'object') eq = sanitizeEq(patch.eq, current.eq);
  if (patch.effects && typeof patch.effects === 'object') effects = sanitizeEffects(patch.effects, current.effects);
  if (typeof patch.xfader === 'number' && Number.isFinite(patch.xfader)) xfader = round(clamp(patch.xfader, 0, 1), 3);
  let cueTrackId = current.cueTrackId;
  let cuePlaying = current.cuePlaying ? 1 : 0;
  let cueRev = state.cue_rev;
  let cueAction = state.cue_action || '';
  let cuePos = state.cue_position_ms || 0;
  if (patch.cueTrackId === null) {
    cueTrackId = null;
    cuePlaying = 0;
    cuePos = 0;
    cueRev += 1;
    cueAction = 'load';
  } else if (typeof patch.cueTrackId === 'number' && Number.isFinite(patch.cueTrackId)) {
    const track = getTrackRow(patch.cueTrackId);
    if (!track) return { ok: false, error: 'Cue track not found.' };
    if (cueTrackId !== track.id) {
      cueTrackId = track.id;
      cuePlaying = 0;
      cuePos = 0;
      cueRev += 1;
      cueAction = 'load';
    }
  }
  run(
    `UPDATE room_state SET eq_json = ?, effects_json = ?, xfader = ?, cue_track_id = ?, cue_playing = ?, cue_position_ms = ?, cue_rev = ?, cue_action = ?, updated_at = ? WHERE room_id = ?`,
    JSON.stringify(eq),
    JSON.stringify(effects),
    xfader,
    cueTrackId,
    cuePlaying,
    cuePos,
    cueRev,
    cueAction,
    Date.now(),
    room.id,
  );
  return { ok: true, dj: parseDjState(getStateRow(room.id)) };
}

export function cueCommand(
  room: RoomRow,
  userId: string,
  action: string,
  positionMs?: number,
): { ok: boolean; error?: string; command?: { action: string; positionMs?: number } } {
  const authz = computeAuthz(room, userId);
  if (!authz.canControlDJ) return { ok: false, error: 'You do not have DJ permission in this room.' };
  const state = getStateRow(room.id);
  if (!state.cue_track_id) return { ok: false, error: 'Load a cue track first.' };
  const now = Date.now();
  if (action === 'play') {
    run(`UPDATE room_state SET cue_playing = 1, cue_rev = cue_rev + 1, cue_action = 'play', updated_at = ? WHERE room_id = ?`, now, room.id);
    return { ok: true, command: { action: 'play' } };
  }
  if (action === 'pause') {
    run(`UPDATE room_state SET cue_playing = 0, cue_rev = cue_rev + 1, cue_action = 'pause', updated_at = ? WHERE room_id = ?`, now, room.id);
    return { ok: true, command: { action: 'pause' } };
  }
  if (action === 'restart') {
    run(`UPDATE room_state SET cue_playing = 1, cue_position_ms = 0, cue_rev = cue_rev + 1, cue_action = 'restart', updated_at = ? WHERE room_id = ?`, now, room.id);
    return { ok: true, command: { action: 'restart' } };
  }
  if (action === 'seek') {
    const pos = Math.max(0, Number(positionMs) || 0);
    run(`UPDATE room_state SET cue_position_ms = ?, cue_rev = cue_rev + 1, cue_action = 'seek', updated_at = ? WHERE room_id = ?`, Math.round(pos), now, room.id);
    return { ok: true, command: { action: 'seek', positionMs: Math.round(pos) } };
  }
  return { ok: false, error: 'Unknown cue command.' };
}

export function saveDjPreset(room: RoomRow, userId: string, nameInput: string): { ok: boolean; error?: string; preset?: DjPreset } {
  const authz = computeAuthz(room, userId);
  if (!authz.canControlDJ) return { ok: false, error: 'You do not have DJ permission in this room.' };
  const name = sanitizeText(nameInput, 40);
  if (!name) return { ok: false, error: 'Preset name is required.' };
  const state = getStateRow(room.id);
  const now = Date.now();
  const result = run(
    'INSERT INTO dj_presets (owner_id, name, eq_json, effects_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    userId,
    name,
    JSON.stringify(parseJson<EqState>(state.eq_json, DEFAULT_EQ)),
    JSON.stringify(parseJson<EffectsState>(state.effects_json, DEFAULT_EFFECTS)),
    now,
    now,
  );
  return { ok: true, preset: getDjPreset(userId, result.lastInsertRowid) || undefined };
}

export function loadDjPreset(room: RoomRow, userId: string, presetId: number): { ok: boolean; error?: string; preset?: DjPreset } {
  const authz = computeAuthz(room, userId);
  if (!authz.canControlDJ) return { ok: false, error: 'You do not have DJ permission in this room.' };
  const preset = getDjPreset(userId, presetId);
  if (!preset) return { ok: false, error: 'Preset not found.' };
  run(
    'UPDATE room_state SET eq_json = ?, effects_json = ?, updated_at = ? WHERE room_id = ?',
    JSON.stringify(sanitizeEq(preset.eq)),
    JSON.stringify(sanitizeEffects(preset.effects)),
    Date.now(),
    room.id,
  );
  return { ok: true, preset };
}

export function getDjPreset(ownerId: string, id: number): DjPreset | null {
  const row = get<{
    id: number;
    owner_id: string;
    name: string;
    eq_json: string;
    effects_json: string;
    created_at: number;
    updated_at: number;
  }>('SELECT * FROM dj_presets WHERE id = ? AND owner_id = ?', id, ownerId);
  if (!row) return null;
  return {
    id: row.id,
    ownerId: row.owner_id,
    name: row.name,
    eq: sanitizeEq(parseJson(row.eq_json, DEFAULT_EQ)),
    effects: sanitizeEffects(parseJson(row.effects_json, DEFAULT_EFFECTS)),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listDjPresets(ownerId: string): DjPreset[] {
  const rows = all<{ id: number }>('SELECT id FROM dj_presets WHERE owner_id = ? ORDER BY updated_at DESC', ownerId);
  return rows.map((r) => getDjPreset(ownerId, r.id)).filter((p): p is DjPreset => Boolean(p));
}

export function togglePartyMode(room: RoomRow, enabled: boolean): void {
  const now = Date.now();
  run('UPDATE room_state SET party_mode = ?, updated_at = ? WHERE room_id = ?', enabled ? 1 : 0, now, room.id);
  insertMessage(room.id, null, 'system', enabled ? 'Party Mode is ON — everyone can control the music.' : 'Party Mode is OFF.');
}

export function startBattle(room: RoomRow, turnSecondsInput?: number): void {
  const turnSeconds = Math.round(clamp(Number(turnSecondsInput) || 45, 15, 300));
  const battle: BattleState = { active: true, participants: [], currentIndex: 0, turnSeconds, turnEndsAt: null };
  run('UPDATE room_state SET battle_json = ?, updated_at = ? WHERE room_id = ?', JSON.stringify(battle), Date.now(), room.id);
  insertMessage(room.id, null, 'system', 'A DJ Battle started. Join the battle to take a turn on the decks!');
}

export function joinBattle(room: RoomRow, userId: string): { ok: boolean; error?: string } {
  if (!isRoomParticipant(room.id, userId)) return { ok: false, error: 'Join the room first.' };
  const state = getStateRow(room.id);
  const battle = parseBattle(state.battle_json);
  if (!battle.active) return { ok: false, error: 'No DJ Battle is running.' };
  if (battle.participants.some((p) => p.userId === userId)) return { ok: true };
  if (battle.participants.length >= 8) return { ok: false, error: 'The battle is full (8 DJs max).' };
  const user = getUserRowById(userId);
  if (!user) return { ok: false, error: 'Profile not found.' };
  battle.participants.push({ userId: user.id, username: user.username, avatarColor: user.avatar_color, avatarEmoji: user.avatar_emoji });
  if (battle.participants.length === 1) battle.turnEndsAt = Date.now() + battle.turnSeconds * 1000;
  run('UPDATE room_state SET battle_json = ?, updated_at = ? WHERE room_id = ?', JSON.stringify(battle), Date.now(), room.id);
  return { ok: true };
}

export function leaveBattle(room: RoomRow, userId: string): { ok: boolean; error?: string } {
  const state = getStateRow(room.id);
  const battle = parseBattle(state.battle_json);
  if (!battle.active) return { ok: true };
  const index = battle.participants.findIndex((p) => p.userId === userId);
  if (index === -1) return { ok: true };
  const wasCurrent = index === battle.currentIndex;
  battle.participants.splice(index, 1);
  if (battle.participants.length === 0) {
    battle.currentIndex = 0;
    battle.turnEndsAt = null;
  } else {
    if (index < battle.currentIndex) battle.currentIndex -= 1;
    battle.currentIndex = Math.min(battle.currentIndex, battle.participants.length - 1);
    if (wasCurrent) battle.turnEndsAt = Date.now() + battle.turnSeconds * 1000;
  }
  run('UPDATE room_state SET battle_json = ?, updated_at = ? WHERE room_id = ?', JSON.stringify(battle), Date.now(), room.id);
  return { ok: true };
}

export function stopBattle(room: RoomRow): void {
  const battle = { ...DEFAULT_BATTLE };
  run('UPDATE room_state SET battle_json = ?, updated_at = ? WHERE room_id = ?', JSON.stringify(battle), Date.now(), room.id);
  insertMessage(room.id, null, 'system', 'The DJ Battle ended.');
}

/** Rotate battle turns whose timer expired. Returns room ids whose state changed. */
export function tickBattles(at = Date.now()): string[] {
  const rows = all<RoomStateRow>(`SELECT * FROM room_state WHERE battle_json LIKE '%"active":true%'`);
  const changed: string[] = [];
  for (const row of rows) {
    const battle = parseBattle(row.battle_json);
    if (!battle.active || battle.participants.length === 0) continue;
    if (battle.turnEndsAt === null) {
      battle.turnEndsAt = at + battle.turnSeconds * 1000;
      run('UPDATE room_state SET battle_json = ?, updated_at = ? WHERE room_id = ?', JSON.stringify(battle), at, row.room_id);
      changed.push(row.room_id);
    } else if (battle.turnEndsAt <= at) {
      battle.currentIndex = (battle.currentIndex + 1) % battle.participants.length;
      battle.turnEndsAt = at + battle.turnSeconds * 1000;
      run('UPDATE room_state SET battle_json = ?, updated_at = ? WHERE room_id = ?', JSON.stringify(battle), at, row.room_id);
      changed.push(row.room_id);
    }
  }
  return changed;
}

export function addReaction(room: RoomRow, userId: string, emoji: string): { ok: boolean; error?: string; reaction?: Record<string, unknown> } {
  if (!REACTION_EMOJIS.includes(emoji)) return { ok: false, error: 'Unsupported reaction.' };
  const user = getUserRowById(userId);
  if (!user) return { ok: false, error: 'Profile not found.' };
  const now = Date.now();
  const result = run('INSERT INTO reactions (room_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)', room.id, userId, emoji, now);
  // Keep the reactions table small.
  run(
    'DELETE FROM reactions WHERE room_id = ? AND id NOT IN (SELECT id FROM reactions WHERE room_id = ? ORDER BY id DESC LIMIT 200)',
    room.id,
    room.id,
  );
  return {
    ok: true,
    reaction: {
      id: result.lastInsertRowid,
      emoji,
      userId,
      username: user.username,
      avatarColor: user.avatar_color,
      createdAt: now,
    },
  };
}

// ---------------------------------------------------------------------------
// Full room snapshot
// ---------------------------------------------------------------------------

export function getRoomState(room: RoomRow, viewerId: string, onlineIds: Set<string>): RoomState {
  const state = getStateRow(room.id);
  const permitMap = new Map<string, PermitRow>();
  for (const permit of all<PermitRow>('SELECT * FROM room_permissions WHERE room_id = ?', room.id)) {
    permitMap.set(permit.user_id, permit);
  }
  const participants: RoomParticipant[] = all<UserRow & { role: 'host' | 'guest'; joined_at: number }>(
    `SELECT u.*, p.role, p.joined_at FROM room_participants p JOIN users u ON u.id = p.user_id WHERE p.room_id = ? ORDER BY (p.role = 'host') DESC, p.joined_at ASC`,
    room.id,
  ).map((row) => {
    const authz = computeAuthz(room, row.id);
    return {
      ...serializeUser(row),
      role: row.role,
      online: onlineIds.has(row.id),
      joinedAt: row.joined_at,
      canDj: authz.canControlDJ,
      canControlPlayback: authz.canControlPlayback,
      canQueue: authz.canQueue,
      canRequest: authz.canRequest,
      canChat: authz.canChat,
    };
  });

  const allQueueRows = all<QueueRow>(
    `SELECT * FROM queue_items WHERE room_id = ? AND status IN ('pending', 'queued', 'playing') ORDER BY position ASC, id ASC`,
    room.id,
  );
  const permissions = parsePermissions(room.permissions_json);
  const queueItems: QueueItem[] = [];
  const pendingRequests: QueueItem[] = [];
  for (const row of allQueueRows) {
    const item = serializeQueueRow(row, viewerId);
    if (!item) continue;
    if (row.status === 'pending') pendingRequests.push(item);
    else queueItems.push(item);
  }
  // Voting changes the up-next order. Ties keep the host/queue order.
  if (permissions.allowVoting) {
    queueItems.sort((a, b) => {
      if (a.status === 'playing' && b.status !== 'playing') return -1;
      if (b.status === 'playing' && a.status !== 'playing') return 1;
      return b.votes - a.votes || a.position - b.position || a.id - b.id;
    });
  } else {
    queueItems.sort((a, b) => {
      if (a.status === 'playing' && b.status !== 'playing') return -1;
      if (b.status === 'playing' && a.status !== 'playing') return 1;
      return a.position - b.position || a.id - b.id;
    });
  }
  const nowPlaying = queueItems.find((item) => item.id === state.current_queue_id) || queueItems.find((item) => item.status === 'playing') || null;
  const authz = computeAuthz(room, viewerId);
  const summary = getRoomSummary(room, onlineIds);
  const playback = getPlaybackState(state);
  const cueRow = state.cue_track_id ? getTrackRow(state.cue_track_id) : null;
  return {
    room: summary,
    participants,
    queue: queueItems,
    requests: pendingRequests,
    playback,
    nowPlaying,
    dj: parseDjState(state),
    cueTrack: cueRow ? serializeTrack(cueRow, { viewerId }) : null,
    battle: parseBattle(state.battle_json),
    partyMode: Boolean(state.party_mode),
    messages: getRecentMessages(room.id),
    myPermissions: authz.effective,
    serverNow: Date.now(),
  };
}

export function getPlaylists(userId: string): Playlist[] {
  const rows = all<{
    id: number;
    owner_id: string;
    name: string;
    description: string;
    cover_theme: string;
    created_at: number;
    updated_at: number;
    track_count: number;
    duration_ms: number;
  }>(
    `SELECT p.*, COUNT(pt.track_id) AS track_count, COALESCE(SUM(t.duration_ms), 0) AS duration_ms
     FROM playlists p LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id LEFT JOIN tracks t ON t.id = pt.track_id
     WHERE p.owner_id = ? GROUP BY p.id ORDER BY p.updated_at DESC`,
    userId,
  );
  return rows.map((row) => ({
    id: row.id,
    ownerId: row.owner_id,
    name: row.name,
    description: row.description,
    coverTheme: row.cover_theme,
    trackCount: row.track_count,
    durationMs: row.duration_ms,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

export function getPlaylistWithTracks(playlistId: number, viewerId: string): Playlist | null {
  const row = get<{ id: number; owner_id: string; name: string; description: string; cover_theme: string; created_at: number; updated_at: number }>(
    'SELECT * FROM playlists WHERE id = ?',
    playlistId,
  );
  if (!row) return null;
  const tracks: Track[] = all<{ track_id: number }>('SELECT track_id FROM playlist_tracks WHERE playlist_id = ? ORDER BY position ASC', playlistId)
    .map((r) => getTrackRow(r.track_id))
    .filter((t): t is NonNullable<typeof t> => Boolean(t))
    .map((t) => serializeTrack(t, { viewerId }));
  const owner = getUserRowById(row.owner_id);
  return {
    id: row.id,
    ownerId: row.owner_id,
    ownerName: owner?.username,
    name: row.name,
    description: row.description,
    coverTheme: row.cover_theme,
    trackCount: tracks.length,
    durationMs: tracks.reduce((sum, t) => sum + t.durationMs, 0),
    tracks,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getHistory(userId: string, limit = 100): HistoryEntry[] {
  const rows = all<{
    id: number;
    user_id: string;
    room_id: string | null;
    room_code: string | null;
    room_name: string | null;
    room_theme: RoomTheme | null;
    track_id: number | null;
    track_title: string;
    artist: string;
    album: string;
    artwork_url: string | null;
    played_at: number;
    duration_ms: number;
    source: string;
  }>('SELECT * FROM listening_history WHERE user_id = ? ORDER BY played_at DESC, id DESC LIMIT ?', userId, limit);
  return rows.map((row) => ({
    id: row.id,
    userId: row.user_id,
    roomId: row.room_id,
    roomCode: row.room_code,
    roomName: row.room_name,
    roomTheme: row.room_theme,
    trackId: row.track_id,
    trackTitle: row.track_title,
    artist: row.artist,
    album: row.album,
    artworkUrl: row.artwork_url,
    playedAt: row.played_at,
    durationMs: row.duration_ms,
    source: row.source,
  }));
}

export function getFriends(userId: string, presence?: (userId: string) => { online: boolean; listeningRoomCode: string | null; listeningRoomName: string | null }): FriendInfo[] {
  const rows = all<UserRow>(
    `SELECT u.* FROM friends f JOIN users u ON u.id = f.friend_id WHERE f.user_id = ? ORDER BY u.username COLLATE NOCASE ASC`,
    userId,
  );
  return rows.map((row) => {
    const info = presence?.(row.id) || { online: false, listeningRoomCode: null, listeningRoomName: null };
    let canJoinRoom = false;
    if (info.listeningRoomCode) {
      const room = getRoomRowByCode(info.listeningRoomCode);
      canJoinRoom = Boolean(room && room.status === 'open' && room.is_public);
    }
    return { ...serializeUser(row), ...info, canJoinRoom };
  });
}

export function getFriendRequests(userId: string): { incoming: FriendRequest[]; outgoing: FriendRequest[] } {
  const rows = all<{ id: number; from_user_id: string; to_user_id: string; created_at: number }>(
    `SELECT * FROM friend_requests WHERE (to_user_id = ? OR from_user_id = ?) AND status = 'pending' ORDER BY created_at DESC`,
    userId,
    userId,
  );
  const incoming: FriendRequest[] = [];
  const outgoing: FriendRequest[] = [];
  for (const row of rows) {
    const from = getUserPublic(row.from_user_id);
    const to = getUserPublic(row.to_user_id);
    if (!from || !to) continue;
    if (row.to_user_id === userId) incoming.push({ id: row.id, from, to, createdAt: row.created_at });
    else outgoing.push({ id: row.id, from, to, createdAt: row.created_at });
  }
  return { incoming, outgoing };
}
