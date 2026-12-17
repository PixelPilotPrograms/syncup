import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  CalendarClock,
  Check,
  Clock3,
  Copy,
  Eye,
  EyeOff,
  Globe2,
  Lock,
  PartyPopper,
  Radio,
  ShieldCheck,
  Sparkles,
  Users,
  Volume2,
  Wifi,
} from 'lucide-react';
import type { RoomPermissions, RoomSummary } from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { cn, futureLabel, ROOM_THEME_LIST, roomTheme } from '../lib/format';
import { useAuth } from '../state/auth';
import { useSocket } from '../state/socket';
import { useToast } from '../state/toast';
import { Artwork, Avatar, Modal, PageHeader, Spinner, Toggle } from '../components/ui';

type Invite = { code: string; joinUrl: string; qrDataUrl: string; lanUrls: string[]; baseUrl: string };

const DEFAULT_PERMISSIONS: RoomPermissions = {
  everyoneQueue: true,
  everyoneControl: false,
  requestApproval: true,
  allowChat: true,
  allowSoundboard: true,
  allowVoting: true,
  allowDJ: false,
};

const PERMISSION_ROWS: { key: keyof RoomPermissions; label: string; hint: string }[] = [
  { key: 'everyoneQueue', label: 'Everyone can add songs', hint: 'Listeners can add library tracks to the shared queue.' },
  { key: 'everyoneControl', label: 'Everyone can control playback', hint: 'Anyone in the room can play, pause, skip and seek.' },
  { key: 'requestApproval', label: 'Requests need host approval', hint: 'Song requests wait for you before they enter the queue.' },
  { key: 'allowVoting', label: 'Allow voting', hint: 'Votes move queued songs higher in the up-next order.' },
  { key: 'allowChat', label: 'Allow room chat', hint: 'Listeners can chat, react and leave song comments.' },
  { key: 'allowSoundboard', label: 'Allow soundboard', hint: 'Listeners can trigger local sound effects on your speakers.' },
  { key: 'allowDJ', label: 'Everyone can control DJ Studio', hint: 'Let all listeners change EQ and effects on your audio output.' },
];

function toLocalDatetimeValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function CreateRoomPage() {
  const { user } = useAuth();
  const socket = useSocket();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [theme, setTheme] = useState('nebula');
  const [isPublic, setIsPublic] = useState(true);
  const [usePassword, setUsePassword] = useState(false);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [maxParticipants, setMaxParticipants] = useState(12);
  const [permissions, setPermissions] = useState<RoomPermissions>(DEFAULT_PERMISSIONS);
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [scheduledAt, setScheduledAt] = useState(() => toLocalDatetimeValue(new Date(Date.now() + 60 * 60 * 1000)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [scheduledResult, setScheduledResult] = useState<{ room: RoomSummary; invite: Invite } | null>(null);
  const [starting, setStarting] = useState(false);
  const [copied, setCopied] = useState(false);

  const selectedTheme = roomTheme(theme);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError('');
    if (name.trim().length === 0) {
      setError('Give your room a name.');
      return;
    }
    if (usePassword && password.length > 0 && (password.length < 4 || password.length > 64)) {
      setError('Room passwords must be 4–64 characters.');
      return;
    }
    let scheduledFor: number | null = null;
    if (scheduleEnabled) {
      const ts = new Date(scheduledAt).getTime();
      if (!Number.isFinite(ts) || ts < Date.now() + 60_000) {
        setError('Choose a start time at least a minute from now.');
        return;
      }
      scheduledFor = ts;
    }
    setBusy(true);
    try {
      const res = await api<{ room: RoomSummary; invite: Invite }>('/api/rooms', {
        method: 'POST',
        body: {
          name: name.trim(),
          description: description.trim(),
          theme,
          isPublic,
          password: usePassword && password ? password : undefined,
          maxParticipants,
          permissions,
          scheduledFor,
        },
      });
      try {
        sessionStorage.setItem(`syncup_invite_${res.room.code}`, JSON.stringify(res.invite));
      } catch {
        // ignore
      }
      if (res.room.status === 'scheduled') {
        setScheduledResult(res);
        toast('Room scheduled. Invite friends now or start it early.', 'success');
      } else {
        navigate(`/room/${res.room.code}`);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const startScheduledNow = async () => {
    if (!scheduledResult || starting) return;
    setStarting(true);
    try {
      await socket.request('room:start', { code: scheduledResult.room.code });
      navigate(`/room/${scheduledResult.room.code}`);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setStarting(false);
    }
  };

  const copyInvite = async () => {
    if (!scheduledResult) return;
    try {
      await navigator.clipboard.writeText(scheduledResult.invite.joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast('Could not copy automatically. Select and copy the link instead.', 'warning');
    }
  };

  return (
    <div className="page">
      <PageHeader
        eyebrow="Host a session"
        title="Create a Room"
        subtitle="Your device plays the music. Friends join over the local network with a code or QR — no cloud account needed."
        actions={
          <button type="button" className="btn btn-ghost" onClick={() => navigate(-1)}>
            <ArrowLeft size={16} /> Back
          </button>
        }
      />

      <form onSubmit={submit} className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-5">
          {/* Basics */}
          <section className="card space-y-5 p-5 sm:p-6">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-violet-500/15 text-violet-300">
                <Radio size={16} />
              </span>
              <h2 className="font-display text-base font-semibold">Room basics</h2>
            </div>
            <div>
              <label className="label" htmlFor="room-name">
                Room name
              </label>
              <input id="room-name" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={50} placeholder="e.g. Friday Night Frequency" required />
              <p className="mt-1.5 text-right text-[11px] text-[var(--text-3)]">{name.length}/50</p>
            </div>
            <div>
              <label className="label" htmlFor="room-description">
                Description <span className="normal-case tracking-normal text-[var(--text-3)]">(optional)</span>
              </label>
              <textarea id="room-description" className="textarea" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={240} placeholder="What is the vibe tonight?" />
            </div>
            <div>
              <span className="label">Room theme</span>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {ROOM_THEME_LIST.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTheme(item.id)}
                    className={cn('group relative flex items-center gap-3 overflow-hidden rounded-2xl border p-2.5 text-left transition', theme === item.id ? 'border-violet-400/60 bg-violet-500/[0.08]' : 'border-[var(--line)] hover:border-[var(--line-strong)]')}
                    aria-pressed={theme === item.id}
                  >
                    <span className={cn('h-10 w-10 shrink-0 rounded-xl border border-white/15', item.gradient)} />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">{item.name}</span>
                      <span className="block truncate text-[10px] text-[var(--text-3)]">{item.label}</span>
                    </span>
                    {theme === item.id && (
                      <span className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-violet-500 text-white">
                        <Check size={12} strokeWidth={3} />
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Privacy */}
          <section className="card space-y-5 p-5 sm:p-6">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-500/15 text-blue-300">
                <ShieldCheck size={16} />
              </span>
              <h2 className="font-display text-base font-semibold">Privacy &amp; access</h2>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setIsPublic(true)}
                className={cn('rounded-2xl border p-4 text-left transition', isPublic ? 'border-violet-400/60 bg-violet-500/[0.08]' : 'border-[var(--line)] hover:border-[var(--line-strong)]')}
                aria-pressed={isPublic}
              >
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <Globe2 size={16} className={isPublic ? 'text-violet-300' : 'text-[var(--text-3)]'} /> Public room
                  {isPublic && <Check size={14} className="ml-auto text-violet-300" />}
                </span>
                <span className="mt-1.5 block text-xs leading-relaxed text-[var(--text-2)]">Listed on this network so friends and nearby devices can discover it.</span>
              </button>
              <button
                type="button"
                onClick={() => setIsPublic(false)}
                className={cn('rounded-2xl border p-4 text-left transition', !isPublic ? 'border-violet-400/60 bg-violet-500/[0.08]' : 'border-[var(--line)] hover:border-[var(--line-strong)]')}
                aria-pressed={!isPublic}
              >
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <Lock size={16} className={!isPublic ? 'text-violet-300' : 'text-[var(--text-3)]'} /> Private room
                  {!isPublic && <Check size={14} className="ml-auto text-violet-300" />}
                </span>
                <span className="mt-1.5 block text-xs leading-relaxed text-[var(--text-2)]">Hidden from discovery. People join only with the room code or QR invite.</span>
              </button>
            </div>

            <div className="rounded-2xl border p-4" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">Password protect this room</p>
                  <p className="mt-0.5 text-xs text-[var(--text-2)]">Guests must enter a password after the room code. Stored hashed on this host.</p>
                </div>
                <Toggle checked={usePassword} onChange={(v) => { setUsePassword(v); if (!v) setPassword(''); }} label="Use room password" />
              </div>
              {usePassword && (
                <div className="relative mt-3">
                  <input
                    className="input pr-11"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Room password (4–64 characters)"
                    minLength={4}
                    maxLength={64}
                    autoComplete="new-password"
                  />
                  <button type="button" className="icon-btn absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'}>
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              )}
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <label className="label !mb-0" htmlFor="max-participants">
                  Maximum participants
                </label>
                <span className="rounded-full bg-violet-500/15 px-2.5 py-0.5 text-xs font-semibold text-violet-300">{maxParticipants} people</span>
              </div>
              <input id="max-participants" type="range" className="range" min={2} max={40} step={1} value={maxParticipants} onChange={(e) => setMaxParticipants(Number(e.target.value))} style={{ ['--val' as string]: `${((maxParticipants - 2) / 38) * 100}%` }} />
              <div className="mt-1.5 flex justify-between text-[10px] text-[var(--text-3)]">
                <span>2</span>
                <span>Includes you as host</span>
                <span>40</span>
              </div>
            </div>
          </section>

          {/* Permissions */}
          <section className="card space-y-1 p-5 sm:p-6">
            <div className="mb-3 flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-fuchsia-500/15 text-fuchsia-300">
                <Sparkles size={16} />
              </span>
              <div>
                <h2 className="font-display text-base font-semibold">Default permissions &amp; DJ settings</h2>
                <p className="mt-0.5 text-xs text-[var(--text-2)]">You can fine-tune each listener and grant DJ access after the room opens.</p>
              </div>
            </div>
            {PERMISSION_ROWS.map((row) => (
              <div key={row.key} className="flex items-center justify-between gap-4 border-t py-3.5 first:border-t-0" style={{ borderColor: 'var(--line)' }}>
                <div>
                  <p className="text-sm font-medium">{row.label}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-2)]">{row.hint}</p>
                </div>
                <Toggle checked={permissions[row.key]} onChange={(v) => setPermissions((p) => ({ ...p, [row.key]: v }))} label={row.label} />
              </div>
            ))}
          </section>

          {/* Schedule */}
          <section className="card space-y-4 p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300">
                  <CalendarClock size={16} />
                </span>
                <div>
                  <h2 className="font-display text-base font-semibold">Schedule for later</h2>
                  <p className="mt-0.5 text-xs text-[var(--text-2)]">Prepare the room now and share the invite ahead of time.</p>
                </div>
              </div>
              <Toggle checked={scheduleEnabled} onChange={setScheduleEnabled} label="Schedule room" />
            </div>
            {scheduleEnabled && (
              <div className="grid gap-3 rounded-2xl border p-4 sm:grid-cols-2" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                <div>
                  <label className="label" htmlFor="scheduled-at">
                    Start date &amp; time
                  </label>
                  <input id="scheduled-at" type="datetime-local" className="input" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} />
                </div>
                <div className="flex items-end">
                  <p className="flex items-center gap-2 pb-2.5 text-xs leading-relaxed text-[var(--text-2)]">
                    <Clock3 size={14} className="shrink-0 text-amber-300" />
                    The host device must be online to start the room at the scheduled time. You can also start it early.
                  </p>
                </div>
              </div>
            )}
          </section>

          {error && <p className="rounded-2xl border border-rose-400/25 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>}

          <div className="flex flex-col-reverse items-stretch gap-3 sm:flex-row sm:items-center sm:justify-end">
            <button type="button" className="btn btn-secondary btn-lg" onClick={() => navigate(-1)} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary btn-lg" disabled={busy || !name.trim()}>
              {busy ? <Spinner size={16} /> : <Radio size={17} />}
              {busy ? 'Setting up your room…' : scheduleEnabled ? 'Schedule room & get invite' : 'Create room & get invite'}
            </button>
          </div>
        </div>

        {/* Preview */}
        <aside className="hidden xl:block">
          <div className="sticky top-8 space-y-4">
            <div className="card overflow-hidden">
              <div className={cn('relative h-32 p-5', selectedTheme.gradient)}>
                <div className="absolute inset-0 bg-gradient-to-t from-[#09090F]/60 to-transparent" />
                <span className="relative z-10 inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/25 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-white backdrop-blur">
                  <Radio size={11} /> Live room preview
                </span>
                <div className="absolute bottom-4 right-4 z-10 flex items-end gap-1 text-white/50" aria-hidden="true">
                  {[16, 28, 20, 36, 24, 30].map((h, i) => (
                    <span key={i} className="animate-eq-bar block w-1.5 rounded-full bg-current" style={{ height: h, animationDelay: `${i * 0.12}s` }} />
                  ))}
                </div>
              </div>
              <div className="-mt-10 px-5 pb-5">
                <Artwork theme={theme} seed={name || 'SyncUp Room'} showIcon={false} className="h-24 w-24 rounded-2xl shadow-lift" />
                <h3 className="mt-4 truncate font-display text-xl font-semibold">{name.trim() || 'Your room name'}</h3>
                <p className="mt-1 line-clamp-2 min-h-[2.25rem] text-xs leading-relaxed text-[var(--text-2)]">{description.trim() || 'Your room description will appear here for guests before they join.'}</p>
                <div className="mt-4 flex flex-wrap gap-1.5">
                  <span className="chip">{selectedTheme.name} theme</span>
                  <span className="chip">{isPublic ? 'Public' : 'Private'}</span>
                  {usePassword && <span className="chip"><Lock size={11} /> Password</span>}
                  {scheduleEnabled && <span className="chip"><CalendarClock size={11} /> Scheduled</span>}
                  <span className="chip chip-accent">Code generated on create</span>
                </div>
                <div className="mt-4 flex items-center gap-3 rounded-2xl border p-3" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                  {user && <Avatar user={user} size="md" online />}
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{user?.username || 'Host'}</p>
                    <p className="text-[11px] text-[var(--text-2)]">Host · {maxParticipants} max listeners</p>
                  </div>
                </div>
              </div>
            </div>
            <div className="rounded-3xl border border-violet-400/20 bg-violet-500/[0.07] p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-violet-200">
                <Wifi size={14} /> Host device stays on
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-2)]">Your speakers play the music. Keep this device awake and SyncUp open for the whole session. Guests stay on the same Wi-Fi.</p>
            </div>
            <div className="rounded-3xl border p-4" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
              <div className="flex items-center gap-2 text-xs font-semibold">
                <Volume2 size={14} className="text-blue-300" /> Every control is real
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-2)]">Queue, votes and DJ effects run on the host’s real audio output. No simulated sliders.</p>
            </div>
          </div>
        </aside>
      </form>

      {/* Scheduled confirmation */}
      <Modal
        open={Boolean(scheduledResult)}
        onClose={() => setScheduledResult(null)}
        title="Your room is scheduled"
        subtitle={scheduledResult?.room.scheduledFor ? `Starts ${futureLabel(scheduledResult.room.scheduledFor)}` : undefined}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => { setScheduledResult(null); navigate('/rooms'); }}>
              Go to Rooms
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void startScheduledNow()} disabled={starting}>
              {starting ? <Spinner size={15} /> : <Radio size={15} />} Start now
            </button>
          </>
        }
      >
        {scheduledResult && (
          <div className="space-y-4">
            <div className="flex items-center gap-4 rounded-2xl border p-4" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
              <div className={cn('flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-white/15', roomTheme(scheduledResult.room.theme).gradient)}>
                <PartyPopper size={26} className="text-white" />
              </div>
              <div className="min-w-0">
                <p className="truncate font-display text-lg font-semibold">{scheduledResult.room.name}</p>
                <p className="mt-0.5 text-xs text-[var(--text-2)]">
                  Room code <span className="font-mono font-bold tracking-widest text-violet-300">{scheduledResult.room.code}</span> · Hosted by {scheduledResult.room.hostName}
                </p>
              </div>
            </div>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
              <img src={scheduledResult.invite.qrDataUrl} alt="Room QR code" className="mx-auto h-40 w-40 rounded-2xl bg-white p-2 sm:mx-0" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">Share this invite link</p>
                <p className="mt-1 break-all rounded-xl border px-3 py-2 font-mono text-xs text-[var(--text-2)]" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>{scheduledResult.invite.joinUrl}</p>
                <button type="button" className="btn btn-secondary btn-sm mt-2" onClick={() => void copyInvite()}>
                  {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy invite link'}
                </button>
                <p className="mt-2 flex items-center gap-1.5 text-[11px] text-[var(--text-3)]">
                  <Users size={12} /> Guests on the same Wi-Fi can scan the QR or enter code {scheduledResult.room.code}.
                </p>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
