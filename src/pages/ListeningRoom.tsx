import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronUp,
  Clock3,
  Crown,
  Headphones,
  ListMusic,
  Lock,
  Megaphone,
  MessageCircle,
  Music2,
  Pause,
  Play,
  Plus,
  Radio,
  Repeat,
  Repeat1,
  Search,
  Send,
  Settings,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Swords,
  Trash2,
  UserMinus,
  Users,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import type { ChatMessage, RoomParticipant, RoomPermissions, RoomTheme, Track, UserRoomPermissions } from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { cn, EMOJI_REACTIONS, formatTime, ROOM_THEME_LIST, roomTheme, SOUNDBOARD } from '../lib/format';
import { useAuth } from '../state/auth';
import { useRoom } from '../state/room';
import { useToast } from '../state/toast';
import { RoomHeader } from '../components/RoomHeader';
import { Artwork, Avatar, ConfirmDialog, Modal, Spinner, Toggle } from '../components/ui';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function useTick(active: boolean): void {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setN((n) => (n + 1) % 1_000_000), 250);
    return () => window.clearInterval(timer);
  }, [active]);
}

function msgTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function pctStyle(value: number, min: number, max: number): CSSProperties {
  const pct = max === min ? 0 : Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  return { '--val': `${pct}%` } as CSSProperties;
}

// ---------------------------------------------------------------------------
// Seek bar (local drag, commits one seek command on release)
// ---------------------------------------------------------------------------

function SeekBar({ valueMs, durationMs, disabled, onSeek }: { valueMs: number; durationMs: number; disabled: boolean; onSeek: (ms: number) => void }) {
  const [drag, setDrag] = useState<number | null>(null);
  const dragRef = useRef<number | null>(null);
  const max = Math.max(1000, durationMs);
  const shown = Math.max(0, Math.min(max, drag ?? valueMs));
  const commit = () => {
    const v = dragRef.current;
    if (v === null) return;
    dragRef.current = null;
    setDrag(null);
    onSeek(v);
  };
  const keyCommit = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) commit();
  };
  return (
    <div>
      <input
        type="range"
        className="range"
        min={0}
        max={max}
        step={250}
        value={shown}
        disabled={disabled || durationMs <= 0}
        aria-label="Seek playback position"
        onChange={(e) => {
          const v = Number(e.target.value);
          dragRef.current = v;
          setDrag(v);
        }}
        onPointerUp={commit}
        onTouchEnd={commit}
        onKeyUp={keyCommit}
        style={pctStyle(shown, 0, max)}
      />
      <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] text-[var(--text-2)]">
        <span>{formatTime(shown)}</span>
        <span>{formatTime(durationMs)}</span>
      </div>
    </div>
  );
}

function VolumeControl({
  volume,
  muted,
  disabled,
  onCommit,
  onToggleMute,
}: {
  volume: number;
  muted: boolean;
  disabled: boolean;
  onCommit: (volume: number) => void;
  onToggleMute: () => void;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const dragRef = useRef<number | null>(null);
  const shown = muted ? 0 : drag ?? volume;
  const commit = () => {
    const v = dragRef.current;
    if (v === null) return;
    dragRef.current = null;
    setDrag(null);
    onCommit(v);
  };
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <button type="button" className="icon-btn h-8 w-8 shrink-0" onClick={onToggleMute} disabled={disabled} title={muted ? 'Unmute room' : 'Mute room'} aria-label={muted ? 'Unmute' : 'Mute'}>
        {muted || shown === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
      </button>
      <input
        type="range"
        className="range min-w-0 flex-1"
        min={0}
        max={100}
        step={1}
        value={Math.round(shown * 100)}
        disabled={disabled}
        aria-label="Room volume"
        onChange={(e) => {
          const v = Number(e.target.value) / 100;
          dragRef.current = v;
          setDrag(v);
        }}
        onPointerUp={commit}
        onTouchEnd={commit}
        onKeyUp={(e) => {
          if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) commit();
        }}
        style={pctStyle(shown * 100, 0, 100)}
      />
      <span className="w-9 shrink-0 text-right font-mono text-[11px] text-[var(--text-2)]">{Math.round(shown * 100)}%</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Add songs modal
// ---------------------------------------------------------------------------

function AddSongsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const room = useRoom();
  const { toast } = useToast();
  const { state } = room;
  const canQueue = state.myPermissions.canQueue;
  const canRequest = state.myPermissions.canRequest;
  const requestApproval = state.room.permissions.requestApproval && !room.isHost;

  const [tracks, setTracks] = useState<Track[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [addingId, setAddingId] = useState<number | null>(null);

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

  const add = async (track: Track, kind: 'queue' | 'request') => {
    if (addingId !== null) return;
    setAddingId(track.id);
    try {
      await room.request('queue:add', { trackId: track.id, kind });
      toast(kind === 'request' && requestApproval ? `Requested “${track.title}”. The host will review it.` : `Added “${track.title}” to the queue.`, 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setAddingId(null);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tracks;
    return tracks.filter((t) => [t.title, t.artist, t.album, t.folder].some((v) => v.toLowerCase().includes(q)));
  }, [tracks, search]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add songs from your library"
      subtitle={`${tracks.length} local tracks available to this host`}
      wide
      footer={
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Done
        </button>
      }
    >
      <div className="relative mb-4">
        <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-3)]" />
        <input className="input pl-10" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search title, artist, album or folder…" autoFocus />
      </div>
      {!canQueue && !canRequest && (
        <p className="mb-4 rounded-xl border border-amber-400/20 bg-amber-500/[0.07] px-3.5 py-2.5 text-xs text-amber-200">You do not have permission to add or request songs in this room.</p>
      )}
      {loading ? (
        <div className="flex justify-center py-10">
          <Spinner className="text-violet-400" />
        </div>
      ) : filtered.length === 0 ? (
        <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-[var(--text-2)]" style={{ borderColor: 'var(--line-strong)' }}>
          {tracks.length === 0 ? 'The host’s music library is empty.' : 'No songs match that search.'}
        </p>
      ) : (
        <div className="max-h-[46vh] space-y-1 overflow-y-auto pr-1">
          {filtered.map((track) => (
            <div key={track.id} className="flex items-center gap-3 rounded-2xl px-2 py-2 transition hover:bg-[var(--card-2)]">
              <Artwork url={track.artworkUrl} seed={`${track.album}-${track.artist}`} title={track.title} trackId={track.id} className="h-11 w-11" rounded="rounded-xl" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{track.title}</p>
                <p className="truncate text-xs text-[var(--text-2)]">
                  {track.artist} · {track.album} · {formatTime(track.durationMs)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {canQueue && (
                  <button type="button" className="btn btn-primary btn-sm" disabled={addingId !== null} onClick={() => void add(track, 'queue')}>
                    {addingId === track.id ? <Spinner size={13} /> : <Plus size={13} />} Add
                  </button>
                )}
                {canRequest && (requestApproval || !canQueue) && (
                  <button type="button" className={cn('btn btn-sm', canQueue ? 'btn-secondary' : 'btn-primary')} disabled={addingId !== null} onClick={() => void add(track, 'request')}>
                    {addingId === track.id ? <Spinner size={13} /> : null}
                    {requestApproval ? 'Request' : 'Add'}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Queue tab
// ---------------------------------------------------------------------------

function QueueTab({ onOpenAdd }: { onOpenAdd: () => void }) {
  const room = useRoom();
  const { state, isHost } = room;
  const { user } = useAuth();
  const { toast } = useToast();
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const canVote = isHost || state.room.permissions.allowVoting;
  const canAdd = state.myPermissions.canQueue || state.myPermissions.canRequest;
  const nowItem = state.nowPlaying;
  const queued = state.queue.filter((i) => i.status === 'queued');
  const requests = state.requests;

  const act = async (key: string, fn: () => Promise<unknown>) => {
    if (busyKey !== null) return;
    setBusyKey(key);
    try {
      await fn();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const move = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= queued.length) return;
    const ids = queued.map((q) => q.id);
    [ids[index], ids[target]] = [ids[target], ids[index]];
    void act(`move-${queued[index].id}`, () => room.request('queue:reorder', { itemIds: ids }));
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-3" style={{ borderColor: 'var(--line)' }}>
        <div className="flex items-center gap-2">
          <h2 className="font-display text-sm font-semibold">Up next</h2>
          <span className="chip !px-2 !py-0.5 text-[10px]">{queued.length}</span>
        </div>
        {canAdd && (
          <button type="button" className="btn btn-primary btn-sm" onClick={onOpenAdd}>
            <Plus size={14} /> Add songs
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {/* Pending requests */}
        {requests.length > 0 && (
          <div className="mb-3 rounded-2xl border border-amber-400/25 bg-amber-500/[0.06] p-2.5">
            <p className="mb-1.5 flex items-center gap-1.5 px-1 text-[10px] font-semibold uppercase tracking-wider text-amber-200">
              <Sparkles size={12} /> Song requests · {requests.length}
            </p>
            <div className="space-y-1.5">
              {requests.map((item) => (
                <div key={item.id} className="flex items-center gap-2.5 rounded-xl bg-[var(--card)]/70 p-2">
                  <Artwork url={item.track.artworkUrl} seed={`${item.track.album}-${item.track.artist}`} title={item.track.title} trackId={item.track.id} className="h-9 w-9" rounded="rounded-lg" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold">{item.track.title}</p>
                    <p className="truncate text-[10px] text-[var(--text-2)]">
                      {item.addedBy?.username || 'Someone'} · awaiting host
                    </p>
                  </div>
                  {isHost ? (
                    <div className="flex shrink-0 gap-1">
                      <button type="button" className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-300 transition hover:bg-emerald-500/35 disabled:opacity-50" disabled={busyKey !== null} onClick={() => void act(`approve-${item.id}`, () => room.request('queue:approve', { itemId: item.id, approve: true }))} title="Approve request" aria-label={`Approve ${item.track.title}`}>
                        <Check size={14} />
                      </button>
                      <button type="button" className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-500/15 text-rose-300 transition hover:bg-rose-500/30 disabled:opacity-50" disabled={busyKey !== null} onClick={() => void act(`decline-${item.id}`, () => room.request('queue:approve', { itemId: item.id, approve: false }))} title="Decline request" aria-label={`Decline ${item.track.title}`}>
                        <X size={14} />
                      </button>
                    </div>
                  ) : item.addedBy?.id === user?.id ? (
                    <button type="button" className="icon-btn h-7 w-7 hover:!text-rose-300" disabled={busyKey !== null} onClick={() => void act(`cancel-${item.id}`, () => room.request('queue:remove', { itemId: item.id }))} title="Cancel your request" aria-label="Cancel request">
                      <X size={13} />
                    </button>
                  ) : (
                    <Clock3 size={13} className="shrink-0 text-amber-300/70" />
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Now playing strip */}
        {nowItem && (
          <div className="mb-2 flex items-center gap-3 rounded-2xl border border-violet-400/25 bg-violet-500/[0.08] p-2.5">
            <Artwork url={nowItem.track.artworkUrl} seed={`${nowItem.track.album}-${nowItem.track.artist}`} title={nowItem.track.title} trackId={nowItem.track.id} className="h-11 w-11" rounded="rounded-xl" />
            <div className="min-w-0 flex-1">
              <p className="text-[9px] font-semibold uppercase tracking-wider text-violet-300">Now playing</p>
              <p className="truncate text-xs font-semibold">{nowItem.track.title}</p>
              <p className="truncate text-[10px] text-[var(--text-2)]">{nowItem.track.artist}</p>
            </div>
            <span className="flex h-4 items-end gap-[2px] text-violet-400" aria-hidden="true">
              {[0.5, 1, 0.7].map((h, i) => (
                <span key={i} className="animate-eq-bar block w-[2px] rounded-full bg-current" style={{ height: `${h * 100}%`, animationDelay: `${i * 0.12}s`, animationPlayState: state.playback.isPlaying ? 'running' : 'paused' }} />
              ))}
            </span>
          </div>
        )}

        {/* Queued songs */}
        {queued.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-500/10 text-violet-300">
              <ListMusic size={22} />
            </span>
            <p className="mt-3 text-sm font-semibold">{nowItem ? 'Nothing else queued yet' : 'The queue is empty'}</p>
            <p className="mt-1 max-w-[240px] text-xs leading-relaxed text-[var(--text-2)]">
              {canAdd ? 'Add songs from the host’s local library so the music keeps going.' : 'The host can add songs. You can request songs if requests are enabled.'}
            </p>
            {canAdd && (
              <button type="button" className="btn btn-secondary btn-sm mt-3" onClick={onOpenAdd}>
                <Plus size={14} /> Add songs
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-1">
            {queued.map((item, index) => {
              const canRemove = isHost || item.addedBy?.id === user?.id;
              return (
                <div key={item.id} className="group flex items-center gap-2 rounded-2xl px-1.5 py-2 transition hover:bg-[var(--card-2)]">
                  <button
                    type="button"
                    disabled={!canVote || busyKey !== null}
                    onClick={() => void act(`vote-${item.id}`, () => room.request('queue:vote', { itemId: item.id }))}
                    className={cn(
                      'flex h-12 w-9 shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl border text-[10px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-50',
                      item.votedByMe ? 'border-violet-400/60 bg-violet-500/15 text-violet-200' : 'border-[var(--line)] text-[var(--text-2)] hover:border-violet-400/40 hover:text-violet-200',
                    )}
                    title={canVote ? (item.votedByMe ? 'Remove your vote' : 'Vote for this song to move it up') : 'Voting is turned off in this room'}
                    aria-label={`Vote for ${item.track.title}`}
                    aria-pressed={item.votedByMe}
                  >
                    <ChevronUp size={13} />
                    {item.votes}
                  </button>
                  <Artwork url={item.track.artworkUrl} seed={`${item.track.album}-${item.track.artist}`} title={item.track.title} trackId={item.track.id} className="h-10 w-10" rounded="rounded-xl" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold">{item.track.title}</p>
                    <p className="truncate text-[10px] text-[var(--text-2)]">
                      {item.track.artist} · {formatTime(item.track.durationMs)}
                      {item.addedBy ? ` · added by ${item.addedBy.id === user?.id ? 'you' : item.addedBy.username}` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    {isHost && queued.length > 1 && (
                      <>
                        <button type="button" className="icon-btn h-7 w-7" disabled={index === 0 || busyKey !== null} onClick={() => move(index, -1)} title="Move up" aria-label={`Move ${item.track.title} up`}>
                          <ArrowUp size={12} />
                        </button>
                        <button type="button" className="icon-btn h-7 w-7" disabled={index === queued.length - 1 || busyKey !== null} onClick={() => move(index, 1)} title="Move down" aria-label={`Move ${item.track.title} down`}>
                          <ArrowDown size={12} />
                        </button>
                      </>
                    )}
                    {state.myPermissions.canControlPlayback && (
                      <button type="button" className="icon-btn h-7 w-7 hover:!text-violet-200" disabled={busyKey !== null} onClick={() => void act(`play-${item.id}`, () => room.request('queue:play', { itemId: item.id }))} title="Play this song now" aria-label={`Play ${item.track.title} now`}>
                        <Play size={12} fill="currentColor" />
                      </button>
                    )}
                    {canRemove && (
                      <button type="button" className="icon-btn h-7 w-7 hover:!text-rose-300" disabled={busyKey !== null} onClick={() => void act(`remove-${item.id}`, () => room.request('queue:remove', { itemId: item.id }))} title="Remove from queue" aria-label={`Remove ${item.track.title} from queue`}>
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {state.room.permissions.allowVoting ? (
          <p className="mt-3 px-2 text-[10px] leading-relaxed text-[var(--text-3)]">Votes move songs higher in the up-next order. Ties keep the host’s order.</p>
        ) : (
          <p className="mt-3 px-2 text-[10px] leading-relaxed text-[var(--text-3)]">Voting is turned off for this room. The host controls the order.</p>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Chat / comments / announcements
// ---------------------------------------------------------------------------

type ChatMode = 'chat' | 'comment' | 'announcement';

function MessageRow({ message, currentUserId }: { message: ChatMessage; currentUserId?: string }) {
  if (message.kind === 'system') {
    return (
      <div className="flex justify-center py-1">
        <span className="rounded-full bg-[var(--card-2)] px-2.5 py-1 text-center text-[10px] text-[var(--text-3)]">{message.content}</span>
      </div>
    );
  }
  const mine = Boolean(message.user && message.user.id === currentUserId);
  if (message.kind === 'announcement') {
    return (
      <div className="rounded-2xl border border-violet-400/35 bg-gradient-to-br from-violet-500/20 to-blue-500/10 p-3">
        <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-violet-200">
          <Megaphone size={12} /> Host announcement
          <span className="ml-auto font-normal normal-case tracking-normal text-[var(--text-3)]">{msgTime(message.createdAt)}</span>
        </p>
        <p className="mt-1.5 whitespace-pre-wrap break-words text-sm font-medium leading-relaxed text-[var(--text)]">{message.content}</p>
      </div>
    );
  }
  if (message.kind === 'comment') {
    return (
      <div className="flex gap-2.5">
        {message.user ? <Avatar user={message.user} size="sm" /> : null}
        <div className="min-w-0 flex-1 rounded-2xl rounded-tl-md border border-blue-400/25 bg-blue-500/[0.07] px-3 py-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
            <span className="font-semibold text-[var(--text)]">{mine ? 'You' : message.user?.username || 'Listener'}</span>
            <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-blue-200">
              <Music2 size={9} /> on {message.trackTitle || 'this song'}
            </span>
            <span className="ml-auto text-[10px] text-[var(--text-3)]">{msgTime(message.createdAt)}</span>
          </div>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-[var(--text)]">{message.content}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="flex gap-2.5">
      {message.user ? <Avatar user={message.user} size="sm" /> : null}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2 text-[11px]">
          <span className="truncate font-semibold text-[var(--text-2)]">{mine ? 'You' : message.user?.username || 'Listener'}</span>
          <span className="shrink-0 text-[10px] text-[var(--text-3)]">{msgTime(message.createdAt)}</span>
        </div>
        <p className="mt-0.5 whitespace-pre-wrap break-words rounded-2xl rounded-tl-md bg-[var(--card-2)] px-3 py-2 text-sm leading-relaxed text-[var(--text)]">{message.content}</p>
      </div>
    </div>
  );
}

function ChatTab() {
  const room = useRoom();
  const { state, messages, isHost } = room;
  const { user } = useAuth();
  const { toast } = useToast();
  const [mode, setMode] = useState<ChatMode>('chat');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  const canChat = state.myPermissions.canChat;
  const activeMode: ChatMode = mode === 'announcement' && !isHost ? 'chat' : mode;

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, activeMode]);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const content = text.trim();
    if (!content || sending || !canChat) return;
    setSending(true);
    try {
      await room.request('chat:send', {
        content,
        kind: activeMode,
        ...(activeMode === 'comment' && state.nowPlaying ? { trackId: state.nowPlaying.track.id } : {}),
      });
      setText('');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setSending(false);
    }
  };

  const placeholder =
    activeMode === 'announcement'
      ? 'Announce something to everyone in the room…'
      : activeMode === 'comment'
        ? state.nowPlaying
          ? `Comment on “${state.nowPlaying.track.title}”…`
          : 'Comment on the current song…'
        : 'Say something to the room…';

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={listRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3.5 py-4">
        {messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-500/10 text-violet-300">
              <MessageCircle size={22} />
            </span>
            <p className="mt-3 text-sm font-semibold">It’s quiet in here</p>
            <p className="mt-1 max-w-[230px] text-xs leading-relaxed text-[var(--text-2)]">Be the first to say hi, drop a reaction, or comment on the song that’s playing.</p>
          </div>
        ) : (
          messages.map((m) => <MessageRow key={m.id} message={m} currentUserId={user?.id} />)
        )}
      </div>

      {canChat ? (
        <div className="border-t p-3" style={{ borderColor: 'var(--line)' }}>
          <div className="mb-2 flex items-center gap-1.5">
            <button type="button" onClick={() => setMode('chat')} className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition', activeMode === 'chat' ? 'bg-violet-500/20 text-violet-200' : 'text-[var(--text-2)] hover:bg-[var(--card-2)]')}>
              <MessageCircle size={12} /> Chat
            </button>
            <button type="button" onClick={() => setMode('comment')} className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition', activeMode === 'comment' ? 'bg-blue-500/20 text-blue-200' : 'text-[var(--text-2)] hover:bg-[var(--card-2)]')}>
              <Music2 size={12} /> Song comment
            </button>
            {isHost && (
              <button type="button" onClick={() => setMode('announcement')} className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition', activeMode === 'announcement' ? 'bg-fuchsia-500/20 text-fuchsia-200' : 'text-[var(--text-2)] hover:bg-[var(--card-2)]')}>
                <Megaphone size={12} /> Announce
              </button>
            )}
          </div>
          <form onSubmit={send} className="flex items-center gap-2">
            <input className="input !h-10 min-w-0 flex-1 text-sm" value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} maxLength={400} disabled={sending} aria-label="Message" />
            <button type="submit" className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white transition disabled:opacity-40', activeMode === 'announcement' ? 'bg-gradient-to-br from-fuchsia-500 to-violet-500' : activeMode === 'comment' ? 'bg-gradient-to-br from-blue-500 to-cyan-500' : 'bg-gradient-to-br from-violet-500 to-blue-500')} disabled={sending || !text.trim()} aria-label="Send message">
              {sending ? <Spinner size={15} /> : <Send size={15} />}
            </button>
          </form>
          <p className="mt-1.5 text-right text-[10px] text-[var(--text-3)]">{text.length}/400</p>
        </div>
      ) : (
        <div className="flex items-center gap-2 border-t px-4 py-3 text-xs text-[var(--text-2)]" style={{ borderColor: 'var(--line)' }}>
          <Lock size={13} /> Chat is switched off for you in this room.
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// People / permissions / party / battle
// ---------------------------------------------------------------------------

type PermKey = keyof UserRoomPermissions;

function PeopleTab({ onOpenSettings }: { onOpenSettings: () => void }) {
  const room = useRoom();
  const { state, isHost, connected } = room;
  const { user } = useAuth();
  const { toast } = useToast();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [permBusy, setPermBusy] = useState<string | null>(null);
  const [kickTarget, setKickTarget] = useState<RoomParticipant | null>(null);
  const [kickBusy, setKickBusy] = useState(false);
  const [partyBusy, setPartyBusy] = useState(false);
  const [battleSeconds, setBattleSeconds] = useState(45);
  const [battleBusy, setBattleBusy] = useState(false);

  const battle = state.battle;
  const inBattle = battle.participants.some((p) => p.userId === user?.id);
  const current = battle.participants[battle.currentIndex];
  const remaining = battle.turnEndsAt ? Math.max(0, Math.ceil((battle.turnEndsAt - room.serverNow()) / 1000)) : null;
  const perms = state.room.permissions;

  const run = async (key: string, fn: () => Promise<unknown>, onErr?: (msg: string) => void) => {
    setPermBusy(key);
    try {
      await fn();
    } catch (err) {
      const msg = errorMessage(err);
      if (onErr) onErr(msg);
      else toast(msg, 'error');
    } finally {
      setPermBusy(null);
    }
  };

  const toggleParty = async (enabled: boolean) => {
    if (partyBusy) return;
    setPartyBusy(true);
    try {
      await room.request('party:toggle', { enabled });
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setPartyBusy(false);
    }
  };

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

  const permRows: { key: PermKey; label: string; hint: string; globalOn: boolean; blocked?: boolean; blockedNote?: string }[] = [
    { key: 'canDj', label: 'DJ Studio', hint: 'EQ, effects, cue deck and crossfader on the host output.', globalOn: perms.allowDJ },
    { key: 'canControlPlayback', label: 'Playback control', hint: 'Play, pause, skip, seek, volume, shuffle and repeat.', globalOn: perms.everyoneControl },
    { key: 'canQueue', label: 'Add to queue', hint: 'Add tracks from the local library straight to the queue.', globalOn: perms.everyoneQueue },
    { key: 'canRequest', label: 'Request songs', hint: 'Send song requests to the host for approval.', globalOn: false },
    { key: 'canChat', label: 'Chat & comments', hint: 'Send chat messages, song comments and reactions.', globalOn: false, blocked: !perms.allowChat, blockedNote: 'Chat is turned off for everyone in room settings.' },
  ];

  const rules = [
    { on: perms.everyoneQueue, label: 'Everyone can add songs' },
    { on: perms.everyoneControl, label: 'Everyone controls playback' },
    { on: perms.requestApproval, label: 'Requests need approval' },
    { on: perms.allowVoting, label: 'Voting is on' },
    { on: perms.allowChat, label: 'Chat is on' },
    { on: perms.allowSoundboard, label: 'Soundboard is on' },
    { on: perms.allowDJ, label: 'Everyone controls DJ Studio' },
  ];

  const confirmKick = async () => {
    if (!kickTarget || kickBusy) return;
    setKickBusy(true);
    try {
      await room.request('room:kick', { userId: kickTarget.id });
      toast(`${kickTarget.username} was removed from the room.`, 'success');
      setKickTarget(null);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setKickBusy(false);
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
      {/* Battle banner inside panel */}
      {battle.active && (
        <div className="mb-3 rounded-2xl border border-fuchsia-400/30 bg-gradient-to-br from-fuchsia-500/12 to-violet-600/10 p-3">
          <div className="flex items-center gap-2">
            <Swords size={15} className="text-fuchsia-300" />
            <p className="text-xs font-semibold">DJ Battle</p>
            {remaining !== null && current && (
              <span className="ml-auto rounded-full bg-black/25 px-2 py-0.5 font-mono text-[11px] font-semibold text-fuchsia-100">{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}</span>
            )}
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-2)]">
            {current ? (
              <>
                <strong className="font-semibold text-fuchsia-200">{current.username}</strong> has the decks. Turns rotate every {battle.turnSeconds}s and give DJ + playback control.
              </>
            ) : (
              'Waiting for DJs to join the battle.'
            )}
          </p>
          {battle.participants.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {battle.participants.map((p, i) => (
                <span key={p.userId} className={cn('chip !py-0.5 text-[10px]', i === battle.currentIndex && '!border-fuchsia-400/50 !bg-fuchsia-500/15 !text-fuchsia-100')}>
                  {p.avatarEmoji} {p.username}
                  {i === battle.currentIndex ? ' · on decks' : ''}
                </span>
              ))}
            </div>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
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
                <Swords size={13} /> Join battle
              </button>
            )}
            {!isHost && !inBattle && <span className="text-[10px] text-[var(--text-3)]">Up to 8 DJs per battle.</span>}
          </div>
        </div>
      )}

      {/* Host tools */}
      {isHost && (
        <div className="mb-3 rounded-2xl border p-3" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-2)]">
              <Settings size={12} /> Host tools
            </p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenSettings}>
              <Settings size={13} /> Room settings
            </button>
          </div>
          <div className="mt-3 flex items-center justify-between gap-3 border-t pt-3" style={{ borderColor: 'var(--line)' }}>
            <div>
              <p className="text-xs font-medium">Party Mode</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-2)]">Temporarily let everyone control playback, add songs freely and use the soundboard.</p>
            </div>
            <Toggle checked={state.partyMode} onChange={(v) => void toggleParty(v)} disabled={partyBusy} label="Party Mode" />
          </div>
          {!battle.active && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t pt-3" style={{ borderColor: 'var(--line)' }}>
              <div>
                <p className="flex items-center gap-1.5 text-xs font-medium">
                  <Swords size={13} className="text-fuchsia-300" /> DJ Battle
                </p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-2)]">Listeners join, then take turns with DJ and playback control.</p>
              </div>
              <div className="flex items-center gap-1.5">
                <select className="input !h-9 !w-auto !px-2 !py-0 text-xs" value={battleSeconds} onChange={(e) => setBattleSeconds(Number(e.target.value))} aria-label="Turn length">
                  {[30, 45, 60, 90].map((s) => (
                    <option key={s} value={s}>
                      {s}s turns
                    </option>
                  ))}
                </select>
                <button type="button" className="btn btn-primary btn-sm" disabled={battleBusy} onClick={() => void battleAction(() => room.request('dj:battle:start', { turnSeconds: battleSeconds }))}>
                  Start
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Connection + listeners */}
      <div className="mb-2 flex items-center justify-between px-1">
        <h2 className="flex items-center gap-1.5 font-display text-sm font-semibold">
          <Users size={14} /> Listeners
          <span className="chip !px-2 !py-0.5 text-[10px]">{state.participants.length}/{state.room.maxParticipants}</span>
        </h2>
        <span className={cn('text-[10px] font-medium', connected ? 'text-emerald-300' : 'text-amber-300')}>{connected ? 'Connected' : 'Reconnecting…'}</span>
      </div>

      <div className="mb-3 space-y-2">
        {state.participants.map((p) => {
          const isSelf = p.id === user?.id;
          const manageable = isHost && p.role !== 'host' && !isSelf;
          const open = expanded === p.id;
          return (
            <div key={p.id} className="rounded-2xl border" style={{ borderColor: open ? 'rgba(139,92,246,0.4)' : 'var(--line)', background: 'var(--card)' }}>
              <div className="flex items-center gap-2.5 p-2.5">
                <Avatar user={p} size="md" online={p.online} />
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 truncate text-sm font-semibold">
                    <span className="truncate">{p.username}</span>
                    {isSelf && <span className="text-[10px] font-normal text-[var(--text-3)]">(you)</span>}
                    {p.role === 'host' && <Crown size={12} className="shrink-0 text-amber-300" />}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    {p.role === 'host' && <span className="chip !border-amber-400/25 !bg-amber-500/10 !px-1.5 !py-0 !text-[9px] !text-amber-200">Host</span>}
                    {p.role !== 'host' && p.canDj && (
                      <span className="chip !px-1.5 !py-0 !text-[9px]">
                        <Headphones size={9} /> DJ
                      </span>
                    )}
                    {p.role !== 'host' && p.canControlPlayback && <span className="chip !px-1.5 !py-0 !text-[9px]">Controls</span>}
                    {!p.online && <span className="text-[9px] text-[var(--text-3)]">Offline · can rejoin with the code</span>}
                  </div>
                </div>
                {manageable && (
                  <button type="button" className={cn('icon-btn h-8 w-8', open && 'active')} onClick={() => setExpanded(open ? null : p.id)} title={`Manage ${p.username}`} aria-label={`Manage ${p.username}`} aria-expanded={open}>
                    <SlidersHorizontal size={14} />
                  </button>
                )}
              </div>
              {manageable && open && (
                <div className="animate-fade-up space-y-2.5 border-t px-3 pb-3 pt-3" style={{ borderColor: 'var(--line)' }}>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-3)]">Permissions for {p.username}</p>
                  {permRows.map((row) => {
                    const disabled = row.globalOn || Boolean(row.blocked) || permBusy !== null;
                    return (
                      <div key={row.key} className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-medium">{row.label}</p>
                          <p className="text-[10px] leading-snug text-[var(--text-3)]">{row.blocked ? row.blockedNote : row.globalOn ? 'Already granted to everyone in room defaults.' : row.hint}</p>
                        </div>
                        <Toggle
                          checked={Boolean(p[row.key])}
                          disabled={disabled}
                          label={`${row.label} for ${p.username}`}
                          onChange={(v) =>
                            void run(`${p.id}:${row.key}`, () => room.request('room:permission', { userId: p.id, permissions: { [row.key]: v } }), (msg) => toast(msg, 'error'))
                          }
                        />
                      </div>
                    );
                  })}
                  <div className="flex items-center justify-between gap-2 border-t pt-3" style={{ borderColor: 'var(--line)' }}>
                    <span className="text-[10px] text-[var(--text-3)]">Removing keeps their history but disconnects them now.</span>
                    <button type="button" className="btn btn-danger btn-sm shrink-0" onClick={() => setKickTarget(p)}>
                      <UserMinus size={13} /> Remove
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {state.participants.some((p) => !p.online) && isHost && <p className="px-1 text-[10px] leading-relaxed text-[var(--text-3)]">Offline listeners keep their spot until they return or you remove them.</p>}
      </div>

      {/* Room rules summary */}
      <div className="rounded-2xl border p-3" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
        <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-3)]">Room rules</p>
        <div className="flex flex-wrap gap-1.5">
          {rules.map((r) => (
            <span key={r.label} className={cn('chip !py-0.5 text-[10px]', r.on ? '!border-emerald-400/25 !bg-emerald-500/10 !text-emerald-200' : 'opacity-45')}>
              {r.on ? '✓' : '×'} {r.label}
            </span>
          ))}
        </div>
        {!isHost && <p className="mt-2 text-[10px] leading-relaxed text-[var(--text-3)]">The host can grant you extra permissions at any time, or start a DJ Battle where everyone gets a turn.</p>}
      </div>

      <ConfirmDialog
        open={Boolean(kickTarget)}
        title={kickTarget ? `Remove ${kickTarget.username} from the room?` : 'Remove listener?'}
        message="They will be disconnected from this room immediately. In a public room they can rejoin; in a private room they need the code and password again."
        confirmLabel={kickBusy ? 'Removing…' : 'Remove listener'}
        danger
        busy={kickBusy}
        onCancel={() => setKickTarget(null)}
        onConfirm={() => void confirmKick()}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Room settings modal (host only)
// ---------------------------------------------------------------------------

const SETTINGS_PERMISSIONS: { key: keyof RoomPermissions; label: string; hint: string }[] = [
  { key: 'everyoneQueue', label: 'Everyone can add songs', hint: 'Add tracks straight to the shared queue.' },
  { key: 'everyoneControl', label: 'Everyone can control playback', hint: 'Play, pause, skip, seek and change volume.' },
  { key: 'requestApproval', label: 'Requests need host approval', hint: 'Song requests wait for you before joining the queue.' },
  { key: 'allowVoting', label: 'Allow voting', hint: 'Votes reorder the up-next queue.' },
  { key: 'allowChat', label: 'Allow room chat', hint: 'Chat, song comments and reactions.' },
  { key: 'allowSoundboard', label: 'Allow soundboard', hint: 'Listeners can trigger sound effects on the host output.' },
  { key: 'allowDJ', label: 'Everyone can control DJ Studio', hint: 'Anyone can change EQ, effects and cue deck.' },
];

function RoomSettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const room = useRoom();
  const { state } = room;
  const { toast } = useToast();
  const navigate = useNavigate();

  const [name, setName] = useState(state.room.name);
  const [description, setDescription] = useState(state.room.description);
  const [theme, setTheme] = useState<RoomTheme>(state.room.theme);
  const [isPublic, setIsPublic] = useState(state.room.isPublic);
  const [maxParticipants, setMaxParticipants] = useState(state.room.maxParticipants);
  const [permissions, setPermissions] = useState<RoomPermissions>(state.room.permissions);
  const [newPassword, setNewPassword] = useState('');
  const [removePassword, setRemovePassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [endOpen, setEndOpen] = useState(false);
  const [ending, setEnding] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(state.room.name);
    setDescription(state.room.description);
    setTheme(state.room.theme);
    setIsPublic(state.room.isPublic);
    setMaxParticipants(state.room.maxParticipants);
    setPermissions(state.room.permissions);
    setNewPassword('');
    setRemovePassword(false);
    setError('');
    setEndOpen(false);
    setEnding(false);
    // Only reset when the modal opens, not on every incoming room state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const save = async () => {
    if (busy) return;
    if (!name.trim()) {
      setError('A room name is required.');
      return;
    }
    if (newPassword && (newPassword.length < 4 || newPassword.length > 64)) {
      setError('New passwords must be 4–64 characters.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const patch: Record<string, unknown> = { name: name.trim(), description: description.trim(), theme, isPublic, maxParticipants, permissions };
      if (newPassword) patch.password = newPassword;
      if (removePassword) patch.removePassword = true;
      await room.request('room:update', { patch });
      toast('Room settings saved.', 'success');
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const endRoom = async () => {
    if (ending) return;
    setEnding(true);
    try {
      await room.request('room:close');
      navigate('/rooms');
    } catch (err) {
      setError(errorMessage(err));
      setEnding(false);
      setEndOpen(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Room settings"
      subtitle="Changes apply to everyone in the room right away."
      wide
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy}>
            {busy ? <Spinner size={15} /> : null} Save changes
          </button>
        </>
      }
    >
      <div className="space-y-6">
        {error && <p className="rounded-xl border border-rose-400/25 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200">{error}</p>}

        <section className="space-y-4">
          <h3 className="font-display text-sm font-semibold">Room details</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="settings-name">
                Room name
              </label>
              <input id="settings-name" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={50} />
            </div>
            <div>
              <label className="label" htmlFor="settings-description">
                Description
              </label>
              <input id="settings-description" className="input" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={240} placeholder="What is the vibe?" />
            </div>
          </div>
          <div>
            <span className="label">Theme</span>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {ROOM_THEME_LIST.map((t) => (
                <button key={t.id} type="button" onClick={() => setTheme(t.id)} className={cn('flex flex-col items-center gap-1.5 rounded-2xl border p-2 transition', theme === t.id ? 'border-violet-400/60 bg-violet-500/10' : 'border-[var(--line)] hover:border-[var(--line-strong)]')} aria-pressed={theme === t.id}>
                  <span className={cn('h-9 w-full rounded-xl border border-white/10', t.gradient)} />
                  <span className="text-[10px] font-medium">{t.name}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-3 rounded-2xl border p-3.5" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
              <div>
                <p className="text-sm font-medium">Public room</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-2)]">Show this room in Discover Rooms on this host.</p>
              </div>
              <Toggle checked={isPublic} onChange={setIsPublic} label="Public room" />
            </div>
            <div className="rounded-2xl border p-3.5" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="label !mb-0" htmlFor="settings-max">
                  Max participants
                </label>
                <span className="chip !px-2 !py-0.5 text-[10px]">{maxParticipants}</span>
              </div>
              <input id="settings-max" type="range" className="range" min={2} max={50} step={1} value={maxParticipants} onChange={(e) => setMaxParticipants(Number(e.target.value))} style={pctStyle(maxParticipants, 2, 50)} />
              <p className="mt-1.5 text-[10px] text-[var(--text-3)]">Current listeners: {state.participants.length}. Lowering below that only blocks new joins.</p>
            </div>
          </div>
          <div className="rounded-2xl border p-3.5" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
            <p className="text-sm font-medium">{state.room.hasPassword && !removePassword ? 'Change or remove password' : 'Password protection'}</p>
            {state.room.hasPassword && !removePassword && (
              <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--text-2)]">
                <Lock size={11} /> This room currently requires a password.
              </p>
            )}
            {removePassword ? (
              <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                <span>Password will be removed when you save.</span>
                <button type="button" className="font-semibold underline" onClick={() => setRemovePassword(false)}>
                  Undo
                </button>
              </div>
            ) : (
              <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
                <input
                  type="password"
                  className="input min-w-0 flex-1"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder={state.room.hasPassword ? 'New password (leave blank to keep current)' : 'Optional password, 4–64 characters'}
                  maxLength={64}
                  autoComplete="new-password"
                />
                {state.room.hasPassword && (
                  <button
                    type="button"
                    className="btn btn-secondary shrink-0"
                    onClick={() => {
                      setRemovePassword(true);
                      setNewPassword('');
                    }}
                  >
                    Remove password
                  </button>
                )}
              </div>
            )}
          </div>
        </section>

        <section>
          <h3 className="mb-1 font-display text-sm font-semibold">Default permissions</h3>
          <p className="mb-3 text-xs text-[var(--text-2)]">These set the baseline for everyone. Use the Listeners list to adjust each person.</p>
          <div className="space-y-1">
            {SETTINGS_PERMISSIONS.map((row) => (
              <div key={row.key} className="flex items-center justify-between gap-4 border-t py-3 first:border-t-0" style={{ borderColor: 'var(--line)' }}>
                <div>
                  <p className="text-sm font-medium">{row.label}</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-2)]">{row.hint}</p>
                </div>
                <Toggle checked={permissions[row.key]} onChange={(v) => setPermissions((p) => ({ ...p, [row.key]: v }))} label={row.label} />
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-2xl border border-rose-400/25 bg-rose-500/[0.06] p-4">
          <h3 className="font-display text-sm font-semibold text-rose-200">Danger zone</h3>
          {endOpen ? (
            <div className="mt-2.5">
              <p className="text-xs leading-relaxed text-rose-100/85">End the room for everyone? Playback stops, listeners are disconnected, and nobody can rejoin this room. Your listening history and chat log stay saved locally.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEndOpen(false)} disabled={ending}>
                  Keep room open
                </button>
                <button type="button" className="btn btn-danger btn-sm" onClick={() => void endRoom()} disabled={ending}>
                  {ending ? <Spinner size={13} /> : null} Yes, end room for everyone
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs leading-relaxed text-[var(--text-2)]">Ending closes the room, stops audio for everyone, and blocks new joins.</p>
              <button type="button" className="btn btn-danger btn-sm" onClick={() => setEndOpen(true)}>
                End room
              </button>
            </div>
          )}
        </section>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Listening Room page
// ---------------------------------------------------------------------------

export default function ListeningRoomPage() {
  const room = useRoom();
  const { state, isHost, connected, hostAudioReady, enableHostAudio } = room;
  const { toast } = useToast();
  const [tab, setTab] = useState<'queue' | 'chat' | 'people'>('queue');
  const [addOpen, setAddOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [battleBusy, setBattleBusy] = useState(false);

  const { user } = useAuth();
  const battle = state.battle;
  const inBattle = battle.participants.some((p) => p.userId === user?.id);
  const currentDj = battle.participants[battle.currentIndex];

  useTick(Boolean(state.playback.isPlaying || battle.active));

  const pb = state.playback;
  const nowItem = state.nowPlaying;
  const duration = nowItem?.track.durationMs || 0;
  const serverNow = room.serverNow();
  const rawPos = nowItem ? (pb.isPlaying ? pb.positionMs + Math.max(0, serverNow - pb.startedAt) * pb.rate : pb.positionMs) : 0;
  const position = duration > 0 ? Math.max(0, Math.min(duration, rawPos)) : Math.max(0, rawPos);

  const theme = roomTheme(state.room.theme);
  const canControl = state.myPermissions.canControlPlayback;
  const canSoundboard = isHost || state.room.permissions.allowSoundboard;
  const queued = state.queue.filter((i) => i.status === 'queued');
  const battleRemaining = battle.turnEndsAt ? Math.max(0, Math.ceil((battle.turnEndsAt - serverNow) / 1000)) : null;

  const command = useCallback(
    async (action: string, value?: number | string | boolean) => {
      try {
        await room.request('playback:command', value === undefined ? { action } : { action, value });
      } catch (err) {
        toast(errorMessage(err), 'error');
      }
    },
    [room, toast],
  );

  const sendReaction = (emoji: string) => {
    room.send('reaction:send', { emoji });
  };

  const triggerSound = async (sound: string) => {
    try {
      await room.request('soundboard:play', { sound });
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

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

  const repeatNext = pb.repeat === 'off' ? 'all' : pb.repeat === 'all' ? 'one' : 'off';

  return (
    <div className="min-h-screen">
      <RoomHeader variant="room" />

      <main className="mx-auto max-w-[1500px] px-3 pb-16 pt-4 sm:px-5 sm:pt-6">
        {/* Status banners */}
        <div className="mb-4 space-y-2.5">
          {!connected && (
            <div className="flex items-center gap-2.5 rounded-2xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
              <WifiOff size={16} className="shrink-0 animate-pulse text-amber-300" />
              <span>Connection to the host was lost. Reconnecting… playback controls are paused until you are back.</span>
            </div>
          )}
          {isHost && !hostAudioReady && (
            <div className="flex flex-col gap-3 rounded-2xl border border-amber-400/35 bg-amber-500/10 px-4 py-3.5 text-sm text-amber-50 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2.5">
                <Volume2 size={17} className="mt-0.5 shrink-0 text-amber-300" />
                <div>
                  <p className="font-semibold">Your speakers are not enabled yet</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-amber-100/75">Browsers block sound until you tap once. Enable host audio now so everyone hears the music from this device.</p>
                </div>
              </div>
              <button type="button" className="btn btn-primary shrink-0" onClick={enableHostAudio}>
                <Volume2 size={15} /> Enable host audio
              </button>
            </div>
          )}
          {state.partyMode && (
            <div className="flex flex-col gap-2.5 rounded-2xl border border-violet-400/35 bg-gradient-to-r from-violet-500/15 to-fuchsia-500/10 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
              <p className="flex items-center gap-2.5">
                <Sparkles size={16} className="shrink-0 text-violet-300" />
                <span>
                  <strong className="font-semibold">Party Mode is ON.</strong>{' '}
                  <span className="text-[var(--text-2)]">Everyone can control playback, add songs freely and use the soundboard.</span>
                </span>
              </p>
              {isHost && (
                <button type="button" className="btn btn-secondary btn-sm shrink-0" onClick={() => void battleAction(() => room.request('party:toggle', { enabled: false }))}>
                  Turn off
                </button>
              )}
            </div>
          )}
          {battle.active && (
            <div className="flex flex-col gap-2.5 rounded-2xl border border-fuchsia-400/35 bg-gradient-to-r from-fuchsia-500/15 to-violet-600/10 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
              <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <Swords size={16} className="shrink-0 text-fuchsia-300" />
                <span>
                  <strong className="font-semibold">DJ Battle.</strong>{' '}
                  {currentDj ? (
                    <>
                      <strong className="font-semibold text-fuchsia-100">{currentDj.username}</strong> is on the decks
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
                    <Swords size={13} /> Join battle
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_370px] xl:grid-cols-[minmax(0,1fr)_400px] xl:gap-6">
          {/* Stage */}
          <div className="min-w-0 space-y-5">
            <section className="relative overflow-hidden rounded-4xl border p-5 sm:p-7" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
              <div className={cn('pointer-events-none absolute inset-0 opacity-40', theme.gradient)} aria-hidden="true" />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-transparent via-[var(--card)]/30 to-[var(--card)]" aria-hidden="true" />

              <div className="relative">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cn('chip', nowItem && pb.isPlaying && 'chip-success')}>
                      {nowItem ? (
                        <>
                          <span className={cn('h-1.5 w-1.5 rounded-full', pb.isPlaying ? 'animate-pulse bg-emerald-400' : 'bg-slate-400')} />
                          {pb.isPlaying ? 'Now playing' : 'Paused'}
                        </>
                      ) : (
                        'Nothing playing'
                      )}
                    </span>
                    {pb.rate !== 1 && (
                      <span className="chip">
                        <span className="font-mono">{pb.rate.toFixed(2)}×</span> speed
                      </span>
                    )}
                    {pb.crossfadeSec > 0 && <span className="chip">{pb.crossfadeSec}s crossfade</span>}
                    {pb.muted && (
                      <span className="chip !border-amber-400/25 !bg-amber-500/10 !text-amber-200">
                        <VolumeX size={11} /> Muted
                      </span>
                    )}
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-2)]">
                    <Radio size={12} className={isHost ? 'text-violet-300' : 'text-blue-300'} />
                    {isHost ? 'Host audio · playing on this device' : `Hosted by ${state.room.hostName} · audio plays on the host device`}
                  </span>
                </div>

                {/* Album artwork centerpiece */}
                <div className="relative mx-auto mt-6 w-full max-w-[280px] sm:max-w-[330px]">
                  <div className="pointer-events-none absolute -inset-4 rounded-[2.6rem] opacity-70 blur-2xl transition-opacity duration-700" style={{ background: `radial-gradient(circle at 50% 60%, ${theme.glow} 0%, transparent 70%)`, opacity: pb.isPlaying ? 0.8 : 0.35 }} aria-hidden="true" />
                  {nowItem ? (
                    <Artwork url={nowItem.track.artworkUrl} seed={`${nowItem.track.album}-${nowItem.track.artist}`} title={nowItem.track.title} trackId={nowItem.track.id} className={cn('relative w-full rounded-[2rem] shadow-lift ring-1 ring-white/10 transition-transform duration-700', pb.isPlaying ? 'scale-100' : 'scale-[0.97]')} rounded="rounded-[2rem]" />
                  ) : (
                    <Artwork theme={state.room.theme} seed={state.room.name} showIcon={false} className="relative w-full rounded-[2rem] shadow-lift ring-1 ring-white/10" rounded="rounded-[2rem]" />
                  )}
                  {!nowItem && (
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/85">
                      <span className="flex h-16 w-16 items-center justify-center rounded-3xl border border-white/20 bg-black/25 backdrop-blur-md">
                        <Radio size={28} />
                      </span>
                    </div>
                  )}
                </div>

                {/* Title */}
                <div className="mt-5 text-center">
                  <h2 className="truncate font-display text-2xl font-bold tracking-tight sm:text-3xl">{nowItem ? nowItem.track.title : 'Waiting for the first song'}</h2>
                  <p className="mt-1 truncate text-sm text-[var(--text-2)]">
                    {nowItem ? (
                      <>
                        {nowItem.track.artist}
                        <span className="text-[var(--text-3)]"> · {nowItem.track.album}</span>
                      </>
                    ) : canControl ? (
                      'Add songs to the queue and press play.'
                    ) : (
                      'The host will start the music soon.'
                    )}
                  </p>
                </div>

                {/* Seek */}
                <div className="mx-auto mt-5 max-w-xl">
                  <SeekBar valueMs={position} durationMs={duration} disabled={!canControl || !nowItem} onSeek={(ms) => void command('seek', ms)} />
                </div>

                {/* Transport controls */}
                <div className="mx-auto mt-4 flex max-w-xl flex-col items-center gap-4">
                  <div className="flex items-center justify-center gap-2.5 sm:gap-4">
                    <button
                      type="button"
                      className={cn('flex h-10 w-10 items-center justify-center rounded-full transition disabled:cursor-not-allowed disabled:opacity-35', pb.shuffle ? 'bg-violet-500/20 text-violet-200' : 'text-[var(--text-2)] hover:bg-[var(--card-2)] hover:text-[var(--text)]')}
                      disabled={!canControl}
                      onClick={() => void command('shuffle', !pb.shuffle)}
                      title={pb.shuffle ? 'Shuffle is on' : 'Shuffle upcoming songs'}
                      aria-label="Toggle shuffle"
                      aria-pressed={pb.shuffle}
                    >
                      <Shuffle size={17} />
                    </button>
                    <button type="button" className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--text-2)] transition hover:bg-[var(--card-2)] hover:text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-35" disabled={!canControl} onClick={() => void command('prev')} title="Previous song" aria-label="Previous song">
                      <SkipBack size={20} fill="currentColor" />
                    </button>
                    <button
                      type="button"
                      className="flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-blue-500 text-white shadow-glow transition hover:scale-[1.04] active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:scale-100 sm:h-[70px] sm:w-[70px]"
                      disabled={!canControl || (!nowItem && queued.length === 0)}
                      onClick={() => void command(pb.isPlaying ? 'pause' : 'play')}
                      title={pb.isPlaying ? 'Pause for everyone' : 'Play for everyone'}
                      aria-label={pb.isPlaying ? 'Pause' : 'Play'}
                    >
                      {pb.isPlaying ? <Pause size={26} fill="currentColor" /> : <Play size={26} fill="currentColor" className="ml-1" />}
                    </button>
                    <button type="button" className="flex h-11 w-11 items-center justify-center rounded-full text-[var(--text-2)] transition hover:bg-[var(--card-2)] hover:text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-35" disabled={!canControl} onClick={() => void command('next')} title="Next song" aria-label="Next song">
                      <SkipForward size={20} fill="currentColor" />
                    </button>
                    <button
                      type="button"
                      className={cn('relative flex h-10 w-10 items-center justify-center rounded-full transition disabled:cursor-not-allowed disabled:opacity-35', pb.repeat !== 'off' ? 'bg-violet-500/20 text-violet-200' : 'text-[var(--text-2)] hover:bg-[var(--card-2)] hover:text-[var(--text)]')}
                      disabled={!canControl}
                      onClick={() => void command('repeat', repeatNext)}
                      title={`Repeat: ${pb.repeat === 'off' ? 'off' : pb.repeat === 'all' ? 'all songs' : 'one song'}`}
                      aria-label="Cycle repeat mode"
                    >
                      {pb.repeat === 'one' ? <Repeat1 size={17} /> : <Repeat size={17} />}
                    </button>
                  </div>

                  {/* Volume */}
                  <div className="flex w-full max-w-md items-center justify-center">
                    <VolumeControl
                      volume={pb.volume}
                      muted={pb.muted}
                      disabled={!canControl}
                      onCommit={(v) => void command('volume', v)}
                      onToggleMute={() => void command('mute', !pb.muted)}
                    />
                  </div>

                  {!canControl && (
                    <p className="flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] text-[var(--text-2)]" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                      <Lock size={12} /> Only the host can control playback right now. Ask for permission or join a DJ Battle.
                    </p>
                  )}

                  {nowItem && (
                    <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-[var(--text-3)]">
                      <span>Added by {nowItem.addedBy ? (nowItem.addedBy.id === user?.id ? 'you' : nowItem.addedBy.username) : 'the host'}</span>
                      <span>·</span>
                      <span>{queued.length} up next</span>
                      <span>·</span>
                      <span>
                        {state.room.onlineCount} listening in {state.room.name}
                      </span>
                    </div>
                  )}
                </div>

                {!nowItem && (
                  <div className="mt-5 flex flex-col items-center gap-2 text-center">
                    {(state.myPermissions.canQueue || state.myPermissions.canRequest) && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => {
                          setTab('queue');
                          setAddOpen(true);
                        }}
                      >
                        <Plus size={16} /> Add songs to the queue
                      </button>
                    )}
                    <p className="text-xs text-[var(--text-2)]">Songs play on the host device. Everyone in the room stays in sync from the server clock.</p>
                  </div>
                )}
              </div>
            </section>

            {/* Reactions + soundboard */}
            <section className="card p-4 sm:p-5">
              <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:gap-6">
                <div className="min-w-0 flex-1">
                  <div className="mb-2.5 flex items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-semibold">Live reactions</h3>
                    <span className="text-[11px] text-[var(--text-3)]">Floats across everyone’s screen</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {EMOJI_REACTIONS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => sendReaction(emoji)}
                        className="flex h-10 w-10 items-center justify-center rounded-xl border text-lg transition hover:-translate-y-0.5 hover:border-violet-400/50 hover:bg-violet-500/10 active:scale-90"
                        style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}
                        aria-label={`React with ${emoji}`}
                        title={`React with ${emoji}`}
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="hidden w-px self-stretch bg-[var(--line)] xl:block" aria-hidden="true" />

                <div className="min-w-0 flex-1">
                  <div className="mb-2.5 flex items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-semibold">Soundboard</h3>
                    <span className="text-[11px] text-[var(--text-3)]">{isHost ? 'Plays through your speakers' : 'Plays on the host’s speakers'}</span>
                  </div>
                  {canSoundboard ? (
                    <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8 xl:grid-cols-4">
                      {SOUNDBOARD.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => void triggerSound(s.id)}
                          className="flex flex-col items-center gap-1 rounded-xl border px-1.5 py-2 text-[10px] font-medium text-[var(--text-2)] transition hover:-translate-y-0.5 hover:border-blue-400/50 hover:bg-blue-500/10 hover:text-[var(--text)] active:scale-95"
                          style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}
                          title={`Play ${s.label}`}
                          aria-label={`Play ${s.label} sound effect`}
                        >
                          <span className="text-base leading-none" aria-hidden="true">
                            {s.icon}
                          </span>
                          <span className="truncate">{s.label}</span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="flex items-center gap-2 rounded-xl border px-3 py-2.5 text-xs text-[var(--text-2)]" style={{ borderColor: 'var(--line)' }}>
                      <SlidersHorizontal size={13} /> The soundboard is turned off for listeners in this room.
                    </p>
                  )}
                </div>
              </div>
            </section>
          </div>

          {/* Side panel */}
          <aside className="min-w-0 lg:sticky lg:top-20 lg:self-start">
            <div className="flex h-[68vh] min-h-[460px] flex-col overflow-hidden rounded-4xl border shadow-soft lg:h-[calc(100vh-11.5rem)] lg:max-h-[820px]" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
              <div className="flex items-center gap-1 border-b p-2" style={{ borderColor: 'var(--line)' }}>
                {(
                  [
                    { id: 'queue' as const, label: 'Queue', icon: ListMusic, badge: queued.length, dot: state.requests.length > 0 },
                    { id: 'chat' as const, label: 'Chat', icon: MessageCircle, badge: undefined, dot: false },
                    { id: 'people' as const, label: 'People', icon: Users, badge: state.participants.length, dot: false },
                  ]
                ).map((t) => {
                  const Icon = t.icon;
                  const active = tab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTab(t.id)}
                      className={cn('relative flex flex-1 items-center justify-center gap-1.5 rounded-2xl px-2 py-2.5 text-sm font-medium transition', active ? 'bg-gradient-to-r from-violet-500/25 to-blue-500/15 text-[var(--text)]' : 'text-[var(--text-2)] hover:bg-[var(--card-2)] hover:text-[var(--text)]')}
                      aria-pressed={active}
                    >
                      <Icon size={15} className={active ? 'text-violet-300' : ''} />
                      {t.label}
                      {t.badge !== undefined && <span className="rounded-full bg-[var(--card-2)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--text-2)]">{t.badge}</span>}
                      {t.dot && <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-amber-400" title="Pending song requests" />}
                    </button>
                  );
                })}
                {isHost && (
                  <button type="button" className="icon-btn ml-0.5 h-9 w-9 shrink-0" onClick={() => setSettingsOpen(true)} title="Room settings" aria-label="Room settings">
                    <Settings size={15} />
                  </button>
                )}
              </div>

              <div className="flex min-h-0 flex-1 flex-col">
                {tab === 'queue' && <QueueTab onOpenAdd={() => setAddOpen(true)} />}
                {tab === 'chat' && <ChatTab />}
                {tab === 'people' && <PeopleTab onOpenSettings={() => setSettingsOpen(true)} />}
              </div>
            </div>
          </aside>
        </div>
      </main>

      <AddSongsModal open={addOpen} onClose={() => setAddOpen(false)} />
      {isHost && <RoomSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}
