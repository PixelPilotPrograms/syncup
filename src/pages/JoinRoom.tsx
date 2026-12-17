import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import jsQR from 'jsqr';
import {
  ArrowRight,
  CalendarClock,
  Camera,
  CameraOff,
  CheckCircle2,
  DoorOpen,
  Globe2,
  ImageUp,
  KeyRound,
  Lock,
  QrCode,
  Radio,
  ScanLine,
  Users,
  Wifi,
} from 'lucide-react';
import type { RoomSummary } from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { cn, futureLabel, roomTheme } from '../lib/format';
import { useAuth } from '../state/auth';
import { useSocket } from '../state/socket';
import { Avatar, PageHeader, Spinner } from '../components/ui';

type RoomInfo = { room: RoomSummary; isMember: boolean; isHost: boolean };

function normalizeCode(raw: string): string {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleaned) return '';
  return (cleaned.startsWith('SYNC') ? cleaned : `SYNC${cleaned}`).slice(0, 8);
}

function extractCodeFromQr(text: string): string {
  let candidate = text.trim();
  try {
    const url = new URL(candidate);
    const q = url.searchParams.get('code');
    if (q) candidate = q;
  } catch {
    // Not a URL; maybe the QR contains the code directly.
  }
  const upper = candidate.toUpperCase();
  const match = upper.match(/SYNC[A-Z0-9]{3,4}/);
  if (match) return match[0];
  if (/^[A-Z0-9]{3,4}$/.test(upper)) return normalizeCode(upper);
  return '';
}

export default function JoinRoomPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const socket = useSocket();
  const { user } = useAuth();

  const [codeInput, setCodeInput] = useState('');
  const [info, setInfo] = useState<RoomInfo | null>(null);
  const [looking, setLooking] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [password, setPassword] = useState('');
  const [joinError, setJoinError] = useState('');
  const [joining, setJoining] = useState(false);
  const [starting, setStarting] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState('');
  const [publicRooms, setPublicRooms] = useState<RoomSummary[]>([]);
  const [loadingPublic, setLoadingPublic] = useState(true);

  const videoRef = useRef<HTMLVideoElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const lookupRef = useRef<(code: string) => Promise<RoomInfo | null>>(async () => null);

  const lookup = useCallback(async (rawCode: string): Promise<RoomInfo | null> => {
    const code = normalizeCode(rawCode);
    if (!code || code.length < 6) {
      setLookupError('Enter a room code, for example SYNC482.');
      setInfo(null);
      return null;
    }
    setLooking(true);
    setLookupError('');
    setJoinError('');
    setInfo(null);
    try {
      const res = await api<RoomInfo>(`/api/rooms/${encodeURIComponent(code)}/info`);
      setInfo(res);
      setCodeInput(res.room.code);
      return res;
    } catch (err) {
      setLookupError(errorMessage(err));
      return null;
    } finally {
      setLooking(false);
    }
  }, []);
  lookupRef.current = lookup;

  // Prefill from QR join links: /join?code=SYNC482
  const initialCode = searchParams.get('code');
  const autoLookedUp = useRef(false);
  useEffect(() => {
    if (initialCode && !autoLookedUp.current) {
      autoLookedUp.current = true;
      const code = normalizeCode(initialCode);
      setCodeInput(code);
      void lookupRef.current(code);
    }
  }, [initialCode]);

  useEffect(() => {
    api<{ rooms: RoomSummary[] }>('/api/rooms/public')
      .then((res) => setPublicRooms(res.rooms))
      .catch(() => undefined)
      .finally(() => setLoadingPublic(false));
  }, []);

  // Camera QR scanner
  useEffect(() => {
    if (!scanning) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let raf = 0;
    setScanError('');
    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setScanError('This browser cannot open the camera here. Use “Scan from image” instead.');
        setScanning(false);
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play();
        }
        const canvas = document.createElement('canvas');
        const tick = () => {
          if (cancelled) return;
          const v = videoRef.current;
          if (v && v.readyState >= 2 && v.videoWidth > 0) {
            canvas.width = v.videoWidth;
            canvas.height = v.videoHeight;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
              const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const found = jsQR(image.data, image.width, image.height, { inversionAttempts: 'attemptBoth' });
              if (found?.data) {
                const code = extractCodeFromQr(found.data);
                if (code) {
                  setScanning(false);
                  setCodeInput(code);
                  void lookupRef.current(code);
                  return;
                }
              }
            }
          }
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      } catch (err) {
        if (cancelled) return;
        const name = (err as DOMException)?.name;
        setScanError(
          name === 'NotAllowedError'
            ? 'Camera permission was blocked. Allow camera access, or use “Scan from image”.'
            : 'No camera is available, or the page is not on HTTPS. Use “Scan from image” instead.',
        );
        setScanning(false);
      }
    };
    void start();
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [scanning]);

  const scanImageFile = (file: File) => {
    setScanError('');
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      try {
        const scale = Math.min(1, 1400 / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('no canvas');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const found = jsQR(data.data, data.width, data.height, { inversionAttempts: 'attemptBoth' });
        const code = found?.data ? extractCodeFromQr(found.data) : '';
        if (!code) {
          setScanError('No SyncUp room QR code was found in that image.');
          return;
        }
        setCodeInput(code);
        void lookup(code);
      } catch {
        setScanError('Could not read that image.');
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setScanError('Could not open that image.');
    };
    img.src = url;
  };

  const submitCode = async (event: FormEvent) => {
    event.preventDefault();
    setPassword('');
    await lookup(codeInput);
  };

  const performJoin = async () => {
    if (!info || joining) return;
    setJoining(true);
    setJoinError('');
    try {
      await socket.request('room:join', { code: info.room.code, password: password || undefined });
      navigate(`/room/${info.room.code}`);
    } catch (err) {
      setJoinError(errorMessage(err));
    } finally {
      setJoining(false);
    }
  };

  const startScheduled = async () => {
    if (!info || starting) return;
    setStarting(true);
    setJoinError('');
    try {
      await socket.request('room:start', { code: info.room.code });
      await socket.request('room:join', { code: info.room.code });
      navigate(`/room/${info.room.code}`);
    } catch (err) {
      setJoinError(errorMessage(err));
    } finally {
      setStarting(false);
    }
  };

  const room = info?.room;
  const theme = roomTheme(room?.theme);
  const isScheduled = room?.status === 'scheduled';
  const needsPassword = Boolean(room?.hasPassword && !info?.isMember);

  return (
    <div className="page space-y-6">
      <PageHeader
        eyebrow="Join the party"
        title="Join a Room"
        subtitle="Enter a room code, scan the host’s QR code, or pick a public room on this local network."
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-5">
          {/* Code entry */}
          <section className="card overflow-hidden">
            <div className="relative border-b p-5 sm:p-7" style={{ borderColor: 'var(--line)' }}>
              <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-blue-500/15 blur-3xl" />
              <div className="relative flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500/25 to-blue-500/20 text-violet-300">
                  <KeyRound size={19} />
                </span>
                <div>
                  <h2 className="font-display text-lg font-semibold">Enter a room code</h2>
                  <p className="text-xs text-[var(--text-2)]">The code is on the host’s screen, usually 3 characters after SYNC.</p>
                </div>
              </div>
              <form onSubmit={submitCode} className="relative mt-5 flex flex-col gap-3 sm:flex-row">
                <div className="relative flex-1">
                  <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 font-mono text-base font-bold tracking-[0.15em] text-violet-300 sm:text-lg">SYNC</span>
                  <input
                    value={codeInput.replace(/^SYNC/i, '')}
                    onChange={(e) => {
                      const suffix = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
                      setCodeInput(suffix ? `SYNC${suffix}` : '');
                      setInfo(null);
                      setLookupError('');
                      setJoinError('');
                    }}
                    className="input !h-14 pl-[4.6rem] font-mono text-xl font-bold uppercase tracking-[0.32em] placeholder:tracking-[0.25em] placeholder:text-[var(--text-3)]/60 sm:pl-[5.2rem] sm:text-2xl"
                    placeholder="482"
                    aria-label="Room code"
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                  />
                </div>
                <button type="submit" className="btn btn-primary btn-lg h-14 sm:min-w-[150px]" disabled={looking || !codeInput}>
                  {looking ? <Spinner size={17} /> : <ArrowRight size={18} />}
                  {looking ? 'Looking…' : 'Find room'}
                </button>
              </form>
              {lookupError && <p className="relative mt-3 rounded-xl border border-rose-400/25 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200">{lookupError}</p>}

              <div className="relative mt-4 flex flex-wrap items-center gap-2">
                <button type="button" className={cn('btn btn-secondary', scanning && '!border-violet-400/50 !bg-violet-500/10')} onClick={() => { setScanning((v) => !v); setScanError(''); }}>
                  {scanning ? <CameraOff size={16} /> : <ScanLine size={16} />}
                  {scanning ? 'Stop camera' : 'Scan QR with camera'}
                </button>
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) scanImageFile(file);
                  }}
                />
                <button type="button" className="btn btn-secondary" onClick={() => imageInputRef.current?.click()}>
                  <ImageUp size={16} /> Scan from image
                </button>
                <span className="ml-auto hidden items-center gap-1.5 text-[11px] text-[var(--text-3)] sm:inline-flex">
                  <QrCode size={13} /> Invite URLs open this page automatically
                </span>
              </div>
              {scanError && <p className="relative mt-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-200">{scanError}</p>}

              {scanning && (
                <div className="relative mt-4 overflow-hidden rounded-3xl border border-violet-400/30 bg-black">
                  <video ref={videoRef} playsInline muted className="aspect-video w-full object-cover" />
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="relative h-44 w-44 rounded-3xl border-2 border-violet-300/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]">
                      <span className="absolute left-1/2 top-0 h-8 w-[2px] -translate-x-1/2 bg-gradient-to-b from-transparent via-violet-300 to-transparent" style={{ animation: 'floatY 2.2s ease-in-out infinite' }} />
                    </div>
                  </div>
                  <p className="absolute bottom-3 left-0 right-0 text-center text-xs font-medium text-white/85">Point the camera at the host’s QR code</p>
                </div>
              )}
            </div>

            {/* Confirmation */}
            {room && info && (
              <div className="animate-fade-up p-5 sm:p-7">
                <div className="mb-4 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-violet-300">
                  <CheckCircle2 size={15} /> Room found — confirm before joining
                </div>
                <div className="overflow-hidden rounded-3xl border" style={{ borderColor: 'var(--line)' }}>
                  <div className={cn('relative h-24 p-4 sm:h-28', theme.gradient)}>
                    <div className="absolute inset-0 bg-gradient-to-t from-[#09090F]/70 via-transparent to-transparent" />
                    <span className="relative z-10 inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/30 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-white backdrop-blur">
                      {isScheduled ? <CalendarClock size={11} /> : room.isPublic ? <Globe2 size={11} /> : <Lock size={11} />}
                      {isScheduled ? 'Scheduled' : room.isPublic ? 'Public room' : 'Private room'}
                    </span>
                    <span className="absolute bottom-3 right-4 z-10 font-mono text-xs font-bold tracking-[0.2em] text-white/85">{room.code}</span>
                  </div>
                  <div className="bg-[var(--card)] p-4 sm:p-5">
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <h3 className="font-display text-xl font-bold sm:text-2xl">{room.name}</h3>
                        {room.description && <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-2)]">{room.description}</p>}
                      </div>
                      <span className={cn('chip shrink-0', room.status === 'open' && 'chip-success')}>
                        {room.status === 'open' ? 'Open now' : room.status === 'scheduled' ? 'Starts later' : 'Ended'}
                      </span>
                    </div>
                    <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[var(--text-2)]">
                      <span className="flex items-center gap-2">
                        <Avatar user={{ username: room.hostName, avatarColor: room.hostAvatarColor, avatarEmoji: room.hostAvatarEmoji }} size="xs" /> Hosted by <strong className="font-semibold text-[var(--text)]">{room.hostName}</strong>
                      </span>
                      <span className="flex items-center gap-1.5">
                        <Users size={13} /> {room.participantCount}/{room.maxParticipants} joined · {room.onlineCount} online
                      </span>
                      {room.hasPassword && (
                        <span className="flex items-center gap-1.5">
                          <Lock size={13} /> Password protected
                        </span>
                      )}
                    </div>
                    {room.nowPlaying && (
                      <div className="mt-4 flex items-center gap-3 rounded-2xl border p-3" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-violet-500/15 text-violet-300">
                          <Radio size={16} />
                        </span>
                        <div className="min-w-0">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-3)]">Now playing {room.isPlaying ? '· live' : '· paused'}</p>
                          <p className="truncate text-sm font-medium">{room.nowPlaying.title} <span className="font-normal text-[var(--text-2)]">· {room.nowPlaying.artist}</span></p>
                        </div>
                      </div>
                    )}

                    {isScheduled && room.scheduledFor && (
                      <div className="mt-4 flex items-start gap-3 rounded-2xl border border-amber-400/25 bg-amber-500/10 p-3.5 text-sm text-amber-100">
                        <CalendarClock size={17} className="mt-0.5 shrink-0 text-amber-300" />
                        <div>
                          <p className="font-medium">This room has not started yet.</p>
                          <p className="mt-0.5 text-xs text-amber-100/70">Scheduled for {futureLabel(room.scheduledFor)}. Come back then, or ask the host to start it.</p>
                        </div>
                      </div>
                    )}

                    {!isScheduled && needsPassword && (
                      <div className="mt-4">
                        <label className="label" htmlFor="room-password">
                          Room password
                        </label>
                        <div className="relative max-w-sm">
                          <Lock size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-3)]" />
                          <input id="room-password" type="password" className="input pl-10" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Ask the host for the password" autoComplete="off" />
                        </div>
                      </div>
                    )}

                    {joinError && <p className="mt-4 rounded-xl border border-rose-400/25 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200">{joinError}</p>}

                    <div className="mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-end">
                      <button type="button" className="btn btn-secondary" onClick={() => { setInfo(null); setPassword(''); setJoinError(''); }}>
                        Use another code
                      </button>
                      {isScheduled ? (
                        info.isHost ? (
                          <button type="button" className="btn btn-primary btn-lg" onClick={() => void startScheduled()} disabled={starting}>
                            {starting ? <Spinner size={16} /> : <Radio size={17} />} Start room now
                          </button>
                        ) : (
                          <button type="button" className="btn btn-primary btn-lg" disabled>
                            <CalendarClock size={16} /> Not started yet
                          </button>
                        )
                      ) : info.isMember ? (
                        <button type="button" className="btn btn-primary btn-lg" onClick={() => navigate(`/room/${room.code}`)}>
                          <DoorOpen size={17} /> Return to room
                        </button>
                      ) : (
                        <button type="button" className="btn btn-primary btn-lg" onClick={() => void performJoin()} disabled={joining || (needsPassword && !password)}>
                          {joining ? <Spinner size={16} /> : <DoorOpen size={17} />}
                          {joining ? 'Joining…' : `Join ${room.name}`}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Public rooms */}
          <section className="card p-5 sm:p-6">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold">Public rooms on this host</h2>
                <p className="mt-0.5 text-xs text-[var(--text-2)]">Anyone connected to this SyncUp host can see and join these.</p>
              </div>
              <Link to="/rooms" className="text-xs font-semibold text-violet-300 transition hover:text-violet-200">
                Discover all
              </Link>
            </div>
            {loadingPublic ? (
              <div className="flex justify-center py-6">
                <Spinner className="text-violet-400" />
              </div>
            ) : publicRooms.length === 0 ? (
              <div className="rounded-2xl border border-dashed p-5 text-center text-sm text-[var(--text-2)]" style={{ borderColor: 'var(--line-strong)' }}>
                No public rooms right now. Ask a friend for their room code, or{' '}
                <Link to="/create-room" className="font-semibold text-violet-300">
                  host your own room
                </Link>
                .
              </div>
            ) : (
              <div className="grid gap-2.5 sm:grid-cols-2">
                {publicRooms.slice(0, 4).map((r) => {
                  const t = roomTheme(r.theme);
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => {
                        setCodeInput(r.code);
                        void lookup(r.code);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="flex items-center gap-3 rounded-2xl border p-3 text-left transition hover:border-violet-400/40 hover:bg-[var(--card-2)]"
                      style={{ borderColor: 'var(--line)' }}
                    >
                      <span className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/15 text-white', t.gradient)}>
                        <Radio size={17} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{r.name}</span>
                        <span className="mt-0.5 block truncate text-[11px] text-[var(--text-2)]">
                          {r.status === 'scheduled' && r.scheduledFor ? `Starts ${futureLabel(r.scheduledFor)}` : `${r.hostName} · ${r.onlineCount}/${r.maxParticipants} online`}
                        </span>
                      </span>
                      <span className="font-mono text-[10px] font-semibold tracking-wider text-violet-300">{r.code}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* How it works */}
        <aside className="space-y-4">
          <div className="card p-5">
            <h2 className="font-display text-base font-semibold">How joining works</h2>
            <ol className="mt-4 space-y-4">
              {[
                { icon: Wifi, title: 'Same Wi-Fi network', text: 'Connect your phone or laptop to the same local network as the host device.' },
                { icon: QrCode, title: 'Code or QR', text: 'Type the room code, scan the host’s QR code with your camera, or open their invite link.' },
                { icon: CheckCircle2, title: 'Confirm and listen', text: 'Check the room details, add a password if needed, and join. The host plays the music.' },
              ].map(({ icon: Icon, title, text }, i) => (
                <li key={title} className="flex gap-3">
                  <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-violet-500/12 text-violet-300">
                    <Icon size={15} />
                    <span className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-[var(--card-2)] text-[9px] font-bold text-[var(--text-2)]">{i + 1}</span>
                  </span>
                  <div>
                    <p className="text-sm font-medium">{title}</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-2)]">{text}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>

          <div className="rounded-3xl border border-blue-400/20 bg-blue-500/[0.07] p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-blue-200">
              <Camera size={14} /> About QR scanning
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-2)]">
              Camera scanning needs HTTPS or localhost in most browsers. On a plain local network address, scan from an image or type the code. Invite links always work.
            </p>
          </div>

          {user && (
            <div className="card-soft flex items-center gap-3 p-4">
              <Avatar user={user} size="md" online={socket.connected} />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">Joining as {user.username}</p>
                <p className="text-[11px] text-[var(--text-3)]">{socket.connected ? `Connected to ${socket.serverName}` : 'Connecting to host…'}</p>
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
