import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Check,
  Clock3,
  Copy,
  DatabaseBackup,
  Download,
  FolderOpen,
  HardDrive,
  Info,
  KeyRound,
  Lock,
  LogOut,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  Save,
  Server,
  ShieldCheck,
  Sun,
  Upload,
  Users,
  Volume2,
  Wifi,
  type LucideIcon,
} from 'lucide-react';
import type { AppSettings, AudioUserSettings } from '../../shared/types';
import { audioEngine } from '../audio/AudioEngine';
import { api, apiDownload, errorMessage } from '../lib/api';
import { cn, formatBytes, timeAgo } from '../lib/format';
import { useAuth } from '../state/auth';
import { useSocket } from '../state/socket';
import { useToast } from '../state/toast';
import { ConfirmDialog, Logo, OfflineBadge, PageHeader, Spinner, Toggle } from '../components/ui';

type NearbyHost = { url: string; name: string; version: string; address: string; port: number; lastSeen: number };
type NetworkStatus = { serverName: string; port: number; lanUrls: string[]; nearbyHosts: NearbyHost[]; remoteAccess: string; offlineCore: boolean };
type SessionInfo = { id: string; createdAt: number; expiresAt: number; current: boolean };

function SettingsSection({ id, icon: Icon, title, subtitle, children }: { id: string; icon: LucideIcon; title: string; subtitle?: string; children: ReactNode }) {
  return (
    <section id={id} className="card scroll-mt-24 p-5 sm:p-6">
      <div className="mb-5 flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500/20 to-blue-500/10 text-violet-300">
          <Icon size={18} />
        </span>
        <div className="min-w-0">
          <h2 className="font-display text-lg font-semibold">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-2)]">{subtitle}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

function rangeStyle(value: number, min: number, max: number): CSSProperties {
  const pct = max === min ? 0 : Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  return { '--val': `${pct}%` } as CSSProperties;
}

function isCommitKey(key: string): boolean {
  return ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(key);
}

const NAV_ITEMS: { id: string; label: string; icon: LucideIcon }[] = [
  { id: 'audio', label: 'Audio', icon: Volume2 },
  { id: 'network', label: 'Network', icon: Wifi },
  { id: 'storage', label: 'Storage', icon: HardDrive },
  { id: 'backup', label: 'Backup & restore', icon: DatabaseBackup },
  { id: 'security', label: 'Security', icon: ShieldCheck },
  { id: 'permissions', label: 'Permissions', icon: Users },
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'about', label: 'About SyncUp', icon: Info },
];

export default function SettingsPage() {
  const { user, settings, updateSettings, logout } = useAuth();
  const socket = useSocket();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [appInfo, setAppInfo] = useState<AppSettings | null>(null);
  const [network, setNetwork] = useState<NetworkStatus | null>(null);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [serverNameDraft, setServerNameDraft] = useState('');
  const [serverSaving, setServerSaving] = useState(false);

  const [defaultVol, setDefaultVol] = useState(settings.audio.defaultVolume);
  const [defaultXfade, setDefaultXfade] = useState(settings.audio.defaultCrossfadeSec);
  const volRef = useRef(settings.audio.defaultVolume);
  const xfadeRef = useRef(settings.audio.defaultCrossfadeSec);

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [outputBusy, setOutputBusy] = useState(false);

  const [scanning, setScanning] = useState(false);
  const [includeMusic, setIncludeMusic] = useState(true);
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [restoreMessage, setRestoreMessage] = useState('');
  const restoreInputRef = useRef<HTMLInputElement>(null);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const sinkSupported = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
  const audioSupported = typeof window !== 'undefined' && ('AudioContext' in window || 'webkitAudioContext' in window);
  const currentTheme = settings.appearance.theme === 'light' ? 'light' : 'dark';

  const loadAll = useCallback(async () => {
    setError('');
    try {
      const [info, net, sess] = await Promise.all([
        api<AppSettings>('/api/app-settings'),
        api<NetworkStatus>('/api/network/status'),
        api<{ sessions: SessionInfo[] }>('/api/auth/sessions'),
      ]);
      setAppInfo(info);
      setServerNameDraft((prev) => prev || info.serverName);
      setNetwork(net);
      setSessions(sess.sessions);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    setDefaultVol(settings.audio.defaultVolume);
    setDefaultXfade(settings.audio.defaultCrossfadeSec);
    volRef.current = settings.audio.defaultVolume;
    xfadeRef.current = settings.audio.defaultCrossfadeSec;
  }, [settings.audio.defaultVolume, settings.audio.defaultCrossfadeSec]);

  const loadDevices = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      setDevices([]);
      return;
    }
    setDevicesLoading(true);
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setDevices(list.filter((d) => d.kind === 'audiooutput'));
    } catch {
      setDevices([]);
    } finally {
      setDevicesLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDevices();
  }, [loadDevices]);

  const refreshSessions = async () => {
    if (sessionsLoading) return;
    setSessionsLoading(true);
    try {
      const res = await api<{ sessions: SessionInfo[] }>('/api/auth/sessions');
      setSessions(res.sessions);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setSessionsLoading(false);
    }
  };

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
      toast('Copied to clipboard.', 'success');
    } catch {
      toast(text, 'info');
    }
  };

  const saveServerName = async () => {
    const name = serverNameDraft.trim();
    if (!name || serverSaving) return;
    setServerSaving(true);
    try {
      const res = await api<{ serverName: string }>('/api/app-settings', { method: 'PATCH', body: { serverName: name } });
      setServerNameDraft(res.serverName);
      setAppInfo((prev) => (prev ? { ...prev, serverName: res.serverName } : prev));
      setNetwork((prev) => (prev ? { ...prev, serverName: res.serverName } : prev));
      toast('Server name saved. Guests see it the next time they connect.', 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setServerSaving(false);
    }
  };

  const commitAudioDefaults = async (patch: Partial<AudioUserSettings>) => {
    try {
      await updateSettings({ audio: patch });
      toast('Audio default saved.', 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
      setDefaultVol(settings.audio.defaultVolume);
      setDefaultXfade(settings.audio.defaultCrossfadeSec);
      volRef.current = settings.audio.defaultVolume;
      xfadeRef.current = settings.audio.defaultCrossfadeSec;
    }
  };

  const selectOutput = async (deviceId: string) => {
    if (outputBusy || !sinkSupported) return;
    setOutputBusy(true);
    try {
      const ok = await audioEngine.setOutputDevice(deviceId);
      if (ok) {
        await updateSettings({ audio: { preferredOutput: deviceId } });
        toast(deviceId === 'default' ? 'Audio output reset to the system default.' : 'Audio output changed for this device.', 'success');
      }
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setOutputBusy(false);
    }
  };

  const rescanLibrary = async () => {
    if (scanning) return;
    setScanning(true);
    try {
      const res = await api<{ added: number; skipped: number }>('/api/tracks/scan', { method: 'POST' });
      toast(res.added > 0 ? `Scan complete: added ${res.added} new track${res.added === 1 ? '' : 's'}.` : `Scan complete: no new audio files found (${res.skipped} already in the library).`, 'success');
      await loadAll();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setScanning(false);
    }
  };

  const downloadBackup = async () => {
    if (backupBusy) return;
    setBackupBusy(true);
    try {
      const { blob, filename } = await apiDownload(`/api/backup/download?includeMusic=${includeMusic ? '1' : '0'}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || 'syncup-backup.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast(`Backup downloaded (${formatBytes(blob.size)}).`, 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBackupBusy(false);
    }
  };

  const confirmRestore = async () => {
    if (!restoreFile || restoring) return;
    setRestoring(true);
    try {
      const fd = new FormData();
      fd.append('backup', restoreFile);
      const res = await api<{ ok: boolean; note?: string }>('/api/backup/restore', { method: 'POST', body: fd });
      setRestoreFile(null);
      setRestoreMessage(res.note || 'Backup restored. Reload the app to see the restored data.');
      toast('Backup restored. Reload the app to see the restored data.', 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setRestoring(false);
    }
  };

  const applyTheme = async (theme: 'dark' | 'light') => {
    if (theme === currentTheme) return;
    try {
      await updateSettings({ appearance: { theme } });
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const applyReduceMotion = async (value: boolean) => {
    try {
      await updateSettings({ appearance: { reduceMotion: value } });
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const signOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    await logout();
    navigate('/welcome');
  };

  if (!user) return null;

  if (loading) {
    return (
      <div className="flex min-h-[55vh] items-center justify-center">
        <Spinner size={26} className="text-violet-400" />
      </div>
    );
  }

  const preferredOutput = settings.audio.preferredOutput || 'default';
  const preferredInList = preferredOutput === 'default' || devices.some((d) => d.deviceId === preferredOutput);
  const lanUrls = appInfo?.lanUrls || network?.lanUrls || [];
  const storedOutputValue = preferredOutput === 'default' ? 'default' : preferredOutput;

  return (
    <div className="page space-y-6">
      <PageHeader
        eyebrow="Make it yours"
        title="Settings"
        subtitle="Audio, local network, storage, security, appearance and backups. Everything here belongs to this host and your local profile."
        actions={
          <button type="button" className="btn btn-secondary" onClick={() => { setLoading(true); void loadAll(); }}>
            <RefreshCw size={15} /> Reload
          </button>
        }
      />

      {error && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose-400/25 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          <span>{error}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setLoading(true); void loadAll(); }}>
            Retry
          </button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
        {/* Section nav */}
        <aside className="hidden lg:block">
          <nav className="card sticky top-8 space-y-1 p-2.5" aria-label="Settings sections">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <a key={item.id} href={`#${item.id}`} className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium text-[var(--text-2)] transition hover:bg-[var(--card-2)] hover:text-[var(--text)]">
                  <Icon size={16} className="text-[var(--text-3)]" />
                  {item.label}
                </a>
              );
            })}
          </nav>
        </aside>

        <div className="min-w-0 space-y-6">
          {/* AUDIO */}
          <SettingsSection id="audio" icon={Volume2} title="Audio settings" subtitle="Defaults for your local player and which speakers the host uses for rooms.">
            <div className="space-y-5">
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label className="text-sm font-medium" htmlFor="default-volume">
                    Default volume
                  </label>
                  <span className="font-mono text-xs text-[var(--text-2)]">{Math.round(defaultVol * 100)}%</span>
                </div>
                <input
                  id="default-volume"
                  type="range"
                  className="range"
                  min={0}
                  max={100}
                  step={1}
                  value={Math.round(defaultVol * 100)}
                  onChange={(e) => {
                    const v = Number(e.target.value) / 100;
                    volRef.current = v;
                    setDefaultVol(v);
                  }}
                  onPointerUp={() => void commitAudioDefaults({ defaultVolume: volRef.current })}
                  onTouchEnd={() => void commitAudioDefaults({ defaultVolume: volRef.current })}
                  onKeyUp={(e: KeyboardEvent<HTMLInputElement>) => {
                    if (isCommitKey(e.key)) void commitAudioDefaults({ defaultVolume: volRef.current });
                  }}
                  style={rangeStyle(defaultVol * 100, 0, 100)}
                />
                <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--text-3)]">Used when you sign in on this browser. The volume slider in the player and MiniPlayer adjusts your current session immediately.</p>
              </div>

              <div className="border-t pt-5" style={{ borderColor: 'var(--line)' }}>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label className="text-sm font-medium" htmlFor="default-crossfade">
                    Default crossfade
                  </label>
                  <span className="font-mono text-xs text-[var(--text-2)]">{defaultXfade > 0 ? `${defaultXfade}s` : 'Off'}</span>
                </div>
                <input
                  id="default-crossfade"
                  type="range"
                  className="range"
                  min={0}
                  max={12}
                  step={1}
                  value={defaultXfade}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    xfadeRef.current = v;
                    setDefaultXfade(v);
                  }}
                  onPointerUp={() => void commitAudioDefaults({ defaultCrossfadeSec: xfadeRef.current })}
                  onTouchEnd={() => void commitAudioDefaults({ defaultCrossfadeSec: xfadeRef.current })}
                  onKeyUp={(e: KeyboardEvent<HTMLInputElement>) => {
                    if (isCommitKey(e.key)) void commitAudioDefaults({ defaultCrossfadeSec: xfadeRef.current });
                  }}
                  style={rangeStyle(defaultXfade, 0, 12)}
                />
                <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--text-3)]">Default length for local playback transitions after sign-in. Room sessions use the room’s crossfade setting, which the host or a DJ can change in the Listening Room (0–12 s).</p>
              </div>

              <div className="border-t pt-5" style={{ borderColor: 'var(--line)' }}>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <label className="text-sm font-medium" htmlFor="output-device">
                    Host audio output device
                  </label>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => void loadDevices()} disabled={devicesLoading}>
                    {devicesLoading ? <Spinner size={13} /> : <RefreshCw size={13} />} Refresh devices
                  </button>
                </div>
                <select id="output-device" className="input max-w-md" value={storedOutputValue} disabled={outputBusy || !sinkSupported} onChange={(e) => void selectOutput(e.target.value)}>
                  <option value="default">System default output</option>
                  {devices.map((d, i) => (
                    <option key={d.deviceId || `out-${i}`} value={d.deviceId}>
                      {d.label || `Audio output ${i + 1}`}
                    </option>
                  ))}
                  {!preferredInList && <option value={preferredOutput}>Saved output (currently unavailable)</option>}
                </select>
                <p className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-3)]">
                  <span className={cn('chip !py-0.5 text-[10px]', sinkSupported ? '!border-emerald-400/25 !bg-emerald-500/10 !text-emerald-200' : '!border-amber-400/25 !bg-amber-500/10 !text-amber-200')}>
                    {sinkSupported ? 'Output switching supported' : 'Output switching unavailable'}
                  </span>
                  {devices.length === 0 && sinkSupported && <span>No named outputs listed yet. Connect a speaker or headphones and press Refresh; labels may stay generic until the browser allows device access.</span>}
                </p>
                <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-3)]">
                  {sinkSupported
                    ? 'Bluetooth speakers, wired speakers, headphones and other system outputs appear here when the browser exposes them. Changing this affects where the host plays music and cue audio in real time. Use your system sound settings as a fallback.'
                    : 'This browser does not support switching audio outputs from a web app. Use your operating system’s sound settings to pick Bluetooth, wired speakers or headphones.'}
                </p>
              </div>
            </div>
          </SettingsSection>

          {/* NETWORK */}
          <SettingsSection id="network" icon={Wifi} title="Network settings" subtitle="How this host is reachable on your local network. Remote access is never enabled automatically.">
            <div className="space-y-5">
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
                <div className="min-w-0 flex-1">
                  <label className="label" htmlFor="server-name">
                    Host name on the local network
                  </label>
                  <input id="server-name" className="input" value={serverNameDraft} onChange={(e) => setServerNameDraft(e.target.value)} maxLength={40} placeholder="SyncUp" />
                </div>
                <button type="button" className="btn btn-primary shrink-0" onClick={() => void saveServerName()} disabled={serverSaving || !serverNameDraft.trim() || serverNameDraft.trim() === (appInfo?.serverName || '')}>
                  {serverSaving ? <Spinner size={15} /> : <Save size={15} />} Save name
                </button>
              </div>
              <p className="-mt-2 text-[11px] leading-relaxed text-[var(--text-3)]">Shown to guests in the sidebar and on the Join screen. Guests who are already connected see the new name after they reconnect.</p>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-2xl border p-3.5" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-3)]">Server port</p>
                  <p className="mt-1 font-mono text-sm font-semibold">{appInfo?.port ?? network?.port ?? '—'}</p>
                </div>
                <div className="rounded-2xl border p-3.5" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-3)]">Remote access</p>
                  <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-emerald-300">
                    <Lock size={13} /> Disabled
                  </p>
                </div>
                <div className="rounded-2xl border p-3.5" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-3)]">Internet required</p>
                  <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-emerald-300">
                    <ShieldCheck size={13} /> No — local-first
                  </p>
                </div>
              </div>

              <div>
                <p className="label">Local addresses for this host</p>
                {lanUrls.length === 0 ? (
                  <p className="rounded-2xl border border-dashed p-4 text-xs leading-relaxed text-[var(--text-2)]" style={{ borderColor: 'var(--line-strong)' }}>
                    No LAN addresses were detected. Connect this device to Wi-Fi or a wired network so guests can reach it. Localhost still works for single-device sessions.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {lanUrls.map((url, i) => (
                      <div key={url} className="flex items-center gap-2 rounded-2xl border px-3 py-2.5" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                        <Server size={14} className="shrink-0 text-violet-300" />
                        <span className="min-w-0 flex-1 truncate font-mono text-xs">{url}</span>
                        <span className="hidden shrink-0 rounded-md bg-[var(--card-2)] px-1.5 py-0.5 text-[10px] text-[var(--text-3)] sm:inline">LAN {i + 1}</span>
                        <button type="button" className="icon-btn h-8 w-8 shrink-0" onClick={() => void copyText(url, `lan-${url}`)} title={`Copy ${url}`} aria-label={`Copy ${url}`}>
                          {copiedKey === `lan-${url}` ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <p className="mt-2 text-[11px] leading-relaxed text-[var(--text-3)]">Guests open one of these addresses in a browser on the same Wi-Fi, or scan the QR code from a room. If a hosted preview link appears in invites, use these LAN addresses for local devices instead.</p>
              </div>

              <div className="rounded-2xl border p-4" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                <p className="mb-1.5 text-xs font-semibold">All network communication</p>
                <ul className="space-y-1.5 text-[11px] leading-relaxed text-[var(--text-2)]">
                  <li>• <strong className="font-medium text-[var(--text)]">HTTP on port {appInfo?.port ?? 3000}:</strong> serves the app UI, the local REST API, QR invite links and audio/image files under <span className="font-mono">/media</span>.</li>
                  <li>• <strong className="font-medium text-[var(--text)]">WebSocket <span className="font-mono">/ws</span>:</strong> realtime room state, queue, playback sync, chat, reactions, DJ controls and presence. Your session token is sent once when the socket connects over your LAN.</li>
                  <li>• <strong className="font-medium text-[var(--text)]">UDP port 41234:</strong> a small broadcast beacon (host name, port, app version) every 5 seconds so other SyncUp hosts on the LAN can discover this one. It contains no room, chat or profile data.</li>
                  <li>• <strong className="font-medium text-[var(--text)]">No outbound internet traffic:</strong> no cloud sync, no telemetry, no external fonts, no music uploads. Core features work fully offline.</li>
                </ul>
              </div>

              <div>
                <p className="label">Other SyncUp hosts found on this network</p>
                {!network || network.nearbyHosts.length === 0 ? (
                  <p className="rounded-2xl border border-dashed p-4 text-xs leading-relaxed text-[var(--text-2)]" style={{ borderColor: 'var(--line-strong)' }}>
                    No beacons heard yet. Discovery needs UDP broadcast to be allowed by your router and Wi-Fi network. You can still check a host manually on the Discover Rooms → Nearby hosts tab.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {network.nearbyHosts.map((host) => (
                      <div key={host.url} className="flex items-center gap-2.5 rounded-2xl border px-3 py-2.5" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                        <Wifi size={14} className="shrink-0 text-blue-300" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold">{host.name || 'SyncUp host'}</p>
                          <p className="truncate font-mono text-[10px] text-[var(--text-3)]">{host.url}</p>
                        </div>
                        <span className="shrink-0 text-[10px] text-[var(--text-3)]">seen {timeAgo(host.lastSeen)}</span>
                      </div>
                    ))}
                  </div>
                )}
                <Link to="/rooms" className="btn btn-secondary btn-sm mt-3">
                  Open Discover Rooms <Wifi size={13} />
                </Link>
              </div>
            </div>
          </SettingsSection>

          {/* STORAGE */}
          <SettingsSection id="storage" icon={HardDrive} title="Storage settings" subtitle="Music files and app data are kept in separate local folders on this host.">
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border p-3.5" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                  <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-3)]">
                    <FolderOpen size={12} /> Music folder
                  </p>
                  <p className="mt-1.5 break-all font-mono text-[11px] text-[var(--text-2)]">{appInfo?.musicDir || '—'}</p>
                </div>
                <div className="rounded-2xl border p-3.5" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                  <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-3)]">
                    <HardDrive size={12} /> App data folder
                  </p>
                  <p className="mt-1.5 break-all font-mono text-[11px] text-[var(--text-2)]">{appInfo?.dataDir || '—'}</p>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-2xl border p-3.5" style={{ borderColor: 'var(--line)' }}>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-3)]">Tracks in library</p>
                  <p className="mt-1 font-display text-2xl font-bold">{appInfo?.libraryCount ?? '—'}</p>
                </div>
                <div className="rounded-2xl border p-3.5" style={{ borderColor: 'var(--line)' }}>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-3)]">Host storage used</p>
                  <p className="mt-1 font-display text-2xl font-bold">{appInfo ? formatBytes(appInfo.storageBytes) : '—'}</p>
                </div>
                <div className="rounded-2xl border p-3.5" style={{ borderColor: 'var(--line)' }}>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-3)]">Database</p>
                  <p className="mt-1 font-display text-lg font-bold">SQLite · local file</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className="btn btn-secondary" onClick={() => void rescanLibrary()} disabled={scanning}>
                  {scanning ? <Spinner size={15} /> : <RefreshCw size={15} />} {scanning ? 'Scanning music folder…' : 'Rescan music folder'}
                </button>
                <Link to="/library" className="btn btn-primary">
                  <FolderOpen size={15} /> Import music in Library
                </Link>
              </div>
              <p className="text-[11px] leading-relaxed text-[var(--text-3)]">
                Rescanning checks the music folder for audio files added outside SyncUp (MP3, WAV, FLAC, AAC, OGG, M4A). Music is stored separately from the SQLite database, so you can copy, back up or move your library on its own. Nothing is uploaded anywhere.
              </p>
            </div>
          </SettingsSection>

          {/* BACKUP */}
          <SettingsSection id="backup" icon={DatabaseBackup} title="Backup & restore" subtitle="One local ZIP file with your database and, optionally, your music and artwork. No cloud storage is involved.">
            <div className="space-y-5">
              {restoreMessage && (
                <div className="flex flex-col gap-3 rounded-2xl border border-emerald-400/30 bg-emerald-500/10 p-4 text-sm text-emerald-100 sm:flex-row sm:items-center sm:justify-between">
                  <span>{restoreMessage}</span>
                  <button type="button" className="btn btn-primary btn-sm shrink-0" onClick={() => window.location.reload()}>
                    <RefreshCw size={14} /> Reload app
                  </button>
                </div>
              )}

              <div className="rounded-2xl border p-4" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium">Include music and artwork in the backup</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-2)]">When on, the ZIP contains your local music files and artwork too, so it can restore a complete host. Turn off for a small settings-and-history-only backup.</p>
                  </div>
                  <Toggle checked={includeMusic} onChange={setIncludeMusic} label="Include music and artwork" />
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <button type="button" className="btn btn-primary" onClick={() => void downloadBackup()} disabled={backupBusy}>
                    {backupBusy ? <Spinner size={15} /> : <Download size={15} />} {backupBusy ? 'Preparing ZIP…' : 'Download backup'}
                  </button>
                  <span className="text-[11px] text-[var(--text-3)]">Saved by your browser to its downloads folder.</span>
                </div>
              </div>

              <div className="rounded-2xl border border-amber-400/20 bg-amber-500/[0.05] p-4">
                <p className="text-sm font-medium">Restore from a backup ZIP</p>
                <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-2)]">
                  Restoring replaces the host’s database with the backup (profiles, rooms, playlists, history, presets) and restores the music and artwork files included in it. Download a fresh backup first if you are unsure. After restoring, reload the app and sign in with a profile from the restored backup.
                </p>
                <input
                  ref={restoreInputRef}
                  type="file"
                  accept=".zip,application/zip"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) {
                      setRestoreMessage('');
                      setRestoreFile(file);
                    }
                  }}
                />
                <button type="button" className="btn btn-secondary mt-3" onClick={() => restoreInputRef.current?.click()} disabled={restoring}>
                  <Upload size={15} /> Choose backup ZIP to restore…
                </button>
              </div>
            </div>
          </SettingsSection>

          {/* SECURITY */}
          <SettingsSection id="security" icon={ShieldCheck} title="Security" subtitle="Local profiles, hashed secrets and server-side authorization on this host.">
            <div className="space-y-5">
              <div className="flex flex-col gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center sm:justify-between" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                <div className="flex items-start gap-3">
                  <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', user.hasPasscode ? 'bg-emerald-500/12 text-emerald-300' : 'bg-amber-500/12 text-amber-300')}>
                    <KeyRound size={16} />
                  </span>
                  <div>
                    <p className="text-sm font-semibold">{user.hasPasscode ? 'Profile passcode is on' : 'Profile has no passcode'}</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-2)]">
                      {user.hasPasscode ? 'Your passcode is stored as a salted hash. Changing it signs out other sessions.' : 'Anyone with access to this device can open your profile. Set a passcode if you share the device.'}
                    </p>
                  </div>
                </div>
                <Link to="/profile" className="btn btn-secondary btn-sm shrink-0">
                  Manage passcode
                </Link>
              </div>

              <div>
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold">Active sessions</p>
                    <p className="mt-0.5 text-[11px] text-[var(--text-2)]">Signed-in browsers for your profile. Tokens are random and stored hashed.</p>
                  </div>
                  <button type="button" className="icon-btn h-8 w-8" onClick={() => void refreshSessions()} disabled={sessionsLoading} title="Refresh sessions" aria-label="Refresh sessions">
                    {sessionsLoading ? <Spinner size={14} /> : <RefreshCw size={14} />}
                  </button>
                </div>
                <div className="space-y-2">
                  {sessions.length === 0 ? (
                    <p className="rounded-2xl border border-dashed p-4 text-xs text-[var(--text-2)]" style={{ borderColor: 'var(--line-strong)' }}>No active sessions were returned.</p>
                  ) : (
                    sessions.map((s) => (
                      <div key={s.id} className="flex items-center gap-3 rounded-2xl border px-3.5 py-3" style={{ borderColor: 'var(--line)' }}>
                        <Monitor size={15} className="shrink-0 text-[var(--text-3)]" />
                        <div className="min-w-0 flex-1">
                          <p className="font-mono text-xs font-semibold">Session {s.id}…</p>
                          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[10px] text-[var(--text-3)]">
                            <span className="inline-flex items-center gap-1"><Clock3 size={10} /> Signed in {timeAgo(s.createdAt)}</span>
                            <span>·</span>
                            <span>Expires {new Date(s.expiresAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
                          </p>
                        </div>
                        {s.current && <span className="chip chip-success shrink-0 !py-0.5 text-[10px]">This device</span>}
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className="btn btn-secondary hover:!border-rose-400/40 hover:!text-rose-300" onClick={() => void signOut()} disabled={signingOut}>
                  {signingOut ? <Spinner size={15} /> : <LogOut size={15} />} Sign out on this device
                </button>
                <span className="text-[11px] text-[var(--text-3)]">Signing out ends this session token and returns you to the welcome screen.</span>
              </div>

              <div className="rounded-2xl border p-4" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                <p className="mb-1.5 text-xs font-semibold">How SyncUp protects this host</p>
                <ul className="space-y-1.5 text-[11px] leading-relaxed text-[var(--text-2)]">
                  <li>• Passcodes are stored as salted hashes; session tokens are random and stored only as hashes.</li>
                  <li>• Every room action is authorized on the server from your session token and room role — the frontend is never trusted.</li>
                  <li>• WebSocket messages are validated, message size is capped, and sensitive actions are rate-limited.</li>
                  <li>• Remote access is off by default. Keep SyncUp on trusted local networks; see <span className="font-mono">SECURITY.md</span> in the project for the full model.</li>
                  <li>• Known limitation: audio, artwork and avatar files under <span className="font-mono">/media</span> are served without login to devices that can reach this host on your LAN.</li>
                </ul>
              </div>
            </div>
          </SettingsSection>

          {/* PERMISSIONS */}
          <SettingsSection id="permissions" icon={Users} title="User permissions" subtitle="SyncUp has no cloud admins. Each room’s host controls what listeners can do, and the server enforces it.">
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                {[
                  { title: 'You', text: 'You can edit your own profile, playlists, passcode and presets. There is no global administrator account on this host.' },
                  { title: 'Room hosts', text: 'The host can change room settings, approve requests, grant permissions per listener, kick listeners, start Party Mode or a DJ Battle, and end the room.' },
                  { title: 'Listeners', text: 'Listeners get what the host allows: adding songs, playback control, requests, chat, soundboard and DJ Studio. DJ Battle turns temporarily unlock DJ and playback control for the listener on the decks.' },
                  { title: 'Enforcement', text: 'Permissions are recalculated on the server for every request. Changing a toggle in the UI never grants access by itself.' },
                ].map((item) => (
                  <div key={item.title} className="rounded-2xl border p-3.5" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                    <p className="text-xs font-semibold">{item.title}</p>
                    <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-2)]">{item.text}</p>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <Link to="/create-room" className="btn btn-primary btn-sm">
                  Create a room with your rules
                </Link>
                <Link to="/rooms" className="btn btn-secondary btn-sm">
                  Open your rooms
                </Link>
              </div>
            </div>
          </SettingsSection>

          {/* APPEARANCE */}
          <SettingsSection id="appearance" icon={Palette} title="Appearance" subtitle="Dark is the default SyncUp look. Your choice is saved to your profile.">
            <div className="space-y-5">
              <div>
                <p className="label">Theme</p>
                <div className="grid max-w-lg gap-3 sm:grid-cols-2">
                  {(
                    [
                      { id: 'dark' as const, label: 'Dark', desc: 'Deep charcoal with violet glow · default', icon: Moon, preview: 'linear-gradient(135deg, #09090F 0%, #191927 55%, #3b2a7a 100%)' },
                      { id: 'light' as const, label: 'Light', desc: 'Soft lavender-white surfaces', icon: Sun, preview: 'linear-gradient(135deg, #F5F4FB 0%, #ECEAF8 55%, #C7BDF7 100%)' },
                    ]
                  ).map((t) => {
                    const Icon = t.icon;
                    const active = currentTheme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => void applyTheme(t.id)}
                        className={cn('overflow-hidden rounded-2xl border text-left transition', active ? 'border-violet-400/70 shadow-glow' : 'border-[var(--line)] hover:border-[var(--line-strong)]')}
                        aria-pressed={active}
                      >
                        <span className="block h-20 w-full" style={{ background: t.preview }}>
                          <span className="flex h-full items-end justify-between p-3">
                            <span className="flex items-end gap-1">
                              {[12, 22, 16, 28].map((h, i) => (
                                <span key={i} className="block w-1.5 rounded-full" style={{ height: h, background: t.id === 'dark' ? '#C084FC' : '#8B5CF6' }} />
                              ))}
                            </span>
                            {active && (
                              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-violet-500 text-white">
                                <Check size={13} strokeWidth={3} />
                              </span>
                            )}
                          </span>
                        </span>
                        <span className="flex items-center gap-3 bg-[var(--card)] p-3">
                          <Icon size={17} className={active ? 'text-violet-300' : 'text-[var(--text-3)]'} />
                          <span className="min-w-0">
                            <span className="block text-sm font-semibold">{t.label}</span>
                            <span className="block truncate text-[11px] text-[var(--text-2)]">{t.desc}</span>
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="flex items-center justify-between gap-4 rounded-2xl border p-4" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                <div>
                  <p className="text-sm font-medium">Reduce motion</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-2)]">Shortens animations and transitions across the app. Your system’s reduced-motion setting is also respected.</p>
                </div>
                <Toggle checked={settings.appearance.reduceMotion} onChange={(v) => void applyReduceMotion(v)} label="Reduce motion" />
              </div>
            </div>
          </SettingsSection>

          {/* ABOUT */}
          <SettingsSection id="about" icon={Info} title="Application information" subtitle="What SyncUp is, what it runs on, and what works without internet.">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-4 rounded-2xl border p-4" style={{ borderColor: 'var(--line)', background: 'var(--bg-soft)' }}>
                <Logo size="md" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">Version {appInfo?.version || '—'}</p>
                  <p className="mt-0.5 text-[11px] text-[var(--text-2)]">Host name: {appInfo?.serverName || 'SyncUp'} · Local-first multiplayer music &amp; DJ platform</p>
                </div>
                <OfflineBadge />
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {[
                  { label: 'Web Audio API', ok: audioSupported, yes: 'Supported in this browser', no: 'Not supported in this browser' },
                  { label: 'Audio output switching', ok: sinkSupported, yes: 'Supported (setSinkId)', no: 'Not supported — use system audio settings' },
                  { label: 'Realtime connection', ok: socket.connected, yes: `Connected to ${socket.serverName}`, no: 'Reconnecting to host…' },
                  { label: 'Core offline mode', ok: true, yes: 'No internet connection required', no: '' },
                ].map((row) => (
                  <div key={row.label} className="flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5" style={{ borderColor: 'var(--line)' }}>
                    <span className="text-xs font-medium">{row.label}</span>
                    <span className={cn('flex items-center gap-1.5 text-[11px]', row.ok ? 'text-emerald-300' : 'text-amber-300')}>
                      <span className={cn('h-1.5 w-1.5 rounded-full', row.ok ? 'bg-emerald-400' : 'bg-amber-400')} />
                      {row.ok ? row.yes : row.no}
                    </span>
                  </div>
                ))}
              </div>
              <p className="text-[11px] leading-relaxed text-[var(--text-2)]">
                <strong className="font-semibold text-[var(--text)]">Built with:</strong> React, TypeScript, Vite and Tailwind CSS on the frontend; Node.js, Express, WebSockets and SQLite with local filesystem storage on the backend; Web Audio API and HTML audio for playback and DJ processing — all running on this device.
              </p>
              <p className="text-[11px] leading-relaxed text-[var(--text-3)]">
                SyncUp keeps your music, profiles, rooms, playlists, chat, reactions and history on this host. Clearing this browser’s site data only removes your local session token and player preferences; host data stays in the folders shown under Storage. Honest limitations and the security model are documented in <span className="font-mono">README.md</span> and <span className="font-mono">SECURITY.md</span>. The host must stay on and awake while guests are listening.
              </p>
            </div>
          </SettingsSection>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(restoreFile)}
        title="Restore this backup?"
        message={
          restoreFile
            ? `“${restoreFile.name}” (${formatBytes(restoreFile.size)}) will replace this host’s database and restore the music and artwork files inside the backup. Profiles, rooms, playlists and history created after that backup will be lost. Reload the app afterwards.`
            : ''
        }
        confirmLabel={restoring ? 'Restoring…' : 'Restore backup'}
        danger
        busy={restoring}
        onCancel={() => setRestoreFile(null)}
        onConfirm={() => void confirmRestore()}
      />
    </div>
  );
}
