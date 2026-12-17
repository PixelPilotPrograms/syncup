import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Clock3,
  DoorOpen,
  Headphones,
  History as HistoryIcon,
  Music2,
  Play,
  Radio,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import type { HistoryEntry, Track } from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { cn, formatTime, roomTheme, timeAgo } from '../lib/format';
import { usePlayer } from '../state/player';
import { useToast } from '../state/toast';
import { Artwork, ConfirmDialog, EmptyState, PageHeader, Spinner } from '../components/ui';

function dayLabel(ts: number): string {
  const date = new Date(ts);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((today - day) / 86_400_000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return date.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric', year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

type Filter = 'all' | 'rooms' | 'local';

export default function HistoryPage() {
  const player = usePlayer();
  const { toast } = useToast();
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [trackMap, setTrackMap] = useState<Map<number, Track>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [clearOpen, setClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const [hist, lib] = await Promise.all([
        api<{ history: HistoryEntry[] }>('/api/history?limit=200'),
        api<{ tracks: Track[] }>('/api/tracks?sort=title'),
      ]);
      setHistory(hist.history);
      setTrackMap(new Map(lib.tracks.map((t) => [t.id, t])));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const stats = useMemo(() => {
    const roomPlays = history.filter((h) => h.source !== 'local').length;
    const artists = new Set(history.map((h) => h.artist)).size;
    return { total: history.length, roomPlays, solo: history.length - roomPlays, artists };
  }, [history]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return history.filter((h) => {
      const isLocal = h.source === 'local';
      if (filter === 'rooms' && isLocal) return false;
      if (filter === 'local' && !isLocal) return false;
      if (!q) return true;
      return [h.trackTitle, h.artist, h.album, h.roomName || '', h.roomCode || ''].some((v) => v.toLowerCase().includes(q));
    });
  }, [history, filter, search]);

  const groups = useMemo(() => {
    const out: { label: string; entries: HistoryEntry[] }[] = [];
    for (const entry of filtered) {
      const label = dayLabel(entry.playedAt);
      const last = out[out.length - 1];
      if (last && last.label === label) last.entries.push(entry);
      else out.push({ label, entries: [entry] });
    }
    return out;
  }, [filtered]);

  const clearHistory = async () => {
    if (clearing) return;
    setClearing(true);
    try {
      await api('/api/history', { method: 'DELETE' });
      setHistory([]);
      toast('Listening history cleared.', 'success');
      setClearOpen(false);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setClearing(false);
    }
  };

  const playEntry = (entry: HistoryEntry) => {
    const track = entry.trackId ? trackMap.get(entry.trackId) : undefined;
    if (!track) {
      toast('That track is no longer in the local library.', 'info');
      return;
    }
    player.playQueue([track], 0);
  };

  return (
    <div className="page space-y-6">
      <PageHeader
        eyebrow="Your listening"
        title="Listening History"
        subtitle="Songs played during room sessions and solo listening, stored only in this host’s local database."
        actions={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => void load()}>
              <RefreshCw size={15} /> Refresh
            </button>
            <button type="button" className="btn btn-secondary hover:!border-rose-400/40 hover:!text-rose-300" disabled={history.length === 0} onClick={() => setClearOpen(true)}>
              <Trash2 size={15} /> Clear history
            </button>
          </>
        }
      />

      {loading ? (
        <div className="flex min-h-[40vh] items-center justify-center">
          <Spinner size={26} className="text-violet-400" />
        </div>
      ) : error ? (
        <EmptyState icon={HistoryIcon} title="Could not load your history" description={error} action={<button type="button" className="btn btn-primary" onClick={() => { setLoading(true); void load(); }}>Try again</button>} />
      ) : history.length === 0 ? (
        <EmptyState
          icon={HistoryIcon}
          title="Nothing played yet"
          description="Play a song from your library or join a listening room. Every track that plays will be recorded here on this host."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Link to="/library" className="btn btn-primary">
                <Music2 size={15} /> Open Music Library
              </Link>
              <Link to="/rooms" className="btn btn-secondary">
                <DoorOpen size={15} /> Discover Rooms
              </Link>
            </div>
          }
        />
      ) : (
        <>
          {/* Stats */}
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: 'Total plays', value: stats.total, icon: HistoryIcon, tone: 'text-violet-300 bg-violet-500/10' },
              { label: 'Played in rooms', value: stats.roomPlays, icon: Radio, tone: 'text-blue-300 bg-blue-500/10' },
              { label: 'Solo listening', value: stats.solo, icon: Headphones, tone: 'text-fuchsia-300 bg-fuchsia-500/10' },
              { label: 'Different artists', value: stats.artists, icon: Music2, tone: 'text-emerald-300 bg-emerald-500/10' },
            ].map(({ label, value, icon: Icon, tone }) => (
              <div key={label} className="card-soft flex items-center gap-3 p-4">
                <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', tone)}>
                  <Icon size={18} />
                </span>
                <div className="min-w-0">
                  <p className="font-display text-2xl font-bold leading-none">{value}</p>
                  <p className="mt-1 truncate text-[11px] text-[var(--text-2)]">{label}</p>
                </div>
              </div>
            ))}
          </section>

          {/* Filters */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex gap-1.5 rounded-2xl border p-1.5" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
              {(
                [
                  { id: 'all' as const, label: 'All plays', count: history.length },
                  { id: 'rooms' as const, label: 'Rooms', count: stats.roomPlays },
                  { id: 'local' as const, label: 'Solo', count: stats.solo },
                ]
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setFilter(t.id)}
                  className={cn('inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition', filter === t.id ? 'bg-gradient-to-r from-violet-500 to-blue-500 text-white shadow-glow' : 'text-[var(--text-2)] hover:bg-[var(--card-2)] hover:text-[var(--text)]')}
                >
                  {t.label}
                  <span className={cn('rounded-full px-1.5 py-0.5 text-[10px] font-bold', filter === t.id ? 'bg-white/20 text-white' : 'bg-[var(--card-2)] text-[var(--text-3)]')}>{t.count}</span>
                </button>
              ))}
            </div>
            <div className="relative w-full sm:max-w-xs">
              <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-3)]" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} className="input pl-10" placeholder="Search songs, artists or rooms…" aria-label="Search listening history" />
            </div>
          </div>

          {groups.length === 0 ? (
            <EmptyState
              icon={Search}
              title="No plays match"
              description="Try a different search, or clear the filter to see every song in your history."
              action={
                <button type="button" className="btn btn-secondary" onClick={() => { setSearch(''); setFilter('all'); }}>
                  Clear filters
                </button>
              }
            />
          ) : (
            <div className="space-y-6">
              {groups.map((group) => (
                <section key={group.label}>
                  <h2 className="mb-2.5 flex items-center gap-2 px-1 font-display text-sm font-semibold text-[var(--text-2)]">
                    <Clock3 size={14} className="text-[var(--text-3)]" /> {group.label}
                  </h2>
                  <div className="card overflow-hidden">
                    {group.entries.map((entry) => {
                      const isLocal = entry.source === 'local';
                      const theme = roomTheme(entry.roomTheme);
                      const track = entry.trackId ? trackMap.get(entry.trackId) : undefined;
                      const active = Boolean(track && player.current?.id === track.id);
                      return (
                        <div key={entry.id} className="flex items-center gap-3 border-b px-3 py-2.5 transition last:border-b-0 hover:bg-[var(--card-2)] sm:px-4" style={{ borderColor: 'var(--line)' }}>
                          <div className="relative shrink-0">
                            <Artwork url={entry.artworkUrl} seed={`${entry.album}-${entry.artist}`} title={entry.trackTitle} trackId={entry.trackId ?? undefined} className="h-11 w-11" rounded="rounded-xl" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className={cn('truncate text-sm font-semibold', active && 'text-violet-300')}>{entry.trackTitle}</p>
                            <p className="truncate text-xs text-[var(--text-2)]">
                              {entry.artist}
                              {entry.album ? ` · ${entry.album}` : ''}
                            </p>
                          </div>
                          <div className="hidden min-w-0 max-w-[190px] flex-1 sm:block">
                            {isLocal ? (
                              <span className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-medium text-[var(--text-2)]" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                                <Headphones size={11} /> Solo listening
                              </span>
                            ) : (
                              <Link to={entry.roomCode ? `/room/${entry.roomCode}` : '/rooms'} className={cn('inline-flex max-w-full items-center gap-1.5 rounded-full border border-white/10 px-2.5 py-1 text-[10px] font-semibold text-white transition hover:brightness-110', theme.gradient)} title={entry.roomName ? `From room “${entry.roomName}”` : 'From a room session'}>
                                <Radio size={11} className="shrink-0" />
                                <span className="truncate">{entry.roomName || 'Room session'}</span>
                              </Link>
                            )}
                          </div>
                          <div className="hidden w-[92px] shrink-0 text-right md:block">
                            <p className="text-[11px] text-[var(--text-2)]">{timeAgo(entry.playedAt)}</p>
                            <p className="text-[10px] text-[var(--text-3)]">{formatTime(entry.durationMs)}</p>
                          </div>
                          <button
                            type="button"
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition hover:border-violet-400/60 hover:bg-violet-500/15 hover:text-violet-200 disabled:cursor-not-allowed disabled:opacity-35"
                            style={{ borderColor: 'var(--line)' }}
                            disabled={!track}
                            onClick={() => playEntry(entry)}
                            title={track ? `Play ${entry.trackTitle} now` : 'This track is no longer in the local library'}
                            aria-label={`Play ${entry.trackTitle}`}
                          >
                            <Play size={14} fill="currentColor" className="ml-0.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border p-4" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
            <p className="text-xs leading-relaxed text-[var(--text-2)]">History is kept locally on this host (latest 200 plays here). Clearing it does not delete your music, playlists or rooms.</p>
            <Link to="/library" className="inline-flex items-center gap-1 text-xs font-semibold text-violet-300 transition hover:text-violet-200">
              Back to library <ArrowRight size={13} />
            </Link>
          </div>
        </>
      )}

      <ConfirmDialog
        open={clearOpen}
        title="Clear your listening history?"
        message="This removes all solo and room plays from your history on this host. Your music library, playlists and room records are not affected. This cannot be undone."
        confirmLabel={clearing ? 'Clearing…' : 'Clear history'}
        danger
        busy={clearing}
        onCancel={() => setClearOpen(false)}
        onConfirm={() => void clearHistory()}
      />
    </div>
  );
}
