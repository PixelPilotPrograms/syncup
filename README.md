# SyncUp — Local-First Multiplayer Music & DJ Platform

SyncUp turns one computer into a private listening room. The host plays music through its own speakers; friends join from their phones on the same Wi-Fi with a room code or QR invite, then queue songs, vote, request tracks, chat, react, and shape the real audio output with DJ effects.

Everything runs on your own device: React + TypeScript + Vite + Tailwind on the front end, Node.js + Express + WebSockets + SQLite on the back end, and the Web Audio API for playback and DJ processing. There are no cloud accounts, hosted databases, paid APIs, analytics, or external services. Bundled fonts and demo tracks are local, so the core app works with no internet connection.

> **Project website:** <https://pixelpilotprograms.github.io/syncup/> — a static overview hosted on GitHub Pages (source in [`docs/`](docs/)). The app itself needs its local Node.js server, so it runs on your device as described below.

> **Host stays on.** The host device is the server and the speaker. Keep this device awake and the SyncUp tab open while a room is live. Guests control the session over the LAN, but only the host plays audio. See [Limitations](#honest-limitations).

---

## Quick start

**Requirements:** Node.js 24+ (SyncUp uses the built-in `node:sqlite` module), npm, and a modern browser with Web Audio support.

```bash
npm install
npm run build
npm start
```

Open <http://localhost:3000>. On first start SyncUp creates `storage/` and seeds five procedurally generated demo instrumentals (WAV, ~6.6 MB total) so you can test immediately.

| Command | What it does |
| --- | --- |
| `npm start` | Production server on `0.0.0.0:3000` serving `dist/` + API + WebSocket + LAN discovery. Defaults to `NODE_ENV=production`; set `PORT` to override. |
| `npm run dev` | API server on `:3001` (`tsx watch`) and Vite dev server on `:5173`; open `http://localhost:5173`. |
| `npm run build` | Typecheck (client + server) and build the production bundle into `dist/`. |
| `npm run typecheck` | `tsc --noEmit` for both TypeScript projects. |
| `npm run test:smoke` | Runs `scripts/smoke-test.mjs` against a running server (see [Testing](#testing)). |

### Using it with friends on your Wi-Fi

1. Run SyncUp on the computer connected to your speakers (laptop, desktop, Raspberry Pi, etc.).
2. Open **Create Room**, pick public/private, password, participant limit, theme, permissions, schedule options, and create it.
3. Share the code, the invite link, or the QR code from **Invite**.
4. Friends on the same network open `http://<host-LAN-IP>:3000` (printed in the server log and Settings → Network), join with the code or QR, and control the shared queue from their phones.
5. Keep the host device awake and the Listening Room tab open so the Web Audio output keeps playing.

**Firewall:** allow inbound TCP `3000` (HTTP/WS) and UDP `41234` (LAN discovery broadcast) on the host. If your network blocks broadcast or client isolation, discovery will not work — use the code or invite link instead.

### Hosted preview note

A hosted/cloud preview (including this chat's preview panel) is not on your home Wi-Fi. Invite links, QR codes, and LAN discovery in a preview point at the preview machine's internal LAN address, which your phone cannot reach. For real multi-device use, run SyncUp locally on the network where your devices live.

---

## Features

### Phase 1 — Foundation, design system, library, player

- Premium dark-first design system using the SyncUp palette (`#09090F`, `#12121C`, `#191927`, `#8B5CF6`, `#3B82F6`, `#C084FC`, `#FFFFFF`, `#A1A1B5`, success `#22C55E`, warning `#F59E0B`), Inter + Space Grotesk bundled locally, glass cards, gradients, responsive desktop sidebar and mobile bottom navigation, light/dark themes (dark default), reduce-motion option.
- **Welcome / Onboarding** with animated equalizer art, local profile creation (optional passcode), avatar emoji/color, profile switching and login.
- **Home** with greeting, large Create Room / Join Room cards, quick stats, recently played, playlists, listening sessions, friends listening, recently joined rooms, and a persistent quick player.
- **Music Library**: grid/list views, search, sort (title, artist, album, recently added, duration, most played), favorites, folder filter, metadata editing, album artwork (embedded tags extracted when present, otherwise generated gradients), drag-and-drop, multi-file import (up to 60 files, 300 MB each), directory-picker import ("Import folder", where the browser supports folder upload), and rescan of the local music folder. Files are copied into the local music folder; metadata is read with `music-metadata`. Accepted extensions: `.mp3`, `.wav`, `.flac`, `.aac`, `.m4a`, `.ogg`, `.oga`, `.opus`, `.weba`, `.webm` (actual playback depends on browser codec support).
- **Playlists**: create, edit, delete, reorder/add/remove tracks, play or load into a room queue.
- **Local player**: play/pause/previous/next/seek/shuffle/repeat/volume/mute, crossfade on manual transitions and queue auto-advance fade-in, queue and history, persisted local history.
- **Audio output**: system default or selectable output device (`setSinkId` where supported), Web Audio graph, autoplay-unlock flow, clear errors for missing/unsupported files.

### Phase 2 — Multiplayer rooms and synchronized playback

- **Create Room**: name, description, theme (Nebula, Ember, Ocean, Forest, Rosé, Midnight), public/private, optional password, 2–40 participants, granular default permissions, schedule for later.
- **Join Room**: large code input, public room list, QR camera scanner and QR image upload (`jsQR`), invite-link auto-fill (`/join?code=SYNCXXX`), pre-join confirmation with room info, password gate, kicked/closed screens.
- Server-generated codes in the format `SYNC` + 3 unambiguous characters (`SYNCWG4`), QR code PNG, LAN invite URLs.
- WebSocket `/ws` protocol with authenticated sessions, room channels, reconnect and session recovery, heartbeat/pong, connection status pill, `room:closed`/`room:kicked` handling.
- **Listening Room**: artwork centerpiece, title/artist, progress, seek, volume, shuffle/repeat, queue, participants, chat, reactions, soundboard, invite, DJ Studio link, host room settings.
- **Authoritative server clock sync**: the server stores `{is_playing, position_ms, started_at_ms, rate, rev}` and broadcasts state with `serverTime`. Every client estimates a clock offset; the host engine seeks to the expected position when drift exceeds a threshold and applies state on changes. Host reports playback position periodically to correct drift. Listeners' UIs follow the same state, but guests do not stream audio (the host plays it).

### Phase 3 — Collaborative queue, voting, requests, permissions

- Shared queue with per-user one-vote upvoting; higher-voted songs play earlier; ties preserve host order. Host can reorder, play-now, remove; repeat off/all/one and shuffle.
- Song requests: when request approval is on (or a listener lacks queue permission), submitted tracks wait in a Requests panel for host approval/denial.
- Participants panel with online presence, host/DJ badges, join time, listening stats; host can grant/revoke permissions per listener (control playback, add to queue, DJ Studio, chat, soundboard, voting), remove listeners, transfer nothing silently — host controls remain server-enforced.
- Server-side authorization for every REST and WebSocket action; never trusts the client.

### Phase 4 — DJ Studio

- **5-band equalizer** (80 Hz, 250 Hz, 1 kHz, 4 kHz, 12 kHz, ±12 dB) built from real `BiquadFilterNode`s, with reset and presets.
- **Six real-time effects** on the host's audio graph: Echo/Delay (time, feedback, mix), Convolution Reverb (locally generated impulse response; decay, mix), Low-pass filter (cutoff), High-pass filter (cutoff), Distortion (waveshaper drive, mix), Chorus (modulated delay; rate, depth, mix).
- **Mixer**: Deck A (room playback) / Deck B (cue deck) crossfader, master volume, mute, turntable-style speed control (0.5×–1.5×, speed and pitch together), cue deck with its own track, play/pause/seek, Fade In / Fade Out ramps on the real master gain (0.5–12 s, broadcast to the room so the host engine performs them).
- **Live waveform and spectrum** from an `AnalyserNode` on the host output.
- **DJ Battles**: host starts a battle with a turn length (15–300 s, default 45 s); listeners join (up to 8); the server rotates the active turn when each timer expires, and the UI shows whose turn it is. DJ controls remain permission-checked on the server.
- **Presets**: save/load/delete EQ + effect rack in the local profile; crossfader, speed, and cue deck are intentionally not stored.
- Everything is shared via room state and applied on the **host** device, including when a remote guest controls the studio. Without DJ permission the studio is view-only.

### Phase 5 — Profiles, friends, chat, reactions, history

- **Profile**: avatar photo upload (cropped square to 256×256, stored locally), emoji/color avatar, bio, favorite music genres, profile theme, optional passcode, links to playlists/history/appearance.
- **Friends**: send requests by exact username (or accept an incoming request from suggestions), accept/decline, remove friends, live online and listening status, one-click **Join** into a friend's public room when permitted.
- **Communication**: room chat with history, live floating emoji reactions, song comments attached to a track, host-only announcements, song requests, soundboard triggers. All messages are local to the host database.
- **Listening History**: solo and room plays stored locally with room name, theme, track metadata, timestamp; filters (all/rooms/solo), stats, clear history.
- **Scheduled Rooms**: create a room with a future start time; it appears as scheduled and cannot be entered until the host starts it (or the start time passes).
- **Party Mode**: host can temporarily grant everyone playback control; turning it off immediately restores the normal permission model.
- **Soundboard**: eight synthesized Web Audio effects (Airhorn, Applause, Rimshot, Laser, Ding, Drumroll, Bass Drop, Boo) triggered by permitted users and played on the host's speakers. Listeners see the trigger; audio is not streamed.
- **Custom rooms**: six color themes that recolor the room stage, header glow, and artwork fallback.

### Phase 6 — Security, stability, offline, backup, polish

- scrypt-hashed passcodes with per-secret salts and constant-time comparison; opaque session tokens stored only as SHA-256 hashes; token expiry and per-session revocation.
- Strict WebSocket message validation, size limits, per-action rate limits, room membership checks, server-side permission computation, sanitization of all user text, validated uploads (type/size/count), ZIP-slip-safe backup restore.
- SQLite WAL mode, foreign keys, indexes, numbered migrations (`schema_migrations`, currently v2), 0700 storage directories.
- ZIP backup/restore of the database (+ optional music/artwork) from Settings → Backup & restore.
- UI polish: loading/error/empty states, toasts, keyboard-dismissable modals, reduced-motion support, mobile bottom navigation, immersive room header, responsive layouts.

---

## Architecture

```text
.
├── index.html
├── package.json / package-lock.json
├── docs/                      # Static project website published to GitHub Pages
├── vite.config.ts, tsconfig.json, tsconfig.server.json, tailwind.config.js, postcss.config.js
├── shared/types.ts            # Types shared by client and server
├── scripts/smoke-test.mjs     # End-to-end API + two-client WebSocket smoke test
├── public/favicon.svg
├── server/
│   ├── index.ts               # Express app, static serving, security headers, graceful shutdown
│   ├── config.ts              # Ports, storage paths, LAN URL detection, limits
│   ├── db.ts                  # node:sqlite database, schema, migrations, indexes
│   ├── security.ts            # scrypt hashing, tokens, sanitization, rate limiters
│   ├── auth (in routes.ts)    # Profiles, login, sessions, passcodes
│   ├── routes.ts              # REST API (auth, library, playlists, rooms, friends, history, backup, network)
│   ├── realtime.ts            # WebSocket server (/ws): auth, validation, room channels, presence
│   ├── rooms.ts               # Room state, authorization, queue, voting, playback, DJ, battle, party, chat
│   ├── library.ts             # Local music scan/import, metadata, artwork, favorites
│   ├── demoMusic.ts           # Procedural starter instrumentals (WAV)
│   ├── backup.ts              # ZIP backup/restore with validation
│   ├── discovery.ts           # UDP LAN beacon + nearby host tracking
│   └── util.ts                # Helpers (private-IP checks, etc.)
└── src/
    ├── main.tsx, App.tsx, routes.ts # Router + providers
    ├── index.css              # Design tokens, components, dark/light themes, animations
    ├── audio/AudioEngine.ts   # Modular Web Audio engine (local + room playback, EQ, FX, cue deck, analyser)
    ├── audio/sounds.ts        # Synthesized soundboard effects
    ├── state/                 # auth, socket, room, player, toast contexts
    ├── lib/                   # API client, formatting/palette helpers
    ├── components/            # UI kit, Shell (sidebar/mobile nav/quick player), RoomHeader, Visualizer
    └── pages/                 # Welcome, Home, Library, Playlists, CreateRoom, JoinRoom, Rooms,
                               # RoomLayout, ListeningRoom, DJStudio, Friends, Profile, History, Settings
```

### Storage layout

By default everything lives under `storage/` in the repository (gitignored), kept deliberately separate from code:

```text
storage/
├── data/
│   ├── syncup.db (plus -wal/-shm)   # SQLite: users, rooms, queue, chat, history, presets, settings…
│   ├── artwork/                     # Extracted or uploaded track artwork
│   ├── avatars/                     # Uploaded profile photos
│   └── tmp/                         # In-progress uploads
└── music/                           # Local music files (demo WAVs + your imports)
```

Override locations with environment variables (all optional):

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` in production, `3001` dev API | HTTP/WS port. |
| `SYNCUP_DATA_DIR` | `./storage/data` | Database, artwork, avatars, temp files. |
| `SYNCUP_MUSIC_DIR` | `./storage/music` | Local music library files. |
| `SYNCUP_DB_PATH` | `<data dir>/syncup.db` | Explicit database file path. |
| `SYNCUP_PUBLIC_URL` | unset | Optional external base URL used only inside invite links (e.g. if you put your own TLS reverse proxy in front of SyncUp). |
| `SYNCUP_DISCOVERY_PORT` | `41234` | UDP port for LAN discovery beacons. |
| `SYNCUP_DISABLE_DISCOVERY` | unset | Set to `1` to disable UDP discovery. |

### Audio engine

`src/audio/AudioEngine.ts` builds one shared Web Audio graph per browser tab:

```text
local file playback ──► local deck ───────────────────────────────┐
room playback (Deck A, crossfader A) ─┐                           ├─► master gain ─► analyser ─► destination / output device
cue deck      (Deck B, crossfader B) ─┴─► EQ (5 biquads) ─► FX ───┘
                                                                └ effects: low-pass/high-pass, waveshaper distortion,
                                                                          chorus, echo send, convolution reverb send
```

- **One audio element per role** is reused (local deck, room deck, cue deck) instead of creating a new player per song; sources feed Web Audio nodes (`MediaElementAudioSourceNode`), and the media element volume stays at 1 while Web Audio gain handles volume/mute.
- **Autoplay policy**: the `AudioContext` is resumed on the first user gesture; room audio shows a clear "Enable host audio" affordance if the browser is still blocking playback.
- **Missing/broken files** surface as errors/toasts instead of silent failure; localStorage remembers local player volume/crossfade/repeat/shuffle.
- **Effects apply to the actual host output** — EQ, filters, delay, reverb, distortion, chorus, crossfader, cue mix and master fades all process the same graph that reaches the host's speakers. When no room is active, the local deck still passes through the EQ/FX chain (neutral by default).

### Synchronization model

- The server owns room playback state: current queue item, playing flag, anchor position + timestamp, rate, volume, repeat/shuffle, revision, DJ settings, battle state.
- State broadcasts include `serverTime`; clients compute a smoothed server-clock offset from the WebSocket handshake and each state message.
- Expected position = `position_ms + (serverNow - started_at_ms) * rate` while playing. The host engine runs a periodic reconciliation pass and seeks when it drifts beyond a threshold; it reports its position back (`playback:sync`) and the server recenters the anchor when the drift is significant. Natural track end is reported by the host (`playback:ended`), and the server advances the queue and broadcasts new state.
- **Honest accuracy statement:** this is timestamp-based synchronization over a LAN, not sample-locked audio streaming. Typical drift is small enough for a listening party, but Wi-Fi jitter, slow devices, browser timer throttling, and reconnects can cause brief or noticeable differences. Guests never hear audio from the host device unless they are physically in the same room.

### Database

SQLite via Node's built-in `node:sqlite` (`DatabaseSync`), WAL mode, foreign keys ON. Tables: `users`, `sessions`, `user_settings`, `friends`, `friend_requests`, `tracks`, `favorites`, `playlists`, `playlist_tracks`, `rooms`, `room_participants`, `room_permissions`, `queue_items`, `queue_votes`, `room_state`, `listening_history`, `chat_messages`, `reactions`, `dj_presets`, `app_settings`, `schema_migrations`. Indexes cover room/queue/chat/history lookups. Migrations are versioned and applied automatically on startup.

### Extending to remote multiplayer later

The transport layer is isolated: REST routes and the WebSocket hub (`server/realtime.ts`) talk to transport-agnostic room logic in `server/rooms.ts`, and client state lives in `src/state/*` behind `api.ts` and `socket.tsx`. To add remote play later you would add a relay/TLS tunnel or a remote transport adapter in front of the same hub and room logic, plus end-to-end auth hardening — without rewriting the audio engine, UI, or room logic. SyncUp does **not** enable remote access automatically.

---

## Network communication disclosure

SyncUp performs **no outbound internet requests at runtime**. Fonts, icons, scripts, styles, demo tracks, and QR generation are all local.

| Direction | Protocol / endpoint | Purpose | Data sent |
| --- | --- | --- | --- |
| Browser ↔ SyncUp server (same origin) | HTTPS when you put your own proxy in front; plain HTTP by default on port 3000 (or Vite 5173 dev proxy) | App shell, static assets, bundled fonts, API | Profile/session token, profile edits, passcode on login, room actions, chat, uploads, backups. |
| Browser ↔ SyncUp server | WebSocket `/ws` | Real-time room sync, chat, reactions, soundboard triggers, playback/DJ commands | Session token at auth handshake; room messages; no music file contents. |
| Browser ↔ SyncUp server | HTTP `/media/music/*`, `/media/artwork/*`, `/media/avatars/*` | Stream local audio (HTTP Range) and images to the host browser and any device viewing the app | File names in URLs. These file routes are unauthenticated (needed for `<audio>`/`<img>` loading); anyone who can reach the server and knows a path can fetch the file. |
| SyncUp server ↔ LAN | UDP broadcast port 41234 every ~5 s | LAN discovery beacon | `{app:"syncup", name, port, version}` only. No user, room, or library data. Disable with `SYNCUP_DISABLE_DISCOVERY=1`. |
| SyncUp server ↔ private LAN IPs | HTTP GET `/api/health` on discovered/private IPs | Confirm another SyncUp host is reachable (rate-limited, private-IP-only validation to avoid SSRF) | Standard health request; no personal data. |
| SyncUp server → your LAN | HTTP port 3000, WS, UDP responses | Serving friends who connect to the host | Same-origin app traffic only. |
| Optional: your own reverse proxy / `SYNCUP_PUBLIC_URL` | — | Only if you configure it yourself; not enabled by default | — |

No telemetry, analytics, crash reporting, CDN fonts, or cloud storage are used. Backup archives are generated locally in memory and downloaded directly; music uploads are copied to your local `storage/` folder and never transmitted elsewhere. If you run SyncUp behind a hosted preview/proxy, that hosting layer is outside the app and may add its own logs or infrastructure requests (for example the preview panel's own proxy/CDN assets); run SyncUp locally for a fully self-contained setup.

---

## Testing

Verified during development on Node 24.22:

- `npm run typecheck` — client and server TypeScript checks pass.
- `npm run build` — production Vite build succeeds.
- `npm run test:smoke` — 113 assertions pass against a real production server with two authenticated WebSocket clients (host + guest).

Run the smoke test against a throwaway server so your real `storage/` is untouched:

```bash
rm -rf /tmp/syncup-smoke && mkdir -p /tmp/syncup-smoke
NODE_ENV=production PORT=3020 SYNCUP_DATA_DIR=/tmp/syncup-smoke/data \
  SYNCUP_MUSIC_DIR=/tmp/syncup-smoke/music SYNCUP_DISCOVERY_PORT=41299 npm start &
# wait for http://127.0.0.1:3020/api/health, then:
SMOKE_BASE=http://127.0.0.1:3020 npm run test:smoke
```

The smoke test covers: health/static serving/401 protection; registration, passcode hashing presence, duplicate/wrong-passcode/login/logout; library seeding, media range streaming, rescan; room create/code/QR/join URL/privacy; WebSocket auth; wrong-password and scheduled-room join gates; default permissions; server-side authorization denials (playback, room update, approve, reorder, DJ, cue, battle, party, kick); queue add/play anchor/voting/requests/approval/reorder; position sync drift correction; DJ permission grant, EQ/effects/crossfader clamp, cue deck load/play/seek/pause, fade broadcast; preset save/list/load/delete; DJ battle start/join/timer/stop; party mode on/pause/off/blocked; chat/announcements/song comments/reactions/soundboard validation; live room settings and voting off; invite endpoint; track-ended auto-advance; remove queued track; kick + rejoin; scheduled room start/join/leave/close; friends request/accept/presence/listening status/duplicate/remove; history recording/clear; room close and discovery removal; backup ZIP download/restore and corrupt-ZIP rejection.

**Browser verification:** the production build was exercised in a real cloud browser through welcome/profile creation, Home, Library, local playback, Create Room, Listening Room (add songs, queue, play, progress, chat, invite QR), DJ Studio (EQ move, Echo toggle, preset save), Settings (theme switch), Friends, Profile, Playlists, History, Join Room, and Discover Rooms. Desktop (1024×~660) screenshots were inspected. Mobile layouts were implemented with responsive classes but were not screenshot-tested on physical phones, and audible output was not listened to in the cloud browser (there are no speakers there) — verify sound on your own device.

---

## Honest limitations

These are real constraints, not disclaimers:

- **The host must stay on and in the room.** The host device is both server and speaker. Closing the tab, putting a phone to sleep, leaving the room screen, or losing Wi-Fi stops the music for the room. Hosting from a phone in the background is subject to mobile browser suspension.
- **Guests control; the host plays.** Audio is not streamed from host to guests. Everyone sees synchronized state and controls, but only the host's speakers/headphones/Bluetooth output produce sound. There is no separate per-listener stream.
- **Synchronization is not sample-accurate.** Clock-offset estimation plus periodic host reconciliation keeps playback close on a LAN, but Wi-Fi latency, device load, reconnect time, and browser throttling can cause drift. A listener's UI may run ahead of or behind actual sound while buffers load.
- **LAN-only security posture.** The server speaks plain HTTP/WSS-off by default and binds `0.0.0.0`. There is no TLS, no remote-access toggle, and no protection against an untrusted local network. Do not expose it to the internet; if you need remote play, put your own hardened TLS reverse proxy in front and understand the risks first. See [SECURITY.md](SECURITY.md).
- **Media file URLs are unauthenticated.** Anyone who can reach the host and knows or guesses a `/media/...` path can download music or artwork. API actions and WebSocket commands require a valid session and authorization.
- **Camera QR scanning needs a secure context.** Browsers only allow `getUserMedia` on HTTPS or `localhost`. On a plain `http://192.168.x.x:3000` LAN address, use **Scan from image** (upload a QR screenshot) or type the code. The preview panel is HTTPS, so camera scanning may work there if you grant permission.
- **Output device selection is browser-limited.** Choosing a specific speaker/headphones uses `AudioContext.setSinkId`/`HTMLMediaElement.setSinkId` where the browser supports it (mainly Chromium, and typically requiring a secure context). Otherwise SyncUp uses the OS default output. Bluetooth/wired/car audio work through the OS default.
- **Turntable-style speed, no independent pitch shift.** The room speed control (0.5×–1.5×) changes playback speed and pitch together like a record player, and is shared with the room. Local library playback preserves pitch. There is no key-lock or time-stretch algorithm.
- **Crossfade scope.** Crossfade applies to manual track changes and the Deck A/Deck B crossfader; natural track completion uses a short fade-in, not an automatic full crossfade. Fade In/Out buttons ramp the host master gain on command.
- **Audio format support varies by browser.** The server accepts MP3, WAV, FLAC, AAC/M4A, OGG/Opus, and WebM audio containers, but the browser's codecs decide what actually plays (for example FLAC or AAC support differs across browsers). Unsupported/missing files show errors. Metadata/artwork extraction depends on `music-metadata` and what is embedded in the file.
- **Soundboard effects are synthesized**, not recorded samples; they are generated with Web Audio oscillators/noise on the host device. Triggering requires permission (`allowSoundboard` or host) and plays only on the host. Cue-deck and soundboard output are not part of the room's "now playing" history.
- **LAN discovery is best-effort.** UDP broadcast can be blocked by guest Wi-Fi/client isolation, VLANs, firewalls, or some routers. Nearby-host probing only covers private IPv4 addresses and requires the other host to respond on its HTTP port; manual codes/links always work.
- **Single host; no federation.** Multiple SyncUp hosts can discover each other, but rooms, profiles, and libraries live on one host. There is no account sync, room migration, or multi-host clustering. A room stays open on its host until the host closes it; if the host leaves the room screen, state remains in the database but audio stops and the host appears offline to the room until they re-enter.
- **Backup/restore is whole-database.** Restoring replaces the tables and local music/artwork files from the chosen ZIP; it does not merge. Backups are plain ZIPs (not encrypted) and include profile/session data and room history — store them safely. Backups can be large if music is included.
- **Profiles are local and minimal.** There is no email/password recovery, moderation, reporting, or multi-device account sync. Optional passcodes protect local login, but anyone with filesystem access to the host's `storage/` can read or modify everything. Anyone can create a profile on the host unless the host machine itself is secured.
- **Some UI flows were not exhaustively hand-tested.** Typecheck, production build, the 113-check smoke test, and a cloud-browser pass over the main screens succeeded. Physical multi-device LAN playback, QR camera scanning, audio output routing, mobile Safari/iOS behavior, and actual audible audio quality were not tested in this environment.
- **Hosted preview artifacts.** In the chat preview, LAN URLs/QR codes use the preview machine's internal address (`10.x.x.x`), which your phone cannot reach; that is expected. Run SyncUp on your own network for real rooms.

---

## Security

See [SECURITY.md](SECURITY.md) for the threat model, implemented controls, network disclosure, and reporting guidance.

## License

MIT © SyncUp contributors. Built as a local-first project; no third-party hosted services are required.
