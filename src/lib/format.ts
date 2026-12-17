import type { RoomTheme } from '../../shared/types';

export function cn(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

export function formatTime(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms) || ms < 0) return '0:00';
  const total = Math.floor(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function formatLongDuration(ms: number): string {
  if (!ms || ms <= 0) return '0 min';
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  return rem ? `${hours} hr ${rem} min` : `${hours} hr`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let value = bytes;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value >= 10 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}

export function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 45_000) return 'just now';
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function greeting(date = new Date()): string {
  const hour = date.getHours();
  if (hour < 5) return 'Late night session';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export function futureLabel(ts: number): string {
  const date = new Date(ts);
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const isTomorrow = date.toDateString() === tomorrow.toDateString();
  const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (sameDay) return `Today at ${time}`;
  if (isTomorrow) return `Tomorrow at ${time}`;
  return `${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} at ${time}`;
}

export type RoomThemeMeta = {
  id: RoomTheme;
  name: string;
  gradient: string;
  swatch: string;
  glow: string;
  label: string;
};

export const ROOM_THEME_LIST: RoomThemeMeta[] = [
  {
    id: 'nebula',
    name: 'Nebula',
    gradient: 'bg-gradient-to-br from-violet-600/45 via-fuchsia-600/20 to-blue-600/35',
    swatch: 'linear-gradient(135deg, #8B5CF6, #3B82F6)',
    glow: 'rgba(139,92,246,0.45)',
    label: 'Deep purple and electric blue',
  },
  {
    id: 'ember',
    name: 'Ember',
    gradient: 'bg-gradient-to-br from-orange-500/45 via-red-600/20 to-amber-500/30',
    swatch: 'linear-gradient(135deg, #F97316, #EF4444)',
    glow: 'rgba(249,115,22,0.4)',
    label: 'Warm sunset fire',
  },
  {
    id: 'ocean',
    name: 'Ocean',
    gradient: 'bg-gradient-to-br from-cyan-500/40 via-blue-600/20 to-teal-500/30',
    swatch: 'linear-gradient(135deg, #06B6D4, #2563EB)',
    glow: 'rgba(6,182,212,0.4)',
    label: 'Cool blue depths',
  },
  {
    id: 'forest',
    name: 'Forest',
    gradient: 'bg-gradient-to-br from-emerald-500/40 via-green-700/20 to-lime-500/25',
    swatch: 'linear-gradient(135deg, #10B981, #65A30D)',
    glow: 'rgba(16,185,129,0.4)',
    label: 'Fresh green glow',
  },
  {
    id: 'rose',
    name: 'Rosé',
    gradient: 'bg-gradient-to-br from-rose-500/45 via-pink-600/20 to-violet-600/30',
    swatch: 'linear-gradient(135deg, #F43F5E, #A855F7)',
    glow: 'rgba(244,63,94,0.4)',
    label: 'Pink neon nights',
  },
  {
    id: 'midnight',
    name: 'Midnight',
    gradient: 'bg-gradient-to-br from-slate-500/35 via-indigo-700/25 to-slate-900/50',
    swatch: 'linear-gradient(135deg, #64748B, #312E81)',
    glow: 'rgba(99,102,241,0.35)',
    label: 'Smoky after-hours club',
  },
];

export function roomTheme(id: string | null | undefined): RoomThemeMeta {
  return ROOM_THEME_LIST.find((t) => t.id === id) || ROOM_THEME_LIST[0];
}

const ART_PALETTES = [
  ['#7C3AED', '#DB2777', '#1E1B4B'],
  ['#2563EB', '#06B6D4', '#0F172A'],
  ['#F97316', '#DB2777', '#1F0A1A'],
  ['#10B981', '#0EA5E9', '#052E2B'],
  ['#A855F7', '#3B82F6', '#09090F'],
  ['#F59E0B', '#EF4444', '#1C0A0A'],
  ['#EC4899', '#8B5CF6', '#170B2B'],
  ['#14B8A6', '#84CC16', '#071A12'],
];

export function hashString(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash << 5) - hash + value.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

export function artworkGradient(seed: string): { background: string; accent: string; palette: string[] } {
  const index = hashString(seed || 'syncup') % ART_PALETTES.length;
  const palette = ART_PALETTES[index];
  return {
    background: `radial-gradient(circle at 22% 18%, ${palette[0]} 0%, transparent 52%), radial-gradient(circle at 82% 78%, ${palette[1]} 0%, transparent 55%), linear-gradient(145deg, ${palette[2]} 0%, #09090F 100%)`,
    accent: palette[1],
    palette,
  };
}

export const AVATAR_EMOJIS = ['🎧', '🎤', '🎹', '🎸', '🥁', '🎷', '🪩', '🔥', '💜', '🌊', '🌙', '⚡', '🦊', '🐼', '👾', '🚀'];
export const AVATAR_COLORS = ['#8B5CF6', '#3B82F6', '#EC4899', '#F97316', '#22C55E', '#14B8A6', '#EAB308', '#EF4444'];

export const EMOJI_REACTIONS = ['🔥', '❤️', '😂', '🎉', '🤯', '👏', '💜', '🕺', '🙌', '😍', '🥶', '🎧'];

export const SOUNDBOARD: { id: string; label: string; icon: string }[] = [
  { id: 'airhorn', label: 'Airhorn', icon: '📢' },
  { id: 'applause', label: 'Applause', icon: '👏' },
  { id: 'rimshot', label: 'Rimshot', icon: '🥁' },
  { id: 'laser', label: 'Laser', icon: '🔫' },
  { id: 'ding', label: 'Ding', icon: '🔔' },
  { id: 'drumroll', label: 'Drumroll', icon: '🪘' },
  { id: 'drop', label: 'Bass Drop', icon: '💥' },
  { id: 'boo', label: 'Boo', icon: '👻' },
];

export function beatPhase(startedAt: number, bpm = 120, serverNow = Date.now()): number {
  const beatMs = 60000 / bpm;
  return ((serverNow - startedAt) % beatMs) / beatMs;
}

export function modulo(n: number, m: number): number {
  return ((n % m) + m) % m;
}
