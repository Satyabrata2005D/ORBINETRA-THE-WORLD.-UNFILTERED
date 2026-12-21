import crypto from 'node:crypto';
import argon2 from 'argon2';
import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';

// Unambiguous uppercase alphanumeric alphabet (no 0/O/1/I confusion)
const ID_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function generateOtp() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

export function generateOpaqueToken(bytes = 24) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function hashSecretValue(value, purpose = 'default') {
  return crypto
    .createHmac('sha256', env.otpHashSecret)
    .update(`${purpose}:${String(value || '')}`)
    .digest('hex');
}

export function safeEqualHex(hexA, hexB) {
  if (!hexA || !hexB || hexA.length !== hexB.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(hexA, 'hex'), Buffer.from(hexB, 'hex'));
  } catch {
    return false;
  }
}

export function generateOrbinetraUserId() {
  let code = '';
  for (let i = 0; i < 12; i += 1) {
    code += ID_ALPHABET[crypto.randomInt(0, ID_ALPHABET.length)];
  }
  return `ORB-${code}`;
}

export async function hashPassword(plaintext) {
  return argon2.hash(String(plaintext), {
    type: argon2.argon2id,
    memoryCost: 19456, // OWASP recommended 19 MiB minimum
    timeCost: 2,
    parallelism: 1
  });
}

export async function verifyPasswordAndNeedsRehash(candidate, storedHash) {
  if (!candidate || !storedHash) return { valid: false, needsUpgrade: false };
  if (storedHash.startsWith('$argon2')) {
    try {
      const valid = await argon2.verify(storedHash, String(candidate));
      return { valid, needsUpgrade: false };
    } catch {
      return { valid: false, needsUpgrade: false };
    }
  }
  // Legacy bcryptjs hash compatibility (transparent upgrade to Argon2id on login)
  if (storedHash.startsWith('$2a$') || storedHash.startsWith('$2b$') || storedHash.startsWith('$2y$')) {
    try {
      const valid = await bcrypt.compare(String(candidate), storedHash);
      return { valid, needsUpgrade: valid };
    } catch {
      return { valid: false, needsUpgrade: false };
    }
  }
  return { valid: false, needsUpgrade: false };
}

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

export function normalizeIdentifier(identifier) {
  const raw = String(identifier || '').trim();
  if (/^orb-/i.test(raw)) return { type: 'userId', value: raw.toUpperCase() };
  return { type: 'email', value: raw.toLowerCase() };
}

export function maskEmail(email) {
  const norm = normalizeEmail(email);
  const [local, domain] = norm.split('@');
  if (!local || !domain) return '***';
  const vis = local.length <= 2 ? local[0] : `${local.slice(0, 2)}***`;
  return `${vis}@${domain}`;
}

export function maskPhone(phone) {
  const s = String(phone || '');
  if (s.length < 6) return '***';
  return `${s.slice(0, 3)}****${s.slice(-3)}`;
}

/**
 * Computes exact UTC calendar age accounting for month and day (not year subtraction alone).
 */
export function calculateAgeYears(dobDate, refDate = new Date()) {
  if (!(dobDate instanceof Date) || Number.isNaN(dobDate.getTime())) return -1;
  let age = refDate.getUTCFullYear() - dobDate.getUTCFullYear();
  const monthDiff = refDate.getUTCMonth() - dobDate.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && refDate.getUTCDate() < dobDate.getUTCDate())) {
    age -= 1;
  }
  return age;
}

export function parseStrictIsoDate(isoStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoStr || ''))) return null;
  const [y, m, d] = String(isoStr).split('-').map(Number);
  if (y < 1900 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt;
}
