import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import {
  Activity,
  Disc3,
  FolderOpen,
  Headphones,
  Lock,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Save,
  Search,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Swords,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { DjPreset, DjState, EffectsState, EqState, Track } from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { cn, formatTime } from '../lib/format';
import { useAuth } from '../state/auth';
import { useRoom } from '../state/room';
import { useToast } from '../state/toast';
import { RoomHeader } from '../components/RoomHeader';
import { Spectrum, Waveform } from '../components/Visualizer';
import { Artwork, Modal, Spinner, Toggle, VerticalSlider } from '../components/ui';

const NEUTRAL_EQ: EqState = { bands: [0, 0, 0, 0, 0] };
const NEUTRAL_EFFECTS: EffectsState = {
  echo: { enabled: false, mix: 0.3, time: 0.28, feedback: 0.35 },
  reverb: { enabled: false, mix: 0.25, decay: 2.2 },
  lowpass: { enabled: false, freq: 12000 },
  highpass: { enabled: false, freq: 30 },
  distortion: { enabled: false, drive: 0.35, mix: 0.35 },
  chorus: { enabled: false, mix: 0.35, rate: 0.8, depth: 0.4 },
};

const EQ_BANDS: { name: string; freq: string; accent: 'violet' | 'blue' | 'green' | 'amber' | 'pink' }[] = [
  { name: 'Bass', freq: '80 Hz', accent: 'violet' },
  { name: 'Low-mid', freq: '250 Hz', accent: 'blue' },
  { name: 'Mid', freq: '1 kHz', accent: 'green' },
  { name: 'High-mid', freq: '4 kHz', accent: 'amber' },
  { name: 'Treble', freq: '12 kHz', accent: 'pink' },
];

function useTick(active: boolean): void {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setN((n) => (n + 1) % 1_000_000), 250);
    return () => window.clearInterval(timer);
  }, [active]);
}

function rangeStyle(value: number, min: number, max: number): CSSProperties {
  const pct = max === min ? 0 : Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  return { '--val': `${pct}%` } as CSSProperties;
}

function commitKeys(e: KeyboardEvent<HTMLInputElement>): boolean {
  return ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key);
}

function FxSlider({
  label,
  value,
  min,
  max,
  step,
  display,
  disabled,
  onChange,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  disabled?: boolean;
  onChange: (value: number) => void;
  onCommit: () => void;
}) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2 text-[10px]">
        <span className="text-[var(--text-2)]">{label}</span>
        <span className="font-mono text-[var(--text-3)]">{display}</span>
      </div>
      <input
        type="range"
        className="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={onCommit}
        onTouchEnd={onCommit}
        onKeyUp={(e) => {
          if (commitKeys(e)) onCommit();
        }}
        style={rangeStyle(value, min, max)}
      />
    </div>
  );
}

function formatHz(hz: number): string {
  return hz >= 1000 ? `${(hz / 1000).toFixed(hz >= 10000 ? 0 : 1)} kHz` : `${Math.round(hz)} Hz`;
}

// ---------------------------------------------------------------------------
// Load cue track modal
// ---------------------------------------------------------------------------

function CueTrackPicker({ open, onClose }: { open: boolean; onClose: () => void }) {
  const room = useRoom();
  const { toast } = useToast();
  const [tracks, setTracks] = useState<Track[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setSearch('');
    if (loaded) return;
    setLoading(true);
    api<{ tracks: Track[] }>('/api/tracks?sort=title')
      .then((res) => {
        setTracks(res.tracks);
        setLoaded(true);
      })
      .catch((err) => toast(errorMessage(err), 'error'))
      .finally(() => setLoading(false));
  }, [open, loaded, toast]);

  const pick = async (track: Track) => {
    if (busyId !== null) return;
    setBusyId(track.id);
    try {
      await room.request('dj:update', { patch: { cueTrackId: track.id } });
      toast(`Loaded “${track.title}” onto Deck B.`, 'success');
      onClose();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tracks;
    return tracks.filter((t) => [t.title, t.artist, t.album, t.folder].some((v) => v.toLowerCase().includes(q)));
  }, [tracks, search]);

  return (
    <Modal open={open} onClose={onClose} title="Load a track onto Deck B" subtitle="Pick a track from the host’s local library for cueing and mixing." wide>
      <div className="relative mb-4">
        <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-3)]" />
        <input className="input pl-10" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search your library…" autoFocus />
      </div>
      {loading ? (
        <div className="flex justify-center py-10">
          <Spinner className="text-violet-400" />
        </div>
      ) : filtered.length === 0 ? (
        <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-[var(--text-2)]" style={{ borderColor: 'var(--line-strong)' }}>
          {tracks.length === 0 ? 'The music library is empty. Import tracks first.' : 'No songs match that search.'}
        </p>
      ) : (
        <div className="max-h-[48vh] space-y-1 overflow-y-auto pr-1">
          {filtered.map((track) => (
            <button
              key={track.id}
              type="button"
              onClick={() => void pick(track)}
              disabled={busyId !== null}
              className="flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left transition hover:bg-[var(--card-2)] disabled:opacity-60"
            >
              <Artwork url={track.artworkUrl} seed={`${track.album}-${track.artist}`} title={track.title} trackId={track.id} className="h-11 w-11" rounded="rounded-xl" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{track.title}</span>
                <span className="block truncate text-xs text-[var(--text-2)]">
                  {track.artist} · {formatTime(track.durationMs)}
                </span>
              </span>
              <span className="btn btn-secondary btn-sm pointer-events-none shrink-0">{busyId === track.id ? <Spinner size={13} /> : <Disc3 size={13} />} Load</span>
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// DJ Studio page
// ---------------------------------------------------------------------------

export default function DJStudioPage() {
  const room = useRoom();
  const { state, isHost, hostAudioReady, enableHostAudio } = room;
  const { user } = useAuth();
  const { toast } = useToast();

  const canDj = state.myPermissions.canDj;
  const canControl = state.myPermissions.canControlPlayback;
  const pb = state.playback;
  const battle = state.battle;
  const inBattle = battle.participants.some((p) => p.userId === user?.id);
  const currentDj = battle.participants[battle.currentIndex];
  const battleRemaining = battle.turnEndsAt ? Math.max(0, Math.ceil((battle.turnEndsAt - room.serverNow()) / 1000)) : null;
  const battleActive = battle.active;

  useTick(Boolean(battleActive || pb.isPlaying));

  // ---- Local DJ draft with commit-on-release sends -------------------------
  const [draft, setDraft] = useState<DjState>(state.dj);
  const draftRef = useRef<DjState>(state.dj);
  const pendingRef = useRef<Record<string, unknown>>({});
  const editingRef = useRef(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  const canDjRef = useRef(canDj);
  canDjRef.current = canDj;

  useEffect(() => {
    if (editingRef.current) return;
    draftRef.current = state.dj;
    setDraft(state.dj);
  }, [state.dj]);

  async function sendDjPatch(patch: Record<string, unknown>): Promise<void> {
    try {
      await room.request('dj:update', { patch });
    } catch (err) {
      toast(errorMessage(err), 'error');
      pendingRef.current = {};
      editingRef.current = false;
      draftRef.current = stateRef.current.dj;
      setDraft(stateRef.current.dj);
    }
  }

  function commitPending(): void {
    const patch = pendingRef.current;
    pendingRef.current = {};
    editingRef.current = false;
    if (Object.keys(patch).length === 0) return;
    void sendDjPatch(patch);
  }

  function applyDraft(next: DjState, patch: Record<string, unknown>, immediate = false): void {
    if (!canDjRef.current) return;
    draftRef.current = next;
    setDraft(next);
    pendingRef.current = { ...pendingRef.current, ...patch };
    editingRef.current = true;
    if (immediate) commitPending();
  }

  function setBand(index: number, value: number): void {
    const current = draftRef.current.eq.bands;
    const bands: EqState['bands'] = [current[0], current[1], current[2], current[3], current[4]];
    bands[index] = value;
    const eq: EqState = { bands };
    applyDraft({ ...draftRef.current, eq }, { eq });
  }

  function resetBand(index: number): void {
    const current = draftRef.current.eq.bands;
    const bands: EqState['bands'] = [current[0], current[1], current[2], current[3], current[4]];
    bands[index] = 0;
    const eq: EqState = { bands };
    applyDraft({ ...draftRef.current, eq }, { eq }, true);
  }

  function resetEq(): void {
    const eq: EqState = { bands: [0, 0, 0, 0, 0] };
    applyDraft({ ...draftRef.current, eq }, { eq }, true);
  }

  function patchEffects(updater: (effects: EffectsState) => EffectsState, immediate = false): void {
    const effects = updater(draftRef.current.effects);
    applyDraft({ ...draftRef.current, effects }, { effects }, immediate);
  }

  function resetEffects(): void {
    patchEffects(() => ({ ...NEUTRAL_EFFECTS, echo: { ...NEUTRAL_EFFECTS.echo }, reverb: { ...NEUTRAL_EFFECTS.reverb }, lowpass: { ...NEUTRAL_EFFECTS.lowpass }, highpass: { ...NEUTRAL_EFFECTS.highpass }, distortion: { ...NEUTRAL_EFFECTS.distortion }, chorus: { ...NEUTRAL_EFFECTS.chorus } }), true);
  }

  function setXfader(value: number, immediate = false): void {
    applyDraft({ ...draftRef.current, xfader: value }, { xfader: value }, immediate);
  }

  const eqFlat = draft.eq.bands.every((b) => b === 0);
  const anyEffectOn = Object.values(draft.effects).some((fx) => fx.enabled);
  const aPct = Math.round((1 - draft.xfader) * 100);
  const bPct = 100 - aPct;

  // ---- Playback commands (rate, volume, transport) -------------------------
  const sendCommand = useCallback(
    async (action: string, value?: number | string | boolean) => {
      try {
        await room.request('playback:command', value === undefined ? { action } : { action, value });
      } catch (err) {
        toast(errorMessage(err), 'error');
      }
    },
    [room, toast],
  );

  const [rateDrag, setRateDrag] = useState<number | null>(null);
  const rateRef = useRef<number | null>(null);
  const commitRate = () => {
    const v = rateRef.current;
    if (v === null) return;
    rateRef.current = null;
    setRateDrag(null);
    void sendCommand('rate', v);
  };
  const shownRate = rateDrag ?? pb.rate;

  const [volDrag, setVolDrag] = useState<number | null>(null);
  const volRef = useRef<number | null>(null);
  const commitVol = () => {
    const v = volRef.current;
    if (v === null) return;
    volRef.current = null;
    setVolDrag(null);
    void sendCommand('volume', v);
  };
  const shownVol = pb.muted ? 0 : volDrag ?? pb.volume;

  // ---- Cue deck ------------------------------------------------------------
  const cueTrack = state.cueTrack;
  const [cueSeekDrag, setCueSeekDrag] = useState<number | null>(null);
  const cueSeekRef = useRef<number | null>(null);
  const [cueBusy, setCueBusy] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  const cueCommand = async (action: 'play' | 'pause' | 'restart' | 'seek', positionMs?: number) => {
    if (cueBusy) return;
    setCueBusy(true);
    try {
      await room.request('dj:cue', positionMs === undefined ? { action } : { action, positionMs });
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setCueBusy(false);
    }
  };

  const commitCueSeek = () => {
    const v = cueSeekRef.current;
    if (v === null) return;
    cueSeekRef.current = null;
    setCueSeekDrag(null);
    void cueCommand('seek', v);
  };

  const clearCue = async () => {
    try {
      await room.request('dj:update', { patch: { cueTrackId: null } });
      toast('Cue deck cleared.', 'info');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  // ---- Fade + battle + presets --------------------------------------------
  const [fadeSec, setFadeSec] = useState(2);
  const fade = async (direction: 'in' | 'out') => {
    try {
      await room.request('dj:fade', { direction, seconds: fadeSec });
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const [battleBusy, setBattleBusy] = useState(false);
  const battleAction = async (fn: () => Promise<unknown>) => {
    if (battleBusy) return;
    setBattleBusy(true);
    try {
      await fn();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBattleBusy(false);
    }
  };

  const [presets, setPresets] = useState<DjPreset[]>([]);
  const loadPresets = useCallback(() => {
    api<{ presets: DjPreset[] }>('/api/dj/presets')
      .then((res) => setPresets(res.presets))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    void loadPresets();
  }, [loadPresets]);

  const [saveOpen, setSaveOpen] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [presetBusy, setPresetBusy] = useState(false);

  const savePreset = async () => {
    const name = presetName.trim();
    if (!name || presetBusy) return;
    setPresetBusy(true);
    try {
      const res = await room.request<{ preset: DjPreset }>('dj:preset:save', { name });
      if (res?.preset) setPresets((prev) => [res.preset, ...prev.filter((p) => p.id !== res.preset.id)]);
      toast(`Preset “${name}” saved to your profile.`, 'success');
      setSaveOpen(false);
      setPresetName('');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setPresetBusy(false);
    }
  };

  const loadPreset = async (preset: DjPreset) => {
    if (presetBusy) return;
    setPresetBusy(true);
    try {
      await room.request('dj:preset:load', { presetId: preset.id });
      editingRef.current = false;
      pendingRef.current = {};
      toast(`Loaded preset “${preset.name}”.`, 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setPresetBusy(false);
    }
  };

  const deletePreset = async (preset: DjPreset) => {
    if (presetBusy) return;
    setPresetBusy(true);
    try {
      await api(`/api/dj/presets/${preset.id}`, { method: 'DELETE' });
      setPresets((prev) => prev.filter((p) => p.id !== preset.id));
      toast(`Deleted preset “${preset.name}”.`, 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setPresetBusy(false);
    }
  };

  const fx = draft.effects;
  const cueDuration = cueTrack?.durationMs || 0;
  const cueShown = cueSeekDrag ?? draft.cuePositionMs;

  return (
    <div className="min-h-screen">
      <RoomHeader variant="dj" />

      <main className="mx-auto max-w-[1500px] px-3 pb-16 pt-5 sm:px-5 sm:pt-6">
        <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="eyebrow mb-1.5">Pro mixing console</p>
            <h1 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">DJ Studio</h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--text-2)]">
              Shape the sound of <strong className="font-semibold text-[var(--text)]">{state.room.name}</strong> in real time. Every control changes {isHost ? 'the audio coming out of this device' : 'what everyone hears from the host’s speakers'} — no simulated sliders.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={cn('chip', isHost ? 'chip-success' : '')}>
              <span className="h-1.5 w-1.5 rounded-full bg-current" /> {isHost ? 'Live on this output' : 'Remote · host output'}
            </span>
            <span className="chip">
              <Headphones size={11} /> {canDj ? 'DJ access granted' : 'View only'}
            </span>
            {!eqFlat || anyEffectOn || draft.xfader !== 0 ? <span className="chip chip-accent">Mix active</span> : <span className="chip">Neutral mix</span>}
          </div>
        </div>

        {/* Notices */}
        <div className="mb-5 space-y-2.5">
          {!canDj && (
            <div className="flex flex-col gap-2.5 rounded-2xl border border-amber-400/30 bg-amber-500/[0.08] px-4 py-3.5 text-sm text-amber-50 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2.5">
                <Lock size={16} className="mt-0.5 shrink-0 text-amber-300" />
                <div>
                  <p className="font-semibold">View only — you do not have DJ permission</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-amber-100/75">Ask the host to grant you DJ Studio access in the People tab, or join the DJ Battle. When it is your turn, the console unlocks for you.</p>
                </div>
              </div>
              {battleActive && !inBattle && !isHost && (
                <button type="button" className="btn btn-primary btn-sm shrink-0" disabled={battleBusy} onClick={() => void battleAction(() => room.request('dj:battle:join'))}>
                  <Swords size={14} /> Join battle
                </button>
              )}
            </div>
          )}
          {battleActive && (
            <div className="flex flex-col gap-2.5 rounded-2xl border border-fuchsia-400/35 bg-gradient-to-r from-fuchsia-500/15 to-violet-600/10 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
              <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <Swords size={16} className="shrink-0 text-fuchsia-300" />
                <span>
                  <strong className="font-semibold">DJ Battle.</strong>{' '}
                  {currentDj ? (
                    <>
                      <strong className="font-semibold text-fuchsia-100">{currentDj.username}</strong> has the decks
                      {battleRemaining !== null && <span className="ml-2 rounded-full bg-black/25 px-2 py-0.5 font-mono text-xs font-semibold">{Math.floor(battleRemaining / 60)}:{String(battleRemaining % 60).padStart(2, '0')}</span>}
                    </>
                  ) : (
                    <span className="text-[var(--text-2)]">Waiting for DJs to join.</span>
                  )}
                </span>
              </p>
              <div className="flex shrink-0 items-center gap-2">
                {isHost ? (
                  <button type="button" className="btn btn-secondary btn-sm" disabled={battleBusy} onClick={() => void battleAction(() => room.request('dj:battle:stop'))}>
                    Stop battle
                  </button>
                ) : inBattle ? (
                  <button type="button" className="btn btn-secondary btn-sm" disabled={battleBusy} onClick={() => void battleAction(() => room.request('dj:battle:leave'))}>
                    Leave battle
                  </button>
                ) : (
                  <button type="button" className="btn btn-primary btn-sm" disabled={battleBusy} onClick={() => void battleAction(() => room.request('dj:battle:join'))}>
                    Join battle
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="space-y-5">
          {/* Real-time visualiser */}
          <section className="card overflow-hidden p-4 sm:p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-500/15 text-violet-300">
                  <Activity size={17} />
                </span>
                <div>
                  <h2 className="font-display text-sm font-semibold">Audio output</h2>
                  <p className="text-[11px] text-[var(--text-2)]">
                    {isHost ? 'Real waveform and spectrum from this device’s Web Audio analyser.' : 'Session pulse. Audio and analysis run on the host device.'}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn('chip', isHost && 'chip-success')}>{isHost ? 'Live analyser' : 'Guest view'}</span>
                {isHost && !hostAudioReady && (
                  <button type="button" className="btn btn-primary btn-sm" onClick={enableHostAudio}>
                    <Volume2 size={14} /> Enable host audio
                  </button>
                )}
              </div>
            </div>
            <div className="grid gap-3 md:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
              <div className="relative rounded-2xl border bg-black/35 p-2" style={{ borderColor: 'var(--line)' }}>
                <Waveform playing={pb.isPlaying} live={isHost} height={116} />
                <div className="pointer-events-none absolute left-4 top-3 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-white/55">
                  Waveform · {state.nowPlaying ? state.nowPlaying.track.title : 'no track loaded'}
                </div>
                <div className="pointer-events-none absolute bottom-3 right-4 text-[10px] font-mono text-white/45">{pb.rate.toFixed(2)}× {pb.muted ? '· muted' : ''}</div>
              </div>
              <div className="relative rounded-2xl border bg-black/35 p-2" style={{ borderColor: 'var(--line)' }}>
                <Spectrum playing={pb.isPlaying} live={isHost} bars={36} height={116} accent="blue" />
                <div className="pointer-events-none absolute left-4 top-3 text-[10px] font-semibold uppercase tracking-wider text-white/55">Spectrum</div>
                <div className="pointer-events-none absolute bottom-3 right-4 text-[10px] font-mono text-white/45">{pb.isPlaying ? 'LIVE' : 'IDLE'}</div>
              </div>
            </div>
          </section>

          {/* Mixer: Deck A, crossfader, Deck B */}
          <section className="grid gap-4 xl:grid-cols-3">
            {/* Deck A */}
            <div className={cn('card relative overflow-hidden p-5 transition', draft.xfader >= 0.99 && 'opacity-60')}>
              <div className="mb-4 flex items-center justify-between gap-2">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-violet-300">Deck A · Room</p>
                  <h2 className="mt-0.5 font-display text-base font-semibold">Room playback</h2>
                </div>
                <span className={cn('chip', pb.isPlaying && 'chip-success')}>
                  <span className={cn('h-1.5 w-1.5 rounded-full', pb.isPlaying ? 'animate-pulse bg-emerald-400' : 'bg-slate-400')} />
                  {pb.isPlaying ? 'Playing' : 'Paused'}
                </span>
              </div>
              <div className="flex items-center gap-4">
                <div className="relative h-24 w-24 shrink-0">
                  <Artwork
                    url={state.nowPlaying?.track.artworkUrl}
                    theme={state.nowPlaying ? undefined : state.room.theme}
                    seed={state.nowPlaying ? `${state.nowPlaying.track.album}-${state.nowPlaying.track.artist}` : state.room.name}
                    title={state.nowPlaying?.track.title}
                    trackId={state.nowPlaying?.track.id}
                    showIcon={Boolean(state.nowPlaying)}
                    rounded="rounded-full"
                    className={cn('h-24 w-24 border-4 border-black/50', pb.isPlaying && 'animate-slow-spin')}
                  />
                  <span className="pointer-events-none absolute left-1/2 top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-black/40 bg-[var(--card)]" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-display text-sm font-semibold">{state.nowPlaying ? state.nowPlaying.track.title : 'Nothing playing'}</p>
                  <p className="mt-0.5 truncate text-xs text-[var(--text-2)]">{state.nowPlaying ? `${state.nowPlaying.track.artist} · ${state.nowPlaying.track.album}` : 'Add songs in the Listening Room.'}</p>
                  <div className="mt-2.5 flex items-center gap-1.5">
                    <button type="button" className="icon-btn h-8 w-8" disabled={!canControl} onClick={() => void sendCommand('prev')} title="Previous song" aria-label="Previous song">
                      <SkipBack size={14} fill="currentColor" />
                    </button>
                    <button type="button" className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-blue-500 text-white shadow-glow transition hover:scale-105 disabled:opacity-40 disabled:hover:scale-100" disabled={!canControl || (!state.nowPlaying && state.queue.filter((q) => q.status === 'queued').length === 0)} onClick={() => void sendCommand(pb.isPlaying ? 'pause' : 'play')} title={pb.isPlaying ? 'Pause room playback' : 'Play room playback'} aria-label={pb.isPlaying ? 'Pause' : 'Play'}>
                      {pb.isPlaying ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" className="ml-0.5" />}
                    </button>
                    <button type="button" className="icon-btn h-8 w-8" disabled={!canControl} onClick={() => void sendCommand('next')} title="Next song" aria-label="Next song">
                      <SkipForward size={14} fill="currentColor" />
                    </button>
                  </div>
                </div>
              </div>

              <div className="mt-5 space-y-3.5">
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-medium text-[var(--text-2)]">Master volume</span>
                    <span className="font-mono text-[var(--text-3)]">{Math.round(shownVol * 100)}%{pb.muted ? ' · muted' : ''}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="button" className="icon-btn h-8 w-8 shrink-0" disabled={!canControl} onClick={() => void sendCommand('mute', !pb.muted)} title={pb.muted ? 'Unmute master output' : 'Mute master output'} aria-label={pb.muted ? 'Unmute' : 'Mute'}>
                      {pb.muted || shownVol === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
                    </button>
                    <input
                      type="range"
                      className="range min-w-0 flex-1"
                      min={0}
                      max={100}
                      step={1}
                      value={Math.round(shownVol * 100)}
                      disabled={!canControl}
                      aria-label="Master volume"
                      onChange={(e) => {
                        const v = Number(e.target.value) / 100;
                        volRef.current = v;
                        setVolDrag(v);
                      }}
                      onPointerUp={commitVol}
                      onTouchEnd={commitVol}
                      onKeyUp={(e) => {
                        if (commitKeys(e)) commitVol();
                      }}
                      style={rangeStyle(shownVol * 100, 0, 100)}
                    />
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-medium text-[var(--text-2)]">Speed / pitch</span>
                    <span className="flex items-center gap-2">
                      <span className="font-mono text-[var(--text-3)]">{shownRate.toFixed(2)}×</span>
                      <button type="button" className="rounded-md bg-[var(--card-2)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-2)] transition hover:text-violet-200 disabled:opacity-40" disabled={!canControl || pb.rate === 1} onClick={() => void sendCommand('rate', 1)} title="Reset to normal speed">
                        1.00×
                      </button>
                    </span>
                  </div>
                  <input
                    type="range"
                    className="range"
                    min={0.5}
                    max={1.5}
                    step={0.01}
                    value={shownRate}
                    disabled={!canControl}
                    aria-label="Playback speed and pitch"
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      rateRef.current = v;
                      setRateDrag(v);
                    }}
                    onPointerUp={commitRate}
                    onTouchEnd={commitRate}
                    onKeyUp={(e) => {
                      if (commitKeys(e)) commitRate();
                    }}
                    style={rangeStyle(shownRate, 0.5, 1.5)}
                  />
                  <p className="mt-1.5 text-[10px] leading-relaxed text-[var(--text-3)]">Turntable-style control: 0.5×–1.5× changes speed and pitch together on the room deck (the room stays synchronized because the server stores the rate).</p>
                </div>
              </div>
              {!canControl && (
                <p className="mt-3 flex items-center gap-1.5 rounded-xl border border-amber-400/20 bg-amber-500/[0.07] px-3 py-2 text-[10px] text-amber-200/85">
                  <Lock size={11} /> Playback control is not granted to you. Ask the host or wait for your battle turn.
                </p>
              )}
            </div>

            {/* Crossfader + fades */}
            <div className="card relative overflow-hidden p-5">
              <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-violet-500/10 to-transparent" aria-hidden="true" />
              <div className="relative">
                <div className="mb-4 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-blue-300">Mixer</p>
                    <h2 className="mt-0.5 font-display text-base font-semibold">Crossfader &amp; transitions</h2>
                  </div>
                  <SlidersHorizontal size={17} className="text-[var(--text-3)]" />
                </div>

                <div className="rounded-2xl border p-4" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                  <div className="mb-3 flex items-center justify-between text-[11px] font-semibold">
                    <button type="button" disabled={!canDj} onClick={() => setXfader(0, true)} className={cn('rounded-lg px-2 py-1 transition disabled:opacity-45', draft.xfader < 0.5 ? 'bg-violet-500/20 text-violet-200' : 'text-[var(--text-2)] hover:bg-[var(--card-2)]')} title="Send only Deck A (room playback)">
                      A · ROOM {aPct}%
                    </button>
                    <button type="button" disabled={!canDj} onClick={() => setXfader(1, true)} className={cn('rounded-lg px-2 py-1 transition disabled:opacity-45', draft.xfader > 0.5 ? 'bg-blue-500/20 text-blue-200' : 'text-[var(--text-2)] hover:bg-[var(--card-2)]')} title="Send only Deck B (cue deck)">
                      {bPct}% CUE · B
                    </button>
                  </div>
                  <input
                    type="range"
                    className="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={draft.xfader}
                    disabled={!canDj}
                    aria-label="Crossfader between Deck A room playback and Deck B cue deck"
                    onChange={(e) => setXfader(Number(e.target.value))}
                    onPointerUp={commitPending}
                    onTouchEnd={commitPending}
                    onKeyUp={(e) => {
                      if (commitKeys(e)) commitPending();
                    }}
                    style={{
                      background: `linear-gradient(to right, #8B5CF6 0%, #8B5CF6 ${Math.max(0, (1 - draft.xfader) * 100 - 4)}%, #3B82F6 ${Math.min(100, (1 - draft.xfader) * 100 + 4)}%, #3B82F6 100%)`,
                      height: 10,
                    }}
                  />
                  <div className="mt-2 flex items-center justify-between text-[10px] text-[var(--text-3)]">
                    <span>Deck A · Room playback</span>
                    <span className="font-mono">{Math.round(draft.xfader * 100)}% cue</span>
                    <span>Deck B · Cue deck</span>
                  </div>
                  <p className="mt-2.5 text-[10px] leading-relaxed text-[var(--text-3)]">
                    {draft.xfader <= 0.01
                      ? 'Deck A is fully open — listeners hear the room playback.'
                      : draft.xfader >= 0.99
                        ? 'Deck B is fully open — only the cue deck reaches the master output.'
                        : `Blending ${aPct}% room playback with ${bPct}% cue deck.`}
                  </p>
                </div>

                <div className="mt-4 rounded-2xl border p-4" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                  <div className="mb-2.5 flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold">Master fade</p>
                    <select className="input !h-8 !w-auto !px-2 !py-0 text-xs" value={fadeSec} onChange={(e) => setFadeSec(Number(e.target.value))} aria-label="Fade duration">
                      {[0.5, 1, 2, 4, 8, 12].map((s) => (
                        <option key={s} value={s}>
                          {s < 1 ? `${s * 1000} ms` : `${s} s`}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" className="btn btn-primary" disabled={!canDj} onClick={() => void fade('in')} title="Fade the master output up over the selected duration">
                      <Volume2 size={15} /> Fade in
                    </button>
                    <button type="button" className="btn btn-secondary" disabled={!canDj} onClick={() => void fade('out')} title="Fade the master output down over the selected duration">
                      <VolumeX size={15} /> Fade out
                    </button>
                  </div>
                  <p className="mt-2.5 text-[10px] leading-relaxed text-[var(--text-3)]">
                    Fades ramp the host’s real master gain smoothly over {fadeSec < 1 ? `${fadeSec * 1000} ms` : `${fadeSec} seconds`}. After a fade out, press Fade in to bring the music back.
                  </p>
                </div>
              </div>
            </div>

            {/* Deck B */}
            <div className={cn('card relative overflow-hidden p-5 transition', draft.xfader <= 0.01 && 'opacity-90')}>
              <div className="mb-4 flex items-center justify-between gap-2">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-blue-300">Deck B · Cue</p>
                  <h2 className="mt-0.5 font-display text-base font-semibold">Cue deck</h2>
                </div>
                <span className={cn('chip', draft.cuePlaying && 'chip-success')}>
                  <span className={cn('h-1.5 w-1.5 rounded-full', draft.cuePlaying ? 'animate-pulse bg-emerald-400' : 'bg-slate-400')} />
                  {draft.cuePlaying ? 'Cue playing' : cueTrack ? 'Cue ready' : 'Empty'}
                </span>
              </div>

              {cueTrack ? (
                <>
                  <div className="flex items-center gap-4">
                    <Artwork url={cueTrack.artworkUrl} seed={`${cueTrack.album}-${cueTrack.artist}`} title={cueTrack.title} trackId={cueTrack.id} className="h-24 w-24 shrink-0" rounded="rounded-2xl" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-display text-sm font-semibold">{cueTrack.title}</p>
                      <p className="mt-0.5 truncate text-xs text-[var(--text-2)]">{cueTrack.artist} · {cueTrack.album}</p>
                      <div className="mt-2.5 flex items-center gap-1.5">
                        <button type="button" className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-cyan-500 text-white shadow-glow transition hover:scale-105 disabled:opacity-40 disabled:hover:scale-100" disabled={!canDj || cueBusy} onClick={() => void cueCommand(draft.cuePlaying ? 'pause' : 'play')} title={draft.cuePlaying ? 'Pause cue deck' : 'Play cue deck'} aria-label={draft.cuePlaying ? 'Pause cue' : 'Play cue'}>
                          {cueBusy ? <Spinner size={14} /> : draft.cuePlaying ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" className="ml-0.5" />}
                        </button>
                        <button type="button" className="icon-btn h-8 w-8" disabled={!canDj || cueBusy} onClick={() => void cueCommand('restart')} title="Restart cue deck from the beginning" aria-label="Restart cue">
                          <RotateCcw size={14} />
                        </button>
                        <span className="ml-1 font-mono text-[11px] text-[var(--text-2)]">{formatTime(cueShown)} / {formatTime(cueDuration)}</span>
                      </div>
                    </div>
                  </div>
                  <div className="mt-4">
                    <input
                      type="range"
                      className="range"
                      min={0}
                      max={Math.max(1000, cueDuration)}
                      step={250}
                      value={Math.max(0, Math.min(Math.max(1000, cueDuration), cueShown))}
                      disabled={!canDj || cueBusy}
                      aria-label="Cue deck position"
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        cueSeekRef.current = v;
                        setCueSeekDrag(v);
                      }}
                      onPointerUp={commitCueSeek}
                      onTouchEnd={commitCueSeek}
                      onKeyUp={(e) => {
                        if (commitKeys(e)) commitCueSeek();
                      }}
                      style={rangeStyle(cueShown, 0, Math.max(1000, cueDuration))}
                    />
                    <p className="mt-1.5 text-[10px] leading-relaxed text-[var(--text-3)]">Deck B loads a second local track and plays it independently. Slide the crossfader toward B to bring it into the mix, or blend the two decks.</p>
                  </div>
                  <div className="mt-4 flex items-center gap-2">
                    <button type="button" className="btn btn-secondary btn-sm flex-1" disabled={!canDj} onClick={() => setPickerOpen(true)}>
                      <FolderOpen size={14} /> Change track
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={!canDj} onClick={() => void clearCue()} title="Clear cue deck">
                      <X size={14} /> Clear
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed px-4 py-8 text-center" style={{ borderColor: 'var(--line-strong)' }}>
                  <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-500/10 text-blue-300">
                    <Disc3 size={26} />
                  </span>
                  <p className="mt-3 font-display text-sm font-semibold">No cue track loaded</p>
                  <p className="mt-1 max-w-[250px] text-xs leading-relaxed text-[var(--text-2)]">Load a second local track onto Deck B to cue it, play it, and blend it with the room playback using the crossfader.</p>
                  <button type="button" className="btn btn-primary btn-sm mt-4" disabled={!canDj} onClick={() => setPickerOpen(true)}>
                    <FolderOpen size={14} /> Load track to Deck B
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* EQ + Effects */}
          <section className="grid gap-5 xl:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
            {/* EQ */}
            <div className="card p-5">
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-violet-300">Tone shaping</p>
                  <h2 className="mt-0.5 font-display text-base font-semibold">5-band equalizer</h2>
                  <p className="mt-0.5 text-[11px] text-[var(--text-2)]">Biquad filters on the real host audio graph. ±12 dB per band.</p>
                </div>
                <button type="button" className="btn btn-secondary btn-sm shrink-0" disabled={!canDj || eqFlat} onClick={resetEq} title="Reset all bands to 0 dB">
                  <RotateCcw size={13} /> Reset EQ
                </button>
              </div>
              <div className="rounded-2xl border px-2 py-4 sm:px-4" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                <div
                  onPointerUp={commitPending}
                  onTouchEnd={commitPending}
                  onKeyUp={(e) => {
                    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) commitPending();
                  }}
                >
                  <div className="flex items-start justify-between gap-1 sm:gap-2">
                    {EQ_BANDS.map((band, i) => {
                      const value = draft.eq.bands[i];
                      return (
                        <div key={band.name} className="flex min-w-0 flex-1 flex-col items-center">
                          <VerticalSlider
                            value={value}
                            min={-12}
                            max={12}
                            step={0.5}
                            onChange={(v) => setBand(i, v)}
                            label={band.freq}
                            display={`${value > 0 ? '+' : ''}${value.toFixed(1)}`}
                            disabled={!canDj}
                            accent={band.accent}
                            onReset={() => resetBand(i)}
                          />
                          <span className="mt-1 truncate text-[10px] font-medium text-[var(--text-2)]">{band.name}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between border-t px-1 pt-2.5 text-[10px] text-[var(--text-3)]" style={{ borderColor: 'var(--line)' }}>
                  <span>−12 dB</span>
                  <span>{eqFlat ? 'Flat response (0 dB)' : 'Drag a fader · double-click to zero it'}</span>
                  <span>+12 dB</span>
                </div>
              </div>
              <p className="mt-3 text-[10px] leading-relaxed text-[var(--text-3)]">EQ settings are shared with the room and applied on the host device. Opening DJ Studio from a phone changes the host’s speakers, not your phone speaker.</p>
            </div>

            {/* Effects rack */}
            <div className="card p-5">
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-blue-300">Color &amp; space</p>
                  <h2 className="mt-0.5 font-display text-base font-semibold">Effects rack</h2>
                  <p className="mt-0.5 text-[11px] text-[var(--text-2)]">Six real-time effects wired into the host’s Web Audio graph. Toggle one on, then shape it.</p>
                </div>
                <button type="button" className="btn btn-secondary btn-sm shrink-0" disabled={!canDj || (!anyEffectOn && JSON.stringify(fx) === JSON.stringify(NEUTRAL_EFFECTS))} onClick={resetEffects} title="Turn off and reset all effects">
                  <RotateCcw size={13} /> Reset FX
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
                {/* Echo */}
                <div className={cn('rounded-2xl border p-3.5 transition', fx.echo.enabled ? 'border-violet-400/40 bg-violet-500/[0.06]' : '')} style={!fx.echo.enabled ? { borderColor: 'var(--line)', background: 'var(--bg-soft)' } : undefined}>
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <p className="flex items-center gap-2 text-xs font-semibold">
                      <span className="h-2 w-2 rounded-full bg-violet-400" /> Echo / Delay
                    </p>
                    <Toggle checked={fx.echo.enabled} disabled={!canDj} onChange={(v) => patchEffects((e) => ({ ...e, echo: { ...e.echo, enabled: v } }), true)} label="Echo enabled" />
                  </div>
                  <div className="space-y-3">
                    <FxSlider label="Mix" value={fx.echo.mix} min={0} max={0.8} step={0.01} display={`${Math.round(fx.echo.mix * 100)}%`} disabled={!canDj} onChange={(v) => patchEffects((e) => ({ ...e, echo: { ...e.echo, mix: v } }))} onCommit={commitPending} />
                    <FxSlider label="Delay time" value={fx.echo.time} min={0.05} max={0.75} step={0.01} display={`${Math.round(fx.echo.time * 1000)} ms`} disabled={!canDj} onChange={(v) => patchEffects((e) => ({ ...e, echo: { ...e.echo, time: v } }))} onCommit={commitPending} />
                    <FxSlider label="Feedback" value={fx.echo.feedback} min={0} max={0.75} step={0.01} display={`${Math.round(fx.echo.feedback * 100)}%`} disabled={!canDj} onChange={(v) => patchEffects((e) => ({ ...e, echo: { ...e.echo, feedback: v } }))} onCommit={commitPending} />
                  </div>
                </div>

                {/* Reverb */}
                <div className={cn('rounded-2xl border p-3.5 transition', fx.reverb.enabled ? 'border-blue-400/40 bg-blue-500/[0.06]' : '')} style={!fx.reverb.enabled ? { borderColor: 'var(--line)', background: 'var(--bg-soft)' } : undefined}>
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <p className="flex items-center gap-2 text-xs font-semibold">
                      <span className="h-2 w-2 rounded-full bg-blue-400" /> Reverb
                    </p>
                    <Toggle checked={fx.reverb.enabled} disabled={!canDj} onChange={(v) => patchEffects((e) => ({ ...e, reverb: { ...e.reverb, enabled: v } }), true)} label="Reverb enabled" />
                  </div>
                  <div className="space-y-3">
                    <FxSlider label="Mix" value={fx.reverb.mix} min={0} max={0.8} step={0.01} display={`${Math.round(fx.reverb.mix * 100)}%`} disabled={!canDj} onChange={(v) => patchEffects((e) => ({ ...e, reverb: { ...e.reverb, mix: v } }))} onCommit={commitPending} />
                    <FxSlider label="Decay" value={fx.reverb.decay} min={0.3} max={4} step={0.1} display={`${fx.reverb.decay.toFixed(1)} s`} disabled={!canDj} onChange={(v) => patchEffects((e) => ({ ...e, reverb: { ...e.reverb, decay: v } }))} onCommit={commitPending} />
                  </div>
                  <p className="mt-3 text-[10px] leading-relaxed text-[var(--text-3)]">Convolution reverb with a locally generated impulse response.</p>
                </div>

                {/* Low-pass */}
                <div className={cn('rounded-2xl border p-3.5 transition', fx.lowpass.enabled ? 'border-emerald-400/40 bg-emerald-500/[0.06]' : '')} style={!fx.lowpass.enabled ? { borderColor: 'var(--line)', background: 'var(--bg-soft)' } : undefined}>
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <p className="flex items-center gap-2 text-xs font-semibold">
                      <span className="h-2 w-2 rounded-full bg-emerald-400" /> Low-pass filter
                    </p>
                    <Toggle checked={fx.lowpass.enabled} disabled={!canDj} onChange={(v) => patchEffects((e) => ({ ...e, lowpass: { ...e.lowpass, enabled: v } }), true)} label="Low-pass enabled" />
                  </div>
                  <div className="space-y-3">
                    <FxSlider label="Cutoff frequency" value={fx.lowpass.freq} min={150} max={16000} step={50} display={formatHz(fx.lowpass.freq)} disabled={!canDj} onChange={(v) => patchEffects((e) => ({ ...e, lowpass: { ...e.lowpass, freq: v } }))} onCommit={commitPending} />
                  </div>
                  <p className="mt-3 text-[10px] leading-relaxed text-[var(--text-3)]">Cuts highs above the cutoff — muffled, underwater or warm lo-fi tone.</p>
                </div>

                {/* High-pass */}
                <div className={cn('rounded-2xl border p-3.5 transition', fx.highpass.enabled ? 'border-cyan-400/40 bg-cyan-500/[0.06]' : '')} style={!fx.highpass.enabled ? { borderColor: 'var(--line)', background: 'var(--bg-soft)' } : undefined}>
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <p className="flex items-center gap-2 text-xs font-semibold">
                      <span className="h-2 w-2 rounded-full bg-cyan-400" /> High-pass filter
                    </p>
                    <Toggle checked={fx.highpass.enabled} disabled={!canDj} onChange={(v) => patchEffects((e) => ({ ...e, highpass: { ...e.highpass, enabled: v } }), true)} label="High-pass enabled" />
                  </div>
                  <div className="space-y-3">
                    <FxSlider label="Cutoff frequency" value={fx.highpass.freq} min={20} max={6000} step={10} display={formatHz(fx.highpass.freq)} disabled={!canDj} onChange={(v) => patchEffects((e) => ({ ...e, highpass: { ...e.highpass, freq: v } }))} onCommit={commitPending} />
                  </div>
                  <p className="mt-3 text-[10px] leading-relaxed text-[var(--text-3)]">Cuts bass below the cutoff — thin, telephone or build-up sweep.</p>
                </div>

                {/* Distortion */}
                <div className={cn('rounded-2xl border p-3.5 transition', fx.distortion.enabled ? 'border-amber-400/40 bg-amber-500/[0.06]' : '')} style={!fx.distortion.enabled ? { borderColor: 'var(--line)', background: 'var(--bg-soft)' } : undefined}>
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <p className="flex items-center gap-2 text-xs font-semibold">
                      <span className="h-2 w-2 rounded-full bg-amber-400" /> Distortion
                    </p>
                    <Toggle checked={fx.distortion.enabled} disabled={!canDj} onChange={(v) => patchEffects((e) => ({ ...e, distortion: { ...e.distortion, enabled: v } }), true)} label="Distortion enabled" />
                  </div>
                  <div className="space-y-3">
                    <FxSlider label="Drive" value={fx.distortion.drive} min={0} max={1} step={0.01} display={`${Math.round(fx.distortion.drive * 100)}%`} disabled={!canDj} onChange={(v) => patchEffects((e) => ({ ...e, distortion: { ...e.distortion, drive: v } }))} onCommit={commitPending} />
                    <FxSlider label="Mix" value={fx.distortion.mix} min={0} max={0.8} step={0.01} display={`${Math.round(fx.distortion.mix * 100)}%`} disabled={!canDj} onChange={(v) => patchEffects((e) => ({ ...e, distortion: { ...e.distortion, mix: v } }))} onCommit={commitPending} />
                  </div>
                  <p className="mt-3 text-[10px] leading-relaxed text-[var(--text-3)]">Waveshaper saturation, blended with the dry signal.</p>
                </div>

                {/* Chorus */}
                <div className={cn('rounded-2xl border p-3.5 transition', fx.chorus.enabled ? 'border-pink-400/40 bg-pink-500/[0.06]' : '')} style={!fx.chorus.enabled ? { borderColor: 'var(--line)', background: 'var(--bg-soft)' } : undefined}>
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <p className="flex items-center gap-2 text-xs font-semibold">
                      <span className="h-2 w-2 rounded-full bg-pink-400" /> Chorus
                    </p>
                    <Toggle checked={fx.chorus.enabled} disabled={!canDj} onChange={(v) => patchEffects((e) => ({ ...e, chorus: { ...e.chorus, enabled: v } }), true)} label="Chorus enabled" />
                  </div>
                  <div className="space-y-3">
                    <FxSlider label="Mix" value={fx.chorus.mix} min={0} max={0.8} step={0.01} display={`${Math.round(fx.chorus.mix * 100)}%`} disabled={!canDj} onChange={(v) => patchEffects((e) => ({ ...e, chorus: { ...e.chorus, mix: v } }))} onCommit={commitPending} />
                    <FxSlider label="Rate" value={fx.chorus.rate} min={0.1} max={5} step={0.05} display={`${fx.chorus.rate.toFixed(2)} Hz`} disabled={!canDj} onChange={(v) => patchEffects((e) => ({ ...e, chorus: { ...e.chorus, rate: v } }))} onCommit={commitPending} />
                    <FxSlider label="Depth" value={fx.chorus.depth} min={0} max={1} step={0.01} display={`${Math.round(fx.chorus.depth * 100)}%`} disabled={!canDj} onChange={(v) => patchEffects((e) => ({ ...e, chorus: { ...e.chorus, depth: v } }))} onCommit={commitPending} />
                  </div>
                  <p className="mt-3 text-[10px] leading-relaxed text-[var(--text-3)]">Modulated delay voice that widens and thickens the mix.</p>
                </div>
              </div>
            </div>
          </section>

          {/* Presets */}
          <section className="card p-5">
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fuchsia-300">Your sound</p>
                <h2 className="mt-0.5 font-display text-base font-semibold">DJ presets</h2>
                <p className="mt-0.5 text-[11px] text-[var(--text-2)]">Presets save your EQ curve and effects rack to your profile. Crossfader, speed and cue deck are not stored in presets.</p>
              </div>
              <button type="button" className="btn btn-primary shrink-0" disabled={!canDj} onClick={() => { setPresetName(''); setSaveOpen(true); }}>
                <Save size={15} /> Save current mix
              </button>
            </div>
            {presets.length === 0 ? (
              <div className="rounded-2xl border border-dashed px-4 py-7 text-center" style={{ borderColor: 'var(--line-strong)' }}>
                <p className="text-sm font-medium">No presets saved yet</p>
                <p className="mt-1 text-xs text-[var(--text-2)]">Dial in an EQ and effects combination you like, then save it here to recall it instantly in any room.</p>
              </div>
            ) : (
              <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                {presets.map((preset) => {
                  const on = Object.values(preset.effects || {}).filter((e) => e.enabled).length;
                  const shaped = (preset.eq?.bands || []).filter((b) => b !== 0).length;
                  return (
                    <div key={preset.id} className="flex items-center gap-3 rounded-2xl border p-3" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-fuchsia-500/12 text-fuchsia-300">
                        <Save size={16} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{preset.name}</p>
                        <p className="mt-0.5 text-[10px] text-[var(--text-2)]">
                          {shaped} EQ bands shaped · {on} effect{on === 1 ? '' : 's'} on
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button type="button" className="btn btn-secondary btn-sm !px-2.5" disabled={!canDj || presetBusy} onClick={() => void loadPreset(preset)} title={`Load preset ${preset.name}`}>
                          Load
                        </button>
                        <button type="button" className="icon-btn h-8 w-8 hover:!text-rose-300" disabled={presetBusy} onClick={() => void deletePreset(preset)} title={`Delete preset ${preset.name}`} aria-label={`Delete preset ${preset.name}`}>
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {!canDj && <p className="mt-3 flex items-center gap-1.5 text-[10px] text-[var(--text-3)]"><Lock size={11} /> Saving and loading presets needs DJ permission so your mix changes actually reach the host output.</p>}
          </section>
        </div>
      </main>

      <CueTrackPicker open={pickerOpen} onClose={() => setPickerOpen(false)} />

      <Modal
        open={saveOpen}
        onClose={() => setSaveOpen(false)}
        title="Save DJ preset"
        subtitle="Stores the current EQ and effects rack in your local profile."
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setSaveOpen(false)} disabled={presetBusy}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void savePreset()} disabled={presetBusy || !presetName.trim()}>
              {presetBusy ? <Spinner size={15} /> : <Save size={15} />} Save preset
            </button>
          </>
        }
      >
        <label className="label" htmlFor="preset-name">
          Preset name
        </label>
        <input id="preset-name" className="input" value={presetName} onChange={(e) => setPresetName(e.target.value)} maxLength={40} placeholder="e.g. Warm Rooftop Bass" autoFocus onKeyDown={(e) => { if (e.key === 'Enter') void savePreset(); }} />
        <div className="mt-4 flex flex-wrap gap-1.5">
          {(draft.eq.bands || []).map((b, i) => (
            <span key={i} className="chip !py-0.5 text-[10px]">{EQ_BANDS[i].freq} {b > 0 ? '+' : ''}{b.toFixed(1)} dB</span>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {Object.entries(draft.effects).map(([key, fxState]) => (
            <span key={key} className={cn('chip !py-0.5 text-[10px]', fxState.enabled ? 'chip-accent' : 'opacity-45')}>{key}{fxState.enabled ? ' on' : ' off'}</span>
          ))}
        </div>
      </Modal>
    </div>
  );
}
