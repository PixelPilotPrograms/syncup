import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ListMusic,
  Music2,
  Pencil,
  Play,
  Plus,
  Search,
  Shuffle,
  Trash2,
  X,
} from 'lucide-react';
import type { Playlist, Track } from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { cn, formatLongDuration, formatTime, ROOM_THEME_LIST, roomTheme } from '../lib/format';
import { usePlayer } from '../state/player';
import { useToast } from '../state/toast';
import { Artwork, ConfirmDialog, EmptyState, Modal, PageHeader, PageLoading, Spinner } from '../components/ui';

type PlaylistFormState = { name: string; description: string; coverTheme: string };

function PlaylistFormModal({
  open,
  heading,
  initial,
  busy,
  onClose,
  onSubmit,
}: {
  open: boolean;
  heading: string;
  initial: PlaylistFormState;
  busy: boolean;
  onClose: () => void;
  onSubmit: (form: PlaylistFormState) => void;
}) {
  const [form, setForm] = useState<PlaylistFormState>(initial);
  useEffect(() => {
    if (open) setForm(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial.name, initial.description, initial.coverTheme]);
  const selectedTheme = roomTheme(form.coverTheme);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={heading}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={() => onSubmit(form)} disabled={busy || !form.name.trim()}>
            {busy ? <Spinner size={15} /> : null} Save playlist
          </button>
        </>
      }
    >
      <div className="grid gap-5 sm:grid-cols-[120px_minmax(0,1fr)]">
        <div className="mx-auto w-28 sm:mx-0">
          <Artwork theme={form.coverTheme} seed={form.name || 'new playlist'} showIcon={false} className="w-full rounded-2xl shadow-lift" />
          <div className="mt-2 flex h-1.5 w-full items-center justify-center gap-1">
            <span className="h-1 w-6 rounded-full" style={{ background: selectedTheme.swatch }} />
            <span className="h-1 w-2 rounded-full bg-[var(--line-strong)]" />
          </div>
        </div>
        <div className="space-y-4">
          <div>
            <label className="label" htmlFor="playlist-name">
              Playlist name
            </label>
            <input id="playlist-name" className="input" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} maxLength={60} placeholder="e.g. Saturday Rooftop" autoFocus />
          </div>
          <div>
            <label className="label" htmlFor="playlist-description">
              Description <span className="normal-case tracking-normal text-[var(--text-3)]">(optional)</span>
            </label>
            <textarea id="playlist-description" className="textarea" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} maxLength={200} placeholder="What is this mix for?" />
          </div>
          <div>
            <span className="label">Cover theme</span>
            <div className="flex flex-wrap gap-2">
              {ROOM_THEME_LIST.map((theme) => (
                <button
                  key={theme.id}
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, coverTheme: theme.id }))}
                  className={cn('flex items-center gap-2 rounded-full border py-1 pl-1 pr-3 text-xs font-medium transition', form.coverTheme === theme.id ? 'border-violet-400/60 bg-violet-500/10 text-[var(--text)]' : 'border-[var(--line)] text-[var(--text-2)] hover:border-[var(--line-strong)]')}
                  aria-pressed={form.coverTheme === theme.id}
                >
                  <span className="h-6 w-6 rounded-full border border-white/20" style={{ background: theme.swatch }} />
                  {theme.name}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}

export function PlaylistsPage() {
  const { toast } = useToast();
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<Playlist | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Playlist | null>(null);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api<{ playlists: Playlist[] }>('/api/playlists');
      setPlaylists(res.playlists);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const createPlaylist = async (form: PlaylistFormState) => {
    setBusy(true);
    try {
      const res = await api<{ playlist: Playlist }>('/api/playlists', { method: 'POST', body: form });
      setPlaylists((prev) => [res.playlist, ...prev]);
      setCreateOpen(false);
      toast(`Playlist “${res.playlist.name}” created.`, 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const updatePlaylist = async (form: PlaylistFormState) => {
    if (!editTarget) return;
    setBusy(true);
    try {
      const res = await api<{ playlist: Playlist }>(`/api/playlists/${editTarget.id}`, { method: 'PATCH', body: form });
      const { tracks: _tracks, ...summary } = res.playlist;
      setPlaylists((prev) => prev.map((p) => (p.id === editTarget.id ? { ...p, ...summary } : p)));
      setEditTarget(null);
      toast('Playlist updated.', 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const deletePlaylist = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await api(`/api/playlists/${deleteTarget.id}`, { method: 'DELETE' });
      setPlaylists((prev) => prev.filter((p) => p.id !== deleteTarget.id));
      toast(`Deleted “${deleteTarget.name}”.`, 'success');
      setDeleteTarget(null);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page space-y-6">
      <PageHeader
        eyebrow="Your mixes"
        title="Playlists"
        subtitle="Build sets for solo listening or load them into a room queue."
        actions={
          <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
            <Plus size={16} /> New playlist
          </button>
        }
      />

      {loading ? (
        <PageLoading label="Loading playlists…" />
      ) : error ? (
        <EmptyState icon={ListMusic} title="Could not load playlists" description={error} action={<button type="button" className="btn btn-primary" onClick={() => void load()}>Try again</button>} />
      ) : playlists.length === 0 ? (
        <EmptyState
          icon={ListMusic}
          title="No playlists yet"
          description="Create a playlist, then add songs from your local library. A great playlist can also become the starting queue for a room."
          action={
            <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
              <Plus size={16} /> Create your first playlist
            </button>
          }
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {playlists.map((playlist) => (
            <div key={playlist.id} className="card card-hover group relative flex gap-4 p-4">
              <Link to={`/playlists/${playlist.id}`} className="flex min-w-0 flex-1 items-center gap-4">
                <Artwork theme={playlist.coverTheme} seed={playlist.name} showIcon={false} className="h-24 w-24 shrink-0 rounded-2xl shadow-lift sm:h-28 sm:w-28" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="chip">{playlist.coverTheme}</span>
                  </div>
                  <h2 className="mt-2 truncate font-display text-lg font-semibold transition group-hover:text-violet-300">{playlist.name}</h2>
                  <p className="mt-0.5 text-xs text-[var(--text-2)]">
                    {playlist.trackCount} {playlist.trackCount === 1 ? 'song' : 'songs'} · {formatLongDuration(playlist.durationMs)}
                  </p>
                  {playlist.description && <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[var(--text-3)]">{playlist.description}</p>}
                </div>
              </Link>
              <div className="flex shrink-0 flex-col items-center gap-1">
                <button type="button" className="icon-btn h-8 w-8" onClick={() => setEditTarget(playlist)} aria-label={`Edit ${playlist.name}`}>
                  <Pencil size={14} />
                </button>
                <button type="button" className="icon-btn h-8 w-8 hover:!text-rose-300" onClick={() => setDeleteTarget(playlist)} aria-label={`Delete ${playlist.name}`}>
                  <Trash2 size={14} />
                </button>
                <Link to={`/playlists/${playlist.id}`} className="mt-auto flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-blue-500 text-white shadow-glow transition group-hover:scale-105" aria-label={`Open ${playlist.name}`}>
                  <Play size={16} fill="currentColor" className="ml-0.5" />
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}

      <PlaylistFormModal
        open={createOpen}
        heading="New playlist"
        initial={{ name: '', description: '', coverTheme: 'nebula' }}
        busy={busy}
        onClose={() => setCreateOpen(false)}
        onSubmit={(form) => void createPlaylist(form)}
      />
      <PlaylistFormModal
        open={Boolean(editTarget)}
        heading="Edit playlist"
        initial={{ name: editTarget?.name || '', description: editTarget?.description || '', coverTheme: editTarget?.coverTheme || 'nebula' }}
        busy={busy}
        onClose={() => setEditTarget(null)}
        onSubmit={(form) => void updatePlaylist(form)}
      />
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete this playlist?"
        message={deleteTarget ? `“${deleteTarget.name}” will be deleted. Your local music files stay in the library.` : ''}
        confirmLabel="Delete playlist"
        danger
        busy={busy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void deletePlaylist()}
      />
    </div>
  );
}

function shuffleCopy<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function PlaylistDetailPage() {
  const { id } = useParams();
  const playlistId = Number(id);
  const navigate = useNavigate();
  const player = usePlayer();
  const { toast } = useToast();
  const [playlist, setPlaylist] = useState<Playlist | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [library, setLibrary] = useState<Track[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [librarySearch, setLibrarySearch] = useState('');
  const [addingId, setAddingId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<{ playlist: Playlist }>(`/api/playlists/${playlistId}`);
      setPlaylist(res.playlist);
      setError('');
      setNotFound(false);
    } catch (err) {
      if (/not found/i.test(errorMessage(err))) setNotFound(true);
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [playlistId]);

  useEffect(() => {
    if (!Number.isFinite(playlistId) || playlistId <= 0) {
      setNotFound(true);
      setLoading(false);
      return;
    }
    void load();
  }, [load, playlistId]);

  const openAdd = async () => {
    setAddOpen(true);
    setLibrarySearch('');
    if (library.length === 0) {
      setLibraryLoading(true);
      try {
        const res = await api<{ tracks: Track[] }>('/api/tracks?sort=title');
        setLibrary(res.tracks);
      } catch (err) {
        toast(errorMessage(err), 'error');
      } finally {
        setLibraryLoading(false);
      }
    }
  };

  const addTrack = async (track: Track) => {
    if (!playlist || addingId !== null) return;
    setAddingId(track.id);
    try {
      const res = await api<{ playlist: Playlist; duplicate: boolean }>(`/api/playlists/${playlist.id}/tracks`, { method: 'POST', body: { trackId: track.id } });
      setPlaylist(res.playlist);
      toast(res.duplicate ? `“${track.title}” is already in this playlist.` : `Added “${track.title}”.`, res.duplicate ? 'info' : 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setAddingId(null);
    }
  };

  const removeTrack = async (track: Track) => {
    if (!playlist) return;
    try {
      const res = await api<{ playlist: Playlist }>(`/api/playlists/${playlist.id}/tracks/${track.id}`, { method: 'DELETE' });
      setPlaylist(res.playlist);
      toast(`Removed “${track.title}” from the playlist.`, 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const moveTrack = async (from: number, to: number) => {
    if (!playlist?.tracks || reordering) return;
    if (to < 0 || to >= playlist.tracks.length) return;
    const nextTracks = [...playlist.tracks];
    [nextTracks[from], nextTracks[to]] = [nextTracks[to], nextTracks[from]];
    const previous = playlist;
    setPlaylist({ ...playlist, tracks: nextTracks });
    setReordering(true);
    try {
      const res = await api<{ playlist: Playlist }>(`/api/playlists/${playlist.id}/reorder`, { method: 'PATCH', body: { trackIds: nextTracks.map((t) => t.id) } });
      setPlaylist(res.playlist);
    } catch (err) {
      setPlaylist(previous);
      toast(errorMessage(err), 'error');
    } finally {
      setReordering(false);
    }
  };

  const saveEdit = async (form: PlaylistFormState) => {
    if (!playlist) return;
    setBusy(true);
    try {
      const res = await api<{ playlist: Playlist }>(`/api/playlists/${playlist.id}`, { method: 'PATCH', body: form });
      setPlaylist(res.playlist);
      setEditOpen(false);
      toast('Playlist updated.', 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const deletePlaylist = async () => {
    if (!playlist) return;
    setBusy(true);
    try {
      await api(`/api/playlists/${playlist.id}`, { method: 'DELETE' });
      toast(`Deleted “${playlist.name}”.`, 'success');
      navigate('/playlists');
    } catch (err) {
      toast(errorMessage(err), 'error');
      setBusy(false);
    }
  };

  const filteredLibrary = useMemo(() => {
    const q = librarySearch.trim().toLowerCase();
    if (!q) return library;
    return library.filter((t) => [t.title, t.artist, t.album, t.folder].some((v) => v.toLowerCase().includes(q)));
  }, [library, librarySearch]);
  const existingIds = useMemo(() => new Set((playlist?.tracks || []).map((t) => t.id)), [playlist]);

  if (loading) return <PageLoading label="Loading playlist…" />;
  if (notFound) {
    return (
      <EmptyState
        icon={ListMusic}
        title="Playlist not found"
        description="This playlist may have been deleted or belongs to another profile."
        action={
          <Link to="/playlists" className="btn btn-primary">
            <ArrowLeft size={15} /> Back to playlists
          </Link>
        }
      />
    );
  }
  if (error || !playlist) {
    return <EmptyState icon={ListMusic} title="Could not load this playlist" description={error} action={<button type="button" className="btn btn-primary" onClick={() => void load()}>Try again</button>} />;
  }

  const tracks = playlist.tracks || [];
  const theme = roomTheme(playlist.coverTheme);

  return (
    <div className="page space-y-6">
      <Link to="/playlists" className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--text-2)] transition hover:text-[var(--text)]">
        <ArrowLeft size={16} /> All playlists
      </Link>

      <section className="relative overflow-hidden rounded-4xl border p-5 sm:p-7" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
        <div className={cn('pointer-events-none absolute inset-0 opacity-30', theme.gradient)} aria-hidden="true" />
        <div className="relative flex flex-col gap-6 md:flex-row md:items-end">
          <Artwork theme={playlist.coverTheme} seed={playlist.name} showIcon={false} className="w-44 shrink-0 rounded-3xl shadow-lift sm:w-52" />
          <div className="min-w-0 flex-1">
            <p className="eyebrow">Playlist · {theme.name}</p>
            <h1 className="mt-2 font-display text-3xl font-bold tracking-tight sm:text-5xl">{playlist.name}</h1>
            {playlist.description && <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[var(--text-2)]">{playlist.description}</p>}
            <p className="mt-3 text-xs text-[var(--text-2)]">
              {playlist.ownerName || 'You'} · {playlist.trackCount} {playlist.trackCount === 1 ? 'song' : 'songs'} · {formatLongDuration(playlist.durationMs)}
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <button type="button" className="btn btn-primary btn-lg" disabled={tracks.length === 0} onClick={() => player.playQueue(tracks, 0)}>
                <Play size={17} fill="currentColor" /> Play all
              </button>
              <button type="button" className="btn btn-secondary" disabled={tracks.length === 0} onClick={() => player.playQueue(shuffleCopy(tracks), 0)}>
                <Shuffle size={15} /> Shuffle
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => void openAdd()}>
                <Plus size={15} /> Add songs
              </button>
              <button type="button" className="icon-btn" onClick={() => setEditOpen(true)} aria-label="Edit playlist">
                <Pencil size={16} />
              </button>
              <button type="button" className="icon-btn hover:!text-rose-300" onClick={() => setDeleteOpen(true)} aria-label="Delete playlist">
                <Trash2 size={16} />
              </button>
            </div>
          </div>
        </div>
      </section>

      {tracks.length === 0 ? (
        <EmptyState
          icon={Music2}
          title="This playlist is empty"
          description="Add songs from your local library to start building this mix."
          action={
            <button type="button" className="btn btn-primary" onClick={() => void openAdd()}>
              <Plus size={16} /> Add songs
            </button>
          }
        />
      ) : (
        <div className="card overflow-hidden">
          <div className="hidden grid-cols-[44px_minmax(0,1fr)_minmax(0,0.8fr)_64px_96px] items-center gap-3 border-b px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-3)] md:grid" style={{ borderColor: 'var(--line)' }}>
            <span>#</span>
            <span>Title</span>
            <span>Album</span>
            <span className="text-right">Time</span>
            <span className="text-right">Order</span>
          </div>
          {tracks.map((track, index) => {
            const active = player.current?.id === track.id;
            return (
              <div key={track.id} className={cn('grid grid-cols-[34px_minmax(0,1fr)_auto] items-center gap-3 border-b px-3 py-2.5 transition last:border-b-0 hover:bg-[var(--card-2)] sm:px-4 md:grid-cols-[44px_minmax(0,1fr)_minmax(0,0.8fr)_64px_96px]', active && 'bg-violet-500/[0.07]')} style={{ borderColor: 'var(--line)' }}>
                <button type="button" onClick={() => player.playQueue(tracks, index)} className="flex h-9 w-9 items-center justify-center rounded-full text-xs font-medium text-[var(--text-3)] transition hover:bg-violet-500 hover:text-white" aria-label={`Play ${track.title}`}>
                  {active && player.isPlaying ? (
                    <span className="flex h-2.5 items-end gap-[2px] text-violet-400">
                      {[0.5, 1, 0.7].map((h, i) => (
                        <span key={i} className="animate-eq-bar block w-[2px] rounded-full bg-current" style={{ height: `${h * 100}%`, animationDelay: `${i * 0.12}s` }} />
                      ))}
                    </span>
                  ) : (
                    index + 1
                  )}
                </button>
                <button type="button" className="flex min-w-0 items-center gap-3 text-left" onClick={() => player.playQueue(tracks, index)}>
                  <Artwork url={track.artworkUrl} seed={`${track.album}-${track.artist}`} title={track.title} trackId={track.id} className="h-11 w-11" rounded="rounded-xl" />
                  <span className="min-w-0">
                    <span className={cn('block truncate text-sm font-semibold', active ? 'text-violet-300' : 'text-[var(--text)]')}>{track.title}</span>
                    <span className="mt-0.5 block truncate text-xs text-[var(--text-2)]">{track.artist}</span>
                  </span>
                </button>
                <span className="hidden truncate text-xs text-[var(--text-2)] md:block">{track.album}</span>
                <span className="hidden text-right font-mono text-xs text-[var(--text-2)] md:block">{formatTime(track.durationMs)}</span>
                <span className="flex items-center justify-end gap-0.5">
                  <button type="button" className="icon-btn h-8 w-8" disabled={index === 0 || reordering} onClick={() => void moveTrack(index, index - 1)} aria-label={`Move ${track.title} up`}>
                    <ArrowUp size={14} />
                  </button>
                  <button type="button" className="icon-btn h-8 w-8" disabled={index === tracks.length - 1 || reordering} onClick={() => void moveTrack(index, index + 1)} aria-label={`Move ${track.title} down`}>
                    <ArrowDown size={14} />
                  </button>
                  <button type="button" className="icon-btn h-8 w-8 hover:!text-rose-300" onClick={() => void removeTrack(track)} aria-label={`Remove ${track.title} from playlist`}>
                    <X size={15} />
                  </button>
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Add songs modal */}
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title={`Add songs to ${playlist.name}`}
        subtitle="Pick from your local library"
        wide
        footer={
          <button type="button" className="btn btn-primary" onClick={() => setAddOpen(false)}>
            Done
          </button>
        }
      >
        <div className="relative mb-4">
          <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-3)]" />
          <input className="input pl-10" value={librarySearch} onChange={(e) => setLibrarySearch(e.target.value)} placeholder="Filter your library…" autoFocus />
        </div>
        {libraryLoading ? (
          <div className="flex justify-center py-10">
            <Spinner className="text-violet-400" />
          </div>
        ) : filteredLibrary.length === 0 ? (
          <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-[var(--text-2)]" style={{ borderColor: 'var(--line-strong)' }}>
            {library.length === 0 ? 'Your library is empty. Import music first.' : 'No songs match that filter.'}
          </p>
        ) : (
          <div className="max-h-[46vh] space-y-1 overflow-y-auto pr-1">
            {filteredLibrary.map((track) => {
              const added = existingIds.has(track.id);
              return (
                <div key={track.id} className="flex items-center gap-3 rounded-2xl px-2 py-2 transition hover:bg-[var(--card-2)]">
                  <Artwork url={track.artworkUrl} seed={`${track.album}-${track.artist}`} title={track.title} trackId={track.id} className="h-11 w-11" rounded="rounded-xl" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{track.title}</p>
                    <p className="truncate text-xs text-[var(--text-2)]">
                      {track.artist} · {formatTime(track.durationMs)}
                    </p>
                  </div>
                  <button type="button" className={cn('btn btn-sm', added ? 'btn-secondary' : 'btn-primary')} disabled={added || addingId === track.id} onClick={() => void addTrack(track)}>
                    {addingId === track.id ? <Spinner size={13} /> : added ? null : <Plus size={13} />}
                    {added ? 'Added' : 'Add'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </Modal>

      <PlaylistFormModal
        open={editOpen}
        heading="Edit playlist"
        initial={{ name: playlist.name, description: playlist.description, coverTheme: playlist.coverTheme }}
        busy={busy}
        onClose={() => setEditOpen(false)}
        onSubmit={(form) => void saveEdit(form)}
      />
      <ConfirmDialog
        open={deleteOpen}
        title="Delete this playlist?"
        message={`“${playlist.name}” will be deleted. Your local music files stay in the library.`}
        confirmLabel="Delete playlist"
        danger
        busy={busy}
        onCancel={() => setDeleteOpen(false)}
        onConfirm={() => void deletePlaylist()}
      />
    </div>
  );
}
