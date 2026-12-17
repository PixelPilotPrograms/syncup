import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Clock3,
  DoorOpen,
  Headphones,
  History as HistoryIcon,
  ListMusic,
  LogIn,
  Music2,
  Play,
  Plus,
  Radio,
  Sparkles,
  Upload,
  Users,
  Wifi,
} from 'lucide-react';
import type { FriendInfo, HistoryEntry, Playlist, RoomSummary, Track } from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { cn, formatLongDuration, formatTime, greeting, roomTheme, timeAgo } from '../lib/format';
import { useAuth } from '../state/auth';
import { usePlayer } from '../state/player';
import { useSocket } from '../state/socket';
import { Artwork, Avatar, EmptyState, OfflineBadge, SectionHeader, Spinner } from '../components/ui';
import { EqualizerBars, Spectrum } from '../components/Visualizer';

type HomeData = {
  recentTracks: Track[];
  recentHistory: HistoryEntry[];
  sessions: { key: string; roomCode: string | null; roomName: string | null; roomTheme: string | null; playedAt: number; trackCount: number; source: string }[];
  playlists: Playlist[];
  friends: FriendInfo[];
  friendsListening: FriendInfo[];
  recentRooms: RoomSummary[];
  libraryCount: number;
  favoriteCount: number;
};

export default function HomePage() {
  const { user } = useAuth();
  const player = usePlayer();
  const socket = useSocket();
  const [data, setData] = useState<HomeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api<HomeData>('/api/home');
      setData(res);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const refresh = () => void load();
    window.addEventListener('focus', refresh);
    const offPresence = socket.on('presence:update', refresh);
    const offFriend = socket.on('friend:update', refresh);
    const timer = window.setInterval(refresh, 30_000);
    return () => {
      window.removeEventListener('focus', refresh);
      offPresence();
      offFriend();
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  if (loading) {
    return (
      <div className="flex min-h-[55vh] items-center justify-center">
        <Spinner size={26} className="text-violet-400" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <EmptyState
        icon={Wifi}
        title="Could not load your home screen"
        description={error}
        action={
          <button type="button" className="btn btn-primary" onClick={() => { setLoading(true); void load(); }}>
            Try again
          </button>
        }
      />
    );
  }

  if (!data || !user) return null;
  const firstName = user.username.split(' ')[0];
  const liveFriends = data.friendsListening.length > 0 ? data.friendsListening : data.friends.filter((f) => f.online);

  return (
    <div className="page space-y-8">
      {/* Greeting */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow mb-1.5">{greeting()}</p>
          <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">
            Hey {firstName} <span className="inline-block">👋</span>
          </h1>
          <p className="mt-2 text-sm text-[var(--text-2)] sm:text-base">What should the room hear tonight?</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <OfflineBadge />
          <span className="chip">
            <Music2 size={12} /> {data.libraryCount} local songs
          </span>
        </div>
      </header>

      {/* Create / Join hero cards */}
      <section className="grid gap-4 md:grid-cols-2">
        <Link
          to="/create-room"
          className="group relative min-h-[196px] overflow-hidden rounded-4xl border border-violet-400/25 p-6 shadow-glow transition duration-300 hover:-translate-y-0.5 hover:border-violet-300/45 sm:p-7"
          style={{ background: 'linear-gradient(135deg, rgba(124,58,237,0.92) 0%, rgba(91,60,246,0.88) 46%, rgba(37,99,235,0.9) 100%)' }}
        >
          <div className="pointer-events-none absolute inset-0 opacity-30" style={{ background: 'radial-gradient(circle at 82% 18%, rgba(255,255,255,0.65) 0%, transparent 42%)' }} />
          <div className="pointer-events-none absolute -bottom-10 -right-6 hidden items-end gap-1.5 text-white/25 sm:flex" aria-hidden="true">
            {[70, 120, 90, 150, 100, 135, 80, 110, 60].map((h, i) => (
              <span key={i} className="animate-eq-bar block w-4 rounded-t-full bg-current" style={{ height: h, animationDelay: `${i * 0.12}s` }} />
            ))}
          </div>
          <div className="relative z-10 flex h-full flex-col justify-between gap-6 text-white">
            <div className="flex items-start justify-between gap-4">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white/90">
                  <Radio size={12} /> Host a session
                </span>
                <h2 className="mt-3 font-display text-2xl font-bold sm:text-[1.7rem]">Create a Room</h2>
                <p className="mt-2 max-w-sm text-sm leading-relaxed text-white/75">Play music through your speakers. Friends join from their phones on your Wi-Fi.</p>
              </div>
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/15 backdrop-blur-md transition group-hover:scale-105 group-hover:bg-white/25">
                <Plus size={24} strokeWidth={2.4} />
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs font-medium text-white/80">
              <span className="rounded-full bg-black/20 px-3 py-1.5">Room code + QR</span>
              <span className="rounded-full bg-black/20 px-3 py-1.5">Shared queue</span>
              <span className="rounded-full bg-black/20 px-3 py-1.5">DJ Studio</span>
              <span className="ml-auto inline-flex items-center gap-1 font-semibold text-white">
                Start hosting <ArrowRight size={15} className="transition group-hover:translate-x-1" />
              </span>
            </div>
          </div>
        </Link>

        <Link
          to="/join"
          className="card card-hover group relative min-h-[196px] overflow-hidden rounded-4xl p-6 sm:p-7"
        >
          <div className="pointer-events-none absolute right-0 top-0 h-44 w-44 rounded-full bg-blue-500/10 blur-3xl" />
          <div className="relative z-10 flex h-full flex-col justify-between gap-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <span className="chip chip-accent">
                  <Users size={12} /> Join the party
                </span>
                <h2 className="mt-3 font-display text-2xl font-bold sm:text-[1.7rem]">Join a Room</h2>
                <p className="mt-2 max-w-sm text-sm leading-relaxed text-[var(--text-2)]">Got a room code, a QR code, or a room on this network? Jump in and start voting on what plays next.</p>
              </div>
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-500/25 to-violet-500/20 text-blue-300 transition group-hover:scale-105">
                <LogIn size={23} />
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-1 items-center gap-2 rounded-2xl border px-4 py-2.5 font-mono text-sm tracking-[0.18em] text-[var(--text-2)]" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                SYNC<span className="text-[var(--text-3)]">• • •</span>
              </div>
              <span className="inline-flex items-center gap-1 text-sm font-semibold text-violet-300">
                Enter code <ArrowRight size={15} className="transition group-hover:translate-x-1" />
              </span>
            </div>
          </div>
        </Link>
      </section>

      {/* Quick stats strip */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: 'Library songs', value: data.libraryCount, icon: Music2 },
          { label: 'Favorite tracks', value: data.favoriteCount, icon: Sparkles },
          { label: 'Your playlists', value: data.playlists.length, icon: ListMusic },
          { label: 'Friends online', value: data.friends.filter((f) => f.online).length, icon: Users },
        ].map(({ label, value, icon: Icon }) => (
          <div key={label} className="card-soft flex items-center gap-3 p-4">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-500/10 text-violet-300">
              <Icon size={18} />
            </span>
            <div>
              <p className="font-display text-xl font-bold leading-none">{value}</p>
              <p className="mt-1 text-[11px] text-[var(--text-2)]">{label}</p>
            </div>
          </div>
        ))}
      </section>

      <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-8">
          {/* Recently played */}
          <section>
            <SectionHeader
              title="Recently played"
              subtitle={data.recentTracks.length ? 'Pick up where you left off' : undefined}
              action={
                <Link to="/library" className="inline-flex items-center gap-1 text-xs font-semibold text-violet-300 transition hover:text-violet-200">
                  Browse library <ArrowRight size={13} />
                </Link>
              }
            />
            {data.recentTracks.length === 0 ? (
              <div className="card-soft flex flex-col items-start gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-4">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500/25 to-blue-500/20 text-violet-300">
                    <Headphones size={22} />
                  </span>
                  <div>
                    <p className="font-medium">Nothing played yet</p>
                    <p className="mt-0.5 text-sm text-[var(--text-2)]">Your starter tracks are ready. Play one, or import your own music.</p>
                  </div>
                </div>
                <div className="flex gap-2">
                  <Link to="/library" className="btn btn-primary btn-sm">
                    <Play size={14} fill="currentColor" /> Open library
                  </Link>
                </div>
              </div>
            ) : (
              <div className="no-scrollbar -mx-1 flex gap-4 overflow-x-auto px-1 pb-2">
                {data.recentTracks.map((track, index) => {
                  const active = player.current?.id === track.id;
                  return (
                    <button
                      key={track.id}
                      type="button"
                      onClick={() => player.playQueue(data.recentTracks, index)}
                      className="group w-[148px] shrink-0 text-left sm:w-[164px]"
                      title={`Play ${track.title}`}
                    >
                      <div className="relative">
                        <Artwork url={track.artworkUrl} seed={`${track.album}-${track.artist}`} title={track.title} trackId={track.id} className="w-full rounded-2xl transition duration-300 group-hover:shadow-lift" />
                        <span className="absolute inset-0 flex items-center justify-center rounded-2xl bg-black/35 opacity-0 transition group-hover:opacity-100">
                          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-blue-500 text-white shadow-glow">
                            <Play size={18} fill="currentColor" className="ml-0.5" />
                          </span>
                        </span>
                        <span className="absolute bottom-2 right-2 rounded-full bg-black/65 px-2 py-0.5 font-mono text-[10px] text-white/90 backdrop-blur">
                          {formatTime(track.durationMs)}
                        </span>
                        {active && player.isPlaying && (
                          <span className="absolute left-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-violet-500 text-white">
                            <EqualizerBars bars={3} className="h-3" />
                          </span>
                        )}
                      </div>
                      <p className={cn('mt-2.5 truncate text-sm font-semibold', active ? 'text-violet-300' : 'text-[var(--text)]')}>{track.title}</p>
                      <p className="truncate text-xs text-[var(--text-2)]">{track.artist}</p>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Playlists */}
          <section>
            <SectionHeader
              title="Your playlists"
              action={
                <Link to="/playlists" className="inline-flex items-center gap-1 text-xs font-semibold text-violet-300 transition hover:text-violet-200">
                  All playlists <ArrowRight size={13} />
                </Link>
              }
            />
            {data.playlists.length === 0 ? (
              <div className="card-soft p-5 text-sm text-[var(--text-2)]">
                No playlists yet. <Link to="/playlists" className="font-semibold text-violet-300">Create your first mix</Link>.
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {data.playlists.slice(0, 6).map((playlist) => (
                  <Link key={playlist.id} to={`/playlists/${playlist.id}`} className="card card-hover group flex items-center gap-3 p-3">
                    <Artwork theme={playlist.coverTheme} seed={playlist.name} showIcon={false} className="h-14 w-14" rounded="rounded-xl" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold group-hover:text-violet-300">{playlist.name}</p>
                      <p className="mt-0.5 truncate text-[11px] text-[var(--text-2)]">
                        {playlist.trackCount} {playlist.trackCount === 1 ? 'song' : 'songs'} · {formatLongDuration(playlist.durationMs)}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>

          {/* Recent listening sessions */}
          <section>
            <SectionHeader
              title="Recent listening sessions"
              subtitle="Rooms and solo sessions stored on this device"
              action={
                <Link to="/history" className="inline-flex items-center gap-1 text-xs font-semibold text-violet-300 transition hover:text-violet-200">
                  Full history <ArrowRight size={13} />
                </Link>
              }
            />
            {data.sessions.length === 0 ? (
              <div className="card-soft flex items-center gap-3 p-5 text-sm text-[var(--text-2)]">
                <HistoryIcon size={18} className="text-[var(--text-3)]" />
                Your listening sessions will appear here after you play something.
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {data.sessions.slice(0, 4).map((session) => {
                  const theme = roomTheme(session.roomTheme);
                  return (
                    <div key={session.key} className="card-soft flex items-center gap-3 p-3.5">
                      <div className={cn('relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/10 text-white', theme.gradient)}>
                        {session.roomCode ? <DoorOpen size={18} /> : <Headphones size={18} />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{session.roomName || 'Solo listening'}</p>
                        <p className="mt-0.5 truncate text-[11px] text-[var(--text-2)]">
                          {session.trackCount} {session.trackCount === 1 ? 'track' : 'tracks'} · {timeAgo(session.playedAt)}
                        </p>
                      </div>
                      {session.roomCode ? (
                        <Link to={`/room/${session.roomCode}`} className="btn btn-secondary btn-sm">
                          Open
                        </Link>
                      ) : (
                        <span className="chip">Local</span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right rail */}
        <div className="space-y-6">
          <section className="card p-5">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-semibold">Friends listening</h2>
                <p className="mt-0.5 text-xs text-[var(--text-2)]">Live on this local network</p>
              </div>
              <Link to="/friends" className="icon-btn h-8 w-8" aria-label="Open friends">
                <ArrowRight size={16} />
              </Link>
            </div>
            {liveFriends.length === 0 ? (
              <div className="rounded-2xl border border-dashed p-4 text-center" style={{ borderColor: 'var(--line-strong)' }}>
                <div className="mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-full bg-[var(--card-2)] text-[var(--text-2)]">
                  <Users size={18} />
                </div>
                <p className="text-sm font-medium">Quiet in here</p>
                <p className="mt-1 text-xs leading-relaxed text-[var(--text-2)]">Add friends on this host. When they join a public room, you can hop in.</p>
                <Link to="/friends" className="btn btn-secondary btn-sm mt-3">
                  Find friends
                </Link>
              </div>
            ) : (
              <div className="space-y-2">
                {liveFriends.slice(0, 5).map((friend) => (
                  <div key={friend.id} className="flex items-center gap-3 rounded-2xl px-2 py-2 transition hover:bg-[var(--card-2)]">
                    <Avatar user={friend} size="md" online={friend.online} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{friend.username}</p>
                      <p className="truncate text-[11px] text-[var(--text-2)]">
                        {friend.listeningRoomName ? `Listening in ${friend.listeningRoomName}` : friend.online ? 'Online on this host' : 'Offline'}
                      </p>
                    </div>
                    {friend.listeningRoomCode && friend.canJoinRoom && (
                      <Link to={`/join?code=${friend.listeningRoomCode}`} className="btn btn-primary btn-sm">
                        Join
                      </Link>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="card p-5">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-semibold">Recently joined rooms</h2>
                <p className="mt-0.5 text-xs text-[var(--text-2)]">Jump back into a room</p>
              </div>
              <Link to="/rooms" className="icon-btn h-8 w-8" aria-label="Browse rooms">
                <ArrowRight size={16} />
              </Link>
            </div>
            {data.recentRooms.length === 0 ? (
              <div className="text-center">
                <div className="mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-full bg-[var(--card-2)] text-[var(--text-2)]">
                  <DoorOpen size={18} />
                </div>
                <p className="text-sm font-medium">No rooms yet</p>
                <p className="mt-1 text-xs text-[var(--text-2)]">Create one and invite friends with a code or QR.</p>
                <Link to="/create-room" className="btn btn-primary btn-sm mt-3">
                  <Plus size={14} /> Create Room
                </Link>
              </div>
            ) : (
              <div className="space-y-2">
                {data.recentRooms.map((room) => {
                  const theme = roomTheme(room.theme);
                  return (
                    <div key={room.id} className="flex items-center gap-3 rounded-2xl p-2 transition hover:bg-[var(--card-2)]">
                      <div className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 text-white', theme.gradient)}>
                        <Radio size={17} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{room.name}</p>
                        <p className="truncate text-[11px] text-[var(--text-2)]">
                          {room.status === 'closed' ? 'Ended' : room.status === 'scheduled' ? 'Scheduled' : `${room.onlineCount} online`} · {room.code}
                        </p>
                      </div>
                      {room.status === 'closed' ? (
                        <span className="chip">Ended</span>
                      ) : (
                        <Link to={room.status === 'scheduled' ? `/rooms` : `/room/${room.code}`} className="btn btn-secondary btn-sm">
                          {room.status === 'scheduled' ? 'View' : 'Open'}
                        </Link>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="relative overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-br from-violet-600/25 via-[#191927] to-blue-600/20 p-5">
            <div className="flex items-center gap-2 text-xs font-semibold text-violet-200">
              <Clock3 size={14} /> Host tip
            </div>
            <p className="mt-2 text-sm leading-relaxed text-[var(--text-2)]">Keep SyncUp open on the host device. If you switch tabs or lock the screen, audio keeps playing, but mobile browsers may pause it.</p>
            <Spectrum playing live={false} height={52} bars={30} className="mt-3 opacity-80" />
          </section>
        </div>
      </div>
    </div>
  );
}
