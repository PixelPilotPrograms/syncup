import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CloudOff, Headphones, Lock, Radio, ShieldCheck, Sparkles, Users, Wifi } from 'lucide-react';
import type { UserPublic } from '../../shared/types';
import { audioEngine } from '../audio/AudioEngine';
import { Spectrum } from '../components/Visualizer';
import { Artwork, Avatar, Logo, Spinner } from '../components/ui';
import { AVATAR_COLORS, AVATAR_EMOJIS, cn } from '../lib/format';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../state/auth';

type LocalProfile = UserPublic & { hasPasscode: boolean; online: boolean };

const DARK_VARS = {
  '--bg': '#09090F',
  '--bg-soft': '#0D0D16',
  '--panel': '#12121C',
  '--card': '#191927',
  '--card-2': '#212133',
  '--line': 'rgba(255,255,255,0.08)',
  '--line-strong': 'rgba(255,255,255,0.15)',
  '--text': '#FFFFFF',
  '--text-2': '#A1A1B5',
  '--text-3': '#74748C',
  '--accent': '#8B5CF6',
  '--accent-2': '#3B82F6',
  '--highlight': '#C084FC',
  '--input-bg': '#12121C',
  colorScheme: 'dark',
} as CSSProperties;

export default function WelcomePage() {
  const { user, loading, register, login } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const nextParam = searchParams.get('next');
  const safeNext = nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//') ? nextParam : '/';
  const [profiles, setProfiles] = useState<LocalProfile[]>([]);
  const [selected, setSelected] = useState<LocalProfile | null>(null);
  const [passcode, setPasscode] = useState('');
  const [username, setUsername] = useState('');
  const [newPasscode, setNewPasscode] = useState('');
  const [emoji, setEmoji] = useState(AVATAR_EMOJIS[0]);
  const [color, setColor] = useState(AVATAR_COLORS[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ profiles: LocalProfile[] }>('/api/auth/profiles', { skipAuth: true })
      .then((data) => setProfiles(Array.isArray(data.profiles) ? data.profiles : []))
      .catch(() => undefined);
  }, []);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#09090F] text-white">
        <div className="flex flex-col items-center gap-4">
          <Logo size="lg" />
          <Spinner size={22} className="text-violet-400" />
        </div>
      </div>
    );
  }
  if (user) return <Navigate to={safeNext} replace />;

  const unlockAudio = () => {
    void audioEngine.unlock();
  };

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    unlockAudio();
    setError('');
    setBusy(true);
    try {
      await register({ username: username.trim(), passcode: newPasscode || undefined, avatarColor: color, avatarEmoji: emoji });
      navigate(safeNext, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const continueWith = async (profile: LocalProfile, code = '') => {
    if (busy) return;
    unlockAudio();
    setError('');
    setBusy(true);
    try {
      await login(profile.id, code);
      navigate(safeNext, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const pickProfile = (profile: LocalProfile) => {
    setError('');
    setPasscode('');
    if (profile.hasPasscode) {
      setSelected(profile);
    } else {
      void continueWith(profile);
    }
  };

  return (
    <div className="relative min-h-screen overflow-hidden text-white" style={DARK_VARS}>
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <div className="absolute -left-48 -top-60 h-[640px] w-[640px] rounded-full opacity-50 blur-[130px]" style={{ background: 'radial-gradient(circle, #6D28D9 0%, transparent 65%)' }} />
        <div className="absolute right-[-180px] top-[8%] h-[560px] w-[560px] rounded-full opacity-40 blur-[130px]" style={{ background: 'radial-gradient(circle, #1D4ED8 0%, transparent 65%)' }} />
        <div className="absolute bottom-[-240px] left-[30%] h-[520px] w-[520px] rounded-full opacity-25 blur-[130px]" style={{ background: 'radial-gradient(circle, #DB2777 0%, transparent 65%)' }} />
        <div className="absolute inset-0 opacity-[0.035]" style={{ backgroundImage: 'linear-gradient(rgba(255,255,255,.8) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.8) 1px, transparent 1px)', backgroundSize: '54px 54px' }} />
      </div>

      <div className="relative z-10 mx-auto flex min-h-screen w-full max-w-[1320px] flex-col px-5 py-6 sm:px-8 lg:px-10">
        <header className="flex items-center justify-between">
          <Logo size="lg" />
          <span className="chip chip-accent hidden sm:inline-flex">
            <CloudOff size={13} /> No cloud required
          </span>
        </header>

        <main className="grid flex-1 items-center gap-10 py-10 lg:grid-cols-[1.08fr_0.92fr] lg:gap-14 lg:py-12">
          {/* Left: pitch + onboarding */}
          <section className="animate-fade-up">
            <div className="inline-flex items-center gap-2 rounded-full border border-violet-400/25 bg-violet-500/10 px-3 py-1.5 text-xs font-semibold text-violet-200">
              <Sparkles size={13} />
              Local-first listening parties
            </div>
            <h1 className="mt-5 font-display text-[2.55rem] font-bold leading-[1.04] tracking-tight sm:text-6xl xl:text-[4.4rem]">
              Your music.
              <br />
              Your friends.
              <br />
              <span className="gradient-text">Your Wi-Fi.</span>
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-[#A1A1B5] sm:text-lg">
              SyncUp turns your device into a private listening room. Host the music on your speakers, share a code or QR, and let everyone queue songs, vote, chat, and mix with real DJ effects — all on your local network.
            </p>

            <div className="mt-6 flex flex-wrap gap-2.5">
              {[
                { icon: Wifi, text: 'Local network only' },
                { icon: Headphones, text: 'Real Web Audio effects' },
                { icon: ShieldCheck, text: 'No accounts in the cloud' },
              ].map(({ icon: Icon, text }) => (
                <span key={text} className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-white/75">
                  <Icon size={14} className="text-violet-300" />
                  {text}
                </span>
              ))}
            </div>

            <div className="mt-8 rounded-4xl border border-white/10 bg-[#12121C]/85 p-5 shadow-lift backdrop-blur-xl sm:p-6">
              {selected ? (
                <div>
                  <button type="button" className="mb-4 inline-flex items-center gap-1.5 text-xs font-medium text-[#A1A1B5] transition hover:text-white" onClick={() => setSelected(null)}>
                    <ArrowLeft size={14} /> Choose another profile
                  </button>
                  <div className="flex items-center gap-3">
                    <Avatar user={selected} size="lg" />
                    <div>
                      <p className="font-display text-lg font-semibold">Welcome back, {selected.username}</p>
                      <p className="text-sm text-[#A1A1B5]">Enter this profile’s passcode to continue.</p>
                    </div>
                  </div>
                  <form
                    className="mt-5 flex flex-col gap-3 sm:flex-row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void continueWith(selected, passcode);
                    }}
                  >
                    <div className="relative flex-1">
                      <Lock size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#74748C]" />
                      <input
                        className="input pl-10"
                        type="password"
                        value={passcode}
                        onChange={(e) => setPasscode(e.target.value)}
                        placeholder="Passcode"
                        autoFocus
                        autoComplete="current-password"
                      />
                    </div>
                    <button type="submit" className="btn btn-primary btn-lg" disabled={busy || !passcode}>
                      {busy ? <Spinner size={16} /> : <ArrowRight size={17} />}
                      Continue
                    </button>
                  </form>
                  {error && <p className="mt-3 text-sm text-rose-300">{error}</p>}
                </div>
              ) : (
                <>
                  {profiles.length > 0 && (
                    <div className="mb-6">
                      <p className="label">Continue as</p>
                      <div className="flex flex-wrap gap-2">
                        {profiles.slice(0, 8).map((profile) => (
                          <button
                            key={profile.id}
                            type="button"
                            disabled={busy}
                            onClick={() => pickProfile(profile)}
                            className="group flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] py-1.5 pl-1.5 pr-3.5 text-left transition hover:border-violet-400/45 hover:bg-violet-500/10 disabled:opacity-50"
                          >
                            <Avatar user={profile} size="sm" />
                            <span className="text-sm font-medium text-white/90">{profile.username}</span>
                            {profile.hasPasscode && <Lock size={12} className="text-[#74748C]" />}
                            <ArrowRight size={13} className="text-[#74748C] transition group-hover:translate-x-0.5 group-hover:text-violet-300" />
                          </button>
                        ))}
                      </div>
                      <div className="my-6 flex items-center gap-3">
                        <span className="divider" />
                        <span className="whitespace-nowrap text-[11px] font-medium uppercase tracking-wider text-[#74748C]">or create a new profile</span>
                        <span className="divider" />
                      </div>
                    </div>
                  )}

                  <form onSubmit={handleCreate} className="space-y-5">
                    <div>
                      <label className="label" htmlFor="welcome-username">
                        Local profile name
                      </label>
                      <input
                        id="welcome-username"
                        className="input"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="e.g. DJ Nova"
                        maxLength={24}
                        autoComplete="off"
                        required
                      />
                      <p className="mt-1.5 text-[11px] text-[#74748C]">2–24 characters. Stored only on this host.</p>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <span className="label">Avatar</span>
                        <div className="flex flex-wrap gap-1.5">
                          {AVATAR_EMOJIS.slice(0, 10).map((item) => (
                            <button
                              key={item}
                              type="button"
                              onClick={() => setEmoji(item)}
                              aria-label={`Choose avatar ${item}`}
                              aria-pressed={emoji === item}
                              className={cn('flex h-9 w-9 items-center justify-center rounded-xl border text-lg transition', emoji === item ? 'border-violet-400 bg-violet-500/20 scale-105' : 'border-white/10 bg-white/[0.03] hover:border-white/25')}
                            >
                              {item}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div>
                        <span className="label">Color</span>
                        <div className="flex flex-wrap items-center gap-2 py-1.5">
                          {AVATAR_COLORS.map((item) => (
                            <button
                              key={item}
                              type="button"
                              onClick={() => setColor(item)}
                              aria-label={`Choose color ${item}`}
                              aria-pressed={color === item}
                              className={cn('h-7 w-7 rounded-full transition', color === item ? 'scale-110 ring-2 ring-white ring-offset-2 ring-offset-[#12121C]' : 'opacity-75 hover:opacity-100')}
                              style={{ background: item }}
                            />
                          ))}
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="label" htmlFor="welcome-passcode">
                        Passcode <span className="normal-case tracking-normal text-[#74748C]">(optional)</span>
                      </label>
                      <input
                        id="welcome-passcode"
                        className="input"
                        type="password"
                        value={newPasscode}
                        onChange={(e) => setNewPasscode(e.target.value)}
                        placeholder="Protect this profile on shared devices"
                        minLength={4}
                        maxLength={64}
                        autoComplete="new-password"
                      />
                    </div>

                    {error && <p className="rounded-xl border border-rose-400/25 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200">{error}</p>}

                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                      <button type="submit" className="btn btn-primary btn-lg sm:min-w-[190px]" disabled={busy || username.trim().length < 2}>
                        {busy ? <Spinner size={16} /> : <ArrowRight size={17} />}
                        Create profile &amp; continue
                      </button>
                      <p className="text-xs leading-relaxed text-[#74748C]">
                        No email, no password servers. Your profile lives in this device’s local database.
                      </p>
                    </div>
                  </form>
                </>
              )}
            </div>
          </section>

          {/* Right: visual */}
          <section className="relative hidden lg:block" aria-hidden="true">
            <div className="relative mx-auto max-w-[520px]">
              <div className="animate-float rounded-[2.25rem] border border-white/10 bg-gradient-to-br from-white/[0.08] to-white/[0.02] p-5 shadow-lift backdrop-blur-2xl">
                <div className="flex items-center justify-between px-1">
                  <span className="flex items-center gap-2 text-xs font-semibold text-white/80">
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-violet-500 to-blue-500">
                      <Radio size={14} />
                    </span>
                    Friday Night Frequency
                  </span>
                  <span className="flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-2.5 py-1 text-[10px] font-semibold text-emerald-300">
                    <span className="relative flex h-1.5 w-1.5">
                      <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" style={{ animation: 'pingSoft 1.8s ease-out infinite' }} />
                      <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    </span>
                    LIVE · SYNC482
                  </span>
                </div>

                <div className="mt-5 flex items-center gap-5 rounded-3xl border border-white/10 bg-black/25 p-4">
                  <Artwork seed="Neon Skyline" title="Neon Skyline" className="w-36 rounded-2xl shadow-lift sm:w-40" />
                  <div className="min-w-0 flex-1">
                    <p className="eyebrow text-[10px] text-violet-300">Now playing on host speakers</p>
                    <p className="mt-2 truncate font-display text-2xl font-bold">Neon Skyline</p>
                    <p className="mt-0.5 truncate text-sm text-white/60">SyncUp Signals · After Hours</p>
                    <Spectrum playing live={false} height={84} bars={34} className="mt-3" />
                    <div className="mt-2 flex items-center justify-between text-[10px] font-medium text-white/50">
                      <span>1:12</span>
                      <span>3:45</span>
                    </div>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-3 gap-3">
                  {[
                    { label: 'In the room', value: '6 friends', icon: Users },
                    { label: 'Up next votes', value: '12 votes', icon: Sparkles },
                    { label: 'DJ effects', value: 'EQ + Echo', icon: Headphones },
                  ].map(({ label, value, icon: Icon }) => (
                    <div key={label} className="rounded-2xl border border-white/10 bg-white/[0.04] p-3.5">
                      <Icon size={16} className="text-violet-300" />
                      <p className="mt-2.5 text-sm font-semibold text-white">{value}</p>
                      <p className="text-[10px] text-white/45">{label}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="absolute -bottom-7 -left-6 hidden w-[230px] rotate-[-5deg] rounded-2xl border border-white/10 bg-[#191927]/95 p-3.5 shadow-lift backdrop-blur-xl sm:block">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-white/45">Join from any phone</p>
                <div className="mt-2 flex items-center gap-3">
                  <div className="grid h-14 w-14 shrink-0 grid-cols-4 gap-[2px] rounded-lg bg-white p-1.5">
                    {Array.from({ length: 16 }).map((_, i) => (
                      <span key={i} className={cn('rounded-[1px]', [0, 1, 2, 4, 6, 8, 9, 11, 13, 14, 15].includes(i) ? 'bg-[#09090F]' : 'bg-white')} />
                    ))}
                  </div>
                  <div>
                    <p className="font-mono text-lg font-bold tracking-[0.18em] text-white">SYNC482</p>
                    <p className="text-[10px] text-white/50">Scan or enter the code</p>
                  </div>
                </div>
              </div>

              <div className="absolute -right-4 -top-6 hidden rotate-[6deg] rounded-2xl border border-white/10 bg-[#191927]/95 px-4 py-3 shadow-lift backdrop-blur-xl xl:block">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-white/45">Host output</p>
                <div className="mt-2 flex h-8 items-end gap-1 text-violet-400">
                  {[0.4, 0.8, 0.55, 1, 0.65, 0.9, 0.45, 0.7, 0.35].map((h, i) => (
                    <span key={i} className="animate-eq-bar block w-1.5 rounded-full bg-current" style={{ height: `${h * 100}%`, animationDelay: `${i * 0.11}s` }} />
                  ))}
                </div>
              </div>
            </div>
          </section>
        </main>

        <footer className="flex flex-col gap-2 border-t border-white/[0.07] pt-5 text-[11px] text-[#74748C] sm:flex-row sm:items-center sm:justify-between">
          <span>SyncUp runs on your device. Music never leaves your local network.</span>
          <span className="inline-flex items-center gap-1.5">
            <CloudOff size={12} /> Works offline · No third-party services
          </span>
        </footer>
      </div>
    </div>
  );
}
