import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { RepeatMode, Track } from '../../shared/types';
import { audioEngine } from '../audio/AudioEngine';
import { api } from '../lib/api';
import { useAuth } from './auth';
import { useToast } from './toast';

type PlayerContextValue = {
  queue: Track[];
  index: number;
  current: Track | null;
  isPlaying: boolean;
  positionMs: number;
  durationMs: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  crossfadeSec: number;
  loading: boolean;
  error: string | null;
  playQueue: (tracks: Track[], startIndex?: number) => void;
  playTrack: (track: Track) => void;
  togglePlay: () => void;
  next: () => void;
  prev: () => void;
  seek: (ms: number) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  setCrossfade: (seconds: number) => void;
  addToQueue: (track: Track) => void;
  stop: () => void;
};

const PlayerContext = createContext<PlayerContextValue | null>(null);

function shuffleCopy<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export function PlayerProvider({ children }: { children: ReactNode }) {
  const { user, settings } = useAuth();
  const { toast } = useToast();

  const [queue, setQueue] = useState<Track[]>([]);
  const [index, setIndex] = useState(0);
  const [current, setCurrent] = useState<Track | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [positionMs, setPositionMs] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const [volume, setVolumeState] = useState(0.85);
  const [muted, setMutedState] = useState(false);
  const [shuffle, setShuffleState] = useState(false);
  const [repeat, setRepeatState] = useState<RepeatMode>('off');
  const [crossfadeSec, setCrossfadeState] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const queueRef = useRef<Track[]>([]);
  const indexRef = useRef(0);
  const currentRef = useRef<Track | null>(null);
  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);
  const shuffleRef = useRef(false);
  const repeatRef = useRef<RepeatMode>('off');
  const crossfadeRef = useRef(0);
  const wantPlayingRef = useRef(false);
  const userRef = useRef(user);
  const toastRef = useRef(toast);
  const nextRef = useRef<(auto: boolean) => void>(() => undefined);

  userRef.current = user;
  toastRef.current = toast;

  const loadInternal = useCallback(async (track: Track, nextIndex: number, nextQueue: Track[], autoplay = true, startAtMs = 0): Promise<boolean> => {
    queueRef.current = nextQueue;
    setQueue(nextQueue);
    indexRef.current = nextIndex;
    setIndex(nextIndex);
    currentRef.current = track;
    setCurrent(track);
    setDurationMs(track.durationMs || 0);
    setPositionMs(startAtMs);
    setError(null);
    setLoading(true);
    wantPlayingRef.current = autoplay;
    let ok = false;
    try {
      ok = await audioEngine.localLoad(track, {
        autoplay,
        crossfadeSec: autoplay ? crossfadeRef.current : 0,
        startAtMs,
      });
    } catch {
      ok = false;
    }
    setLoading(false);
    if (!ok) {
      setIsPlaying(false);
      return false;
    }
    setIsPlaying(autoplay && audioEngine.isLocalPlaying());
    if (autoplay && userRef.current) {
      void api('/api/history/local', { method: 'POST', body: { trackId: track.id } }).catch(() => undefined);
    }
    return true;
  }, []);

  const playQueue = useCallback(
    (tracks: Track[], startIndex = 0) => {
      if (!tracks.length) return;
      const safeIndex = clamp(Math.floor(startIndex), 0, tracks.length - 1);
      const selected = tracks[safeIndex];
      if (shuffleRef.current && tracks.length > 1) {
        const rest = tracks.filter((_, i) => i !== safeIndex);
        const ordered = [selected, ...shuffleCopy(rest)];
        void loadInternal(selected, 0, ordered, true);
      } else {
        void loadInternal(selected, safeIndex, tracks, true);
      }
    },
    [loadInternal],
  );

  const playTrack = useCallback(
    (track: Track) => {
      void loadInternal(track, 0, [track], true);
    },
    [loadInternal],
  );

  const goNext = useCallback(
    (auto = false) => {
      const q = queueRef.current;
      const idx = indexRef.current;
      const rep = repeatRef.current;
      const cur = currentRef.current;
      if (!q.length || !cur) return;
      if (auto && rep === 'one') {
        audioEngine.localSeek(0);
        setPositionMs(0);
        wantPlayingRef.current = true;
        void audioEngine.localPlay().then((ok) => setIsPlaying(ok && audioEngine.isLocalPlaying()));
        return;
      }
      let nextIndex = idx + 1;
      if (nextIndex >= q.length) {
        if (rep === 'all') nextIndex = 0;
        else {
          audioEngine.localPause();
          wantPlayingRef.current = false;
          setIsPlaying(false);
          setPositionMs(0);
          audioEngine.localSeek(0);
          return;
        }
      }
      void loadInternal(q[nextIndex], nextIndex, q, true);
    },
    [loadInternal],
  );
  nextRef.current = goNext;

  const next = useCallback(() => goNext(false), [goNext]);

  const prev = useCallback(() => {
    const q = queueRef.current;
    const cur = currentRef.current;
    if (!q.length || !cur) return;
    if (audioEngine.getLocalPositionMs() > 3000) {
      audioEngine.localSeek(0);
      setPositionMs(0);
      return;
    }
    let prevIndex = indexRef.current - 1;
    if (prevIndex < 0) prevIndex = repeatRef.current === 'all' ? q.length - 1 : 0;
    void loadInternal(q[prevIndex], prevIndex, q, true);
  }, [loadInternal]);

  const togglePlay = useCallback(() => {
    if (!currentRef.current) return;
    if (audioEngine.isLocalPlaying()) {
      audioEngine.localPause();
      wantPlayingRef.current = false;
      setIsPlaying(false);
      return;
    }
    wantPlayingRef.current = true;
    setError(null);
    setLoading(true);
    void audioEngine
      .localPlay()
      .then((ok) => {
        setIsPlaying(ok && audioEngine.isLocalPlaying());
      })
      .finally(() => setLoading(false));
  }, []);

  const seek = useCallback((ms: number) => {
    const duration = durationMs || audioEngine.getLocalDurationMs() || currentRef.current?.durationMs || 0;
    const target = clamp(ms, 0, duration > 0 ? duration - 20 : ms);
    audioEngine.localSeek(target);
    setPositionMs(target);
  }, [durationMs]);

  const setVolume = useCallback((value: number) => {
    const v = clamp(value, 0, 1);
    volumeRef.current = v;
    setVolumeState(v);
    audioEngine.localSetVolume(v, mutedRef.current);
    try {
      localStorage.setItem('syncup_volume', String(v));
    } catch {
      // ignore
    }
  }, []);

  const toggleMute = useCallback(() => {
    const nextMuted = !mutedRef.current;
    mutedRef.current = nextMuted;
    setMutedState(nextMuted);
    audioEngine.localSetVolume(volumeRef.current, nextMuted);
  }, []);

  const toggleShuffle = useCallback(() => {
    const nextShuffle = !shuffleRef.current;
    shuffleRef.current = nextShuffle;
    setShuffleState(nextShuffle);
    const q = queueRef.current;
    if (nextShuffle && q.length > 2) {
      const idx = indexRef.current;
      const head = q.slice(0, idx + 1);
      const tail = shuffleCopy(q.slice(idx + 1));
      const reordered = [...head, ...tail];
      queueRef.current = reordered;
      setQueue(reordered);
    }
  }, []);

  const cycleRepeat = useCallback(() => {
    const nextMode: RepeatMode = repeatRef.current === 'off' ? 'all' : repeatRef.current === 'all' ? 'one' : 'off';
    repeatRef.current = nextMode;
    setRepeatState(nextMode);
  }, []);

  const setCrossfade = useCallback((seconds: number) => {
    const value = Math.round(clamp(seconds, 0, 12));
    crossfadeRef.current = value;
    setCrossfadeState(value);
    try {
      localStorage.setItem('syncup_crossfade', String(value));
    } catch {
      // ignore
    }
  }, []);

  const addToQueue = useCallback(
    (track: Track) => {
      const q = queueRef.current;
      if (!currentRef.current) {
        void loadInternal(track, 0, [track], true);
        return;
      }
      const nextQueue = [...q, track];
      queueRef.current = nextQueue;
      setQueue(nextQueue);
    },
    [loadInternal],
  );

  const stop = useCallback(() => {
    audioEngine.localStop();
    wantPlayingRef.current = false;
    queueRef.current = [];
    currentRef.current = null;
    indexRef.current = 0;
    setQueue([]);
    setIndex(0);
    setCurrent(null);
    setIsPlaying(false);
    setPositionMs(0);
    setDurationMs(0);
    setLoading(false);
    setError(null);
  }, []);

  // Load volume / crossfade preferences when the active profile changes.
  const userId = user?.id || null;
  useEffect(() => {
    if (!userId) return;
    let storedVolume: number | null = null;
    let storedCrossfade: number | null = null;
    try {
      const rawVolume = localStorage.getItem('syncup_volume');
      if (rawVolume !== null) storedVolume = Number(rawVolume);
      const rawCrossfade = localStorage.getItem('syncup_crossfade');
      if (rawCrossfade !== null) storedCrossfade = Number(rawCrossfade);
    } catch {
      // ignore
    }
    const initialVolume = clamp(storedVolume !== null && Number.isFinite(storedVolume) ? storedVolume : settings.audio.defaultVolume, 0, 1);
    const initialCrossfade = Math.round(clamp(storedCrossfade !== null && Number.isFinite(storedCrossfade) ? storedCrossfade : settings.audio.defaultCrossfadeSec, 0, 12));
    volumeRef.current = initialVolume;
    setVolumeState(initialVolume);
    crossfadeRef.current = initialCrossfade;
    setCrossfadeState(initialCrossfade);
    mutedRef.current = false;
    setMutedState(false);
    audioEngine.localSetVolume(initialVolume, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // Stop local playback on sign-out.
  useEffect(() => {
    if (!userId) {
      audioEngine.localStop();
      wantPlayingRef.current = false;
      queueRef.current = [];
      currentRef.current = null;
      indexRef.current = 0;
      setQueue([]);
      setCurrent(null);
      setIsPlaying(false);
      setPositionMs(0);
      setDurationMs(0);
    }
  }, [userId]);

  // Engine events.
  useEffect(() => {
    const offEnded = audioEngine.on('ended', (info) => {
      if (info.mode === 'local') nextRef.current(true);
    });
    const offError = audioEngine.on('error', (info) => {
      if (info.mode !== 'local') return;
      setError(info.message);
      setIsPlaying(false);
      toastRef.current(info.message, 'error');
    });
    const offBlocked = audioEngine.on('blocked', (info) => {
      if (info.mode !== 'local') return;
      toastRef.current('Tap anywhere on the page to allow audio, then press play.', 'warning', 4200);
    });
    return () => {
      offEnded();
      offError();
      offBlocked();
    };
  }, []);

  // Local progress polling.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!currentRef.current) return;
      const pos = audioEngine.getLocalPositionMs();
      if (audioEngine.isLocalPlaying() || audioEngine.modeNow() === 'local') setPositionMs(pos);
      const dur = audioEngine.getLocalDurationMs();
      if (dur > 0) setDurationMs(dur);
      if (wantPlayingRef.current) {
        const actual = audioEngine.isLocalPlaying();
        setIsPlaying((prev) => (prev === actual ? prev : actual));
        if (actual) setError(null);
      }
    }, 300);
    return () => window.clearInterval(timer);
  }, []);

  const value = useMemo<PlayerContextValue>(
    () => ({
      queue,
      index,
      current,
      isPlaying,
      positionMs,
      durationMs,
      volume,
      muted,
      shuffle,
      repeat,
      crossfadeSec,
      loading,
      error,
      playQueue,
      playTrack,
      togglePlay,
      next,
      prev,
      seek,
      setVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
      setCrossfade,
      addToQueue,
      stop,
    }),
    [queue, index, current, isPlaying, positionMs, durationMs, volume, muted, shuffle, repeat, crossfadeSec, loading, error, playQueue, playTrack, togglePlay, next, prev, seek, setVolume, toggleMute, toggleShuffle, cycleRepeat, setCrossfade, addToQueue, stop],
  );

  return <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>;
}

export function usePlayer(): PlayerContextValue {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error('usePlayer must be used inside PlayerProvider');
  return ctx;
}
