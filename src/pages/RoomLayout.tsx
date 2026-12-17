import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Outlet, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  DoorClosed,
  KeyRound,
  Lock,
  LogIn,
  Radio,
  ShieldAlert,
  Users,
} from 'lucide-react';
import type { RoomState, RoomSummary } from '../../shared/types';
import { audioEngine } from '../audio/AudioEngine';
import { api, errorMessage } from '../lib/api';
import { cn, roomTheme, SOUNDBOARD } from '../lib/format';
import { useAuth } from '../state/auth';
import { usePlayer } from '../state/player';
import { RoomContext, type InviteInfo, type RoomContextValue } from '../state/room';
import { useSocket } from '../state/socket';
import { useToast } from '../state/toast';
import { Logo, Modal, Spinner } from '../components/ui';

function normalizeCode(raw: string | undefined): string {
  const cleaned = (raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleaned) return '';
  return (cleaned.startsWith('SYNC') ? cleaned : `SYNC${cleaned}`).slice(0, 8);
}

type FloatReaction = { key: string; emoji: string; left: number; drift: number; size: number };
type SfxEvent = { key: string; label: string; icon: string; by: string };
type ClosedInfo = { kind: 'closed' | 'kicked'; title: string; message: string };

export default function RoomLayout() {
  const params = useParams();
  const code = normalizeCode(params.code);
  const navigate = useNavigate();
  useAuth();
  const socket = useSocket();
  const { connected, request, send, on, serverNow } = socket;
  const { toast } = useToast();
  const player = usePlayer();

  const [state, setState] = useState<RoomState | null>(null);
  const [needsPassword, setNeedsPassword] = useState(false);
  const [gateError, setGateError] = useState('');
  const [password, setPassword] = useState('');
  const [fatalError, setFatalError] = useState('');
  const [peek, setPeek] = useState<RoomSummary | null>(null);
  const [closed, setClosed] = useState<ClosedInfo | null>(null);
  const [floats, setFloats] = useState<FloatReaction[]>([]);
  const [sfxEvents, setSfxEvents] = useState<SfxEvent[]>([]);
  const [invite, setInvite] = useState<InviteInfo | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [hostAudioReady, setHostAudioReady] = useState(() => audioEngine.isUnlocked());
  const [joining, setJoining] = useState(true);

  const stateRef = useRef<RoomState | null>(null);
  const isHostRef = useRef(false);
  const codeRef = useRef(code);
  const serverNowRef = useRef(serverNow);
  const sendRef = useRef(send);
  const toastRef = useRef(toast);
  stateRef.current = state;
  isHostRef.current = Boolean(state?.myPermissions.isHost);
  codeRef.current = code;
  serverNowRef.current = serverNow;
  sendRef.current = send;
  toastRef.current = toast;

  const isHost = Boolean(state?.myPermissions.isHost);

  // Stop local library playback when entering a room: the room owns the audio engine now.
  useEffect(() => {
    player.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Join (and re-join after every reconnect). Existing members do not need the password again.
  useEffect(() => {
    if (!code || !connected) return;
    let cancelled = false;
    setJoining(true);
    (async () => {
      try {
        await request('room:join', { code });
        if (cancelled) return;
        setFatalError('');
        setNeedsPassword(false);
        setGateError('');
      } catch (err) {
        if (cancelled) return;
        const msg = errorMessage(err);
        if (/password/i.test(msg)) {
          setNeedsPassword(true);
          setGateError('');
        } else {
          setFatalError(msg);
        }
      } finally {
        if (!cancelled) setJoining(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, connected, request]);

  // If a password gate is shown (direct link), fetch public room info for a nicer prompt.
  useEffect(() => {
    if (!needsPassword || state) return;
    let live = true;
    api<{ room: RoomSummary }>(`/api/rooms/${encodeURIComponent(code)}/info`)
      .then((res) => {
        if (live) setPeek(res.room);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [needsPassword, state, code]);

  // Leave the room and release the audio engine when the room screen unmounts.
  useEffect(() => {
    return () => {
      try {
        sendRef.current('room:leave', { code });
      } catch {
        // ignore
      }
      void audioEngine.stopRoom();
      document.title = 'SyncUp';
    };
  }, [code]);

  useEffect(() => {
    document.title = state?.room.name ? `${state.room.name} · SyncUp` : 'SyncUp';
  }, [state?.room.name]);

  // Live socket events while inside this room.
  useEffect(() => {
    if (!code) return;
    const matches = (msgCode: string | undefined) => msgCode === codeRef.current;

    const offState = on('room:state', (msg) => {
      if (msg.type !== 'room:state' || !matches(msg.state.room.code)) return;
      setState(msg.state);
      setFatalError('');
      setNeedsPassword(false);
      setGateError('');
      setPeek(null);
      setClosed(null);
    });

    const offClosed = on('room:closed', (msg) => {
      if (msg.type !== 'room:closed' || !matches(msg.code)) return;
      setState(null);
      setClosed({ kind: 'closed', title: 'The host ended this room', message: msg.reason || 'The host ended this room.' });
      void audioEngine.stopRoom();
    });

    const offKicked = on('room:kicked', (msg) => {
      if (msg.type !== 'room:kicked' || !matches(msg.code)) return;
      setState(null);
      setClosed({ kind: 'kicked', title: 'You were removed from the room', message: msg.reason || 'The host removed you from the room.' });
      void audioEngine.stopRoom();
    });

    const offChat = on('chat:new', (msg) => {
      if (msg.type !== 'chat:new' || !matches(msg.code)) return;
      setState((prev) => {
        if (!prev || prev.room.id !== msg.message.roomId) return prev;
        if (prev.messages.some((m) => m.id === msg.message.id)) return prev;
        return { ...prev, messages: [...prev.messages, msg.message].slice(-200) };
      });
    });

    const offReaction = on('reaction:new', (msg) => {
      if (msg.type !== 'reaction:new' || !matches(msg.code)) return;
      const key = `${msg.reaction.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setFloats((prev) => [
        ...prev.slice(-24),
        {
          key,
          emoji: msg.reaction.emoji,
          left: 6 + Math.random() * 88,
          drift: Math.round((Math.random() - 0.5) * 90),
          size: 30 + Math.round(Math.random() * 16),
        },
      ]);
      window.setTimeout(() => setFloats((prev) => prev.filter((f) => f.key !== key)), 3200);
    });

    const offFade = on('fade:command', (msg) => {
      if (msg.type !== 'fade:command' || !matches(msg.code)) return;
      if (isHostRef.current) audioEngine.fadeMaster(msg.direction, msg.seconds);
      toastRef.current(msg.direction === 'in' ? `Fading the music in over ${msg.seconds}s.` : `Fading the music out over ${msg.seconds}s.`, 'info');
    });

    const offSfx = on('soundboard:trigger', (msg) => {
      if (msg.type !== 'soundboard:trigger' || !matches(msg.code)) return;
      if (isHostRef.current) void audioEngine.playSound(msg.sound);
      const meta = SOUNDBOARD.find((s) => s.id === msg.sound);
      const key = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setSfxEvents((prev) => [...prev.slice(-2), { key, label: meta?.label || msg.sound, icon: meta?.icon || '🔊', by: msg.by }]);
      window.setTimeout(() => setSfxEvents((prev) => prev.filter((e) => e.key !== key)), 2600);
    });

    const offError = on('error', (msg) => {
      if (msg.type !== 'error') return;
      if (!msg.reqId) toastRef.current(msg.error || 'Something went wrong in the room.', 'error');
    });

    return () => {
      offState();
      offClosed();
      offKicked();
      offChat();
      offReaction();
      offFade();
      offSfx();
      offError();
    };
  }, [on, code]);

  // Audio engine events: track completion, autoplay blocking, errors.
  useEffect(() => {
    const offEnded = audioEngine.on('ended', (info) => {
      if (info.mode !== 'room') return;
      const s = stateRef.current;
      if (!s || !isHostRef.current) return;
      const itemId = info.queueItemId ?? s.nowPlaying?.id ?? null;
      if (itemId && s.nowPlaying && itemId === s.nowPlaying.id) {
        sendRef.current('playback:ended', { code: codeRef.current, queueItemId: itemId });
      }
    });
    const offBlocked = audioEngine.on('blocked', (info) => {
      if (info.mode === 'local') return;
      setHostAudioReady(false);
      if (info.mode === 'room' && isHostRef.current) {
        toastRef.current('Tap “Enable host audio” so the room can play through your speakers.', 'warning', 5000);
      }
    });
    const offUnlocked = audioEngine.on('unlocked', (info) => {
      setHostAudioReady(info.running);
    });
    const offError = audioEngine.on('error', (info) => {
      if (info.mode === 'local') return;
      toastRef.current(info.message, 'error');
    });
    return () => {
      offEnded();
      offBlocked();
      offUnlocked();
      offError();
    };
  }, []);

  // Host: mirror every authoritative room state into the real Web Audio graph.
  useEffect(() => {
    if (!state || !isHost) return;
    void audioEngine.applyRoom(state, serverNowRef.current());
  }, [state, isHost]);

  // Host: first user gesture on the room screen unlocks the AudioContext.
  useEffect(() => {
    if (!isHost) return;
    const handler = () => {
      if (audioEngine.isUnlocked()) return;
      void audioEngine.unlock().then((ok) => {
        if (ok && stateRef.current) void audioEngine.applyRoom(stateRef.current, serverNowRef.current());
      });
    };
    window.addEventListener('pointerdown', handler);
    window.addEventListener('keydown', handler);
    return () => {
      window.removeEventListener('pointerdown', handler);
      window.removeEventListener('keydown', handler);
    };
  }, [isHost]);

  // Host: periodically report the real playback position so late joiners stay aligned.
  const playing = Boolean(state?.playback.isPlaying);
  const nowPlayingId = state?.nowPlaying?.id ?? null;
  useEffect(() => {
    if (!isHost || !connected || !playing || !nowPlayingId) return;
    const timer = window.setInterval(() => {
      const s = stateRef.current;
      if (!s || !s.playback.isPlaying || !s.nowPlaying) return;
      const pos = audioEngine.getRoomActualPositionMs();
      if (pos === null) return;
      if (audioEngine.getRoomLoadedQueueItemId() !== s.nowPlaying.id) return;
      send('playback:sync', { code, positionMs: Math.max(0, Math.round(pos)), isPlaying: audioEngine.isRoomPlayingAudibly() });
    }, 3000);
    return () => window.clearInterval(timer);
  }, [isHost, connected, playing, nowPlayingId, code, send]);

  const enableHostAudio = useCallback(async () => {
    const ok = await audioEngine.unlock();
    setHostAudioReady(ok);
    if (ok && stateRef.current) {
      await audioEngine.applyRoom(stateRef.current, serverNowRef.current());
      toastRef.current('Host audio is on. Music will play from this device.', 'success');
    } else if (!ok) {
      toastRef.current('Audio could not be enabled. Check this tab’s sound permissions.', 'warning');
    }
  }, []);

  const openInvite = useCallback(() => {
    setInviteOpen(true);
    setCopied(false);
    if (invite) return;
    setInviteLoading(true);
    api<{ invite: InviteInfo }>(`/api/rooms/${encodeURIComponent(code)}/invite`)
      .then((res) => setInvite(res.invite))
      .catch((err) => {
        toast(errorMessage(err), 'error');
        setInviteOpen(false);
      })
      .finally(() => setInviteLoading(false));
  }, [code, invite, toast]);

  const leaveRoom = useCallback(async () => {
    try {
      await request('room:leave', { code });
    } catch {
      // Leaving locally is still fine if the socket dropped.
    }
    navigate('/rooms');
  }, [code, request, navigate]);

  const submitPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || joining) return;
    setJoining(true);
    setGateError('');
    try {
      await request('room:join', { code, password });
      setNeedsPassword(false);
      setPassword('');
      setFatalError('');
    } catch (err) {
      const msg = errorMessage(err);
      setGateError(/password/i.test(msg) ? 'That password did not work. Try again.' : msg);
    } finally {
      setJoining(false);
    }
  };

  const copyInvite = async () => {
    if (!invite) return;
    try {
      await navigator.clipboard.writeText(invite.joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast('Could not copy automatically. Select and copy the link instead.', 'warning');
    }
  };

  const value = useMemo<RoomContextValue | null>(() => {
    if (!state) return null;
    return {
      code,
      state,
      isHost,
      connected,
      serverNow: () => serverNowRef.current(),
      messages: state.messages,
      request: <T,>(type: string, payload: Record<string, unknown> = {}) => request<T>(type, { ...payload, code }),
      send: (type, payload = {}) => send(type, { ...payload, code }),
      invite,
      inviteLoading,
      openInvite,
      leaveRoom,
      hostAudioReady,
      enableHostAudio: () => {
        void enableHostAudio();
      },
    };
  }, [code, state, isHost, connected, request, send, invite, inviteLoading, openInvite, leaveRoom, hostAudioReady, enableHostAudio]);

  // ---------------------------------------------------------------------------
  // Full-screen states: closed, kicked, fatal join error, password gate
  // ---------------------------------------------------------------------------
  if (closed) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] px-4 py-10">
        <div className="card w-full max-w-md p-7 text-center">
          <div className={cn('mx-auto flex h-16 w-16 items-center justify-center rounded-3xl', closed.kind === 'kicked' ? 'bg-rose-500/12 text-rose-300' : 'bg-violet-500/12 text-violet-300')}>
            {closed.kind === 'kicked' ? <ShieldAlert size={28} /> : <DoorClosed size={28} />}
          </div>
          <h1 className="mt-4 font-display text-2xl font-bold">{closed.title}</h1>
          <p className="mt-2 text-sm leading-relaxed text-[var(--text-2)]">{closed.message}</p>
          <div className="mt-6 flex flex-col justify-center gap-2 sm:flex-row">
            <Link to="/rooms" className="btn btn-primary">
              <ArrowLeft size={15} /> Back to rooms
            </Link>
            <Link to="/" className="btn btn-secondary">
              Go home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!code) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] px-4">
        <div className="card max-w-md p-7 text-center">
          <h1 className="font-display text-xl font-bold">That room code is not valid</h1>
          <Link to="/join" className="btn btn-primary mt-4">
            Enter a room code
          </Link>
        </div>
      </div>
    );
  }

  if (fatalError && !state) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] px-4 py-10">
        <div className="card w-full max-w-md p-7 text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-amber-500/12 text-amber-300">
            <AlertTriangle size={28} />
          </div>
          <h1 className="mt-4 font-display text-2xl font-bold">Could not join this room</h1>
          <p className="mt-2 text-sm leading-relaxed text-[var(--text-2)]">{fatalError}</p>
          <div className="mt-6 flex flex-col justify-center gap-2 sm:flex-row">
            <Link to="/join" className="btn btn-primary">
              <LogIn size={15} /> Try another code
            </Link>
            <Link to="/rooms" className="btn btn-secondary">
              Discover rooms
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (needsPassword && !state) {
    const t = roomTheme(peek?.theme);
    return (
      <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[var(--bg)] px-4 py-10">
        <div className={cn('pointer-events-none absolute inset-x-0 top-0 h-80 opacity-30 blur-3xl', t.gradient)} aria-hidden="true" />
        <form onSubmit={submitPassword} className="card relative w-full max-w-md p-6 sm:p-7">
          <div className="flex items-center gap-2">
            <Logo compact size="sm" />
            <span className="font-mono text-xs font-bold tracking-[0.18em] text-violet-300">{code}</span>
          </div>
          <div className="mt-5 flex items-center gap-4">
            <div className={cn('flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-white/15 text-white', t.gradient)}>
              <Lock size={24} />
            </div>
            <div className="min-w-0">
              <h1 className="truncate font-display text-xl font-bold">{peek?.name || 'Private room'}</h1>
              <p className="mt-1 text-xs text-[var(--text-2)]">
                {peek ? `Hosted by ${peek.hostName} · ${peek.onlineCount}/${peek.maxParticipants} online` : 'This room is password protected.'}
              </p>
            </div>
          </div>
          {peek?.description && <p className="mt-4 text-sm leading-relaxed text-[var(--text-2)]">{peek.description}</p>}
          <div className="mt-5">
            <label className="label" htmlFor="gate-password">
              Room password
            </label>
            <div className="relative">
              <KeyRound size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-3)]" />
              <input id="gate-password" type="password" className="input pl-10" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Ask the host for the password" autoFocus autoComplete="off" />
            </div>
            {gateError && <p className="mt-3 rounded-xl border border-rose-400/25 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200">{gateError}</p>}
          </div>
          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Link to="/join" className="btn btn-secondary">
              <ArrowLeft size={15} /> Back
            </Link>
            <button type="submit" className="btn btn-primary" disabled={joining || !password}>
              {joining ? <Spinner size={15} /> : <Lock size={15} />} Unlock room
            </button>
          </div>
          {!connected && <p className="mt-4 text-center text-xs text-amber-300">Reconnecting to the host…</p>}
        </form>
      </div>
    );
  }

  if (!state || !value) {
    const t = roomTheme(peek?.theme);
    return (
      <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-[var(--bg)] px-4 text-center">
        <div className={cn('pointer-events-none absolute inset-x-0 top-1/2 h-96 -translate-y-1/2 opacity-25 blur-3xl', t.gradient)} aria-hidden="true" />
        <div className="relative">
          <Logo size="lg" />
          <div className="mx-auto mt-8 flex h-14 w-14 items-center justify-center rounded-2xl border border-violet-400/25 bg-violet-500/10 text-violet-300">
            <Radio size={24} className="animate-pulse" />
          </div>
          <p className="mt-5 font-display text-lg font-semibold">{connected ? `Joining ${code}…` : 'Reconnecting to the SyncUp host…'}</p>
          <p className="mt-1.5 text-sm text-[var(--text-2)]">
            {connected ? 'Syncing the queue, playback position and listeners.' : 'Keep this tab open. We will rejoin the room automatically when the connection returns.'}
          </p>
          {!connected && <Spinner size={20} className="mx-auto mt-5 text-violet-400" />}
          <Link to="/rooms" className="btn btn-ghost btn-sm mt-8">
            <ArrowLeft size={14} /> Leave
          </Link>
        </div>
      </div>
    );
  }

  const theme = roomTheme(state.room.theme);

  return (
    <RoomContext.Provider value={value}>
      <div className="relative min-h-screen overflow-x-hidden bg-[var(--bg)] text-[var(--text)]">
        {/* Ambient room theme */}
        <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
          <div className="absolute -top-48 left-1/2 h-[560px] w-[900px] -translate-x-1/2 rounded-full opacity-50 blur-3xl" style={{ background: `radial-gradient(circle, ${theme.glow} 0%, transparent 70%)` }} />
          <div className="absolute -bottom-56 -right-40 h-[460px] w-[460px] rounded-full bg-blue-600/10 blur-3xl" />
          <div className="absolute -left-40 top-1/3 h-[380px] w-[380px] rounded-full bg-fuchsia-600/[0.07] blur-3xl" />
          <div className="absolute inset-0 opacity-[0.035]" style={{ backgroundImage: 'radial-gradient(circle at 1px 1px, white 1px, transparent 0)', backgroundSize: '32px 32px' }} />
        </div>

        <div className="relative z-10">
          <Outlet />
        </div>

        {/* Floating emoji reactions */}
        <div className="pointer-events-none fixed inset-0 z-[70] overflow-hidden" aria-hidden="true">
          {floats.map((f) => (
            <span
              key={f.key}
              className="animate-float-up absolute bottom-24 select-none drop-shadow-[0_4px_16px_rgba(0,0,0,0.45)]"
              style={{ left: `${f.left}%`, fontSize: f.size, ['--drift' as string]: `${f.drift}px` }}
            >
              {f.emoji}
            </span>
          ))}
        </div>

        {/* Soundboard event pills */}
        <div className="pointer-events-none fixed bottom-6 left-1/2 z-[75] flex -translate-x-1/2 flex-col items-center gap-2" aria-live="polite">
          {sfxEvents.map((e) => (
            <div key={e.key} className="glass animate-fade-up flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-medium shadow-lift" style={{ borderColor: 'var(--line-strong)' }}>
              <span className="text-base" aria-hidden="true">
                {e.icon}
              </span>
              <span>
                <strong className="font-semibold">{e.by}</strong> played {e.label}
              </span>
            </div>
          ))}
        </div>

        {/* Invite modal */}
        <Modal
          open={inviteOpen}
          onClose={() => setInviteOpen(false)}
          title={`Invite friends to ${state.room.name}`}
          subtitle="Same Wi-Fi network · no account on another server needed"
        >
          {inviteLoading || !invite ? (
            <div className="flex flex-col items-center justify-center gap-3 py-12 text-sm text-[var(--text-2)]">
              <Spinner size={22} className="text-violet-400" />
              Creating your invite…
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-start">
                <div className="shrink-0 rounded-3xl bg-white p-2.5 shadow-lift">
                  <img src={invite.qrDataUrl} alt={`QR code for room ${state.room.code}`} className="h-44 w-44 rounded-xl" />
                </div>
                <div className="min-w-0 flex-1 text-center sm:text-left">
                  <p className="text-xs font-semibold uppercase tracking-wider text-[var(--text-3)]">Room code</p>
                  <button
                    type="button"
                    className="mt-1 inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 font-mono text-2xl font-bold tracking-[0.18em] text-violet-200 transition hover:border-violet-400/40"
                    style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(state.room.code);
                        toast('Room code copied.', 'success');
                      } catch {
                        toast(`Room code: ${state.room.code}`, 'info');
                      }
                    }}
                    title="Copy room code"
                  >
                    {state.room.code}
                    <Copy size={14} />
                  </button>
                  <p className="mt-4 text-sm leading-relaxed text-[var(--text-2)]">
                    Friends scan the QR code or open the link on a device connected to the same Wi-Fi. You can also read out the code and they can enter it on the Join screen.
                  </p>
                  {state.room.hasPassword && (
                    <p className="mt-2 flex items-center justify-center gap-1.5 text-xs text-amber-300 sm:justify-start">
                      <Lock size={12} /> Password protected — share the password separately.
                    </p>
                  )}
                </div>
              </div>

              <div>
                <p className="label">Invite link</p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <p className="min-w-0 flex-1 break-all rounded-xl border px-3 py-2.5 font-mono text-xs text-[var(--text-2)]" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                    {invite.joinUrl}
                  </p>
                  <button type="button" className="btn btn-primary shrink-0" onClick={() => void copyInvite()}>
                    {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Copied' : 'Copy link'}
                  </button>
                </div>
              </div>

              {invite.lanUrls.length > 0 && (
                <div className="rounded-2xl border p-4" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-2)]">
                    <Users size={13} /> Host addresses on this local network
                  </p>
                  <ul className="mt-2 space-y-1">
                    {invite.lanUrls.map((url) => (
                      <li key={url} className="flex items-center justify-between gap-2 font-mono text-[11px] text-[var(--text-2)]">
                        <span className="truncate">{url}</span>
                        <span className="shrink-0 rounded-md bg-[var(--card-2)] px-1.5 py-0.5 text-[10px] text-[var(--text-3)]">LAN</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-3)]">
                    If the link above uses <span className="font-mono">localhost</span> (for example in a hosted preview), friends on other devices should use one of these addresses or join through this same host page.
                  </p>
                </div>
              )}

              <div className="flex items-start gap-3 rounded-2xl border border-amber-400/20 bg-amber-500/[0.07] p-3.5 text-xs leading-relaxed text-amber-100/85">
                <Radio size={15} className="mt-0.5 shrink-0 text-amber-300" />
                <span>Keep this host device awake and SyncUp open. Guests join over your local network; nothing is uploaded to the internet.</span>
              </div>
            </div>
          )}
        </Modal>
      </div>
    </RoomContext.Provider>
  );
}
