import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Camera,
  Check,
  Headphones,
  History as HistoryIcon,
  KeyRound,
  ListMusic,
  Lock,
  Music2,
  Palette,
  Save,
  Settings,
  ShieldCheck,
  Trash2,
  UserRound,
} from 'lucide-react';
import type { HistoryEntry, Playlist } from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { AVATAR_COLORS, AVATAR_EMOJIS, cn, formatLongDuration, roomTheme, ROOM_THEME_LIST, timeAgo } from '../lib/format';
import { useAuth } from '../state/auth';
import { useSocket } from '../state/socket';
import { useToast } from '../state/toast';
import { Artwork, Avatar, ConfirmDialog, PageHeader, Spinner, Toggle } from '../components/ui';

function splitGenres(value: string): string[] {
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 8);
}

export default function ProfilePage() {
  const { user, settings, updateProfile, changePasscode, updateSettings } = useAuth();
  const socket = useSocket();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);

  const [username, setUsername] = useState(user?.username || '');
  const [avatarEmoji, setAvatarEmoji] = useState(user?.avatarEmoji || '🎧');
  const [avatarColor, setAvatarColor] = useState(user?.avatarColor || '#8B5CF6');
  const [bio, setBio] = useState(user?.bio || '');
  const [favoriteGenres, setFavoriteGenres] = useState(user?.favoriteGenres || '');
  const [theme, setTheme] = useState(user?.theme || 'nebula');
  const [pendingAvatar, setPendingAvatar] = useState<string | null>(null);
  const [removeAvatar, setRemoveAvatar] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwError, setPwError] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [removePassOpen, setRemovePassOpen] = useState(false);
  const [removingPass, setRemovingPass] = useState(false);

  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [sideLoading, setSideLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    setUsername(user.username);
    setAvatarEmoji(user.avatarEmoji);
    setAvatarColor(user.avatarColor);
    setBio(user.bio);
    setFavoriteGenres(user.favoriteGenres);
    setTheme(user.theme);
    // Reset form only when switching profiles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const loadSide = useCallback(async () => {
    try {
      const [pl, hist] = await Promise.all([api<{ playlists: Playlist[] }>('/api/playlists'), api<{ history: HistoryEntry[] }>('/api/history?limit=6')]);
      setPlaylists(pl.playlists);
      setHistory(hist.history);
    } catch {
      // Non-critical profile preview data.
    } finally {
      setSideLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSide();
  }, [loadSide]);

  if (!user) return null;

  const themeMeta = roomTheme(theme);
  const previewUser = {
    username: username || user.username,
    avatarColor,
    avatarEmoji,
    avatarUrl: pendingAvatar ?? (removeAvatar ? null : user.avatarUrl),
  };
  const genres = splitGenres(favoriteGenres);

  const onPhotoFile = (file: File) => {
    if (!file.type.startsWith('image/')) {
      toast('Choose an image file (PNG, JPG or WebP).', 'error');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast('That image is too large. Choose one under 8 MB.', 'error');
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      try {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('no canvas');
        const scale = Math.max(size / img.width, size / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        setPendingAvatar(canvas.toDataURL('image/jpeg', 0.86));
        setRemoveAvatar(false);
      } catch {
        toast('Could not process that image.', 'error');
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      toast('Could not read that image.', 'error');
    };
    img.src = url;
  };

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setError('');
    const name = username.trim();
    if (name.length < 2) {
      setError('Username must be at least 2 characters.');
      return;
    }
    setSaving(true);
    try {
      const patch: Record<string, unknown> = {
        username: name,
        avatarEmoji,
        avatarColor,
        bio: bio.trim(),
        favoriteGenres: genres.join(', '),
        theme,
      };
      if (pendingAvatar) patch.avatarDataUrl = pendingAvatar;
      if (removeAvatar) patch.avatarUrl = null;
      await updateProfile(patch);
      setPendingAvatar(null);
      setRemoveAvatar(false);
      setFavoriteGenres(genres.join(', '));
      toast('Profile saved.', 'success');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const savePasscode = async (e: FormEvent) => {
    e.preventDefault();
    if (pwSaving) return;
    setPwError('');
    if (user.hasPasscode && !currentPw) {
      setPwError('Enter your current passcode first.');
      return;
    }
    if (newPw.length < 4 || newPw.length > 64) {
      setPwError('New passcode must be 4–64 characters.');
      return;
    }
    if (newPw !== confirmPw) {
      setPwError('The new passcodes do not match.');
      return;
    }
    setPwSaving(true);
    try {
      await changePasscode(user.hasPasscode ? currentPw : '', newPw);
      toast('Passcode updated. Other sessions on this profile were signed out.', 'success');
      setCurrentPw('');
      setNewPw('');
      setConfirmPw('');
    } catch (err) {
      setPwError(errorMessage(err));
    } finally {
      setPwSaving(false);
    }
  };

  const removePasscode = async () => {
    if (removingPass) return;
    setPwError('');
    if (!currentPw) {
      setRemovePassOpen(false);
      setPwError('Enter your current passcode above first, then remove it.');
      return;
    }
    setRemovingPass(true);
    try {
      await changePasscode(currentPw, '');
      toast('Passcode removed. Anyone using this device can open your profile.', 'info');
      setCurrentPw('');
      setRemovePassOpen(false);
    } catch (err) {
      setPwError(errorMessage(err));
      setRemovePassOpen(false);
    } finally {
      setRemovingPass(false);
    }
  };

  return (
    <div className="page space-y-6">
      <PageHeader
        eyebrow="Your identity"
        title="Profile"
        subtitle="Your local SyncUp profile lives on this host. Personalize how you appear in rooms and how your avatar looks to friends."
        actions={
          <>
            <Link to="/settings" className="btn btn-secondary">
              <Settings size={15} /> Settings
            </Link>
            <Link to="/history" className="btn btn-secondary">
              <HistoryIcon size={15} /> History
            </Link>
          </>
        }
      />

      {/* Hero */}
      <section className="relative overflow-hidden rounded-4xl border" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
        <div className={cn('relative h-36 sm:h-44', themeMeta.gradient)}>
          <div className="absolute inset-0 bg-gradient-to-t from-[var(--card)] via-[var(--card)]/20 to-transparent" />
          <div className="absolute inset-0 opacity-30" style={{ backgroundImage: 'radial-gradient(circle at 1px 1px, white 1px, transparent 0)', backgroundSize: '26px 26px' }} />
          <span className="absolute right-5 top-4 inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/25 px-3 py-1 text-[11px] font-semibold text-white backdrop-blur">
            <span className={cn('h-1.5 w-1.5 rounded-full', socket.connected ? 'bg-emerald-400' : 'bg-amber-400')} />
            {socket.connected ? 'Online on this host' : 'Offline'}
          </span>
        </div>
        <div className="relative px-5 pb-6 sm:px-7">
          <div className="-mt-12 flex flex-col gap-4 sm:-mt-14 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex items-end gap-4">
              <div className="rounded-full border-4 border-[var(--card)] shadow-lift">
                <Avatar user={previewUser} size="2xl" />
              </div>
              <div className="min-w-0 pb-1">
                <h2 className="truncate font-display text-2xl font-bold tracking-tight sm:text-3xl">{previewUser.username}</h2>
                <p className="mt-0.5 text-xs text-[var(--text-2)]">Local profile · Member since {new Date(user.createdAt).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 sm:pb-1">
              <span className="chip">{themeMeta.name} profile theme</span>
              <span className="chip">
                {user.hasPasscode ? (
                  <>
                    <ShieldCheck size={11} className="text-emerald-300" /> Passcode on
                  </>
                ) : (
                  <>
                    <KeyRound size={11} /> No passcode
                  </>
                )}
              </span>
            </div>
          </div>
          {user.bio ? <p className="mt-4 max-w-2xl text-sm leading-relaxed text-[var(--text-2)]">{user.bio}</p> : <p className="mt-4 text-sm italic text-[var(--text-3)]">No bio yet. Tell the room what you are about.</p>}
          {user.favoriteGenres ? (
            <div className="mt-4 flex flex-wrap gap-1.5">
              {splitGenres(user.favoriteGenres).map((g) => (
                <span key={g} className="chip chip-accent">
                  <Music2 size={11} /> {g}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </section>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_350px]">
        <div className="min-w-0 space-y-6">
          {/* Edit profile */}
          <form onSubmit={saveProfile} className="card space-y-5 p-5 sm:p-6">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-500/15 text-violet-300">
                <UserRound size={17} />
              </span>
              <div>
                <h2 className="font-display text-base font-semibold">Edit profile</h2>
                <p className="text-xs text-[var(--text-2)]">Changes appear to everyone in rooms and on friends’ lists.</p>
              </div>
            </div>

            {error && <p className="rounded-xl border border-rose-400/25 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200">{error}</p>}

            {/* Photo + avatar */}
            <div className="rounded-2xl border p-4" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
              <p className="label">Profile picture &amp; avatar</p>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                <Avatar user={previewUser} size="2xl" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap gap-2">
                    <input
                      ref={fileRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) onPhotoFile(file);
                      }}
                    />
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => fileRef.current?.click()}>
                      <Camera size={14} /> Upload photo
                    </button>
                    {(previewUser.avatarUrl || user.avatarUrl) && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          setPendingAvatar(null);
                          setRemoveAvatar(true);
                        }}
                      >
                        <Trash2 size={14} /> Remove photo
                      </button>
                    )}
                  </div>
                  <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-2)]">Photos are cropped to a 256×256 square and saved locally in this host’s data folder. They never leave your network. Without a photo, your emoji avatar is used.</p>
                  {pendingAvatar && <p className="mt-1.5 text-[11px] font-medium text-emerald-300">New photo ready — press “Save profile” to apply it.</p>}
                  {removeAvatar && <p className="mt-1.5 text-[11px] font-medium text-amber-300">Photo will be removed when you save.</p>}
                </div>
              </div>

              <div className="mt-4">
                <p className="mb-2 text-xs font-medium text-[var(--text-2)]">Avatar emoji</p>
                <div className="flex flex-wrap gap-1.5">
                  {AVATAR_EMOJIS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => setAvatarEmoji(emoji)}
                      className={cn('flex h-9 w-9 items-center justify-center rounded-xl border text-base transition hover:-translate-y-0.5', avatarEmoji === emoji ? 'border-violet-400/70 bg-violet-500/20 shadow-glow' : 'border-[var(--line)] bg-[var(--card)] hover:border-[var(--line-strong)]')}
                      aria-pressed={avatarEmoji === emoji}
                      aria-label={`Avatar emoji ${emoji}`}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-4">
                <p className="mb-2 text-xs font-medium text-[var(--text-2)]">Avatar color</p>
                <div className="flex flex-wrap items-center gap-2">
                  {AVATAR_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      onClick={() => setAvatarColor(color)}
                      className={cn('h-8 w-8 rounded-full border-2 transition hover:scale-110', avatarColor.toLowerCase() === color.toLowerCase() ? 'border-white shadow-glow' : 'border-white/15')}
                      style={{ background: color }}
                      aria-label={`Avatar color ${color}`}
                      aria-pressed={avatarColor.toLowerCase() === color.toLowerCase()}
                    />
                  ))}
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border px-2.5 py-1 text-[11px] font-medium text-[var(--text-2)]" style={{ borderColor: 'var(--line)' }}>
                    <input
                      type="color"
                      value={avatarColor}
                      onChange={(e) => setAvatarColor(e.target.value.toUpperCase())}
                      className="h-5 w-5 cursor-pointer rounded border-0 bg-transparent p-0"
                      aria-label="Custom avatar color"
                    />
                    Custom
                  </label>
                </div>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="profile-username">
                  Username
                </label>
                <input id="profile-username" className="input" value={username} onChange={(e) => setUsername(e.target.value)} maxLength={24} required />
                <p className="mt-1 text-[11px] text-[var(--text-3)]">2–24 letters, numbers, spaces, dots, dashes or underscores. Must be unique on this host.</p>
              </div>
              <div>
                <label className="label" htmlFor="profile-genres">
                  Favorite music / genres
                </label>
                <input id="profile-genres" className="input" value={favoriteGenres} onChange={(e) => setFavoriteGenres(e.target.value)} maxLength={120} placeholder="House, Lo-fi, Disco, Hip-hop" />
                <p className="mt-1 text-[11px] text-[var(--text-3)]">Separate with commas. Shown as chips on your profile.</p>
              </div>
            </div>

            <div>
              <label className="label" htmlFor="profile-bio">
                Bio <span className="normal-case tracking-normal text-[var(--text-3)]">(optional)</span>
              </label>
              <textarea id="profile-bio" className="textarea" value={bio} onChange={(e) => setBio(e.target.value)} maxLength={160} placeholder="Resident selector of late-night synths and slow grooves." />
              <p className="mt-1 text-right text-[11px] text-[var(--text-3)]">{bio.length}/160</p>
            </div>

            <div>
              <span className="label">
                <Palette size={12} className="mr-1 inline" /> Profile theme
              </span>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {ROOM_THEME_LIST.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTheme(t.id)}
                    className={cn('flex flex-col items-center gap-1.5 rounded-2xl border p-2 transition', theme === t.id ? 'border-violet-400/60 bg-violet-500/10' : 'border-[var(--line)] hover:border-[var(--line-strong)]')}
                    aria-pressed={theme === t.id}
                  >
                    <span className={cn('h-9 w-full rounded-xl border border-white/10', t.gradient)} />
                    <span className="text-[10px] font-medium">{t.name}</span>
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] text-[var(--text-3)]">Used for your profile cover and as the default theme when you host a room.</p>
            </div>

            <div className="flex justify-end">
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? <Spinner size={15} /> : <Save size={15} />} {saving ? 'Saving…' : 'Save profile'}
              </button>
            </div>
          </form>

          {/* Passcode */}
          <section className="card space-y-4 p-5 sm:p-6">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-500/15 text-blue-300">
                <KeyRound size={17} />
              </span>
              <div>
                <h2 className="font-display text-base font-semibold">Profile passcode</h2>
                <p className="text-xs text-[var(--text-2)]">
                  {user.hasPasscode ? 'A passcode protects this profile on shared devices. It is stored as a salted hash on this host.' : 'This profile has no passcode. Anyone using this device can open it.'}
                </p>
              </div>
            </div>
            {pwError && <p className="rounded-xl border border-rose-400/25 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200">{pwError}</p>}
            <form onSubmit={savePasscode} className="grid gap-4 sm:grid-cols-3">
              {user.hasPasscode && (
                <div>
                  <label className="label" htmlFor="pw-current">
                    Current passcode
                  </label>
                  <input id="pw-current" type="password" className="input" value={currentPw} onChange={(e) => setCurrentPw(e.target.value)} placeholder="Current passcode" autoComplete="current-password" />
                </div>
              )}
              <div>
                <label className="label" htmlFor="pw-new">
                  New passcode
                </label>
                <input id="pw-new" type="password" className="input" value={newPw} onChange={(e) => setNewPw(e.target.value)} placeholder="4–64 characters" autoComplete="new-password" maxLength={64} />
              </div>
              <div>
                <label className="label" htmlFor="pw-confirm">
                  Confirm new passcode
                </label>
                <input id="pw-confirm" type="password" className="input" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} placeholder="Repeat new passcode" autoComplete="new-password" maxLength={64} />
              </div>
              <div className="flex flex-wrap items-center gap-2 sm:col-span-3">
                <button type="submit" className="btn btn-primary" disabled={pwSaving}>
                  {pwSaving ? <Spinner size={15} /> : <Check size={15} />} {user.hasPasscode ? 'Change passcode' : 'Set passcode'}
                </button>
                {user.hasPasscode && (
                  <button type="button" className="btn btn-secondary hover:!border-rose-400/40 hover:!text-rose-300" onClick={() => setRemovePassOpen(true)}>
                    <Trash2 size={15} /> Remove passcode
                  </button>
                )}
                <span className="text-[11px] text-[var(--text-3)]">Changing or removing your passcode signs out your other sessions.</span>
              </div>
            </form>
            <div className="flex items-start gap-2.5 rounded-2xl border border-amber-400/20 bg-amber-500/[0.06] p-3.5 text-xs leading-relaxed text-amber-100/85">
              <Lock size={14} className="mt-0.5 shrink-0 text-amber-300" />
              <span>There is no password recovery: passcodes are hashed locally and cannot be read or reset by anyone. Keep it somewhere safe; if you forget it, another profile on this host can still be created.</span>
            </div>
          </section>
        </div>

        {/* Right rail */}
        <aside className="space-y-5">
          <section className="card p-5">
            <div className="mb-3.5 flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-semibold">Your playlists</h2>
                <p className="mt-0.5 text-xs text-[var(--text-2)]">{playlists.length} {playlists.length === 1 ? 'mix' : 'mixes'}</p>
              </div>
              <Link to="/playlists" className="icon-btn h-8 w-8" aria-label="All playlists">
                <ArrowRight size={15} />
              </Link>
            </div>
            {sideLoading ? (
              <div className="flex justify-center py-6">
                <Spinner className="text-violet-400" />
              </div>
            ) : playlists.length === 0 ? (
              <p className="rounded-2xl border border-dashed p-4 text-center text-xs text-[var(--text-2)]" style={{ borderColor: 'var(--line-strong)' }}>
                No playlists yet. Build one from your local library.
              </p>
            ) : (
              <div className="space-y-2">
                {playlists.slice(0, 5).map((p) => (
                  <Link key={p.id} to={`/playlists/${p.id}`} className="flex items-center gap-3 rounded-2xl p-2 transition hover:bg-[var(--card-2)]">
                    <Artwork theme={p.coverTheme} seed={p.name} showIcon={false} className="h-11 w-11" rounded="rounded-xl" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{p.name}</span>
                      <span className="block truncate text-[11px] text-[var(--text-2)]">{p.trackCount} songs · {formatLongDuration(p.durationMs)}</span>
                    </span>
                    <ListMusic size={14} className="shrink-0 text-[var(--text-3)]" />
                  </Link>
                ))}
              </div>
            )}
            <Link to="/playlists" className="btn btn-secondary btn-sm mt-3 w-full justify-center">
              Manage playlists
            </Link>
          </section>

          <section className="card p-5">
            <div className="mb-3.5 flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-semibold">Recent listening</h2>
                <p className="mt-0.5 text-xs text-[var(--text-2)]">Last played songs</p>
              </div>
              <Link to="/history" className="icon-btn h-8 w-8" aria-label="Full listening history">
                <HistoryIcon size={15} />
              </Link>
            </div>
            {sideLoading ? (
              <div className="flex justify-center py-6">
                <Spinner className="text-violet-400" />
              </div>
            ) : history.length === 0 ? (
              <p className="rounded-2xl border border-dashed p-4 text-center text-xs text-[var(--text-2)]" style={{ borderColor: 'var(--line-strong)' }}>
                Nothing played yet. Start a song in your library or join a room.
              </p>
            ) : (
              <div className="space-y-2">
                {history.map((entry) => (
                  <div key={entry.id} className="flex items-center gap-3 rounded-2xl px-1 py-1.5">
                    <Artwork url={entry.artworkUrl} seed={`${entry.album}-${entry.artist}`} title={entry.trackTitle} trackId={entry.trackId ?? undefined} className="h-10 w-10" rounded="rounded-xl" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{entry.trackTitle}</p>
                      <p className="truncate text-[11px] text-[var(--text-2)]">
                        {entry.source === 'local' ? <Headphones size={10} className="mr-1 inline" /> : null}
                        {entry.roomName || entry.artist} · {timeAgo(entry.playedAt)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <Link to="/history" className="btn btn-secondary btn-sm mt-3 w-full justify-center">
              View full history
            </Link>
          </section>

          <section className="card p-5">
            <h2 className="font-display text-base font-semibold">Appearance</h2>
            <p className="mt-0.5 text-xs text-[var(--text-2)]">Applies to this profile on every device you sign in on.</p>
            <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl border p-3" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
              <div>
                <p className="text-sm font-medium">Light theme</p>
                <p className="text-[11px] text-[var(--text-2)]">Dark is the default SyncUp look.</p>
              </div>
              <Toggle
                checked={settings.appearance.theme === 'light'}
                label="Light theme"
                onChange={(v) => {
                  updateSettings({ appearance: { theme: v ? 'light' : 'dark' } }).catch((err) => toast(errorMessage(err), 'error'));
                }}
              />
            </div>
            <Link to="/settings" className="btn btn-secondary btn-sm mt-3 w-full justify-center">
              <Palette size={14} /> All appearance &amp; audio settings
            </Link>
          </section>
        </aside>
      </div>

      <ConfirmDialog
        open={removePassOpen}
        title="Remove your passcode?"
        message="Your profile will open without a passcode on this device. Anyone using this device will be able to sign in as you. You need to enter your current passcode above first."
        confirmLabel={removingPass ? 'Removing…' : 'Remove passcode'}
        danger
        busy={removingPass}
        onCancel={() => setRemovePassOpen(false)}
        onConfirm={() => void removePasscode()}
      />
    </div>
  );
}
