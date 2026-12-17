import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Compass,
  DoorOpen,
  History,
  Home,
  Library,
  ListMusic,
  LogIn,
  LogOut,
  Pause,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Settings,
  Shuffle,
  SkipBack,
  SkipForward,
  Users,
  UserRound,
  Volume2,
  VolumeX,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { Avatar, Artwork, Logo, OfflineBadge, Spinner } from './ui';
import { useAuth } from '../state/auth';
import { usePlayer } from '../state/player';
import { useSocket } from '../state/socket';
import { cn, formatTime } from '../lib/format';
import type { ReactNode } from 'react';

type NavItem = { to: string; label: string; icon: LucideIcon; end?: boolean; accent?: boolean };

const DESKTOP_NAV: { title: string; items: NavItem[] }[] = [
  {
    title: 'Listen',
    items: [
      { to: '/', label: 'Home', icon: Home, end: true },
      { to: '/library', label: 'Music Library', icon: Library },
      { to: '/playlists', label: 'Playlists', icon: ListMusic },
    ],
  },
  {
    title: 'Together',
    items: [
      { to: '/create-room', label: 'Create Room', icon: Plus, accent: true },
      { to: '/join', label: 'Join Room', icon: LogIn },
      { to: '/rooms', label: 'Discover Rooms', icon: Compass },
      { to: '/friends', label: 'Friends', icon: Users },
      { to: '/history', label: 'Listening History', icon: History },
    ],
  },
  {
    title: 'You',
    items: [
      { to: '/profile', label: 'Profile', icon: UserRound },
      { to: '/settings', label: 'Settings', icon: Settings },
    ],
  },
];

const MOBILE_NAV: NavItem[] = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/library', label: 'Library', icon: Library },
  { to: '/rooms', label: 'Rooms', icon: DoorOpen },
  { to: '/friends', label: 'Friends', icon: Users },
  { to: '/profile', label: 'Profile', icon: UserRound },
];

function SidebarLink({ item }: { item: NavItem }) {
  const Icon = item.icon;
  return (
    <NavLink
      to={item.to}
      end={item.end}
      className={({ isActive }) =>
        cn(
          'group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200',
          isActive
            ? 'bg-gradient-to-r from-violet-500/20 via-violet-500/8 to-transparent text-[var(--text)]'
            : 'text-[var(--text-2)] hover:bg-[color-mix(in_srgb,var(--card-2)_65%,transparent)] hover:text-[var(--text)]',
          item.accent && !isActive && 'text-violet-200',
        )
      }
    >
      {({ isActive }) => (
        <>
          {isActive && <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full bg-gradient-to-b from-violet-400 to-blue-400" />}
          {item.accent ? (
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-violet-500 to-blue-500 text-white shadow-glow">
              <Icon size={15} strokeWidth={2.6} />
            </span>
          ) : (
            <Icon size={18} className={cn('shrink-0 transition-colors', isActive ? 'text-violet-300' : 'text-[var(--text-3)] group-hover:text-[var(--text-2)]')} strokeWidth={2} />
          )}
          <span>{item.label}</span>
        </>
      )}
    </NavLink>
  );
}

function MiniPlayer() {
  const player = usePlayer();
  const navigate = useNavigate();
  if (!player.current) return null;
  const { current, isPlaying, positionMs, durationMs, loading, volume, muted } = player;
  const pct = durationMs > 0 ? Math.min(100, (positionMs / durationMs) * 100) : 0;
  const RepeatIcon = player.repeat === 'one' ? Repeat1 : Repeat;
  return (
    <div className="fixed inset-x-3 bottom-[76px] z-40 animate-slide-up lg:inset-x-auto lg:bottom-4 lg:left-[276px] lg:right-5">
      <div className="glass relative overflow-hidden rounded-2xl border px-3 pb-3 pt-3 shadow-lift sm:px-4" style={{ borderColor: 'var(--line-strong)', background: 'color-mix(in srgb, var(--panel) 92%, transparent)' }}>
        <div className="absolute inset-x-4 top-0 h-[3px] overflow-hidden rounded-full bg-[var(--card-2)]">
          <div className="h-full rounded-full bg-gradient-to-r from-violet-500 to-blue-400 transition-[width] duration-300" style={{ width: `${pct}%` }} />
        </div>
        <input
          type="range"
          min={0}
          max={Math.max(1, durationMs)}
          step={250}
          value={Math.min(positionMs, durationMs || 1)}
          onChange={(e) => player.seek(Number(e.target.value))}
          aria-label="Seek in current song"
          className="absolute inset-x-3 top-0 z-10 h-3 w-[calc(100%-1.5rem)] cursor-pointer opacity-0 sm:inset-x-4 sm:w-[calc(100%-2rem)]"
        />
        <div className="flex items-center gap-3">
          <Artwork url={current.artworkUrl} seed={`${current.album}-${current.artist}`} title={current.title} trackId={current.id} className="h-11 w-11 sm:h-12 sm:w-12" rounded="rounded-xl" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-[var(--text)]">{current.title}</p>
            <p className="truncate text-xs text-[var(--text-2)]">{current.artist}</p>
          </div>
          <div className="hidden items-center gap-1 sm:flex">
            <button type="button" className={cn('icon-btn h-9 w-9', player.shuffle && 'active')} onClick={player.toggleShuffle} aria-label="Shuffle" title="Shuffle">
              <Shuffle size={16} />
            </button>
            <button type="button" className={cn('icon-btn h-9 w-9', player.repeat !== 'off' && 'active')} onClick={player.cycleRepeat} aria-label={`Repeat: ${player.repeat}`} title={`Repeat: ${player.repeat}`}>
              <RepeatIcon size={16} />
            </button>
          </div>
          <span className="hidden w-24 text-right font-mono text-[11px] text-[var(--text-3)] md:inline">
            {formatTime(positionMs)} / {formatTime(durationMs)}
          </span>
          <div className="flex items-center gap-1">
            <button type="button" className="icon-btn hidden h-9 w-9 sm:inline-flex" onClick={player.prev} aria-label="Previous song">
              <SkipBack size={17} fill="currentColor" />
            </button>
            <button
              type="button"
              onClick={player.togglePlay}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-blue-500 text-white shadow-glow transition hover:brightness-110 active:scale-95"
              aria-label={isPlaying ? 'Pause' : 'Play'}
            >
              {loading ? <Spinner size={16} /> : isPlaying ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" className="ml-0.5" />}
            </button>
            <button type="button" className="icon-btn h-9 w-9" onClick={player.next} aria-label="Next song">
              <SkipForward size={17} fill="currentColor" />
            </button>
          </div>
          <div className="hidden items-center gap-2 xl:flex">
            <button type="button" className="icon-btn h-9 w-9" onClick={player.toggleMute} aria-label={muted ? 'Unmute' : 'Mute'}>
              {muted || volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
            </button>
            <input
              type="range"
              className="range w-24"
              min={0}
              max={1}
              step={0.01}
              value={muted ? 0 : volume}
              onChange={(e) => player.setVolume(Number(e.target.value))}
              aria-label="Volume"
              style={{ ['--val' as string]: `${(muted ? 0 : volume) * 100}%` }}
            />
          </div>
          <button
            type="button"
            className="icon-btn h-8 w-8"
            onClick={() => {
              player.stop();
              navigate('/library');
            }}
            aria-label="Stop and close player"
            title="Stop player"
          >
            <X size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}

export function Shell({ children }: { children?: ReactNode }) {
  const { user, logout } = useAuth();
  const { status } = useSocket();
  const navigate = useNavigate();
  const location = useLocation();
  const player = usePlayer();
  if (!user) return null;

  const handleLogout = async () => {
    player.stop();
    await logout();
    navigate('/welcome');
  };

  const statusLabel = status === 'online' ? 'Host online' : status === 'connecting' ? 'Connecting…' : status === 'reconnecting' ? 'Reconnecting…' : 'Offline';
  const statusColor = status === 'online' ? 'bg-emerald-400' : status === 'reconnecting' ? 'bg-amber-400' : 'bg-slate-500';

  return (
    <div className="relative min-h-screen bg-[var(--bg)] text-[var(--text)]">
      {/* Ambient background glow */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
        <div className="hero-glow absolute -left-40 -top-52 h-[540px] w-[540px] rounded-full opacity-30 blur-[120px]" style={{ background: 'radial-gradient(circle, #7C3AED 0%, transparent 65%)' }} />
        <div className="absolute right-[-140px] top-[20%] h-[440px] w-[440px] rounded-full opacity-20 blur-[120px]" style={{ background: 'radial-gradient(circle, #2563EB 0%, transparent 65%)' }} />
        <div className="absolute bottom-[-200px] left-[35%] h-[420px] w-[420px] rounded-full opacity-10 blur-[120px]" style={{ background: 'radial-gradient(circle, #C084FC 0%, transparent 65%)' }} />
      </div>

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[260px] flex-col border-r px-4 pb-4 pt-6 lg:flex" style={{ borderColor: 'var(--line)', background: 'color-mix(in srgb, var(--panel) 82%, transparent)', backdropFilter: 'blur(18px)' }}>
        <div className="px-2">
          <Link to="/" aria-label="SyncUp home">
            <Logo />
          </Link>
        </div>
        <div className="mt-5 flex items-center justify-between px-2">
          <OfflineBadge />
          <span className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-3)]">
            <span className={cn('h-1.5 w-1.5 rounded-full', statusColor)} />
            {statusLabel}
          </span>
        </div>
        <nav className="mt-5 flex-1 space-y-5 overflow-y-auto pr-1">
          {DESKTOP_NAV.map((group) => (
            <div key={group.title}>
              <p className="eyebrow mb-2 px-3 text-[10px]">{group.title}</p>
              <div className="space-y-0.5">
                {group.items.map((item) => (
                  <SidebarLink key={item.to} item={item} />
                ))}
              </div>
            </div>
          ))}
        </nav>

        <div className="mt-3 rounded-2xl border border-violet-400/20 bg-gradient-to-br from-violet-500/15 via-transparent to-blue-500/10 p-3.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-violet-200">
            <Zap size={14} />
            Host stays on
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-2)]">Keep this device awake while friends listen. Guests connect over your Wi-Fi.</p>
        </div>

        <div className="mt-3 flex items-center gap-2 rounded-2xl border p-2" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
          <Link to="/profile" className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl p-1 transition hover:bg-[var(--card-2)]">
            <Avatar user={user} size="md" online={status === 'online'} />
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">{user.username}</span>
              <span className="block truncate text-[11px] text-[var(--text-3)]">Local profile</span>
            </span>
          </Link>
          <button type="button" className="icon-btn h-9 w-9" onClick={handleLogout} title="Sign out" aria-label="Sign out">
            <LogOut size={16} />
          </button>
        </div>
      </aside>

      <div className="relative z-10 lg:pl-[260px]">
        {/* Mobile top bar */}
        <header className="glass sticky top-0 z-30 flex items-center justify-between border-b px-4 py-3 lg:hidden" style={{ borderColor: 'var(--line)' }}>
          <Link to="/" aria-label="SyncUp home">
            <Logo size="sm" />
          </Link>
          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] text-[var(--text-2)]" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
              <span className={cn('h-1.5 w-1.5 rounded-full', statusColor)} />
              {statusLabel}
            </span>
            <Link to="/profile" aria-label="Profile">
              <Avatar user={user} size="sm" />
            </Link>
          </div>
        </header>

        <main className={cn('mx-auto w-full max-w-[1440px] px-4 pt-5 sm:px-6 sm:pt-7 lg:px-8 lg:pt-8', player.current ? 'pb-44 lg:pb-32' : 'pb-28 lg:pb-12')}>
          {children ?? <Outlet />}
        </main>
      </div>

      <MiniPlayer />

      {/* Mobile bottom navigation */}
      <nav className="glass fixed inset-x-0 bottom-0 z-40 border-t pb-[env(safe-area-inset-bottom)] lg:hidden" style={{ borderColor: 'var(--line)' }} aria-label="Main navigation">
        <div className="grid h-16 grid-cols-5">
          {MOBILE_NAV.map((item) => {
            const Icon = item.icon;
            const active = item.end ? location.pathname === item.to : location.pathname === item.to || location.pathname.startsWith(`${item.to}/`);
            return (
              <Link key={item.to} to={item.to} className={cn('relative flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors', active ? 'text-violet-300' : 'text-[var(--text-3)]')}>
                {active && <span className="absolute top-0 h-[2px] w-8 rounded-full bg-gradient-to-r from-violet-400 to-blue-400" />}
                <Icon size={20} strokeWidth={active ? 2.4 : 1.9} />
                {item.label}
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
