import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  CalendarClock,
  Compass,
  DoorOpen,
  Globe2,
  History as HistoryIcon,
  Lock,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { RoomSummary } from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { cn, futureLabel, roomTheme, timeAgo } from '../lib/format';
import { useAuth } from '../state/auth';
import { useSocket } from '../state/socket';
import { useToast } from '../state/toast';
import { Avatar, EmptyState, PageHeader, Spinner } from '../components/ui';

type Tab = 'discover' | 'mine' | 'nearby';
type RemoteHost = { name: string; url: string; version: string; rooms: RoomSummary[] };
type NearbyHost = { address: string; port: number; url: string; name: string; version: string; lastSeen: number };

function RoomCard({
  room,
  isHost,
  onOpen,
  onJoin,
  onStart,
  starting,
  allowDirectOpen,
}: {
  room: RoomSummary;
  isHost: boolean;
  onOpen: () => void;
  onJoin: () => void;
  onStart: () => void;
  starting: boolean;
  allowDirectOpen: boolean;
}) {
  const theme = roomTheme(room.theme);
  const scheduled = room.status === 'scheduled';
  const open = room.status === 'open';
  return (
    <article className="card card-hover overflow-hidden">
      <div className={cn('relative h-24 p-4', theme.gradient)}>
        <div className="absolute inset-0 bg-gradient-to-t from-[var(--card)] via-transparent to-transparent" />
        <div className="relative z-10 flex items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-black/30 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur">
              {room.isPublic ? <Globe2 size={11} /> : <Lock size={11} />}
              {room.isPublic ? 'Public' : 'Private'}
            </span>
            {scheduled && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/30 bg-amber-500/30 px-2.5 py-1 text-[10px] font-semibold text-amber-50 backdrop-blur">
                <CalendarClock size={11} /> Scheduled
              </span>
            )}
            {room.djBattle && <span className="rounded-full border border-white/20 bg-black/30 px-2.5 py-1 text-[10px] font-semibold text-white">DJ Battle</span>}
            {room.partyMode && <span className="rounded-full border border-white/20 bg-black/30 px-2.5 py-1 text-[10px] font-semibold text-white">Party Mode</span>}
          </div>
          <span className="rounded-full border border-white/20 bg-black/30 px-2.5 py-1 font-mono text-[10px] font-bold tracking-[0.15em] text-white backdrop-blur">{room.code}</span>
        </div>
        <span className="absolute bottom-3 right-4 z-10 text-white/40" aria-hidden="true">
          <Radio size={34} />
        </span>
      </div>
      <div className="p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="truncate font-display text-lg font-semibold">{room.name}</h3>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[var(--text-2)]">
              <Avatar user={{ username: room.hostName, avatarColor: room.hostAvatarColor, avatarEmoji: room.hostAvatarEmoji }} size="xs" /> {room.hostName}
              {isHost && <span className="chip chip-accent !px-2 !py-0 text-[9px]">Host</span>}
            </p>
          </div>
          <span className={cn('chip shrink-0', open && 'chip-success')}>{open ? 'Live' : scheduled ? 'Upcoming' : 'Ended'}</span>
        </div>
        {room.description && <p className="mt-2.5 line-clamp-2 min-h-[2.3rem] text-xs leading-relaxed text-[var(--text-2)]">{room.description}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-[var(--text-2)]">
          <span className="inline-flex items-center gap-1.5">
            <Users size={12} /> {room.participantCount}/{room.maxParticipants} joined
          </span>
          <span className={cn('inline-flex items-center gap-1.5', open && 'text-emerald-300')}>
            <span className={cn('h-1.5 w-1.5 rounded-full', open ? 'bg-emerald-400' : 'bg-slate-500')} /> {room.onlineCount} online
          </span>
          {room.hasPassword && (
            <span className="inline-flex items-center gap-1">
              <Lock size={11} /> Password
            </span>
          )}
        </div>
        {room.nowPlaying && open && (
          <div className="mt-3 flex items-center gap-2.5 rounded-xl border px-3 py-2.5" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-violet-500/15 text-violet-300">
              <Radio size={14} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium">{room.nowPlaying.title}</p>
              <p className="truncate text-[10px] text-[var(--text-2)]">
                {room.nowPlaying.artist} · {room.isPlaying ? 'Playing now' : 'Paused'}
              </p>
            </div>
            <span className="flex h-4 items-end gap-[2px] text-violet-400">
              {[0.5, 1, 0.7].map((h, i) => (
                <span key={i} className="animate-eq-bar block w-[2px] rounded-full bg-current" style={{ height: `${h * 100}%`, animationDelay: `${i * 0.12}s`, animationPlayState: room.isPlaying ? 'running' : 'paused' }} />
              ))}
            </span>
          </div>
        )}
        {scheduled && room.scheduledFor && (
          <p className="mt-3 flex items-center gap-1.5 rounded-xl border border-amber-400/20 bg-amber-500/[0.08] px-3 py-2.5 text-xs text-amber-200">
            <CalendarClock size={13} /> Starts {futureLabel(room.scheduledFor)}
          </p>
        )}
        <div className="mt-4 flex items-center gap-2">
          {open ? (
            allowDirectOpen ? (
              <button type="button" className="btn btn-primary flex-1" onClick={onOpen}>
                <DoorOpen size={15} /> Open room <ArrowRight size={14} />
              </button>
            ) : (
              <button type="button" className="btn btn-primary flex-1" onClick={onJoin}>
                <DoorOpen size={15} /> Join room
              </button>
            )
          ) : scheduled ? (
            isHost ? (
              <button type="button" className="btn btn-primary flex-1" onClick={onStart} disabled={starting}>
                {starting ? <Spinner size={15} /> : <Radio size={15} />} Start now
              </button>
            ) : (
              <button type="button" className="btn btn-secondary flex-1" disabled>
                <CalendarClock size={15} /> Not started
              </button>
            )
          ) : (
            <span className="chip flex-1 justify-center py-2">This room has ended</span>
          )}
        </div>
      </div>
    </article>
  );
}

export default function RoomsPage() {
  const { user } = useAuth();
  const socket = useSocket();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>('discover');
  const [publicRooms, setPublicRooms] = useState<RoomSummary[]>([]);
  const [myRooms, setMyRooms] = useState<RoomSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [startingCode, setStartingCode] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [nearbyHosts, setNearbyHosts] = useState<NearbyHost[]>([]);
  const [remoteHosts, setRemoteHosts] = useState<RemoteHost[]>([]);
  const [nearbyLoading, setNearbyLoading] = useState(false);
  const [nearbyLoaded, setNearbyLoaded] = useState(false);
  const [probeUrl, setProbeUrl] = useState('');
  const [probing, setProbing] = useState(false);
  const [probeError, setProbeError] = useState('');

  const loadRooms = useCallback(async () => {
    setError('');
    try {
      const [pub, mine] = await Promise.all([api<{ rooms: RoomSummary[] }>('/api/rooms/public'), api<{ rooms: RoomSummary[] }>('/api/rooms/mine')]);
      setPublicRooms(pub.rooms);
      setMyRooms(mine.rooms);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRooms();
    const refresh = () => void loadRooms();
    const off = socket.on('presence:update', refresh);
    const offHello = socket.on('hello', refresh);
    const timer = window.setInterval(refresh, 20_000);
    return () => {
      off();
      offHello();
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadRooms]);

  const loadNearby = useCallback(async () => {
    setNearbyLoading(true);
    setProbeError('');
    try {
      const res = await api<{ nearbyHosts: NearbyHost[]; remoteHosts: RemoteHost[] }>('/api/network/nearby');
      setNearbyHosts(res.nearbyHosts);
      setRemoteHosts(res.remoteHosts);
    } catch (err) {
      setProbeError(errorMessage(err));
    } finally {
      setNearbyLoading(false);
      setNearbyLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (tab === 'nearby' && !nearbyLoaded) void loadNearby();
  }, [tab, nearbyLoaded, loadNearby]);

  const probe = async () => {
    const url = probeUrl.trim();
    if (!url || probing) return;
    setProbing(true);
    setProbeError('');
    try {
      const res = await api<{ host: RemoteHost }>('/api/network/probe', { method: 'POST', body: { url } });
      setRemoteHosts((prev) => [res.host, ...prev.filter((h) => h.url !== res.host.url)]);
      toast(`Found ${res.host.name} on the local network.`, 'success');
    } catch (err) {
      setProbeError(errorMessage(err));
    } finally {
      setProbing(false);
    }
  };

  const startScheduled = async (code: string) => {
    if (startingCode) return;
    setStartingCode(code);
    try {
      await socket.request('room:start', { code });
      toast('Room started. Opening the listening room…', 'success');
      navigate(`/room/${code}`);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setStartingCode(null);
    }
  };

  const q = search.trim().toLowerCase();
  const filterRooms = (rooms: RoomSummary[]) =>
    q ? rooms.filter((r) => [r.name, r.description, r.hostName, r.code].some((v) => v.toLowerCase().includes(q))) : rooms;

  const openPublic = filterRooms(publicRooms.filter((r) => r.status === 'open'));
  const scheduledPublic = filterRooms(publicRooms.filter((r) => r.status === 'scheduled'));
  const shownMine = filterRooms(myRooms);
  const shownPublic = filterRooms(publicRooms);

  const TABS: { id: Tab; label: string; icon: typeof Compass; count?: number }[] = [
    { id: 'discover', label: 'Discover rooms', icon: Compass, count: publicRooms.length },
    { id: 'mine', label: 'Your rooms', icon: HistoryIcon, count: myRooms.length },
    { id: 'nearby', label: 'Nearby hosts', icon: Wifi },
  ];

  return (
    <div className="page space-y-6">
      <PageHeader
        eyebrow="Listen together"
        title="Discover Rooms"
        subtitle="Find public rooms on this host, reopen rooms you joined, and look for other SyncUp hosts on your local network."
        actions={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => { setLoading(true); void loadRooms(); }}>
              <RefreshCw size={15} /> Refresh
            </button>
            <Link to="/join" className="btn btn-secondary">
              <DoorOpen size={15} /> Join with code
            </Link>
            <Link to="/create-room" className="btn btn-primary">
              <Plus size={16} /> Create Room
            </Link>
          </>
        }
      />

      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="no-scrollbar flex gap-1.5 overflow-x-auto rounded-2xl border p-1.5" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
          {TABS.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={cn('inline-flex shrink-0 items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition', tab === t.id ? 'bg-gradient-to-r from-violet-500 to-blue-500 text-white shadow-glow' : 'text-[var(--text-2)] hover:bg-[var(--card-2)] hover:text-[var(--text)]')}
              >
                <Icon size={15} /> {t.label}
                {t.count !== undefined && <span className={cn('rounded-full px-1.5 py-0.5 text-[10px] font-bold', tab === t.id ? 'bg-white/20 text-white' : 'bg-[var(--card-2)] text-[var(--text-3)]')}>{t.count}</span>}
              </button>
            );
          })}
        </div>
        {tab !== 'nearby' && (
          <div className="relative w-full lg:max-w-xs">
            <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-3)]" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} className="input pl-10" placeholder="Search rooms or hosts…" aria-label="Search rooms" />
          </div>
        )}
      </div>

      {error && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose-400/25 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          <span>{error}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setLoading(true); void loadRooms(); }}>Retry</button>
        </div>
      )}

      {tab === 'discover' && (
        <div className="space-y-8">
          {loading ? (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="card h-[290px] animate-pulse" />
              ))}
            </div>
          ) : publicRooms.length === 0 ? (
            <EmptyState
              icon={Radio}
              title="No public rooms on this host right now"
              description="Be the first to start the party. Create a room, mark it public, and everyone on this SyncUp host will see it here."
              action={
                <Link to="/create-room" className="btn btn-primary">
                  <Plus size={16} /> Create Room
                </Link>
              }
            />
          ) : shownPublic.length === 0 ? (
            <EmptyState icon={Search} title="No rooms match your search" description="Try another room name, host or code." action={<button type="button" className="btn btn-secondary" onClick={() => setSearch('')}>Clear search</button>} />
          ) : (
            <>
              {openPublic.length > 0 && (
                <section>
                  <div className="mb-3 flex items-center gap-2">
                    <span className="relative flex h-2 w-2">
                      <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-70" style={{ animation: 'pingSoft 1.8s ease-out infinite' }} />
                      <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
                    </span>
                    <h2 className="font-display text-lg font-semibold">Live now</h2>
                    <span className="chip">{openPublic.length}</span>
                  </div>
                  <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {openPublic.map((room) => (
                      <RoomCard
                        key={room.id}
                        room={room}
                        isHost={room.hostId === user?.id}
                        allowDirectOpen={false}
                        onOpen={() => navigate(`/room/${room.code}`)}
                        onJoin={() => navigate(`/join?code=${room.code}`)}
                        onStart={() => void startScheduled(room.code)}
                        starting={startingCode === room.code}
                      />
                    ))}
                  </div>
                </section>
              )}
              {scheduledPublic.length > 0 && (
                <section>
                  <div className="mb-3 flex items-center gap-2">
                    <CalendarClock size={17} className="text-amber-300" />
                    <h2 className="font-display text-lg font-semibold">Upcoming</h2>
                    <span className="chip">{scheduledPublic.length}</span>
                  </div>
                  <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {scheduledPublic.map((room) => (
                      <RoomCard
                        key={room.id}
                        room={room}
                        isHost={room.hostId === user?.id}
                        allowDirectOpen={false}
                        onOpen={() => navigate(`/room/${room.code}`)}
                        onJoin={() => navigate(`/join?code=${room.code}`)}
                        onStart={() => void startScheduled(room.code)}
                        starting={startingCode === room.code}
                      />
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}

      {tab === 'mine' && (
        <div>
          {loading ? (
            <div className="flex justify-center py-16">
              <Spinner size={24} className="text-violet-400" />
            </div>
          ) : myRooms.length === 0 ? (
            <EmptyState
              icon={DoorOpen}
              title="You have not joined any rooms yet"
              description="Create a room as host, or join a friend’s room with a code. Rooms you host or join will show up here."
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Link to="/create-room" className="btn btn-primary">
                    <Plus size={16} /> Create Room
                  </Link>
                  <Link to="/join" className="btn btn-secondary">
                    Join with code
                  </Link>
                </div>
              }
            />
          ) : shownMine.length === 0 ? (
            <EmptyState icon={Search} title="No rooms match your search" description="Try another name or code." action={<button type="button" className="btn btn-secondary" onClick={() => setSearch('')}>Clear search</button>} />
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {shownMine.map((room) => (
                <RoomCard
                  key={room.id}
                  room={room}
                  isHost={room.hostId === user?.id}
                  allowDirectOpen={room.status === 'open'}
                  onOpen={() => navigate(`/room/${room.code}`)}
                  onJoin={() => navigate(`/join?code=${room.code}`)}
                  onStart={() => void startScheduled(room.code)}
                  starting={startingCode === room.code}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'nearby' && (
        <div className="space-y-6">
          <section className="card p-5 sm:p-6">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <h2 className="font-display text-lg font-semibold">Find another SyncUp host</h2>
                <p className="mt-1 max-w-2xl text-sm text-[var(--text-2)]">
                  SyncUp hosts announce themselves on the local network with a UDP beacon. If broadcast is blocked, type the host device’s local address (shown on its startup screen).
                </p>
              </div>
              <button type="button" className="btn btn-secondary shrink-0" onClick={() => void loadNearby()} disabled={nearbyLoading}>
                {nearbyLoading ? <Spinner size={15} /> : <RefreshCw size={15} />} Scan local network
              </button>
            </div>
            <form
              className="mt-5 flex flex-col gap-2.5 sm:flex-row"
              onSubmit={(e) => {
                e.preventDefault();
                void probe();
              }}
            >
              <input className="input flex-1 font-mono text-sm" value={probeUrl} onChange={(e) => setProbeUrl(e.target.value)} placeholder="http://192.168.1.20:3000" autoCapitalize="none" spellCheck={false} />
              <button type="submit" className="btn btn-primary sm:min-w-[150px]" disabled={probing || !probeUrl.trim()}>
                {probing ? <Spinner size={15} /> : <Wifi size={15} />} {probing ? 'Checking…' : 'Check host'}
              </button>
            </form>
            {probeError && <p className="mt-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-200">{probeError}</p>}
            <p className="mt-3 text-[11px] text-[var(--text-3)]">Only private/local addresses (192.168.x.x, 10.x.x.x, 172.16–31.x.x or localhost) can be checked.</p>
          </section>

          <section>
            <div className="mb-3 flex items-center gap-2">
              <Wifi size={17} className="text-violet-300" />
              <h2 className="font-display text-lg font-semibold">Hosts found nearby</h2>
              <span className="chip">{remoteHosts.length}</span>
            </div>
            {nearbyLoading && remoteHosts.length === 0 ? (
              <div className="flex justify-center py-10">
                <Spinner size={22} className="text-violet-400" />
              </div>
            ) : remoteHosts.length === 0 ? (
              <EmptyState
                icon={WifiOff}
                title={nearbyHosts.length === 0 ? 'No other hosts discovered yet' : 'Beacons found, but no rooms answered'}
                description={
                  nearbyHosts.length === 0
                    ? 'Discovery depends on your router allowing UDP broadcast (port 41234). If nothing appears, enter the host address manually above.'
                    : nearbyHosts.map((h) => `${h.name} at ${h.url}`).join(' · ')
                }
              />
            ) : (
              <div className="space-y-5">
                {remoteHosts.map((host) => (
                  <div key={host.url} className="card p-5">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex items-center gap-3">
                        <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500 to-blue-500 text-white shadow-glow">
                          <Radio size={20} />
                        </span>
                        <div>
                          <h3 className="font-display text-base font-semibold">{host.name}</h3>
                          <p className="font-mono text-[11px] text-[var(--text-2)]">{host.url}</p>
                        </div>
                      </div>
                      <a href={host.url} target="_blank" rel="noreferrer" className="btn btn-primary btn-sm">
                        Open this host <ArrowRight size={14} />
                      </a>
                    </div>
                    {host.rooms.length > 0 ? (
                      <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
                        {host.rooms.map((r) => (
                          <a key={r.id} href={`${host.url}/join?code=${r.code}`} target="_blank" rel="noreferrer" className="flex items-center gap-3 rounded-2xl border p-3 transition hover:border-violet-400/40 hover:bg-[var(--card-2)]" style={{ borderColor: 'var(--line)' }}>
                            <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/15 text-white', roomTheme(r.theme).gradient)}>
                              <Radio size={16} />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-semibold">{r.name}</span>
                              <span className="block truncate text-[11px] text-[var(--text-2)]">{r.hostName} · {r.onlineCount} online · {r.code}</span>
                            </span>
                          </a>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-3 rounded-xl border border-dashed px-3 py-2.5 text-xs text-[var(--text-2)]" style={{ borderColor: 'var(--line)' }}>This host has no public rooms right now. Open it to create or join a room there.</p>
                    )}
                  </div>
                ))}
              </div>
            )}
            {nearbyHosts.length > 0 && remoteHosts.length === 0 && (
              <div className="mt-4 flex flex-wrap gap-2">
                {nearbyHosts.map((h) => (
                  <a key={h.url} href={h.url} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">
                    <Wifi size={14} /> {h.name || h.url} · seen {timeAgo(h.lastSeen)}
                  </a>
                ))}
              </div>
            )}
          </section>

          <div className="rounded-3xl border border-blue-400/20 bg-blue-500/[0.06] p-4 text-xs leading-relaxed text-[var(--text-2)]">
            <strong className="font-semibold text-blue-200">How nearby hosts work:</strong> Each SyncUp server broadcasts a small beacon (app name, host name, port) on UDP port 41234 every 5 seconds. Rooms are fetched only when you scan. SyncUp never exposes your server to the internet by itself. Opening another host takes you to that device’s own SyncUp page.
          </div>
        </div>
      )}
    </div>
  );
}
