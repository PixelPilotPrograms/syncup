# SyncUp Security Model

SyncUp is designed for **trusted local networks**. It is a self-hosted LAN application: one host device runs an HTTP/WebSocket server and SQLite database, and friends on the same Wi-Fi connect to it. This document describes the controls that are implemented, how the server communicates, and what remains the operator's responsibility.

> **Do not expose SyncUp directly to the internet.** There is no built-in TLS, no remote-access switch, and no internet-grade account protection. If you need access outside your LAN, put it behind your own hardened TLS reverse proxy or VPN, and treat it as an internet-facing service.

---

## Implemented controls

### Authentication & credentials

- **Local profiles, no email/cloud accounts.** Profiles exist only in the host's SQLite database. A profile may set an optional passcode.
- **Passcodes and room passwords are never stored in plaintext.** They are hashed with `scrypt` (64-byte key, per-secret random 16-byte salt) and compared with `timingSafeEqual`. Room passwords use the same hashing scheme.
- **Sessions use unpredictable credentials.** Login creates a 256-bit random token (base64url). Only its SHA-256 hash is stored in `sessions`; the raw token is shown to the client once and sent as `Authorization: Bearer …` (REST) or in the first `auth` frame (WebSocket). Sessions expire after 30 days, can be listed, and can be revoked individually or via sign-out.
- **WebSocket authentication is mandatory** before any room or presence action. Sessions are re-validated on the socket handshake; an expired/revoked token is rejected.
- **Optional passcodes protect local login**, not the whole database. Anyone with filesystem access to the host or the ability to replace files can read/modify host data — protect the host OS account and `storage/` directory.

### Authorization (server-side, never trusted from the client)

Every room action goes through server-side authorization computed from database rows (`computeAuthz`): host status, participant membership, `room_permissions`, party mode settings, and DJ Battle turns. The front end only hides or shows controls; it is not the enforcement point.

- **Room membership** is required for room channels and actions (`room:join` adds the connection to the room; non-members cannot act).
- **Permission gates** cover playback control, adding songs, DJ Studio updates, cue deck, fade commands, voting, queue approval/reorder/removal, chat, announcements, reactions, soundboard triggers, kicking listeners, room settings, party mode, and DJ Battle management.
- **Host-only controls** (room update, close, kick, party toggle, battle start/stop, request approval, reorder) are rejected for non-hosts with an explicit error.
- **Join gates:** private rooms are hidden from discovery; password rooms reject a wrong password before membership; scheduled rooms cannot be joined before they start; closed rooms cannot be joined; kicked listeners are removed and receive a `room:kicked` event.
- **Room codes** are generated server-side from an unambiguous alphabet; they are not a substitute for passwords on an untrusted network.
- **Live permission changes** (revoking a listener's permissions, turning voting off, ending Party Mode) take effect on the next request — no client cache is authoritative.

### Input validation & content safety

- **REST**: JSON body limit 3 MB, field validation, numeric ranges, enum checks, and consistent error responses. SQL uses parameterized statements only.
- **WebSocket**: every frame is parsed safely, must be an object with a string `type`, has a payload size cap, a request timeout/ack system, and per-action validation of codes, IDs, strings, numbers, and enums. Unknown message types are rejected. Out-of-range DJ values (EQ ±12 dB, mix 0–1, crossfader 0–1, fades 0.5–12 s, etc.) are clamped or rejected before storage.
- **User text** (usernames, room names/descriptions, bio, chat, requests, announcements) is sanitized: control characters stripped, whitespace normalized, hard length limits enforced (for example chat 500 chars, names shorter). React escapes rendered text; no `dangerouslySetInnerHTML` is used for user content.
- **Media uploads**: allowed audio extensions only, per-file cap 300 MB, max 60 files per import, server-generated stored names (no client path traversal), files land under `storage/music/` and are served as static media. Rejected files return clear errors.
- **Image uploads** (avatars/artwork): size limits (avatars 2 MB), magic-byte checks for PNG/JPEG/WebP, server-generated filenames, cropped/processed server-side where applicable.
- **Reactions** come from a fixed emoji allowlist. Soundboard triggers come from a fixed ID allowlist.
- **Queue/reorder/permission IDs** are validated as integers/IDs and ownership-checked; duplicate or cross-room queue items are rejected.

### Rate limiting

In-memory fixed-window limiters (`server/security.ts`) run per server process. Most room actions are keyed by authenticated user, join/auth actions by TCP peer IP (the real socket address, not a spoofable forwarding header):

| Action | Limit |
| --- | --- |
| Auth (register/login/passcode) | 20 / minute per IP |
| Room joins | 30 / minute |
| Chat / comments / announcements | 20 / 10 s |
| Queue actions (add/vote/approve/reorder/remove) | 40 / 10 s |
| Playback commands & sync reports | 90 / 10 s |
| DJ Studio updates, cue, fades, presets | 90 / 10 s |
| Reactions | 20 / 10 s |
| Soundboard | 15 / 10 s |
| Friends actions | 30 / minute |
| File uploads | 12 / minute |
| Backup download/restore | 6 / minute |
| Nearby-host probing | 12 / minute |
| Room info lookups | 60 / minute |

Limits reset when the server restarts and are per-process; they are abuse-deterrence for a LAN, not a distributed DDoS defense.

### Network & browser hardening

- **Production security headers** in `server/index.ts`: Content-Security-Policy (`default-src 'self'`; scripts self; styles self + inline; images self/data/blob; media self/blob; fonts self/data; connect self/ws/wss; workers self/blob; `frame-ancestors 'self'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(self), microphone=(), geolocation=()`.
- **Locally bundled fonts and assets** — no Google Fonts, CDNs, analytics, or third-party scripts at runtime.
- **No outbound internet requests** at runtime. LAN discovery sends only a small beacon (`app`, server name, port, version) to UDP 41234. Nearby-host probing is validated against private network addresses (no arbitrary URL fetching) and rate-limited.
- **Invite links** prefer the server's own plain-HTTP LAN address so QR/link joins are not advertised with an HTTPS scheme the LAN server cannot serve; an operator-supplied `SYNCUP_PUBLIC_URL` can override this.
- **Storage permissions**: `storage/data`, `artwork`, `avatars`, `tmp`, and `music` are created with `0700` (owner-only) where the OS honors POSIX modes. SQLite runs in WAL mode with foreign keys ON and integrity-checked restores.
- **Backup/restore safety**: only ZIP archives containing `syncup-backup.json` with the expected app marker are accepted; entry count, uncompressed size, per-table row count, and file paths are validated; absolute paths, drive letters, `..`, and unsupported roots are rejected (ZIP-slip protection); foreign-key violations roll back the restore.
- **Graceful failures**: unhandled server errors return generic 500 messages and log details locally; multer errors are mapped to friendly 400 responses; unknown API routes return JSON 404.

### Backups & data handling

- Backups are generated locally (`syncup-backup-<timestamp>.zip` with `syncup-backup.json` and optionally `music/` and `artwork/`). Restoring replaces database tables and files from the archive.
- **Backups are not encrypted.** They contain profiles, password/passcode hashes, session hashes, rooms, chat, and history (sessions hashes are not directly usable as bearer tokens, but treat archives as sensitive).
- Music files are never uploaded to external services. They are copied into `storage/music/` and streamed only from the host's local server.

---

## Network communication summary

| Channel | Where | What | Internet required? |
| --- | --- | --- | --- |
| HTTP API + static app | Host port 3000 (or Vite 5173 dev proxy) | App shell, local fonts/icons, JSON API, uploads, backup ZIPs | No |
| WebSocket `/ws` | Same origin | Auth handshake + real-time room protocol (state, queue, chat, reactions, DJ/battle/party commands, presence) | No |
| Media routes | `/media/music`, `/media/artwork`, `/media/avatars` | Audio streams with HTTP Range + images | No |
| UDP broadcast | Port 41234, every 5 s | `{app:"syncup", name, port, version}` beacon; nearby host announcements | No |
| Nearby health probe | GET `/api/health` on private IPv4 hosts | Only confirms a discovered host is SyncUp | No |
| npm install | Build/setup only | Package downloads from the npm registry when you install dependencies | Only during setup |

There is no telemetry, analytics, crash reporting, remote logging, or cloud sync. If you access SyncUp through a hosted preview or your own proxy, that layer has its own network behavior and logs, which are outside the application.

---

## Threats considered and residual risks

**Mitigated or reduced**

- *Listener tries to control playback / DJ / queue / kick without permission* → rejected server-side; covered by smoke tests.
- *Password/passcode guessing* → scrypt slow hashing + auth rate limit (20/min/IP); passcodes are optional and short, so use non-trivial passcodes if you rely on them.
- *Stolen session token from logs/DB* → only SHA-256 hashes are stored; raw tokens live in the browser's localStorage; revoke sessions in Settings → Security.
- *SQL injection / XSS from chat or profile fields* → parameterized SQL, sanitization, React escaping, production CSP (`script-src 'self'`).
- *Malicious upload path traversal / oversized files* → extension allowlist, generated filenames, size/count caps, magic-byte checks for images.
- *Malicious backup ZIP (zip-slip, huge archive)* → path validation, entry/size/row caps, validation before DB mutation, rollback on FK failure.
- *SSRF through discovery/probing* → only private IPv4 targets derived from LAN discovery, rate-limited.
- *Rate-limit key spoofing via X-Forwarded-For* → limiter uses the real TCP peer address.

**Residual risks you should understand**

- **Plaintext LAN traffic.** By default HTTP and WebSocket are unencrypted. Anyone who can sniff the LAN (shared/open Wi-Fi, ARP spoofing) can read session tokens, chat, room passwords typed on the join form, and media streams, and could tamper with traffic. Use a trusted network or put a TLS reverse proxy in front of SyncUp.
- **Unauthenticated media URLs & health endpoint.** `/media/music/*`, `/media/artwork/*`, `/media/avatars/*` and `/api/health` do not require a session. Anyone on the network who knows a filename can download it. Imported/demo filenames are not secrets.
- **Untrusted LAN users can create profiles and occupy resources.** Registration is open by design for a party host; there is no invite-only account gate. Rate limits and room capacity caps reduce casual abuse, not a determined local attacker.
- **No room-level moderation beyond host tools.** Hosts can kick listeners, revoke permissions, close rooms, and disable chat/soundboard/voting; there is no content filter, reporting system, or ban list.
- **Host = root of trust.** Whoever controls the host machine, its browser profile, or the `storage/` folder controls all rooms, profiles, and data. Local profiles are not a defense against someone with OS-level access.
- **Session tokens in browser storage.** localStorage is readable by scripts running on the same origin. CSP and escaping reduce XSS risk; a compromised host browser or malicious extension is out of scope.
- **No CSP in dev mode / Vite HMR** — the CSP header is applied in production builds; use `npm start` for the hardened setup.
- **Availability:** the host must stay online; there is no replication or failover. A crashed host drops live rooms (state persists in SQLite; rooms reopen as open until closed). Backups are manual, not scheduled.
- **In-memory rate limits** reset on restart and do not coordinate across processes. Do not run multiple SyncUp processes against the same database.
- **Dependency risk.** SyncUp uses npm dependencies (Express, ws, multer, music-metadata, adm-zip, archiver, qrcode, jsqr, React, Vite, etc.). Keep dependencies updated and run `npm audit` as part of maintenance; uploads and metadata parsing are the main untrusted-input surfaces.
- **Backup archives are unencrypted** and restoring is destructive (replaces current data). Verify the archive and test restore before relying on it.

---

## Hardening checklist if you go beyond a trusted LAN

1. Prefer a VPN (WireGuard/Tailscale) over port-forwarding; otherwise place SyncUp behind a TLS reverse proxy with strong access controls.
2. Set `SYNCUP_TRUST_PROXY`-style expectations yourself: SyncUp sets `trust proxy` to 1 for correct invite scheme handling, so make sure your proxy overwrites `X-Forwarded-*` headers.
3. Set `SYNCUP_DISABLE_DISCOVERY=1` if UDP broadcast is not wanted.
4. Restrict inbound firewall rules to the expected ports (TCP 3000 + UDP 41234 on LAN) and devices.
5. Run SyncUp under a dedicated low-privilege OS user; keep `storage/` owner-only; encrypt the disk if needed.
6. Use strong profile passcodes and room passwords, and review active sessions in Settings → Security.
7. Take regular backups, store them encrypted/offline, and test restore on a copy.
8. Keep Node.js and npm dependencies patched; do not expose the database or `storage/` via another web server.
9. If using `SYNCUP_PUBLIC_URL`, set it deliberately to the externally reachable URL.

---

## Reporting

This is a self-hosted local project without a bug bounty program. If you find a security issue, please open a private/security advisory or an issue on the GitHub repository (`PixelPilotPrograms/syncup`) without including live secrets, session tokens, or personal data from a real host. Include reproduction steps against a throwaway server (`SYNCUP_DATA_DIR=/tmp/...`) when possible.

## Verification notes

- `npm run test:smoke` includes negative authorization tests (guest blocked from playback/DJ/cue/battle/party/kick/approval/reorder/room updates/announcements), password and scheduled-room join gates, invalid reaction/soundboard rejection, duplicate/wrong-passcode/login/logout flows, corrupt backup rejection, and confirms the host state updates after restore.
- Headers and static serving were verified against the production server; `Content-Security-Policy` is only emitted when `NODE_ENV=production`.
- This document describes the implementation as of the 1.0.0 build. It is not a third-party penetration test or certification.
