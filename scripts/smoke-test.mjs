#!/usr/bin/env node
/**
 * SyncUp end-to-end smoke test.
 * Drives the real REST API and two authenticated WebSocket clients (host + guest).
 *
 * Usage:
 *   SMOKE_BASE=http://127.0.0.1:3020 node scripts/smoke-test.mjs
 *
 * Start the server against throwaway storage first:
 *   SYNCUP_DATA_DIR=/tmp/syncup-smoke/data SYNCUP_MUSIC_DIR=/tmp/syncup-smoke/music \
 *   SYNCUP_DISCOVERY_PORT=41299 PORT=3020 NODE_ENV=production npm start
 */
import WebSocket from 'ws';

const BASE = (process.env.SMOKE_BASE || 'http://127.0.0.1:3000').replace(/\/$/, '');
const WS_URL = `${BASE.replace(/^http/, 'ws')}/ws`;
const RUN = Date.now().toString().slice(-6);

let passed = 0;
function ok(condition, label) {
  if (!condition) throw new Error(`Assertion failed: ${label}`);
  passed += 1;
  console.log(`  ✓ ${label}`);
}
function section(title) {
  console.log(`\n▸ ${title}`);
}
async function expectError(fn, pattern, label) {
  let message = '';
  try {
    await fn();
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }
  if (!message) throw new Error(`Expected an error (${label}) but the call succeeded.`);
  if (pattern && !pattern.test(message)) throw new Error(`Expected error matching ${pattern} for "${label}", got: ${message}`);
  passed += 1;
  console.log(`  ✓ ${label} → rejected: ${message}`);
}

async function http(path, { method = 'GET', token, body, headers = {} } = {}) {
  const finalHeaders = { ...headers };
  if (token) finalHeaders.Authorization = `Bearer ${token}`;
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    finalHeaders['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${BASE}${path}`, { method, headers: finalHeaders, body: payload });
  const type = res.headers.get('content-type') || '';
  const data = type.includes('application/json') ? await res.json().catch(() => null) : await res.text().catch(() => '');
  if (!res.ok) {
    const error = new Error((data && data.error) || `HTTP ${res.status}`);
    error.status = res.status;
    error.data = data;
    throw error;
  }
  return data;
}

class WsClient {
  constructor(name) {
    this.name = name;
    this.ws = null;
    this.events = [];
    this.waiters = [];
    this.pending = new Map();
    this.counter = 0;
    this._onHello = null;
  }
  connect(token) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(WS_URL);
      this.ws = ws;
      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      };
      const timer = setTimeout(() => fail(new Error(`${this.name}: WebSocket auth timeout`)), 8000);
      this._onHello = (msg) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(msg);
      };
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'auth', token }));
      });
      ws.on('message', (raw) => this._onMessage(String(raw)));
      ws.on('error', fail);
      ws.on('close', () => fail(new Error(`${this.name}: socket closed before auth`)));
    });
  }
  _onMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;
    if (msg.type === 'hello' && this._onHello) {
      const onHello = this._onHello;
      this._onHello = null;
      onHello(msg);
    }
    if (msg.type === 'pong') return;
    if (msg.type === 'ack' || msg.type === 'error') {
      const reqId = msg.reqId;
      if (reqId && this.pending.has(reqId)) {
        const pending = this.pending.get(reqId);
        this.pending.delete(reqId);
        clearTimeout(pending.timer);
        if (msg.type === 'ack') pending.resolve(msg.data);
        else pending.reject(Object.assign(new Error(msg.error || 'WS error'), { code: msg.code }));
        return;
      }
    }
    const event = { ...msg, _seq: this.events.length };
    this.events.push(event);
    if (this.waiters.length > 0) {
      const remaining = [];
      for (const waiter of this.waiters) {
        if (waiter.predicate(event)) {
          clearTimeout(waiter.timer);
          waiter.resolve(event);
        } else {
          remaining.push(waiter);
        }
      }
      this.waiters = remaining;
    }
  }
  request(type, payload = {}, timeoutMs = 8000) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error(`${this.name}: socket not open`));
    const reqId = `${this.name}-${++this.counter}-${Date.now().toString(36)}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error(`${this.name}: timeout waiting for ack of ${type}`));
      }, timeoutMs);
      this.pending.set(reqId, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ ...payload, type, reqId }));
    });
  }
  send(type, payload = {}) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ ...payload, type }));
  }
  waitFor(predicate, label = 'event', timeoutMs = 6000) {
    const start = this.events.length;
    return new Promise((resolve, reject) => {
      // Check events that arrived after this waiter was created.
      for (let i = start; i < this.events.length; i += 1) {
        if (predicate(this.events[i])) {
          resolve(this.events[i]);
          return;
        }
      }
      const waiter = {
        predicate,
        resolve,
        timer: setTimeout(() => {
          this.waiters = this.waiters.filter((w) => w !== waiter);
          reject(new Error(`${this.name}: timeout waiting for ${label}`));
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }
  close() {
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
  }
}

const waitState = (client, code, predicate, label = 'room state') =>
  client.waitFor((m) => m.type === 'room:state' && m.state?.room?.code === code && predicate(m.state), label);

async function main() {
  console.log(`SyncUp smoke test → ${BASE} (run ${RUN})`);
  const host = new WsClient('host');
  const guest = new WsClient('guest');
  let code = '';
  let scheduledCode = '';

  try {
    // ------------------------------------------------------------------ health
    section('Health & static app');
    const health = await http('/api/health');
    ok(health.ok === true && health.app === 'syncup', 'health endpoint reports ok');
    const html = await http('/');
    ok(typeof html === 'string' && html.includes('<div id="root">'), 'production server serves the built SPA');
    const anonApi = await http('/api/home').then(() => null).catch((e) => e);
    ok(anonApi && anonApi.status === 401, 'protected API rejects unauthenticated requests');

    // ------------------------------------------------------------------ auth
    section('Profiles & sessions');
    const hostName = `Host${RUN}`.slice(0, 24);
    const guestName = `Guest${RUN}`.slice(0, 24);
    const hostReg = await http('/api/auth/register', {
      method: 'POST',
      skipAuth: true,
      body: { username: hostName, passcode: 'host-pass-123', avatarColor: '#8B5CF6', avatarEmoji: '🎧' },
    });
    ok(Boolean(hostReg.token) && hostReg.user.username === hostName, 'host profile registered with a session token');
    const guestReg = await http('/api/auth/register', {
      method: 'POST',
      body: { username: guestName, avatarColor: '#3B82F6', avatarEmoji: '🎹' },
    });
    ok(Boolean(guestReg.token) && guestReg.user.hasPasscode === false, 'guest profile registered without passcode');
    const hostToken = hostReg.token;
    const guestToken = guestReg.token;
    ok(hostReg.user.hasPasscode === true, 'passcode stored (profile reports hasPasscode=true)');
    await expectError(() => http('/api/auth/register', { method: 'POST', body: { username: hostName } }), /taken/i, 'duplicate username rejected');
    await expectError(() => http('/api/auth/login', { method: 'POST', body: { userId: hostReg.user.id, passcode: 'wrong-pass' } }), /passcode|invalid|incorrect/i, 'wrong passcode rejected at login');
    const relogin = await http('/api/auth/login', { method: 'POST', body: { userId: hostReg.user.id, passcode: 'host-pass-123' } });
    ok(Boolean(relogin.token), 'login with the correct passcode works');
    const me = await http('/api/auth/me', { token: hostToken });
    ok(me.user.username === hostName && Array.isArray(me.settings.audio ? [] : []), 'session token identifies the profile via /api/auth/me');
    await http('/api/auth/logout', { method: 'POST', token: relogin.token });
    await expectError(() => http('/api/auth/me', { token: relogin.token }), /session|expired|sign in|unauthorized/i, 'logged-out session token is rejected');

    // ------------------------------------------------------------------ library
    section('Local music library & media');
    const lib = await http('/api/tracks?sort=title', { token: hostToken });
    ok(Array.isArray(lib.tracks) && lib.tracks.length >= 5, `demo library seeded (${lib.tracks.length} tracks)`);
    const [track1, track2, track3, track4] = lib.tracks;
    ok(lib.tracks.every((t) => t.url.startsWith('/media/music/')), 'tracks expose local /media URLs');
    const mediaRes = await fetch(`${BASE}${track1.url}`, { headers: { Range: 'bytes=0-2047' } });
    ok(mediaRes.status === 206 || mediaRes.status === 200, 'music file streams from local storage (range supported)');
    const mediaBuf = await mediaRes.arrayBuffer();
    ok(mediaBuf.byteLength > 500, 'streamed audio bytes received');
    const scan = await http('/api/tracks/scan', { method: 'POST', token: hostToken });
    ok(Array.isArray(scan.added) && typeof scan.skipped === 'number' && scan.added.length === 0, 'music folder rescan endpoint works (no duplicates added)');

    // ------------------------------------------------------------------ room create
    section('Room creation, codes & QR invites');
    const created = await http('/api/rooms', {
      method: 'POST',
      token: hostToken,
      body: {
        name: 'Smoke Test Lounge',
        description: 'End-to-end verification room',
        theme: 'nebula',
        isPublic: true,
        password: 'secret12',
        maxParticipants: 8,
        permissions: { everyoneQueue: true, everyoneControl: false, requestApproval: true, allowChat: true, allowSoundboard: true, allowVoting: true, allowDJ: false },
      },
    });
    code = created.room.code;
    ok(/^SYNC[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{3}$/.test(code), `room code generated (${code})`);
    ok(created.room.status === 'open' && created.room.hostId === hostReg.user.id, 'room is open and owned by the host');
    ok(typeof created.invite.qrDataUrl === 'string' && created.invite.qrDataUrl.startsWith('data:image/png;base64,'), 'QR code generated as PNG data URL');
    ok(created.invite.joinUrl.includes(`/join?code=${code}`) && created.invite.joinUrl.startsWith('http://'), 'invite link uses the plain-HTTP LAN URL and points at the join page with the code');
    const info = await http(`/api/rooms/${code}/info`, { token: guestToken });
    ok(info.isMember === false && info.room.hasPassword === true && info.room.name === 'Smoke Test Lounge', 'room info shows name and password protection before joining');
    const pub = await http('/api/rooms/public', { token: guestToken });
    ok(pub.rooms.some((r) => r.code === code), 'public room listed in Discover Rooms');

    // ------------------------------------------------------------------ ws connect + join
    section('WebSocket auth, join gates & room state');
    const hostHello = await host.connect(hostToken);
    ok(hostHello.type === 'hello' && hostHello.user.id === hostReg.user.id, 'host WebSocket authenticated');
    const guestHello = await guest.connect(guestToken);
    ok(guestHello.type === 'hello' && guestHello.user.id === guestReg.user.id, 'guest WebSocket authenticated');

    await expectError(() => guest.request('room:join', { code, password: 'nope-nope' }), /password/i, 'guest blocked by wrong room password');
    let p = waitState(guest, code, () => true, 'guest initial room state');
    const guestJoinAck = await guest.request('room:join', { code, password: 'secret12' });
    ok(guestJoinAck.code === code, 'guest joined with the correct password');
    let state = (await p).state;
    ok(state.participants.length === 2, 'room state lists both participants');
    ok(state.myPermissions.isHost === false && state.myPermissions.canControlPlayback === false, 'default room permissions give the guest no playback control');
    ok(state.myPermissions.canQueue === true && state.myPermissions.canChat === true && state.myPermissions.canDj === false, 'guest starts with queue + chat, but no DJ access');

    p = waitState(host, code, (s) => s.myPermissions.isHost === true, 'host room state');
    await host.request('room:join', { code });
    state = (await p).state;
    ok(state.myPermissions.isHost === true && state.myPermissions.canDj === true && state.myPermissions.canControlPlayback === true, 'host has full permissions');
    ok(state.room.hasPassword === true && state.participants.some((x) => x.id === guestReg.user.id && x.online), 'host sees the guest online');

    // ------------------------------------------------------------------ server-side authz
    section('Server-side authorization');
    await expectError(() => guest.request('playback:command', { code, action: 'play' }), /permission/i, 'guest cannot control playback by default');
    await expectError(() => guest.request('room:update', { code, patch: { name: 'Hacked' } }), /host/i, 'guest cannot change room settings');
    await expectError(() => guest.request('queue:approve', { code, itemId: 1, approve: true }), /host/i, 'guest cannot approve requests');
    await expectError(() => guest.request('queue:reorder', { code, itemIds: [1] }), /host/i, 'guest cannot reorder the queue');
    await expectError(() => guest.request('dj:update', { code, patch: { xfader: 0.5 } }), /DJ permission/i, 'guest without DJ access cannot move the crossfader');
    await expectError(() => guest.request('dj:cue', { code, action: 'play' }), /DJ permission/i, 'guest without DJ access cannot use the cue deck');
    await expectError(() => guest.request('dj:battle:start', { code }), /host/i, 'guest cannot start a DJ Battle');
    await expectError(() => guest.request('party:toggle', { code, enabled: true }), /host/i, 'guest cannot toggle Party Mode');
    await expectError(() => guest.request('room:kick', { code, userId: hostReg.user.id }), /host/i, 'guest cannot kick the host');

    // ------------------------------------------------------------------ queue & playback
    section('Shared queue, playback sync & voting');
    let pv = waitState(guest, code, (s) => s.playback.isPlaying === true && s.nowPlaying?.track.id === track1.id, 'playback started state');
    const add1 = await host.request('queue:add', { code, trackId: track1.id, kind: 'queue' });
    ok(add1.item.status === 'queued', 'host added the first track directly to the queue');
    await new Promise((r) => setTimeout(r, 120));
    const playRes = await host.request('playback:command', { code, action: 'play' });
    ok(playRes === undefined || playRes === null || playRes.ok !== false, 'host pressed play');
    let s = (await pv).state;
    const nowId = s.nowPlaying.id;
    ok(s.playback.isPlaying === true && s.playback.queueItemId === nowId && typeof s.playback.startedAt === 'number', 'authoritative playback state has an anchor timestamp');
    ok(s.playback.rate === 1 && s.playback.volume === 0.85, 'playback defaults include rate 1.0 and volume');

    pv = waitState(host, code, (st) => st.queue.some((q) => q.id !== nowId && q.status === 'queued'), 'second queued track');
    const add2 = await guest.request('queue:add', { code, trackId: track2.id, kind: 'queue' });
    ok(add2.item.id !== nowId, 'guest added a second song to the queue');
    await pv;
    const guestItemId = add2.item.id;
    pv = waitState(guest, code, (st) => st.queue.some((q) => q.id === guestItemId && q.votes === 1 && q.votedByMe === true), 'vote counted');
    const vote = await guest.request('queue:vote', { code, itemId: guestItemId });
    ok(vote.voted === true, 'guest voted for a queued song');
    await pv;
    ok(true, 'room state reflects the vote and votedByMe for the guest');

    // song request + approval
    pv = waitState(host, code, (st) => st.requests.some((r) => r.track.id === track3.id), 'pending request');
    const reqAdd = await guest.request('queue:add', { code, trackId: track3.id, kind: 'request' });
    ok(reqAdd.item.status === 'pending', 'guest song request is pending host approval');
    await pv;
    await expectError(() => guest.request('queue:approve', { code, itemId: add3Id(reqAdd), approve: true }), /host/i, 'guest cannot approve their own request');
    pv = waitState(guest, code, (st) => st.requests.length === 0 && st.queue.some((q) => q.id === reqAdd.item.id), 'approved request');
    await host.request('queue:approve', { code, itemId: reqAdd.item.id, approve: true });
    await pv;
    ok(true, 'host approval moved the request into the queue');

    // host reorder — voting affects display order, so only assert that the host request is accepted.
    await new Promise((r) => setTimeout(r, 250));
    const queuedIds = host.events.filter((e) => e.type === 'room:state' && e.state?.room?.code === code).pop().state.queue.filter((q) => q.status === 'queued').map((q) => q.id);
    ok(queuedIds.length >= 2, 'at least two queued songs are available to reorder');
    const reorderAck = await host.request('queue:reorder', { code, itemIds: [...queuedIds].reverse() });
    ok(reorderAck === undefined || reorderAck === null || reorderAck.ok !== false, 'host reordered queued songs');
    await new Promise((r) => setTimeout(r, 150));

    // host playback sync correction
    pv = waitState(guest, code, (st) => st.playback.positionMs >= 9000 && st.playback.positionMs <= 9800, 'sync corrected position');
    host.send('playback:sync', { code, positionMs: 9300, isPlaying: true });
    await pv;
    ok(true, 'host position report corrected significant drift (server broadcasts updated anchor)');

    // ------------------------------------------------------------------ DJ studio
    section('DJ Studio: permissions, EQ, effects, cue deck, fade, presets');
    pv = waitState(guest, code, (st) => st.myPermissions.canDj === true && st.participants.find((x) => x.id === guestReg.user.id)?.canDj === true, 'DJ permission granted');
    await host.request('room:permission', { code, userId: guestReg.user.id, permissions: { canDj: true } });
    await pv;
    ok(true, 'host granted DJ Studio access to the guest');

    pv = waitState(host, code, (st) => st.dj.eq.bands[0] === 4 && st.dj.eq.bands[4] === -2 && st.dj.effects.echo.enabled === true && st.dj.effects.echo.mix === 0.4 && st.dj.xfader === 0.3, 'DJ state applied');
    const djAck = await guest.request('dj:update', {
      code,
      patch: {
        eq: { bands: [4, 2, 0, -1, -2] },
        effects: { echo: { enabled: true, mix: 0.4, time: 0.25, feedback: 0.3 } },
        xfader: 0.3,
      },
    });
    ok(djAck.dj.eq.bands[0] === 4, 'DJ update acknowledged with the sanitized DJ state');
    await pv;
    ok(true, 'host receives the guest DJ changes on the shared state');

    // Out-of-range values are clamped by the server.
    await guest.request('dj:update', { code, patch: { eq: { bands: [99, -99, 0, 0, 0] }, xfader: 5 } });
    await new Promise((r) => setTimeout(r, 150));
    const latest = host.events.filter((e) => e.type === 'room:state' && e.state?.room?.code === code).pop().state;
    ok(latest.dj.eq.bands[0] === 12 && latest.dj.eq.bands[1] === -12 && latest.dj.xfader === 1, 'out-of-range EQ and crossfader values are clamped server-side');
    await guest.request('dj:update', { code, patch: { eq: { bands: [4, 2, 0, -1, -2] }, xfader: 0.3 } });
    await new Promise((r) => setTimeout(r, 120));

    pv = waitState(guest, code, (st) => st.cueTrack?.id === track2.id, 'cue track loaded');
    await guest.request('dj:update', { code, patch: { cueTrackId: track2.id } });
    await pv;
    ok(true, 'cue track loaded onto Deck B');
    pv = waitState(host, code, (st) => st.dj.cuePlaying === true && st.dj.cueAction === 'play', 'cue playing');
    const cuePlay = await guest.request('dj:cue', { code, action: 'play' });
    ok(cuePlay.command.action === 'play', 'cue play acknowledged');
    await pv;
    pv = waitState(guest, code, (st) => st.dj.cuePositionMs === 5000 && st.dj.cueAction === 'seek', 'cue seek');
    await guest.request('dj:cue', { code, action: 'seek', positionMs: 5000 });
    await pv;
    ok(true, 'cue seek stored at 5000 ms');
    pv = waitState(host, code, (st) => st.dj.cuePlaying === false && st.dj.cueAction === 'pause', 'cue paused');
    await guest.request('dj:cue', { code, action: 'pause' });
    await pv;
    ok(true, 'cue pause broadcast');

    const fadeOnHost = host.waitFor((m) => m.type === 'fade:command' && m.direction === 'out' && m.seconds === 1.5, 'fade command on host');
    const fadeOnGuest = guest.waitFor((m) => m.type === 'fade:command' && m.direction === 'out', 'fade broadcast on guest');
    await guest.request('dj:fade', { code, direction: 'out', seconds: 1.5 });
    await Promise.all([fadeOnHost, fadeOnGuest]);
    ok(true, 'fade command broadcast to every client (host engine fades the real master gain)');

    const presetRes = await guest.request('dj:preset:save', { code, name: 'Smoke Preset' });
    ok(presetRes.preset && presetRes.preset.name === 'Smoke Preset' && presetRes.preset.eq.bands[0] === 4, 'DJ preset saved to the guest profile');
    const presetList = await http('/api/dj/presets', { token: guestToken });
    ok(presetList.presets.some((x) => x.id === presetRes.preset.id), 'saved preset listed by the REST endpoint');
    pv = waitState(host, code, (st) => st.dj.eq.bands[0] === 0 && st.dj.effects.echo.enabled === false, 'DJ neutral');
    await guest.request('dj:update', { code, patch: { eq: { bands: [0, 0, 0, 0, 0] }, effects: { echo: { enabled: false } } } });
    await pv;
    pv = waitState(host, code, (st) => st.dj.eq.bands[0] === 4 && st.dj.effects.echo.enabled === true, 'preset loaded');
    await guest.request('dj:preset:load', { code, presetId: presetRes.preset.id });
    await pv;
    ok(true, 'loading the preset restored EQ + effects on the host state');
    await http(`/api/dj/presets/${presetRes.preset.id}`, { method: 'DELETE', token: guestToken });
    const presetsAfter = await http('/api/dj/presets', { token: guestToken });
    ok(!presetsAfter.presets.some((x) => x.id === presetRes.preset.id), 'preset deleted');
    await guest.request('dj:update', { code, patch: { eq: { bands: [0, 0, 0, 0, 0] }, effects: { echo: { enabled: false } }, xfader: 0, cueTrackId: null } });
    await new Promise((r) => setTimeout(r, 120));

    // ------------------------------------------------------------------ battle
    section('DJ Battle & Party Mode');
    pv = waitState(guest, code, (st) => st.battle.active === true, 'battle started');
    await host.request('dj:battle:start', { code, turnSeconds: 30 });
    await pv;
    pv = waitState(host, code, (st) => st.battle.participants.some((x) => x.userId === guestReg.user.id) && st.battle.currentIndex === 0 && st.battle.turnEndsAt > Date.now(), 'battle join');
    await guest.request('dj:battle:join', { code });
    state = (await pv).state;
    ok(state.battle.active === true && state.battle.participants[0].userId === guestReg.user.id, 'guest joined the battle and is first on the decks');
    ok(typeof state.battle.turnEndsAt === 'number' && state.battle.turnSeconds === 30, 'battle turn timer is armed');
    pv = waitState(guest, code, (st) => st.battle.active === false, 'battle stopped');
    await host.request('dj:battle:stop', { code });
    await pv;
    ok(true, 'host stopped the DJ Battle');

    pv = waitState(guest, code, (st) => st.partyMode === true && st.myPermissions.canControlPlayback === true, 'party mode on');
    await host.request('party:toggle', { code, enabled: true });
    await pv;
    ok(true, 'Party Mode grants playback control to the guest immediately');
    pv = waitState(guest, code, (st) => st.playback.isPlaying === false, 'party pause');
    await guest.request('playback:command', { code, action: 'pause' });
    ok((await pv).state.playback.isPlaying === false, 'guest paused playback during Party Mode');
    pv = waitState(guest, code, (st) => st.partyMode === false && st.myPermissions.canControlPlayback === false, 'party mode off');
    await host.request('party:toggle', { code, enabled: false });
    await pv;
    ok(true, 'turning Party Mode off removes the guest’s playback control again');
    await expectError(() => guest.request('playback:command', { code, action: 'play' }), /permission/i, 'guest blocked again after Party Mode ends');
    pv = waitState(host, code, (st) => st.playback.isPlaying === true, 'host resume');
    await host.request('playback:command', { code, action: 'play' });
    await pv;
    ok(true, 'host resumed playback');

    // ------------------------------------------------------------------ chat, comments, reactions, soundboard
    section('Chat, announcements, song comments, reactions & soundboard');
    const chatOnHost = host.waitFor((m) => m.type === 'chat:new' && m.message.kind === 'chat' && m.message.content === 'Hello from the smoke test', 'chat relay');
    const chatAck = await guest.request('chat:send', { code, content: 'Hello from the smoke test', kind: 'chat' });
    ok(chatAck.message.id > 0, 'guest chat message stored');
    await chatOnHost;
    ok(true, 'chat message relayed to the host in real time');
    await expectError(() => guest.request('chat:send', { code, content: 'Fake announcement', kind: 'announcement' }), /host/i, 'guest cannot send host announcements');
    const announcement = guest.waitFor((m) => m.type === 'chat:new' && m.message.kind === 'announcement' && m.message.content === 'Welcome everyone!', 'announcement relay');
    await host.request('chat:send', { code, content: 'Welcome everyone!', kind: 'announcement' });
    ok((await announcement).message.kind === 'announcement', 'host announcement reaches the guest');
    const comment = host.waitFor((m) => m.type === 'chat:new' && m.message.kind === 'comment' && m.message.trackTitle === track1.title, 'song comment relay');
    await guest.request('chat:send', { code, content: 'This bassline is huge', kind: 'comment', trackId: track1.id });
    ok((await comment).message.trackTitle === track1.title, 'song comment is attached to the playing track');

    const reaction = guest.waitFor((m) => m.type === 'reaction:new' && m.reaction.emoji === '🔥', 'reaction relay');
    await host.request('reaction:send', { code, emoji: '🔥' });
    ok((await reaction).reaction.emoji === '🔥', 'emoji reaction broadcast to the room');
    await expectError(() => guest.request('reaction:send', { code, emoji: '💩' }), /Unsupported reaction/i, 'unsupported reactions rejected');

    const sfx = guest.waitFor((m) => m.type === 'soundboard:trigger' && m.sound === 'airhorn' && m.by === hostName, 'soundboard relay');
    await host.request('soundboard:play', { code, sound: 'airhorn' });
    ok((await sfx).sound === 'airhorn', 'soundboard trigger broadcast (host engine plays the real effect)');
    await expectError(() => guest.request('soundboard:play', { code, sound: 'not-a-sound' }), /Unknown sound/i, 'unknown soundboard ids rejected');

    // ------------------------------------------------------------------ host settings, invite, ended, kick
    section('Live room settings, invite, track end & listener management');
    pv = waitState(guest, code, (st) => st.room.name === 'Smoke Lounge Renamed' && st.room.theme === 'ocean' && st.room.permissions.allowVoting === false, 'room settings broadcast');
    await host.request('room:update', { code, patch: { name: 'Smoke Lounge Renamed', theme: 'ocean', permissions: { allowVoting: false } } });
    await pv;
    ok(true, 'host room settings update reaches the guest live');
    await expectError(() => guest.request('queue:vote', { code, itemId: guestItemId }), /Voting is turned off/i, 'disabling voting is enforced immediately');
    await host.request('room:update', { code, patch: { permissions: { allowVoting: true } } });
    await new Promise((r) => setTimeout(r, 100));

    const invite = await http(`/api/rooms/${code}/invite`, { token: hostToken });
    ok(invite.invite.code === code && invite.invite.joinUrl.includes(code) && invite.invite.joinUrl.startsWith('http://') && invite.invite.qrDataUrl.startsWith('data:image/png'), 'invite endpoint returns an HTTP LAN link + QR for the live room');

    // host adds one more track then ends current to test queue advancement
    const add4 = await host.request('queue:add', { code, trackId: track4.id, kind: 'queue' });
    await new Promise((r) => setTimeout(r, 120));
    ok(add4.item.id !== nowId, 'host queued another song for auto-advance');
    pv = waitState(guest, code, (st) => Boolean(st.nowPlaying) && st.nowPlaying.id !== nowId && st.playback.queueItemId !== nowId, 'auto-advance to next track');
    await host.request('playback:ended', { code, queueItemId: nowId });
    await pv;
    ok(true, 'host track-ended report advances the queue for everyone');

    // Host removes a queued track
    const queueBefore = host.events.filter((e) => e.type === 'room:state').pop().state.queue.filter((q) => q.status === 'queued');
    if (queueBefore.length > 0) {
      const victim = queueBefore[0];
      pv = waitState(guest, code, (st) => !st.queue.some((q) => q.id === victim.id), 'queue removal');
      await host.request('queue:remove', { code, itemId: victim.id });
      await pv;
      ok(true, 'host removed a queued track');
    }

    const kicked = guest.waitFor((m) => m.type === 'room:kicked' && m.code === code, 'kick notice');
    await host.request('room:kick', { code, userId: guestReg.user.id });
    await kicked;
    ok(true, 'kicked guest receives a room:kicked event');
    pv = waitState(guest, code, (st) => st.participants.some((x) => x.id === guestReg.user.id), 'kicked guest rejoin');
    await guest.request('room:join', { code, password: 'secret12' });
    await pv;
    ok(true, 'removed guest can rejoin with code + password');

    // ------------------------------------------------------------------ scheduled rooms
    section('Scheduled rooms');
    const scheduled = await http('/api/rooms', {
      method: 'POST',
      token: hostToken,
      body: { name: 'Tomorrow’s Session', description: 'Scheduled smoke room', theme: 'rose', isPublic: true, maxParticipants: 6, permissions: { everyoneQueue: true, allowChat: true }, scheduledFor: Date.now() + 2 * 60 * 60 * 1000 },
    });
    scheduledCode = scheduled.room.code;
    ok(scheduled.room.status === 'scheduled' && scheduled.room.scheduledFor > Date.now(), 'room created in scheduled state');
    await expectError(() => guest.request('room:join', { code: scheduledCode, password: '' }), /not started/i, 'guests cannot join a scheduled room before it starts');
    await host.request('room:start', { code: scheduledCode });
    await host.request('room:join', { code: scheduledCode });
    await guest.request('room:join', { code: scheduledCode });
    const startedInfo = await http(`/api/rooms/${scheduledCode}/info`, { token: guestToken });
    ok(startedInfo.room.status === 'open' && startedInfo.isMember === true, 'host can start a scheduled room early and guests can then join');
    const leftGuest = guest.waitFor((m) => m.type === 'room:left' && m.code === scheduledCode, 'scheduled room leave');
    await guest.request('room:leave', { code: scheduledCode });
    await leftGuest;
    const closedP = host.waitFor((m) => m.type === 'room:closed' && m.code === scheduledCode, 'scheduled room closed');
    await host.request('room:close', { code: scheduledCode });
    await closedP;
    scheduledCode = '';
    ok(true, 'scheduled room closed cleanly');

    // ------------------------------------------------------------------ friends & history
    section('Friends, presence & listening history');
    const friendReq = await http('/api/friends/request', { method: 'POST', token: hostToken, body: { username: guestName } });
    ok(friendReq.ok === true, 'host sent a friend request by username');
    const gFriends1 = await http('/api/friends', { token: guestToken });
    ok(gFriends1.incoming.some((r) => r.from.id === hostReg.user.id), 'guest sees the incoming friend request');
    await http('/api/friends/respond', { method: 'POST', token: guestToken, body: { requestId: gFriends1.incoming[0].id, accept: true } });
    const hFriends = await http('/api/friends', { token: hostToken });
    const gFriends = await http('/api/friends', { token: guestToken });
    ok(hFriends.friends.some((f) => f.id === guestReg.user.id) && gFriends.friends.some((f) => f.id === hostReg.user.id), 'accepting the request makes both profiles friends');
    ok(gFriends.friends.find((f) => f.id === hostReg.user.id).online === true, 'friend presence shows the host online');
    ok(gFriends.friends.find((f) => f.id === hostReg.user.id).listeningRoomCode === code, 'friend presence shows which room the host is listening in');
    await expectError(() => http('/api/friends/request', { method: 'POST', token: hostToken, body: { username: guestName } }), /already friends/i, 'duplicate friend request rejected');
    await http(`/api/friends/${guestReg.user.id}`, { method: 'DELETE', token: hostToken });
    const hFriends2 = await http('/api/friends', { token: hostToken });
    ok(!hFriends2.friends.some((f) => f.id === guestReg.user.id), 'friend removed');

    const history = await http('/api/history?limit=50', { token: guestToken });
    const roomHistory = history.history.filter((h) => h.roomCode === code);
    ok(roomHistory.length >= 1, `room plays are recorded in listening history (${roomHistory.length} entries)`);
    ok(roomHistory.some((h) => h.trackTitle === track1.title && h.roomName === 'Smoke Test Lounge'), 'history stores track, room name and code');
    await http('/api/history', { method: 'DELETE', token: guestToken });
    const historyAfter = await http('/api/history', { token: guestToken });
    ok(historyAfter.history.length === 0, 'history can be cleared by its owner');

    // ------------------------------------------------------------------ close main room
    section('Closing the room');
    const closeGuest = guest.waitFor((m) => m.type === 'room:closed' && m.code === code, 'room closed notice');
    await host.request('room:close', { code });
    await closeGuest;
    ok(true, 'closing broadcasts room:closed to listeners');
    await expectError(() => guest.request('room:join', { code, password: 'secret12' }), /ended/i, 'closed room cannot be joined');
    const pubAfter = await http('/api/rooms/public', { token: guestToken });
    ok(!pubAfter.rooms.some((r) => r.code === code), 'closed room disappears from discovery');
    code = '';

    // ------------------------------------------------------------------ backup / restore
    section('Backup & restore');
    const backupRes = await fetch(`${BASE}/api/backup/download?includeMusic=0`, { headers: { Authorization: `Bearer ${hostToken}` } });
    ok(backupRes.ok, 'backup download endpoint succeeds');
    const zipBuf = Buffer.from(await backupRes.arrayBuffer());
    ok(zipBuf.length > 400 && zipBuf[0] === 0x50 && zipBuf[1] === 0x4b, `backup is a ZIP archive (${zipBuf.length} bytes)`);
    const fd = new FormData();
    fd.append('backup', new Blob([zipBuf], { type: 'application/zip' }), 'smoke-backup.zip');
    const restored = await http('/api/backup/restore', { method: 'POST', token: hostToken, body: fd });
    ok(restored.ok === true, 'backup restore accepted by the server');
    await expectError(async () => {
      const bad = new FormData();
      bad.append('backup', new Blob([Buffer.from('not a zip')], { type: 'application/zip' }), 'bad.zip');
      await http('/api/backup/restore', { method: 'POST', token: hostToken, body: bad });
    }, /zip|backup|invalid|not a/i, 'corrupt backup ZIP is rejected without crashing');
    const healthAfter = await http('/api/health');
    ok(healthAfter.ok === true, 'server still healthy after restore');

    console.log(`\n✅ Smoke test passed: ${passed} checks.`);
  } catch (error) {
    console.error('\n❌ SMOKE TEST FAILED');
    console.error(error instanceof Error ? error.stack || error.message : error);
    process.exitCode = 1;
  } finally {
    host.close();
    guest.close();
    if (code) {
      // Best-effort cleanup is not attempted after a failed test; storage is throwaway.
    }
  }
}

function add3Id(reqAdd) {
  return reqAdd.item.id;
}

main();
