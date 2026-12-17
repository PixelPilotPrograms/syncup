import crypto from 'node:crypto';
import { scryptSync, timingSafeEqual } from 'node:crypto';

const SCRYPT_KEYLEN = 64;

/** Hash a password or room passcode with scrypt and a random salt. Never stores plaintext. */
export function hashSecret(secret: string): string {
  const salt = crypto.randomBytes(16);
  const hash = scryptSync(secret.normalize('NFKC'), salt, SCRYPT_KEYLEN);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifySecret(secret: string, stored: string | null | undefined): boolean {
  if (!stored) return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  try {
    const salt = Buffer.from(parts[1], 'hex');
    const expected = Buffer.from(parts[2], 'hex');
    const actual = scryptSync(secret.normalize('NFKC'), salt, expected.length);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

/** Strip control characters, collapse excessive whitespace and enforce a hard length limit. */
export function sanitizeText(input: unknown, maxLength: number, multiline = false): string {
  if (typeof input !== 'string') return '';
  let text = input.replace(/\r\n/g, '\n').normalize('NFC');
  text = multiline ? text.replace(/[^\P{C}\n\t]/gu, '') : text.replace(/\p{C}/gu, ' ');
  text = multiline ? text.replace(/[ \t]+/g, ' ') : text.replace(/\s+/g, ' ');
  return text.trim().slice(0, maxLength);
}

export function isValidUsername(name: string): boolean {
  return /^[A-Za-z0-9 _.\-]{2,24}$/.test(name);
}

export function normalizeRoomCode(input: unknown): string {
  if (typeof input !== 'string') return '';
  const raw = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (raw.startsWith('SYNC')) return raw.slice(0, 8);
  return raw ? `SYNC${raw}`.slice(0, 8) : '';
}

export function isSafeIdList(list: unknown): list is string[] {
  return Array.isArray(list) && list.every((v) => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(v));
}

type Bucket = { count: number; resetAt: number };

/** Small in-memory fixed-window rate limiter (per local server process). */
export class RateLimiter {
  private buckets = new Map<string, Bucket>();
  private lastSweep = Date.now();

  constructor(private limit: number, private windowMs: number) {}

  check(key: string): { ok: boolean; retryAfterMs: number } {
    const now = Date.now();
    if (now - this.lastSweep > 60_000) {
      for (const [k, b] of this.buckets) if (b.resetAt <= now) this.buckets.delete(k);
      this.lastSweep = now;
    }
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
      return { ok: true, retryAfterMs: 0 };
    }
    if (existing.count >= this.limit) {
      return { ok: false, retryAfterMs: Math.max(0, existing.resetAt - now) };
    }
    existing.count += 1;
    return { ok: true, retryAfterMs: 0 };
  }
}

export const limiters = {
  auth: new RateLimiter(20, 60_000),
  join: new RateLimiter(30, 60_000),
  chat: new RateLimiter(20, 10_000),
  queue: new RateLimiter(40, 10_000),
  playback: new RateLimiter(90, 10_000),
  dj: new RateLimiter(90, 10_000),
  reactions: new RateLimiter(20, 10_000),
  soundboard: new RateLimiter(15, 10_000),
  friends: new RateLimiter(30, 60_000),
  uploads: new RateLimiter(12, 60_000),
  backup: new RateLimiter(6, 60_000),
  probe: new RateLimiter(12, 60_000),
  info: new RateLimiter(60, 60_000),
};

export function clientIp(req: { ip?: string; socket?: { remoteAddress?: string } }): string {
  // Prefer the real TCP peer so rate-limit keys cannot be spoofed with
  // X-Forwarded-For when someone sends forged headers directly to the LAN server.
  return req.socket?.remoteAddress || req.ip || 'local';
}
