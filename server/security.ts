import crypto from 'node:crypto';
import type { Request } from 'express';

const SCRYPT_KEYLEN = 64;
const SCRYPT_COST = 16384;

/**
 * Hashes a password with Node's crypto.scrypt + a unique 16-byte random salt.
 * Plaintext passwords are never stored.
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, { N: SCRYPT_COST });
  return `scrypt$${SCRYPT_COST}$${salt}$${derived.toString('hex')}`;
}

/**
 * Verifies a plaintext candidate against a stored scrypt hash using constant-time comparison.
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.startsWith('scrypt$')) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 4) return false;
  const cost = Number(parts[1]);
  const salt = parts[2];
  const expectedHex = parts[3];
  if (!Number.isFinite(cost) || !salt || !expectedHex) return false;
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const derived = crypto.scryptSync(password, salt, expectedBuf.length, { N: cost });
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

export interface PasswordValidationResult {
  valid: boolean;
  errors: string[];
}

export function validatePasswordStrength(password: string): PasswordValidationResult {
  const errors: string[] = [];
  if (typeof password !== 'string' || password.length < 8) {
    errors.push('Password must be at least 8 characters long.');
  }
  if (typeof password === 'string' && password.length > 128) {
    errors.push('Password must be 128 characters or fewer.');
  }
  if (!/[A-Z]/.test(password)) {
    errors.push('Include at least one uppercase letter.');
  }
  if (!/[a-z]/.test(password)) {
    errors.push('Include at least one lowercase letter.');
  }
  if (!/[0-9]/.test(password)) {
    errors.push('Include at least one number.');
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    errors.push('Include at least one special character.');
  }
  return { valid: errors.length === 0, errors };
}

export function generateTemporaryPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*';
  const all = upper + lower + digits + symbols;

  const pick = (chars: string) => chars[crypto.randomInt(0, chars.length)];
  const chars = [
    pick(upper),
    pick(upper),
    pick(lower),
    pick(lower),
    pick(digits),
    pick(digits),
    pick(symbols),
    pick(symbols),
  ];
  for (let i = 0; i < 6; i++) {
    chars.push(pick(all));
  }
  // Fisher-Yates shuffle with CSPRNG
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function hashContent(content: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 16);
}

export function extractClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim().length > 0) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first.replace(/^::ffff:/, '').slice(0, 64);
  }
  const raw = req.socket?.remoteAddress || req.ip || '127.0.0.1';
  return raw.replace(/^::ffff:/, '').slice(0, 64);
}

export function parseDeviceInfo(userAgentHeader?: string): string {
  const ua = (userAgentHeader || '').trim();
  if (!ua) return 'Unknown Browser';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome/i.test(ua)) browser = 'Safari';
  else if (/HeadlessChrome/i.test(ua)) browser = 'Chrome';

  let os = 'Desktop';
  if (/iPhone/i.test(ua)) os = 'iPhone';
  else if (/iPad/i.test(ua)) os = 'iPad';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Linux/i.test(ua)) os = 'Linux';

  return `${browser} on ${os}`.slice(0, 200);
}

export function validateGoogleSpreadsheetInput(rawInput: string): {
  valid: boolean;
  spreadsheetId?: string;
  error?: string;
} {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Please enter a Google Sheet URL or spreadsheet ID.' };
  }
  if (trimmed.length > 2048) {
    return { valid: false, error: 'URL exceeds maximum length.' };
  }

  // Raw spreadsheet ID support
  if (/^[a-zA-Z0-9_-]{15,100}$/.test(trimmed)) {
    return { valid: true, spreadsheetId: trimmed };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Enter a valid https://docs.google.com/spreadsheets/d/... link.' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, error: 'Only HTTPS Google Sheets links are allowed.' };
  }
  if (parsed.hostname !== 'docs.google.com') {
    return { valid: false, error: 'Only official docs.google.com spreadsheet links are accepted.' };
  }

  const match = parsed.pathname.match(/^\/spreadsheets\/d\/([a-zA-Z0-9_-]{15,100})(?:\/|$)/);
  if (!match?.[1]) {
    return { valid: false, error: 'Could not extract a valid spreadsheet ID from this URL.' };
  }

  return { valid: true, spreadsheetId: match[1] };
}

interface RateBucket {
  attempts: number[];
  lockedUntil: number;
}

export class LoginRateLimiter {
  private buckets = new Map<string, RateBucket>();
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private readonly lockoutMs: number;

  constructor(maxAttempts = 5, windowMs = 15 * 60 * 1000, lockoutMs = 15 * 60 * 1000) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
    this.lockoutMs = lockoutMs;
  }

  check(key: string, now = Date.now()): { allowed: boolean; retryAfterSec?: number } {
    const bucket = this.buckets.get(key);
    if (!bucket) return { allowed: true };
    if (bucket.lockedUntil > now) {
      return {
        allowed: false,
        retryAfterSec: Math.ceil((bucket.lockedUntil - now) / 1000),
      };
    }
    bucket.attempts = bucket.attempts.filter((ts) => now - ts < this.windowMs);
    if (bucket.attempts.length === 0) {
      this.buckets.delete(key);
    }
    return { allowed: true };
  }

  recordFailure(key: string, now = Date.now()): { locked: boolean; remaining: number } {
    const bucket = this.buckets.get(key) || { attempts: [], lockedUntil: 0 };
    bucket.attempts = bucket.attempts.filter((ts) => now - ts < this.windowMs);
    bucket.attempts.push(now);
    if (bucket.attempts.length >= this.maxAttempts) {
      bucket.lockedUntil = now + this.lockoutMs;
      this.buckets.set(key, bucket);
      return { locked: true, remaining: 0 };
    }
    this.buckets.set(key, bucket);
    return { locked: false, remaining: this.maxAttempts - bucket.attempts.length };
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }
}

export function sanitizeEmail(email: string): string {
  return (email || '').trim().toLowerCase().slice(0, 254);
}

export function isValidEmailFormat(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function sanitizeShortText(value: string, maxLen = 120): string {
  return (value || '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}
