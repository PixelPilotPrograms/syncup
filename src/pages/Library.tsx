import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  Clock3,
  Disc3,
  Folder,
  FolderOpen,
  Grid2X2,
  Heart,
  Import,
  List,
  ListMusic,
  MoreHorizontal,
  Music2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Shuffle,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { Playlist, Track } from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { cn, formatBytes, formatLongDuration, formatTime, timeAgo } from '../lib/format';
import { useAuth } from '../state/auth';
import { usePlayer } from '../state/player';
import { useToast } from '../state/toast';
import { Artwork, ConfirmDialog, EmptyState, Modal, PageHeader, Spinner } from '../components/ui';

type FolderInfo = { folder: string; count: number; durationMs: number };
type TracksResponse = { tracks: Track[]; folders: FolderInfo[] };

const ALLOWED = ['.mp3', '.wav', '.flac', '.aac', '.m4a', '.ogg', '.oga', '.opus', '.weba'];
const MAX_FILE = 300 * 1024 * 1024;

function isAudioFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return ALLOWED.some((ext) => lower.endsWith(ext));
}

export default function LibraryPage() {
  const { user } = useAuth();
  const player = usePlayer();
  const { toast } = useToast();

  const [tracks, setTracks] = useState<Track[]>([]);
  const [folders, setFolders] = useState<FolderInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('title');
  const [folder, setFolder] = useState('');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [view, setView] = useState<'grid' | 'list'>(() => {
    try {
      return localStorage.getItem('syncup_library_view') === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid';
    }
  });
  const [reloadKey, setReloadKey] = useState(0);
  const [importing, setImporting] = useState(false);
  const [importNote, setImportNote] = useState('');
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);

  const [details, setDetails] = useState<Track | null>(null);
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState({ title: '', artist: '', album: '', folder: '' });
  const [savingEdit, setSavingEdit] = useState(false);
  const [deleting, setDeleting] = useState<Track | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [playlistTrack, setPlaylistTrack] = useState<Track | null>(null);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [playlistsLoading, setPlaylistsLoading] = useState(false);
  const [targetPlaylist, setTargetPlaylist] = useState<number | ''>('');
  const [addingToPlaylist, setAddingToPlaylist] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const folderInputConfigured = useRef(false);

  useEffect(() => {
    if (folderInputRef.current && !folderInputConfigured.current) {
      folderInputRef.current.setAttribute('webkitdirectory', '');
      folderInputRef.current.setAttribute('directory', '');
      folderInputConfigured.current = true;
    }
  }, []);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    params.set('sort', sort);
    if (search.trim()) params.set('search', search.trim());
    if (folder) params.set('folder', folder);
    if (favoritesOnly) params.set('favorites', '1');
    const timer = window.setTimeout(() => {
      api<TracksResponse>(`/api/tracks?${params.toString()}`)
        .then((res) => {
          if (!active) return;
          setTracks(res.tracks);
          setFolders(res.folders);
          setError('');
        })
        .catch((err) => {
          if (active) setError(errorMessage(err));
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, search.trim() ? 220 : 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [search, sort, folder, favoritesOnly, reloadKey]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  const changeView = (next: 'grid' | 'list') => {
    setView(next);
    try {
      localStorage.setItem('syncup_library_view', next);
    } catch {
      // ignore
    }
  };

  const importFiles = useCallback(
    async (fileList: File[]) => {
      if (importing) return;
      if (fileList.length === 0) return;
      const audioFiles = fileList.filter(isAudioFile);
      const skipped = fileList.length - audioFiles.length;
      if (audioFiles.length === 0) {
        toast('No supported audio files found. Use MP3, WAV, FLAC, AAC, M4A, OGG or OPUS.', 'warning', 4500);
        return;
      }
      const valid = audioFiles.filter((file) => file.size <= MAX_FILE);
      const tooBig = audioFiles.length - valid.length;
      if (valid.length === 0) {
        toast('Those files are larger than the 300 MB per-file limit.', 'warning');
        return;
      }
      setImporting(true);
      let imported = 0;
      let failed = 0;
      const batchSize = 24;
      for (let i = 0; i < valid.length; i += batchSize) {
        const batch = valid.slice(i, i + batchSize);
        setImportNote(`Importing ${Math.min(i + batchSize, valid.length)} of ${valid.length}…`);
        const form = new FormData();
        const paths = batch.map((file) => {
          const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
          return rel || file.name;
        });
        form.append('paths', JSON.stringify(paths));
        for (const file of batch) form.append('files', file, file.name);
        try {
          const res = await api<{ imported: Track[]; failed: { name: string; error: string }[] }>('/api/tracks/import', { method: 'POST', body: form });
          imported += res.imported.length;
          failed += res.failed.length;
        } catch (err) {
          failed += batch.length;
          toast(errorMessage(err), 'error');
        }
      }
      setImporting(false);
      setImportNote('');
      const extras = [skipped ? `${skipped} skipped (unsupported)` : '', tooBig ? `${tooBig} skipped (over 300 MB)` : '', failed ? `${failed} failed` : ''].filter(Boolean);
      toast(
        `Imported ${imported} ${imported === 1 ? 'song' : 'songs'} into your local library${extras.length ? ` · ${extras.join(' · ')}` : ''}.`,
        failed > 0 ? 'warning' : 'success',
        5200,
      );
      if (imported > 0) {
        setSearch('');
        setFolder('');
        setFavoritesOnly(false);
        reload();
      }
    },
    [importing, reload, toast],
  );

  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    void importFiles(Array.from(event.dataTransfer.files || []));
  };

  const scanFolder = async () => {
    try {
      const res = await api<{ added: Track[]; skipped: number }>('/api/tracks/scan', { method: 'POST' });
      toast(res.added.length ? `Added ${res.added.length} new ${res.added.length === 1 ? 'song' : 'songs'} from the music folder.` : 'No new audio files were found in the music folder.', res.added.length ? 'success' : 'info');
      reload();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const toggleFavorite = async (track: Track) => {
    try {
      const res = await api<{ favorite: boolean }>(`/api/tracks/${track.id}/favorite`, { method: 'POST' });
      setTracks((prev) => prev.map((t) => (t.id === track.id ? { ...t, favorite: res.favorite } : t)));
      setDetails((prev) => (prev && prev.id === track.id ? { ...prev, favorite: res.favorite } : prev));
      if (favoritesOnly && !res.favorite) reload();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const openDetails = (track: Track) => {
    setDetails(track);
    setEditing(false);
  };

  const startEdit = (track: Track) => {
    setEditForm({ title: track.title, artist: track.artist, album: track.album, folder: track.folder });
    setEditing(true);
  };

  const saveEdit = async () => {
    if (!details) return;
    setSavingEdit(true);
    try {
      const res = await api<{ track: Track }>(`/api/tracks/${details.id}`, { method: 'PATCH', body: editForm });
      setDetails(res.track);
      setEditing(false);
      toast('Track details updated.', 'success');
      reload();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setDeleteBusy(true);
    try {
      await api(`/api/tracks/${deleting.id}`, { method: 'DELETE' });
      toast(`Removed “${deleting.title}” from the library.`, 'success');
      setDeleting(null);
      setDetails(null);
      reload();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setDeleteBusy(false);
    }
  };

  const openPlaylistModal = async (track: Track) => {
    setPlaylistTrack(track);
    setTargetPlaylist('');
    setPlaylistsLoading(true);
    try {
      const res = await api<{ playlists: Playlist[] }>('/api/playlists');
      setPlaylists(res.playlists);
      if (res.playlists.length > 0) setTargetPlaylist(res.playlists[0].id);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setPlaylistsLoading(false);
    }
  };

  const addToPlaylist = async () => {
    if (!playlistTrack || targetPlaylist === '') return;
    setAddingToPlaylist(true);
    try {
      await api(`/api/playlists/${targetPlaylist}/tracks`, { method: 'POST', body: { trackId: playlistTrack.id } });
      const name = playlists.find((p) => p.id === targetPlaylist)?.name || 'playlist';
      toast(`Added “${playlistTrack.title}” to ${name}.`, 'success');
      setPlaylistTrack(null);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setAddingToPlaylist(false);
    }
  };

  const totals = useMemo(() => ({ duration: tracks.reduce((sum, t) => sum + t.durationMs, 0), bytes: tracks.reduce((sum, t) => sum + t.size, 0) }), [tracks]);
  const hasFilters = Boolean(search.trim() || folder || favoritesOnly);
  const canDelete = (track: Track) => !track.addedBy || track.addedBy === user?.id;

  return (
    <div
      className="page relative space-y-6"
      onDragEnter={(e) => {
        e.preventDefault();
        dragDepth.current += 1;
        if (e.dataTransfer.types.includes('Files')) setDragging(true);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={(e) => {
        e.preventDefault();
        dragDepth.current -= 1;
        if (dragDepth.current <= 0) {
          dragDepth.current = 0;
          setDragging(false);
        }
      }}
      onDrop={handleDrop}
    >
      {dragging && (
        <div className="pointer-events-none fixed inset-4 z-[90] flex flex-col items-center justify-center rounded-4xl border-2 border-dashed border-violet-400 bg-[#09090F]/90 text-center backdrop-blur-md">
          <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-violet-500/20 text-violet-300">
            <Upload size={30} />
          </div>
          <p className="mt-4 font-display text-xl font-semibold text-white">Drop music to import</p>
          <p className="mt-1 text-sm text-white/55">MP3, WAV, FLAC, AAC, M4A, OGG or OPUS · stays on this device</p>
        </div>
      )}

      <PageHeader
        eyebrow="Your local collection"
        title="Music Library"
        subtitle="Import audio from this device. Files stay in your local music folder and never go to a cloud service."
        actions={
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept=".mp3,.wav,.flac,.aac,.m4a,.ogg,.oga,.opus,.weba,audio/*"
              multiple
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files || []);
                e.target.value = '';
                void importFiles(files);
              }}
            />
            <input
              ref={folderInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files || []);
                e.target.value = '';
                void importFiles(files);
              }}
            />
            <button type="button" className="btn btn-secondary" onClick={() => folderInputRef.current?.click()} disabled={importing}>
              <FolderOpen size={16} /> Import folder
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => void scanFolder()} disabled={importing} title="Look for new audio files in the local music folder">
              <RefreshCw size={15} /> Scan
            </button>
            <button type="button" className="btn btn-primary" onClick={() => fileInputRef.current?.click()} disabled={importing}>
              {importing ? <Spinner size={15} /> : <Import size={16} />}
              {importing ? 'Importing…' : 'Import music'}
            </button>
          </>
        }
      />

      {importing && (
        <div className="card-soft flex items-center gap-3 border-violet-400/25 bg-violet-500/10 px-4 py-3 text-sm text-violet-100">
          <Spinner size={16} />
          <span>{importNote || 'Reading audio metadata…'}</span>
          <span className="ml-auto text-xs text-violet-200/70">Files stay on this host</span>
        </div>
      )}

      {error && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-400/25 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          <span>{error}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={reload}>
            Retry
          </button>
        </div>
      )}

      {/* Stats + controls */}
      <section className="card space-y-4 p-4 sm:p-5">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
          <div className="relative min-w-0 flex-1 xl:max-w-md">
            <Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-3)]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="input pl-10 pr-10"
              placeholder="Search songs, artists, albums, folders…"
              aria-label="Search library"
            />
            {search && (
              <button type="button" onClick={() => setSearch('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-3)] transition hover:text-[var(--text)]" aria-label="Clear search">
                <X size={16} />
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select value={sort} onChange={(e) => setSort(e.target.value)} className="select !w-auto min-w-[160px] !py-2.5" aria-label="Sort library">
              <option value="title">Sort: Title</option>
              <option value="artist">Sort: Artist</option>
              <option value="album">Sort: Album</option>
              <option value="recent">Sort: Recently added</option>
              <option value="duration">Sort: Duration</option>
              <option value="plays">Sort: Most played</option>
            </select>
            <button
              type="button"
              onClick={() => setFavoritesOnly((v) => !v)}
              className={cn('btn btn-secondary', favoritesOnly && '!border-rose-400/40 !bg-rose-500/15 !text-rose-300')}
              aria-pressed={favoritesOnly}
            >
              <Heart size={15} fill={favoritesOnly ? 'currentColor' : 'none'} /> Favorites
            </button>
            <div className="flex rounded-full border p-1" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
              <button type="button" onClick={() => changeView('grid')} className={cn('flex h-8 w-8 items-center justify-center rounded-full transition', view === 'grid' ? 'bg-violet-500 text-white' : 'text-[var(--text-3)] hover:text-[var(--text)]')} aria-label="Grid view" aria-pressed={view === 'grid'}>
                <Grid2X2 size={15} />
              </button>
              <button type="button" onClick={() => changeView('list')} className={cn('flex h-8 w-8 items-center justify-center rounded-full transition', view === 'list' ? 'bg-violet-500 text-white' : 'text-[var(--text-3)] hover:text-[var(--text)]')} aria-label="List view" aria-pressed={view === 'list'}>
                <List size={16} />
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setFolder('')} className={cn('chip transition', !folder && 'chip-accent')}>
            <Disc3 size={12} /> All folders
          </button>
          {folders.map((f) => (
            <button key={f.folder} type="button" onClick={() => setFolder(f.folder)} className={cn('chip transition hover:border-[var(--line-strong)]', folder === f.folder && 'chip-accent')}>
              <Folder size={12} /> {f.folder} <span className="opacity-60">{f.count}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4 text-xs text-[var(--text-2)]" style={{ borderColor: 'var(--line)' }}>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              <strong className="font-semibold text-[var(--text)]">{tracks.length}</strong> {tracks.length === 1 ? 'song' : 'songs'}
            </span>
            <span>{formatLongDuration(totals.duration)}</span>
            <span>{formatBytes(totals.bytes)} on disk</span>
            {hasFilters && <span className="text-violet-300">filtered</span>}
          </div>
          {tracks.length > 0 && (
            <div className="flex items-center gap-2">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => player.playQueue(shuffleTracks(tracks), 0)}>
                <Shuffle size={14} /> Shuffle all
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => player.playQueue(tracks, 0)}>
                <Play size={14} fill="currentColor" /> Play all
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Track collection */}
      {loading ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="space-y-3">
              <div className="skeleton aspect-square w-full rounded-2xl" />
              <div className="skeleton h-4 w-3/4" />
              <div className="skeleton h-3 w-1/2" />
            </div>
          ))}
        </div>
      ) : tracks.length === 0 ? (
        hasFilters ? (
          <EmptyState
            icon={Search}
            title="No songs match those filters"
            description="Try a different search, folder, or turn off the favorites filter."
            action={
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setSearch('');
                  setFolder('');
                  setFavoritesOnly(false);
                }}
              >
                Clear filters
              </button>
            }
          />
        ) : (
          <EmptyState
            icon={Upload}
            title="Your local library is empty"
            description="Import MP3, WAV, FLAC, AAC, M4A, OGG or OPUS files from this device. They are copied into the local music folder, never uploaded to a cloud service."
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <button type="button" className="btn btn-primary" onClick={() => fileInputRef.current?.click()}>
                  <Import size={16} /> Import music
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => folderInputRef.current?.click()}>
                  <FolderOpen size={16} /> Import a folder
                </button>
              </div>
            }
          />
        )
      ) : view === 'grid' ? (
        <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
          {tracks.map((track, index) => {
            const active = player.current?.id === track.id;
            return (
              <div
                key={track.id}
                tabIndex={0}
                role="button"
                onClick={() => openDetails(track)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openDetails(track);
                  }
                }}
                className="group min-w-0 cursor-pointer outline-none"
              >
                <div className="relative">
                  <Artwork url={track.artworkUrl} seed={`${track.album}-${track.artist}`} title={track.title} trackId={track.id} className="w-full rounded-2xl transition duration-300 group-hover:shadow-lift" />
                  <div className="absolute inset-0 rounded-2xl bg-gradient-to-t from-black/60 via-transparent to-black/10 opacity-0 transition group-hover:opacity-100" />
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      player.playQueue(tracks, index);
                    }}
                    className="absolute bottom-3 right-3 flex h-11 w-11 translate-y-2 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-blue-500 text-white opacity-0 shadow-glow transition duration-200 group-hover:translate-y-0 group-hover:opacity-100 focus-visible:translate-y-0 focus-visible:opacity-100"
                    aria-label={`Play ${track.title}`}
                  >
                    <Play size={18} fill="currentColor" className="ml-0.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void toggleFavorite(track);
                    }}
                    className={cn(
                      'absolute right-2.5 top-2.5 flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white backdrop-blur transition hover:bg-black/65',
                      track.favorite && '!border-rose-400/40 !bg-rose-500/80',
                    )}
                    aria-label={track.favorite ? 'Remove from favorites' : 'Add to favorites'}
                    aria-pressed={Boolean(track.favorite)}
                  >
                    <Heart size={15} fill={track.favorite ? 'currentColor' : 'none'} />
                  </button>
                  <span className="absolute bottom-2.5 left-2.5 rounded-full bg-black/65 px-2 py-0.5 font-mono text-[10px] text-white/90 backdrop-blur">{formatTime(track.durationMs)}</span>
                  {active && (
                    <span className="absolute left-2.5 top-2.5 rounded-full bg-violet-500 px-2 py-0.5 text-[10px] font-semibold text-white shadow">
                      {player.isPlaying ? 'Playing' : 'Paused'}
                    </span>
                  )}
                </div>
                <div className="mt-3 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className={cn('truncate text-sm font-semibold', active ? 'text-violet-300' : 'text-[var(--text)]')}>{track.title}</p>
                    <p className="mt-0.5 truncate text-xs text-[var(--text-2)]">{track.artist}</p>
                    <p className="mt-1 truncate text-[11px] text-[var(--text-3)]">{track.album}</p>
                  </div>
                  <button
                    type="button"
                    className="icon-btn h-8 w-8 shrink-0"
                    aria-label={`Options for ${track.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      openDetails(track);
                    }}
                  >
                    <MoreHorizontal size={16} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="card overflow-hidden">
          <div className="hidden grid-cols-[44px_minmax(0,2.2fr)_minmax(0,1.2fr)_minmax(0,1fr)_70px_84px] items-center gap-3 border-b px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-3)] md:grid" style={{ borderColor: 'var(--line)' }}>
            <span>#</span>
            <span>Title</span>
            <span>Album</span>
            <span>Folder</span>
            <span className="text-right">Time</span>
            <span className="text-right">Actions</span>
          </div>
          {tracks.map((track, index) => {
            const active = player.current?.id === track.id;
            return (
              <div
                key={track.id}
                onDoubleClick={() => player.playQueue(tracks, index)}
                className={cn('grid grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-3 border-b px-3 py-2.5 transition last:border-b-0 hover:bg-[var(--card-2)] sm:px-4 md:grid-cols-[44px_minmax(0,2.2fr)_minmax(0,1.2fr)_minmax(0,1fr)_70px_84px]', active && 'bg-violet-500/[0.07]')}
                style={{ borderColor: 'var(--line)' }}
              >
                <button
                  type="button"
                  onClick={() => player.playQueue(tracks, index)}
                  className="flex h-9 w-9 items-center justify-center rounded-full text-xs font-medium text-[var(--text-3)] transition hover:bg-violet-500 hover:text-white"
                  aria-label={`Play ${track.title}`}
                >
                  {active && player.isPlaying ? (
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-violet-500 text-white">
                      <span className="flex h-2.5 items-end gap-[2px]">
                        {[0.5, 1, 0.7].map((h, i) => (
                          <span key={i} className="animate-eq-bar block w-[2px] rounded-full bg-current" style={{ height: `${h * 100}%`, animationDelay: `${i * 0.12}s` }} />
                        ))}
                      </span>
                    </span>
                  ) : (
                    <>
                      <Play size={15} fill="currentColor" className="hidden group-hover:block" />
                      <span>{index + 1}</span>
                    </>
                  )}
                </button>
                <button type="button" className="flex min-w-0 items-center gap-3 text-left" onClick={() => openDetails(track)}>
                  <Artwork url={track.artworkUrl} seed={`${track.album}-${track.artist}`} title={track.title} trackId={track.id} className="h-11 w-11" rounded="rounded-xl" />
                  <span className="min-w-0">
                    <span className={cn('block truncate text-sm font-semibold', active ? 'text-violet-300' : 'text-[var(--text)]')}>{track.title}</span>
                    <span className="mt-0.5 block truncate text-xs text-[var(--text-2)]">{track.artist}</span>
                  </span>
                </button>
                <span className="hidden truncate text-xs text-[var(--text-2)] md:block">{track.album}</span>
                <span className="hidden truncate text-xs text-[var(--text-3)] md:block">{track.folder}</span>
                <span className="hidden text-right font-mono text-xs text-[var(--text-2)] md:block">{formatTime(track.durationMs)}</span>
                <span className="flex items-center justify-end gap-0.5">
                  <button type="button" className={cn('icon-btn h-8 w-8', track.favorite && '!text-rose-400')} onClick={() => void toggleFavorite(track)} aria-label={track.favorite ? 'Remove from favorites' : 'Add to favorites'}>
                    <Heart size={15} fill={track.favorite ? 'currentColor' : 'none'} />
                  </button>
                  <button type="button" className="icon-btn h-8 w-8" onClick={() => openDetails(track)} aria-label={`Details for ${track.title}`}>
                    <MoreHorizontal size={16} />
                  </button>
                </span>
              </div>
            );
          })}
        </div>
      )}

      <p className="text-center text-[11px] text-[var(--text-3)]">
        Imported files are copied into the local music folder. To move your collection, back up the storage folder shown in Settings → Storage.
      </p>

      {/* Track details / edit */}
      <Modal
        open={Boolean(details)}
        onClose={() => {
          setDetails(null);
          setEditing(false);
        }}
        title={editing ? 'Edit track details' : details?.title || 'Track details'}
        subtitle={editing ? 'Changes update the library metadata only.' : details ? `${details.artist} · ${details.album}` : undefined}
        wide
        footer={
          details ? (
            editing ? (
              <>
                <button type="button" className="btn btn-secondary" onClick={() => setEditing(false)} disabled={savingEdit}>
                  Cancel
                </button>
                <button type="button" className="btn btn-primary" onClick={() => void saveEdit()} disabled={savingEdit || !editForm.title.trim()}>
                  {savingEdit ? <Spinner size={15} /> : null} Save changes
                </button>
              </>
            ) : (
              <>
                {canDelete(details) && (
                  <button type="button" className="btn btn-ghost !text-rose-300 hover:!bg-rose-500/10" onClick={() => setDeleting(details)}>
                    <Trash2 size={15} /> Delete
                  </button>
                )}
                <button type="button" className="btn btn-secondary" onClick={() => startEdit(details)}>
                  <Pencil size={14} /> Edit
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => void openPlaylistModal(details)}>
                  <ListMusic size={15} /> Add to playlist
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    player.addToQueue(details);
                    toast('Added to the local queue.', 'success');
                  }}
                >
                  <Plus size={15} /> Add to queue
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    player.playQueue(tracks, tracks.findIndex((t) => t.id === details.id));
                    setDetails(null);
                  }}
                >
                  <Play size={15} fill="currentColor" /> Play now
                </button>
              </>
            )
          ) : undefined
        }
      >
        {details && editing ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="label" htmlFor="edit-title">
                Title
              </label>
              <input id="edit-title" className="input" value={editForm.title} onChange={(e) => setEditForm((f) => ({ ...f, title: e.target.value }))} maxLength={180} />
            </div>
            <div>
              <label className="label" htmlFor="edit-artist">
                Artist
              </label>
              <input id="edit-artist" className="input" value={editForm.artist} onChange={(e) => setEditForm((f) => ({ ...f, artist: e.target.value }))} maxLength={160} />
            </div>
            <div>
              <label className="label" htmlFor="edit-album">
                Album
              </label>
              <input id="edit-album" className="input" value={editForm.album} onChange={(e) => setEditForm((f) => ({ ...f, album: e.target.value }))} maxLength={160} />
            </div>
            <div className="sm:col-span-2">
              <label className="label" htmlFor="edit-folder">
                Folder
              </label>
              <input id="edit-folder" className="input" value={editForm.folder} onChange={(e) => setEditForm((f) => ({ ...f, folder: e.target.value }))} maxLength={80} placeholder="e.g. Late Night / House" />
              <p className="mt-1.5 text-[11px] text-[var(--text-3)]">Folders are labels used to organize your library. The audio file stays where it is.</p>
            </div>
          </div>
        ) : details ? (
          <div className="grid gap-6 sm:grid-cols-[200px_minmax(0,1fr)]">
            <div>
              <Artwork url={details.artworkUrl} seed={`${details.album}-${details.artist}`} title={details.title} trackId={details.id} className="w-full rounded-2xl shadow-lift" />
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={() => void toggleFavorite(details)}
                  className={cn('btn btn-secondary btn-sm flex-1', details.favorite && '!border-rose-400/40 !text-rose-300')}
                >
                  <Heart size={14} fill={details.favorite ? 'currentColor' : 'none'} /> {details.favorite ? 'Favorited' : 'Favorite'}
                </button>
              </div>
            </div>
            <div className="min-w-0">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                {[
                  ['Duration', formatTime(details.durationMs)],
                  ['Format', (details.format || 'audio').toUpperCase()],
                  ['Bitrate', details.bitrate ? `${Math.round(details.bitrate / 1000)} kbps` : 'Unknown'],
                  ['Sample rate', details.sampleRate ? `${(details.sampleRate / 1000).toFixed(1)} kHz` : 'Unknown'],
                  ['File size', formatBytes(details.size)],
                  ['Folder', details.folder],
                  ['Plays', String(details.playCount ?? 0)],
                  ['Added', timeAgo(details.createdAt)],
                ].map(([label, value]) => (
                  <div key={label} className="min-w-0">
                    <dt className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-3)]">{label}</dt>
                    <dd className="mt-0.5 truncate text-[var(--text)]">{value}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-4 rounded-2xl border p-3.5" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-3)]">Local file location</p>
                <p className="mt-1 break-all font-mono text-xs text-[var(--text-2)]">music/{details.filename}</p>
                <p className="mt-1 break-all text-[11px] text-[var(--text-3)]">Original name: {details.originalName}</p>
              </div>
              {details.artworkUrl && <p className="mt-3 text-[11px] text-[var(--text-3)]">Embedded album artwork was extracted locally from the audio tags.</p>}
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Add to playlist */}
      <Modal
        open={Boolean(playlistTrack)}
        onClose={() => setPlaylistTrack(null)}
        title="Add to playlist"
        subtitle={playlistTrack ? `“${playlistTrack.title}” by ${playlistTrack.artist}` : undefined}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setPlaylistTrack(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void addToPlaylist()} disabled={addingToPlaylist || targetPlaylist === '' || playlists.length === 0}>
              {addingToPlaylist ? <Spinner size={15} /> : <Plus size={15} />} Add to playlist
            </button>
          </>
        }
      >
        {playlistsLoading ? (
          <div className="flex justify-center py-8">
            <Spinner className="text-violet-400" />
          </div>
        ) : playlists.length === 0 ? (
          <p className="rounded-2xl border border-dashed p-4 text-sm text-[var(--text-2)]" style={{ borderColor: 'var(--line-strong)' }}>
            You do not have any playlists yet. Close this dialog and create one from the Playlists page first.
          </p>
        ) : (
          <div>
            <label className="label" htmlFor="playlist-select">
              Choose a playlist
            </label>
            <select id="playlist-select" className="select" value={targetPlaylist} onChange={(e) => setTargetPlaylist(Number(e.target.value))}>
              {playlists.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.trackCount} {p.trackCount === 1 ? 'song' : 'songs'}
                </option>
              ))}
            </select>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete this song?"
        message={deleting ? `“${deleting.title}” will be removed from the library and its audio file will be deleted from local storage. This cannot be undone.` : ''}
        confirmLabel="Delete song"
        danger
        busy={deleteBusy}
        onCancel={() => setDeleting(null)}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}

function shuffleTracks(tracks: Track[]): Track[] {
  const copy = [...tracks];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
