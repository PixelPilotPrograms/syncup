import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import type { WsServerMessage, UserPublic } from '../shared/types';
import { all, get, run } from './db';
import {
  REACTION_EMOJIS,
  SOUNDBOARD_IDS,
  addQueueItem,
  addReaction,
  approveQueueItem,
  computeAuthz,
  cueCommand,
  executePlaybackCommand,
  getChatMessage,
  getFriends,
  getRoomRowByCode,
  getRoomRowById,
  getRoomState,
  getStateRow,
  getUserPublic,
  getUserRowById,
  handleTrackEnded,
  hostSyncPlayback,
  insertMessage,
  joinBattle,
  joinRoom,
  leaveBattle,
  loadDjPreset,
  openDueScheduledRooms,
  playQueueItem,
  removeParticipant,
  removeQueueItem,
  reorderQueue,
  saveDjPreset,
  serializeUser,
  setParticipantPermissions,
  startBattle,
  startRoom,
  stopBattle,
  tickBattles,
  togglePartyMode,
  updateDj,
  updateRoom,
  voteQueueItem,
  closeRoom,
} from './rooms';
import { getTrackRow } from './library';
import { limiters, normalizeRoomCode, sanitizeText, sha256 } from './security';

type Client = {
  ws: WebSocket;
  user: UserPublic | null;
  rooms: Set<string>;
  alive: boolean;
  windowStart: number;
  messageCount: number;
};

type PresenceEntry = { online: boolean; listeningRoomCode: string | null; listeningRoomName: string | null };

function isOpen(ws: WebSocket): boolean {
  return ws.readyState === WebSocket.OPEN;
}

export class RoomHub {
  private wss: WebSocketServer;
  private clients = new Set<Client>();
  private roomClients = new Map<string, Set<Client>>();
  private heartbeat: NodeJS.Timeout;
  private battleTimer: NodeJS.Timeout;
  private scheduleTimer: NodeJS.Timeout;

  constructor(server: HttpServer) {
    this.wss = new WebSocketServer({ server, path: '/ws', maxPayload: 96 * 1024 });
    this.wss.on('connection', (ws) => this.onConnection(ws));
    this.heartbeat = setInterval(() => {
      for (const client of this.clients) {
        if (!client.alive) {
          client.ws.terminate();
          continue;
        }
        client.alive = false;
        try {
          client.ws.ping();
        } catch {
          // ignore
        }
      }
    }, 25_000);
    this.heartbeat.unref();
    this.battleTimer = setInterval(() => {
      try {
        for (const roomId of tickBattles()) this.broadcastRoomState(roomId);
      } catch (error) {
        console.error('[battle] tick failed', error);
      }
    }, 1000);
    this.battleTimer.unref();
    this.scheduleTimer = setInterval(() => {
      try {
        const due = openDueScheduledRooms();
        for (const room of due) {
          this.broadcastRoomState(room.id);
          this.notifyUser(room.host_id, {
            type: 'notification',
            level: 'info',
            message: `Your scheduled room “${room.name}” is now open.`,
          });
        }
      } catch (error) {
        console.error('[schedule] tick failed', error);
      }
    }, 10_000);
    this.scheduleTimer.unref();
  }

  close(): void {
    clearInterval(this.heartbeat);
    clearInterval(this.battleTimer);
    clearInterval(this.scheduleTimer);
    for (const client of this.clients) {
      try {
        client.ws.close(1001, 'Server shutting down');
      } catch {
        // ignore
      }
    }
    this.wss.close();
  }

  // -------------------------------------------------------------------------
  // Presence helpers
  // -------------------------------------------------------------------------

  isOnline(userId: string): boolean {
    for (const client of this.clients) if (client.user?.id === userId) return true;
    return false;
  }

  onlineUsersInRoom(roomId: string): Set<string> {
    return this.onlineUsersForRoom(roomId);
  }

  listeningInfo(userId: string): PresenceEntry {
    for (const client of this.clients) {
      if (client.user?.id !== userId) continue;
      for (const roomId of client.rooms) {
        const room = getRoomRowById(roomId);
        if (room && room.status === 'open') return { online: true, listeningRoomCode: room.code, listeningRoomName: room.name };
      }
      return { online: true, listeningRoomCode: null, listeningRoomName: null };
    }
    return { online: false, listeningRoomCode: null, listeningRoomName: null };
  }

  onlineFriendIds(userId: string): string[] {
    const friendIds = all<{ friend_id: string }>('SELECT friend_id FROM friends WHERE user_id = ?', userId).map((r) => r.friend_id);
    return friendIds.filter((id) => this.isOnline(id));
  }

  private socketsForUser(userId: string): Client[] {
    const list: Client[] = [];
    for (const client of this.clients) if (client.user?.id === userId) list.push(client);
    return list;
  }

  private sendPresenceUpdate(client: Client): void {
    if (!client.user) return;
    const friendIds = all<{ friend_id: string }>('SELECT friend_id FROM friends WHERE user_id = ?', client.user.id).map((r) => r.friend_id);
    const ids = [...new Set([client.user.id, ...friendIds])];
    const users = ids.map((id) => ({ id, ...this.listeningInfo(id) }));
    const onlineFriendIds = friendIds.filter((id) => this.isOnline(id));
    this.send(client, { type: 'presence:update', data: { onlineFriendIds, users } });
  }

  broadcastPresence(userId: string): void {
    const targets = new Set<Client>();
    for (const client of this.socketsForUser(userId)) targets.add(client);
    const friendIds = all<{ friend_id: string }>('SELECT friend_id FROM friends WHERE user_id = ?', userId).map((r) => r.friend_id);
    for (const friendId of friendIds) for (const friendClient of this.socketsForUser(friendId)) targets.add(friendClient);
    for (const client of targets) this.sendPresenceUpdate(client);
  }

  notifyUser(userId: string, message: WsServerMessage): void {
    for (const client of this.socketsForUser(userId)) this.send(client, message);
  }

  notifyFriendUpdate(userId: string): void {
    for (const client of this.socketsForUser(userId)) this.send(client, { type: 'friend:update' });
    this.broadcastPresence(userId);
  }

  friendList(userId: string): ReturnType<typeof getFriends> {
    return getFriends(userId, (id) => this.listeningInfo(id));
  }

  // -------------------------------------------------------------------------
  // Socket lifecycle
  // -------------------------------------------------------------------------

  private onConnection(ws: WebSocket): void {
    const client: Client = { ws, user: null, rooms: new Set(), alive: true, windowStart: Date.now(), messageCount: 0 };
    this.clients.add(client);
    ws.on('pong', () => {
      client.alive = true;
    });
    ws.on('message', (data) => {
      client.alive = true;
      try {
        const now = Date.now();
        if (now - client.windowStart > 10_000) {
          client.windowStart = now;
          client.messageCount = 0;
        }
        client.messageCount += 1;
        if (client.messageCount > 260) {
          this.send(client, { type: 'error', error: 'Too many messages. Slow down.', code: 'RATE_LIMITED' });
          ws.close(1008, 'Rate limit');
          return;
        }
        const parsed = JSON.parse(String(data)) as Record<string, unknown>;
        if (!parsed || typeof parsed !== 'object' || typeof parsed.type !== 'string') {
          this.send(client, { type: 'error', error: 'Invalid message.' });
          return;
        }
        this.handleMessage(client, parsed);
      } catch (error) {
        console.warn('[ws] bad message', error instanceof Error ? error.message : error);
        this.send(client, { type: 'error', error: 'Invalid message.' });
      }
    });
    ws.on('close', () => this.onDisconnect(client));
    ws.on('error', () => this.onDisconnect(client));
  }

  private onDisconnect(client: Client): void {
    if (!this.clients.has(client)) return;
    this.clients.delete(client);
    const roomIds = [...client.rooms];
    for (const roomId of roomIds) {
      const set = this.roomClients.get(roomId);
      set?.delete(client);
      if (set && set.size === 0) this.roomClients.delete(roomId);
    }
    client.rooms.clear();
    if (client.user) {
      for (const roomId of roomIds) this.broadcastRoomState(roomId);
      this.broadcastPresence(client.user.id);
    }
  }

  // -------------------------------------------------------------------------
  // Sending
  // -------------------------------------------------------------------------

  private send(client: Client, message: WsServerMessage): void {
    if (!isOpen(client.ws)) return;
    try {
      client.ws.send(JSON.stringify(message));
    } catch {
      // The close handler will clean up.
    }
  }

  private ack(client: Client, reqId: unknown, data?: unknown): void {
    if (typeof reqId === 'string') this.send(client, { type: 'ack', reqId, data });
  }

  private fail(client: Client, reqId: unknown, error: string, code?: string): void {
    if (typeof reqId === 'string') this.send(client, { type: 'error', reqId, error, code });
    else this.send(client, { type: 'error', error, code });
  }

  private broadcastToRoom(roomId: string, message: WsServerMessage): void {
    const set = this.roomClients.get(roomId);
    if (!set) return;
    for (const client of set) this.send(client, message);
  }

  private onlineUsersForRoom(roomId: string): Set<string> {
    const set = this.roomClients.get(roomId);
    const online = new Set<string>();
    if (!set) return online;
    for (const client of set) if (client.user) online.add(client.user.id);
    return online;
  }

  broadcastRoomState(roomId: string): void {
    const room = getRoomRowById(roomId);
    const clients = this.roomClients.get(roomId);
    if (!room || !clients || clients.size === 0) return;
    if (room.status === 'closed') return;
    const onlineIds = this.onlineUsersForRoom(roomId);
    for (const client of clients) {
      if (!client.user) continue;
      if (!computeAuthz(room, client.user.id).isParticipant) continue;
      this.send(client, { type: 'room:state', state: getRoomState(room, client.user.id, onlineIds) });
    }
  }

  private addClientToRoom(client: Client, roomId: string): void {
    client.rooms.add(roomId);
    let set = this.roomClients.get(roomId);
    if (!set) {
      set = new Set();
      this.roomClients.set(roomId, set);
    }
    set.add(client);
  }

  private removeClientFromRoom(client: Client, roomId: string): void {
    client.rooms.delete(roomId);
    const set = this.roomClients.get(roomId);
    set?.delete(client);
    if (set && set.size === 0) this.roomClients.delete(roomId);
  }

  private rateOk(scope: keyof typeof limiters, key: string): boolean {
    return limiters[scope].check(key).ok;
  }

  private joinedRoom(client: Client, rawCode: unknown): { code: string; room: NonNullable<ReturnType<typeof getRoomRowByCode>> } | null {
    const code = normalizeRoomCode(rawCode);
    const room = getRoomRowByCode(code);
    if (!room) return null;
    if (!client.user || !client.rooms.has(room.id)) return null;
    return { code, room };
  }

  // -------------------------------------------------------------------------
  // Message dispatcher
  // -------------------------------------------------------------------------

  private handleMessage(client: Client, msg: Record<string, unknown>): void {
    const type = msg.type as string;
    const reqId = msg.reqId;

    if (type === 'auth') {
      this.handleAuth(client, msg, reqId);
      return;
    }
    if (type === 'ping') {
      this.send(client, { type: 'pong', t: Number(msg.t) || 0, serverTime: Date.now() });
      return;
    }
    if (!client.user) {
      this.fail(client, reqId, 'Authenticate first.', 'AUTH_REQUIRED');
      return;
    }
    const user = client.user;

    switch (type) {
      case 'presence:get': {
        this.sendPresenceUpdate(client);
        this.ack(client, reqId);
        return;
      }
      case 'room:join': {
        const code = normalizeRoomCode(msg.code);
        if (!code) return this.fail(client, reqId, 'Enter a room code.', 'BAD_CODE');
        if (!this.rateOk('join', user.id)) return this.fail(client, reqId, 'Too many join attempts. Wait a minute.', 'RATE_LIMITED');
        const password = typeof msg.password === 'string' ? msg.password : undefined;
        const result = joinRoom(code, user.id, password);
        if (!result.ok) return this.fail(client, reqId, result.error, result.code);
        if (!client.rooms.has(result.room.id)) this.addClientToRoom(client, result.room.id);
        this.ack(client, reqId, { code: result.room.code, name: result.room.name });
        this.broadcastRoomState(result.room.id);
        this.broadcastPresence(user.id);
        return;
      }
      case 'room:leave': {
        const code = normalizeRoomCode(msg.code);
        const room = getRoomRowByCode(code);
        if (!room) return this.ack(client, reqId);
        this.removeClientFromRoom(client, room.id);
        this.send(client, { type: 'room:left', code });
        this.ack(client, reqId);
        this.broadcastRoomState(room.id);
        this.broadcastPresence(user.id);
        return;
      }
      case 'room:refresh': {
        const joined = this.joinedRoom(client, msg.code);
        if (!joined) return this.fail(client, reqId, 'You are not in this room.', 'NOT_JOINED');
        this.send(client, { type: 'room:state', state: getRoomState(joined.room, user.id, this.onlineUsersForRoom(joined.room.id)) });
        this.ack(client, reqId);
        return;
      }
      case 'room:update': {
        const room = getRoomRowByCode(normalizeRoomCode(msg.code));
        if (!room) return this.fail(client, reqId, 'Room not found.', 'ROOM_NOT_FOUND');
        if (room.host_id !== user.id) return this.fail(client, reqId, 'Only the host can change room settings.', 'FORBIDDEN');
        if (room.status === 'closed') return this.fail(client, reqId, 'This room has ended.', 'ROOM_CLOSED');
        const patch = msg.patch && typeof msg.patch === 'object' ? (msg.patch as Record<string, unknown>) : {};
        try {
          updateRoom(room, patch);
        } catch (error) {
          return this.fail(client, reqId, error instanceof Error ? error.message : 'Could not update room.');
        }
        this.ack(client, reqId);
        this.broadcastRoomState(room.id);
        return;
      }
      case 'room:start': {
        const room = getRoomRowByCode(normalizeRoomCode(msg.code));
        if (!room) return this.fail(client, reqId, 'Room not found.', 'ROOM_NOT_FOUND');
        if (room.host_id !== user.id) return this.fail(client, reqId, 'Only the host can start this room.', 'FORBIDDEN');
        if (room.status === 'closed') return this.fail(client, reqId, 'This room has ended.', 'ROOM_CLOSED');
        startRoom(room);
        this.ack(client, reqId, { code: room.code });
        this.broadcastRoomState(room.id);
        return;
      }
      case 'room:close': {
        const room = getRoomRowByCode(normalizeRoomCode(msg.code));
        if (!room) return this.fail(client, reqId, 'Room not found.', 'ROOM_NOT_FOUND');
        if (room.host_id !== user.id) return this.fail(client, reqId, 'Only the host can close this room.', 'FORBIDDEN');
        const affected = this.roomClients.get(room.id);
        const affectedUsers = new Set<string>();
        closeRoom(room);
        this.broadcastToRoom(room.id, { type: 'room:closed', code: room.code, reason: 'The host ended this room.' });
        if (affected) {
          for (const c of [...affected]) {
            c.rooms.delete(room.id);
            if (c.user) affectedUsers.add(c.user.id);
          }
        }
        this.roomClients.delete(room.id);
        this.ack(client, reqId);
        for (const uid of affectedUsers) this.broadcastPresence(uid);
        return;
      }
      case 'room:kick': {
        const room = getRoomRowByCode(normalizeRoomCode(msg.code));
        if (!room) return this.fail(client, reqId, 'Room not found.', 'ROOM_NOT_FOUND');
        if (room.host_id !== user.id) return this.fail(client, reqId, 'Only the host can remove listeners.', 'FORBIDDEN');
        const targetId = typeof msg.userId === 'string' ? msg.userId : '';
        if (!targetId || targetId === user.id) return this.fail(client, reqId, 'Invalid listener.');
        const target = getUserRowById(targetId);
        if (!target) return this.fail(client, reqId, 'Listener not found.');
        if (!removeParticipant(room.id, targetId)) return this.fail(client, reqId, 'That listener is not in this room.');
        const set = this.roomClients.get(room.id);
        if (set) {
          for (const c of [...set]) {
            if (c.user?.id === targetId) {
              this.send(c, { type: 'room:kicked', code: room.code, reason: 'The host removed you from the room.' });
              this.removeClientFromRoom(c, room.id);
            }
          }
        }
        insertMessage(room.id, null, 'system', `${target.username} was removed from the room`);
        this.ack(client, reqId);
        this.broadcastRoomState(room.id);
        this.broadcastPresence(targetId);
        return;
      }
      case 'room:permission': {
        const room = getRoomRowByCode(normalizeRoomCode(msg.code));
        if (!room) return this.fail(client, reqId, 'Room not found.', 'ROOM_NOT_FOUND');
        if (room.host_id !== user.id) return this.fail(client, reqId, 'Only the host can change permissions.', 'FORBIDDEN');
        const targetId = typeof msg.userId === 'string' ? msg.userId : '';
        const permissions = msg.permissions && typeof msg.permissions === 'object' ? (msg.permissions as Record<string, unknown>) : {};
        try {
          setParticipantPermissions(room, targetId, {
            canDj: typeof permissions.canDj === 'boolean' ? permissions.canDj : undefined,
            canControlPlayback: typeof permissions.canControlPlayback === 'boolean' ? permissions.canControlPlayback : undefined,
            canQueue: typeof permissions.canQueue === 'boolean' ? permissions.canQueue : undefined,
            canRequest: typeof permissions.canRequest === 'boolean' ? permissions.canRequest : undefined,
            canChat: typeof permissions.canChat === 'boolean' ? permissions.canChat : undefined,
          });
        } catch (error) {
          return this.fail(client, reqId, error instanceof Error ? error.message : 'Could not update permissions.');
        }
        this.ack(client, reqId);
        this.broadcastRoomState(room.id);
        return;
      }
      case 'playback:command': {
        const joined = this.joinedRoom(client, msg.code);
        if (!joined) return this.fail(client, reqId, 'Join the room first.', 'NOT_JOINED');
        if (!this.rateOk('playback', user.id)) return this.fail(client, reqId, 'Too many playback actions. Slow down.', 'RATE_LIMITED');
        const action = typeof msg.action === 'string' ? msg.action : '';
        const value = msg.value as number | string | boolean | undefined;
        if (value !== undefined && !['number', 'string', 'boolean'].includes(typeof value)) return this.fail(client, reqId, 'Invalid value.');
        const result = executePlaybackCommand(joined.room, user.id, action, value);
        if (!result.ok) return this.fail(client, reqId, result.error || 'Playback action failed.');
        this.ack(client, reqId);
        this.broadcastRoomState(joined.room.id);
        return;
      }
      case 'playback:sync': {
        const joined = this.joinedRoom(client, msg.code);
        if (!joined) return;
        if (joined.room.host_id !== user.id) return;
        const pos = Number(msg.positionMs);
        if (!Number.isFinite(pos) || pos < 0) return;
        if (hostSyncPlayback(joined.room, pos)) this.broadcastRoomState(joined.room.id);
        return;
      }
      case 'playback:ended': {
        const joined = this.joinedRoom(client, msg.code);
        if (!joined) return;
        if (joined.room.host_id !== user.id) return this.fail(client, reqId, 'Only the host reports track completion.', 'FORBIDDEN');
        const itemId = Number(msg.queueItemId);
        if (!Number.isInteger(itemId) || itemId <= 0) return;
        if (handleTrackEnded(joined.room, user.id, itemId)) this.broadcastRoomState(joined.room.id);
        this.ack(client, reqId);
        return;
      }
      case 'queue:add': {
        const joined = this.joinedRoom(client, msg.code);
        if (!joined) return this.fail(client, reqId, 'Join the room first.', 'NOT_JOINED');
        if (!this.rateOk('queue', user.id)) return this.fail(client, reqId, 'Too many queue actions. Slow down.', 'RATE_LIMITED');
        const trackId = Number(msg.trackId);
        if (!Number.isInteger(trackId) || trackId <= 0) return this.fail(client, reqId, 'Invalid track.');
        const result = addQueueItem(joined.room, user.id, trackId, typeof msg.kind === 'string' ? msg.kind : undefined);
        if (!result.ok) return this.fail(client, reqId, result.error || 'Could not add song.', 'FORBIDDEN');
        this.ack(client, reqId, { item: result.item });
        this.broadcastRoomState(joined.room.id);
        return;
      }
      case 'queue:remove': {
        const joined = this.joinedRoom(client, msg.code);
        if (!joined) return this.fail(client, reqId, 'Join the room first.', 'NOT_JOINED');
        const itemId = Number(msg.itemId);
        if (!Number.isInteger(itemId) || itemId <= 0) return this.fail(client, reqId, 'Invalid item.');
        const result = removeQueueItem(joined.room, user.id, itemId);
        if (!result.ok) return this.fail(client, reqId, result.error || 'Could not remove song.', 'FORBIDDEN');
        this.ack(client, reqId);
        this.broadcastRoomState(joined.room.id);
        return;
      }
      case 'queue:vote': {
        const joined = this.joinedRoom(client, msg.code);
        if (!joined) return this.fail(client, reqId, 'Join the room first.', 'NOT_JOINED');
        const itemId = Number(msg.itemId);
        if (!Number.isInteger(itemId) || itemId <= 0) return this.fail(client, reqId, 'Invalid item.');
        const result = voteQueueItem(joined.room, user.id, itemId);
        if (!result.ok) return this.fail(client, reqId, result.error || 'Could not vote.', 'FORBIDDEN');
        this.ack(client, reqId, { voted: result.voted });
        this.broadcastRoomState(joined.room.id);
        return;
      }
      case 'queue:approve': {
        const joined = this.joinedRoom(client, msg.code);
        if (!joined) return this.fail(client, reqId, 'Join the room first.', 'NOT_JOINED');
        if (joined.room.host_id !== user.id) return this.fail(client, reqId, 'Only the host can approve requests.', 'FORBIDDEN');
        const itemId = Number(msg.itemId);
        if (!Number.isInteger(itemId) || itemId <= 0) return this.fail(client, reqId, 'Invalid item.');
        const result = approveQueueItem(joined.room, user.id, itemId, Boolean(msg.approve));
        if (!result.ok) return this.fail(client, reqId, result.error || 'Could not handle request.');
        this.ack(client, reqId);
        this.broadcastRoomState(joined.room.id);
        return;
      }
      case 'queue:play': {
        const joined = this.joinedRoom(client, msg.code);
        if (!joined) return this.fail(client, reqId, 'Join the room first.', 'NOT_JOINED');
        const itemId = Number(msg.itemId);
        if (!Number.isInteger(itemId) || itemId <= 0) return this.fail(client, reqId, 'Invalid item.');
        const result = playQueueItem(joined.room, user.id, itemId);
        if (!result.ok) return this.fail(client, reqId, result.error || 'Could not play song.', 'FORBIDDEN');
        this.ack(client, reqId);
        this.broadcastRoomState(joined.room.id);
        return;
      }
      case 'queue:reorder': {
        const joined = this.joinedRoom(client, msg.code);
        if (!joined) return this.fail(client, reqId, 'Join the room first.', 'NOT_JOINED');
        if (joined.room.host_id !== user.id) return this.fail(client, reqId, 'Only the host can reorder the queue.', 'FORBIDDEN');
        const ids = Array.isArray(msg.itemIds) ? msg.itemIds.map(Number).filter((id) => Number.isInteger(id) && id > 0).slice(0, 200) : [];
        const result = reorderQueue(joined.room, ids);
        if (!result.ok) return this.fail(client, reqId, result.error || 'Could not reorder.');
        this.ack(client, reqId);
        this.broadcastRoomState(joined.room.id);
        return;
      }
      case 'chat:send': {
        const joined = this.joinedRoom(client, msg.code);
        if (!joined) return this.fail(client, reqId, 'Join the room first.', 'NOT_JOINED');
        const authz = computeAuthz(joined.room, user.id);
        if (!authz.canChat) return this.fail(client, reqId, 'Chat is turned off for you in this room.', 'FORBIDDEN');
        if (!this.rateOk('chat', user.id)) return this.fail(client, reqId, 'You are sending messages too fast.', 'RATE_LIMITED');
        const kindInput = typeof msg.kind === 'string' ? msg.kind : 'chat';
        const kind = kindInput === 'comment' || kindInput === 'announcement' ? kindInput : 'chat';
        if (kind === 'announcement' && !authz.isHost) return this.fail(client, reqId, 'Only the host can make announcements.', 'FORBIDDEN');
        const content = sanitizeText(msg.content, 400, true);
        if (!content) return this.fail(client, reqId, 'Write a message first.');
        let trackId: number | null = null;
        let trackTitle: string | null = null;
        if (kind === 'comment') {
          const state = getStateRow(joined.room.id);
          const requestedTrack = Number(msg.trackId);
          if (Number.isInteger(requestedTrack) && requestedTrack > 0) {
            const track = getTrackRow(requestedTrack);
            if (track) {
              trackId = track.id;
              trackTitle = track.title;
            }
          }
          if (trackId === null && state.current_queue_id) {
            const item = get<{ track_id: number }>('SELECT track_id FROM queue_items WHERE id = ?', state.current_queue_id);
            const track = item ? getTrackRow(item.track_id) : null;
            if (track) {
              trackId = track.id;
              trackTitle = track.title;
            }
          }
        }
        const message = insertMessage(joined.room.id, user.id, kind, content, trackId, trackTitle);
        if (!message) return this.fail(client, reqId, 'Message could not be saved.');
        this.ack(client, reqId, { message });
        this.broadcastToRoom(joined.room.id, { type: 'chat:new', code: joined.room.code, message });
        return;
      }
      case 'reaction:send': {
        const joined = this.joinedRoom(client, msg.code);
        if (!joined) return this.fail(client, reqId, 'Join the room first.', 'NOT_JOINED');
        if (!this.rateOk('reactions', user.id)) return this.fail(client, reqId, 'Slow down on reactions.', 'RATE_LIMITED');
        const emoji = typeof msg.emoji === 'string' ? msg.emoji : '';
        if (!REACTION_EMOJIS.includes(emoji)) return this.fail(client, reqId, 'Unsupported reaction.');
        const result = addReaction(joined.room, user.id, emoji);
        if (!result.ok) return this.fail(client, reqId, result.error || 'Reaction failed.');
        this.broadcastToRoom(joined.room.id, {
          type: 'reaction:new',
          code: joined.room.code,
          reaction: result.reaction as Extract<WsServerMessage, { type: 'reaction:new' }>['reaction'],
        });
        this.ack(client, reqId);
        return;
      }
      case 'dj:update': {
        const joined = this.joinedRoom(client, msg.code);
        if (!joined) return this.fail(client, reqId, 'Join the room first.', 'NOT_JOINED');
        if (!this.rateOk('dj', user.id)) return this.fail(client, reqId, 'Too many DJ changes. Slow down.', 'RATE_LIMITED');
        const patch = msg.patch && typeof msg.patch === 'object' ? (msg.patch as Record<string, unknown>) : {};
        const result = updateDj(joined.room, user.id, patch);
        if (!result.ok) return this.fail(client, reqId, result.error || 'Could not update DJ settings.', 'FORBIDDEN');
        this.ack(client, reqId, { dj: result.dj });
        this.broadcastRoomState(joined.room.id);
        return;
      }
      case 'dj:cue': {
        const joined = this.joinedRoom(client, msg.code);
        if (!joined) return this.fail(client, reqId, 'Join the room first.', 'NOT_JOINED');
        const action = typeof msg.action === 'string' ? msg.action : '';
        const positionMs = typeof msg.positionMs === 'number' && Number.isFinite(msg.positionMs) ? msg.positionMs : undefined;
        const result = cueCommand(joined.room, user.id, action, positionMs);
        if (!result.ok) return this.fail(client, reqId, result.error || 'Cue command failed.', 'FORBIDDEN');
        this.ack(client, reqId, { command: result.command });
        this.broadcastRoomState(joined.room.id);
        return;
      }
      case 'dj:fade': {
        const joined = this.joinedRoom(client, msg.code);
        if (!joined) return this.fail(client, reqId, 'Join the room first.', 'NOT_JOINED');
        const authz = computeAuthz(joined.room, user.id);
        if (!authz.canControlDJ) return this.fail(client, reqId, 'You do not have DJ permission in this room.', 'FORBIDDEN');
        const direction = msg.direction === 'in' ? 'in' : msg.direction === 'out' ? 'out' : null;
        const seconds = Math.min(15, Math.max(0.2, Number(msg.seconds) || 2));
        if (!direction) return this.fail(client, reqId, 'Invalid fade direction.');
        this.ack(client, reqId);
        this.broadcastToRoom(joined.room.id, { type: 'fade:command', code: joined.room.code, direction, seconds });
        return;
      }
      case 'dj:preset:save': {
        const joined = this.joinedRoom(client, msg.code);
        if (!joined) return this.fail(client, reqId, 'Join the room first.', 'NOT_JOINED');
        const result = saveDjPreset(joined.room, user.id, typeof msg.name === 'string' ? msg.name : '');
        if (!result.ok) return this.fail(client, reqId, result.error || 'Could not save preset.', 'FORBIDDEN');
        this.ack(client, reqId, { preset: result.preset });
        return;
      }
      case 'dj:preset:load': {
        const joined = this.joinedRoom(client, msg.code);
        if (!joined) return this.fail(client, reqId, 'Join the room first.', 'NOT_JOINED');
        const presetId = Number(msg.presetId);
        if (!Number.isInteger(presetId) || presetId <= 0) return this.fail(client, reqId, 'Invalid preset.');
        const result = loadDjPreset(joined.room, user.id, presetId);
        if (!result.ok) return this.fail(client, reqId, result.error || 'Could not load preset.', 'FORBIDDEN');
        this.ack(client, reqId, { preset: result.preset });
        this.broadcastRoomState(joined.room.id);
        return;
      }
      case 'dj:battle:start':
      case 'dj:battle:stop':
      case 'party:toggle': {
        const room = getRoomRowByCode(normalizeRoomCode(msg.code));
        if (!room) return this.fail(client, reqId, 'Room not found.', 'ROOM_NOT_FOUND');
        if (room.host_id !== user.id) return this.fail(client, reqId, 'Only the host can do that.', 'FORBIDDEN');
        if (room.status === 'closed') return this.fail(client, reqId, 'This room has ended.', 'ROOM_CLOSED');
        if (type === 'dj:battle:start') startBattle(room, typeof msg.turnSeconds === 'number' ? msg.turnSeconds : undefined);
        else if (type === 'dj:battle:stop') stopBattle(room);
        else togglePartyMode(room, Boolean(msg.enabled));
        this.ack(client, reqId);
        this.broadcastRoomState(room.id);
        return;
      }
      case 'dj:battle:join':
      case 'dj:battle:leave': {
        const joined = this.joinedRoom(client, msg.code);
        if (!joined) return this.fail(client, reqId, 'Join the room first.', 'NOT_JOINED');
        const result = type === 'dj:battle:join' ? joinBattle(joined.room, user.id) : leaveBattle(joined.room, user.id);
        if (!result.ok) return this.fail(client, reqId, result.error || 'Battle action failed.');
        this.ack(client, reqId);
        this.broadcastRoomState(joined.room.id);
        return;
      }
      case 'soundboard:play': {
        const joined = this.joinedRoom(client, msg.code);
        if (!joined) return this.fail(client, reqId, 'Join the room first.', 'NOT_JOINED');
        const authz = computeAuthz(joined.room, user.id);
        if (!authz.canSoundboard) return this.fail(client, reqId, 'The soundboard is turned off in this room.', 'FORBIDDEN');
        if (!this.rateOk('soundboard', user.id)) return this.fail(client, reqId, 'Too many sound effects. Slow down.', 'RATE_LIMITED');
        const sound = typeof msg.sound === 'string' ? msg.sound : '';
        if (!SOUNDBOARD_IDS.includes(sound)) return this.fail(client, reqId, 'Unknown sound effect.');
        this.ack(client, reqId);
        this.broadcastToRoom(joined.room.id, { type: 'soundboard:trigger', code: joined.room.code, sound, by: user.username });
        return;
      }
      default:
        this.fail(client, reqId, 'Unknown message type.', 'UNKNOWN_TYPE');
    }
  }

  private handleAuth(client: Client, msg: Record<string, unknown>, reqId: unknown): void {
    if (client.user) {
      this.ack(client, reqId, { user: client.user });
      return;
    }
    const token = typeof msg.token === 'string' ? msg.token : '';
    if (!token || token.length > 200) return this.fail(client, reqId, 'Invalid session token.', 'AUTH_FAILED');
    const hash = sha256(token);
    const session = get<{ user_id: string; expires_at: number }>('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?', hash);
    if (!session || session.expires_at <= Date.now()) return this.fail(client, reqId, 'Session expired. Sign in again.', 'AUTH_FAILED');
    const row = getUserRowById(session.user_id);
    if (!row) return this.fail(client, reqId, 'Profile not found.', 'AUTH_FAILED');
    run('UPDATE users SET last_seen_at = ? WHERE id = ?', Date.now(), row.id);
    client.user = serializeUser(row);
    const name = get<{ value: string }>(`SELECT value FROM app_settings WHERE key = 'server_name'`)?.value || 'SyncUp';
    this.send(client, {
      type: 'hello',
      user: client.user,
      serverTime: Date.now(),
      serverName: name,
      onlineFriendIds: this.onlineFriendIds(client.user.id),
    });
    this.ack(client, reqId, { user: client.user });
    this.sendPresenceUpdate(client);
    try {
      const friends = all<{ user_id: string }>('SELECT user_id FROM friends WHERE friend_id = ?', row.id);
      for (const friend of friends) {
        for (const friendClient of this.socketsForUser(friend.user_id)) this.sendPresenceUpdate(friendClient);
      }
    } catch {
      // Presence fan-out is non-critical.
    }
  }
}
