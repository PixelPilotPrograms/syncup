import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const now = (): number => Date.now();

export function makeId(bytes = 16): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function round(value: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

export function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function safeBasename(name: string): string {
  return path.basename(name.replace(/\\/g, '/')).replace(/[\u0000-\u001f<>:"/\\|?*]/g, '').slice(0, 180) || 'track';
}

export function relativeFolder(relativePath: string, fallback = 'Imported'): string {
  const norm = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const dir = path.posix.dirname(norm);
  if (!dir || dir === '.') return fallback;
  return dir.split('/').filter(Boolean).map((part) => part.replace(/[\u0000-\u001f<>:"|?*]/g, '').slice(0, 40)).join(' / ').slice(0, 80) || fallback;
}

export function formatFolderLabel(folder: string): string {
  return folder || 'Imported';
}

export function fileExists(file: string): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

export function detectImageExt(mime: string): string | null {
  if (mime === 'image/jpeg' || mime === 'image/jpg') return 'jpg';
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/gif') return 'gif';
  return null;
}

/** Server-side format time helper used in notifications. */
export function isFinitePositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function asNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return fallback;
}

export function isPrivateNetworkHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.local')) return true;
  if (/^10\./.test(host)) return true;
  if (/^192\.168\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  if (/^169\.254\./.test(host)) return true;
  if (/^(fc|fd)[0-9a-f]{2}:/.test(host)) return true;
  return false;
}
