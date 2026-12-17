// Shared domain types used by the server and the web client.

export type RoomTheme = 'nebula' | 'ember' | 'ocean' | 'forest' | 'rose' | 'midnight';
export type RepeatMode = 'off' | 'all' | 'one';
export type BattleState = {
  active: boolean;
  participants: { userId: string; username: string; avatarColor: string; avatarEmoji: string }[];
  currentIndex: number;
  turnSeconds: number;
  turnEndsAt: number | null;
};

export type UserPublic = {
  id: string;
  username: string;
  avatarColor: string;
  avatarEmoji: string;
  avatarUrl: string | null;
  bio: string;
  favoriteGenres: string;
  theme: string;
  createdAt: number;
  online?: boolean;
  listeningRoomCode?: string | null;
  listeningRoomName?: string | null;
};

export type Track = {
  id: number;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  filename: string;
  originalName: string;
  folder: string;
  format: string;
  bitrate: number | null;
  sampleRate: number | null;
  size: number;
  artworkPath: string | null;
  addedBy: string | null;
  createdAt: number;
  favorite?: boolean;
  playCount?: number;
  url: string;
  artworkUrl: string | null;
};

export type Playlist = {
  id: number;
  ownerId: string;
  ownerName?: string;
  name: string;
  description: string;
  coverTheme: string;
  trackCount: number;
  durationMs: number;
  tracks?: Track[];
  createdAt: number;
  updatedAt: number;
};

export type EqState = {
  // Five bands in dB: bass, low-mid, mid, high-mid, treble.
  bands: [number, number, number, number, number];
};

export type EffectsState = {
  echo: { enabled: boolean; mix: number; time: number; feedback: number };
  reverb: { enabled: boolean; mix: number; decay: number };
  lowpass: { enabled: boolean; freq: number };
  highpass: { enabled: boolean; freq: number };
  distortion: { enabled: boolean; drive: number; mix: number };
  chorus: { enabled: boolean; mix: number; rate: number; depth: number };
};

export type DjState = {
  eq: EqState;
  effects: EffectsState;
  xfader: number; // 0 = room playback (deck A), 0.5 = blend, 1 = cue deck (deck B)
  cueTrackId: number | null;
  cuePlaying: boolean;
  cuePositionMs: number;
  cueRev: number;
  cueAction: 'play' | 'pause' | 'restart' | 'seek' | 'load' | '';
};

export type PlaybackState = {
  queueItemId: number | null;
  isPlaying: boolean;
  positionMs: number;
  startedAt: number; // server epoch ms used as the anchor
  rate: number; // 0.5 .. 1.5
  volume: number; // 0 .. 1
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  crossfadeSec: number;
  rev: number; // increments whenever the host must re-apply a transport command
  updatedBy: string | null;
};

export type RoomPermissions = {
  everyoneQueue: boolean;
  everyoneControl: boolean;
  requestApproval: boolean;
  allowChat: boolean;
  allowSoundboard: boolean;
  allowVoting: boolean;
  allowDJ: boolean;
};

export type UserRoomPermissions = {
  canDj: boolean;
  canControlPlayback: boolean;
  canQueue: boolean;
  canRequest: boolean;
  canChat: boolean;
};

export type RoomSummary = {
  id: string;
  code: string;
  name: string;
  description: string;
  hostId: string;
  hostName: string;
  hostAvatarColor: string;
  hostAvatarEmoji: string;
  isPublic: boolean;
  hasPassword: boolean;
  maxParticipants: number;
  participantCount: number;
  onlineCount: number;
  theme: RoomTheme;
  status: 'open' | 'scheduled' | 'closed';
  scheduledFor: number | null;
  createdAt: number;
  permissions: RoomPermissions;
  nowPlaying?: { title: string; artist: string; artworkUrl: string | null } | null;
  isPlaying?: boolean;
  djBattle?: boolean;
  partyMode?: boolean;
};

export type QueueItem = {
  id: number;
  roomId: string;
  track: Track;
  addedBy: UserPublic | null;
  kind: 'queue' | 'request';
  status: 'pending' | 'queued' | 'playing' | 'played' | 'rejected';
  position: number;
  votes: number;
  votedByMe: boolean;
  createdAt: number;
};

export type RoomParticipant = UserPublic & {
  role: 'host' | 'guest';
  online: boolean;
  joinedAt: number;
  canDj: boolean;
  canControlPlayback: boolean;
  canQueue: boolean;
  canRequest: boolean;
  canChat: boolean;
};

export type ChatMessage = {
  id: number;
  roomId: string;
  user: UserPublic | null;
  kind: 'chat' | 'comment' | 'announcement' | 'system' | 'request';
  content: string;
  trackId: number | null;
  trackTitle: string | null;
  createdAt: number;
};

export type RoomState = {
  room: RoomSummary;
  participants: RoomParticipant[];
  queue: QueueItem[];
  requests: QueueItem[];
  playback: PlaybackState;
  nowPlaying: QueueItem | null;
  dj: DjState;
  cueTrack: Track | null;
  battle: BattleState;
  partyMode: boolean;
  messages: ChatMessage[];
  myPermissions: UserRoomPermissions & { isHost: boolean };
  serverNow: number;
};

export type FriendRequest = {
  id: number;
  from: UserPublic;
  to: UserPublic;
  createdAt: number;
};

export type FriendInfo = UserPublic & {
  online: boolean;
  listeningRoomCode: string | null;
  listeningRoomName: string | null;
  canJoinRoom: boolean;
};

export type HistoryEntry = {
  id: number;
  userId: string;
  roomId: string | null;
  roomCode: string | null;
  roomName: string | null;
  roomTheme: RoomTheme | null;
  trackId: number | null;
  trackTitle: string;
  artist: string;
  album: string;
  artworkUrl: string | null;
  playedAt: number;
  durationMs: number;
  source: string;
};

export type DjPreset = {
  id: number;
  ownerId: string;
  name: string;
  eq: EqState;
  effects: EffectsState;
  createdAt: number;
  updatedAt: number;
};

export type AppSettings = {
  serverName: string;
  port: number;
  lanUrls: string[];
  dataDir: string;
  musicDir: string;
  libraryCount: number;
  storageBytes: number;
  version: string;
  offline: true;
};

export type AudioUserSettings = {
  defaultVolume: number;
  defaultCrossfadeSec: number;
  preferredOutput: string;
};

export type AppearanceSettings = {
  theme: 'dark' | 'light';
  reduceMotion: boolean;
  compactSidebar: boolean;
};

export type AuthUser = UserPublic & {
  hasPasscode: boolean;
};

export type ApiError = { error: string; code?: string };

export type WsClientMessage =
  | { type: 'auth'; token: string; reqId?: string }
  | { type: 'ping'; t: number }
  | { type: 'room:join'; code: string; password?: string; reqId?: string }
  | { type: 'room:leave'; code: string }
  | { type: 'room:update'; code: string; patch: Record<string, unknown>; reqId?: string }
  | { type: 'room:start'; code: string; reqId?: string }
  | { type: 'room:close'; code: string; reqId?: string }
  | { type: 'room:kick'; code: string; userId: string; reqId?: string }
  | { type: 'room:permission'; code: string; userId: string; permissions: Partial<UserRoomPermissions>; reqId?: string }
  | { type: 'room:refresh'; code: string; reqId?: string }
  | { type: 'playback:command'; code: string; action: string; value?: number | string | boolean; reqId?: string }
  | { type: 'playback:sync'; code: string; positionMs: number; isPlaying?: boolean }
  | { type: 'playback:ended'; code: string; queueItemId: number }
  | { type: 'queue:add'; code: string; trackId: number; kind?: 'queue' | 'request'; reqId?: string }
  | { type: 'queue:remove'; code: string; itemId: number; reqId?: string }
  | { type: 'queue:approve'; code: string; itemId: number; approve: boolean; reqId?: string }
  | { type: 'queue:vote'; code: string; itemId: number; reqId?: string }
  | { type: 'queue:play'; code: string; itemId: number; reqId?: string }
  | { type: 'queue:reorder'; code: string; itemIds: number[]; reqId?: string }
  | { type: 'chat:send'; code: string; content: string; kind?: 'chat' | 'comment' | 'announcement'; trackId?: number; reqId?: string }
  | { type: 'reaction:send'; code: string; emoji: string }
  | { type: 'dj:update'; code: string; patch: Record<string, unknown>; reqId?: string }
  | { type: 'dj:preset:save'; code: string; name: string; reqId?: string }
  | { type: 'dj:preset:load'; code: string; presetId: number; reqId?: string }
  | { type: 'dj:cue'; code: string; action: 'play' | 'pause' | 'restart' | 'seek'; positionMs?: number; reqId?: string }
  | { type: 'dj:fade'; code: string; direction: 'in' | 'out'; seconds: number; reqId?: string }
  | { type: 'dj:battle:start'; code: string; turnSeconds?: number; reqId?: string }
  | { type: 'dj:battle:join'; code: string; reqId?: string }
  | { type: 'dj:battle:leave'; code: string; reqId?: string }
  | { type: 'dj:battle:stop'; code: string; reqId?: string }
  | { type: 'party:toggle'; code: string; enabled: boolean; reqId?: string }
  | { type: 'soundboard:play'; code: string; sound: string; reqId?: string }
  | { type: 'presence:get'; reqId?: string };

export type WsServerMessage =
  | { type: 'hello'; user: UserPublic; serverTime: number; serverName: string; onlineFriendIds: string[] }
  | { type: 'ack'; reqId: string; data?: unknown }
  | { type: 'error'; reqId?: string; error: string; code?: string }
  | { type: 'pong'; t: number; serverTime: number }
  | { type: 'room:state'; state: RoomState }
  | { type: 'room:left'; code: string }
  | { type: 'room:closed'; code: string; reason: string }
  | { type: 'room:kicked'; code: string; reason: string }
  | { type: 'chat:new'; code: string; message: ChatMessage }
  | { type: 'reaction:new'; code: string; reaction: { id: number; emoji: string; userId: string; username: string; avatarColor: string; createdAt: number } }
  | { type: 'cue:command'; code: string; action: string; positionMs?: number }
  | { type: 'fade:command'; code: string; direction: 'in' | 'out'; seconds: number }
  | { type: 'soundboard:trigger'; code: string; sound: string; by: string }
  | { type: 'presence:update'; data: { onlineFriendIds: string[]; users: { id: string; online: boolean; listeningRoomCode: string | null; listeningRoomName: string | null }[] } }
  | { type: 'friend:update' }
  | { type: 'notification'; level: 'info' | 'success' | 'warning' | 'error'; message: string };
