import crypto from 'node:crypto';
import { env } from '../config/env.js';

const PREFIX = 'enc:v1:';
const IV_BYTES = 12;
const KEY_BYTES = 32;
const ALGORITHM = 'aes-256-gcm';

const ephemeralTestKey = env.nodeEnv === 'test' ? crypto.randomBytes(KEY_BYTES) : null;

export function parseEncryptionKey(rawKey) {
  const trimmed = String(rawKey || '').trim();
  if (!trimmed) return null;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  try {
    const buf = Buffer.from(trimmed, 'base64');
    if (buf.length === KEY_BYTES) return buf;
  } catch {
    return null;
  }
  return null;
}

function getActiveKey() {
  const parsed = parseEncryptionKey(env.fieldEncryptionKey);
  if (parsed) return parsed;
  if (env.nodeEnv === 'test' && ephemeralTestKey) return ephemeralTestKey;
  return null;
}

export function isFieldEncryptionConfigured() {
  return Boolean(getActiveKey());
}

export function isEncryptedValue(value) {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

export function encryptField(plaintext) {
  if (plaintext === null || plaintext === undefined || plaintext === '') return null;
  const str = String(plaintext);
  if (isEncryptedValue(str)) return str;

  const key = getActiveKey();
  if (!key) {
    const err = new Error('FIELD_ENCRYPTION_KEY is not configured (expected 32-byte base64 or 64-char hex key).');
    err.statusCode = 500;
    err.code = 'FIELD_ENCRYPTION_UNCONFIGURED';
    throw err;
  }

  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(str, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${ciphertext.toString('base64')}`;
}

export function decryptField(stored) {
  if (stored === null || stored === undefined || stored === '') return null;
  if (stored instanceof Date && !Number.isNaN(stored.getTime())) {
    return stored.toISOString().slice(0, 10);
  }
  const str = String(stored);
  if (!isEncryptedValue(str)) {
    // Legacy unencrypted value — return as-is until the dry-run-reviewed migration is applied
    return str;
  }

  const key = getActiveKey();
  if (!key) {
    const err = new Error('FIELD_ENCRYPTION_KEY is required to decrypt stored sensitive fields.');
    err.statusCode = 500;
    err.code = 'FIELD_ENCRYPTION_UNCONFIGURED';
    throw err;
  }

  const parts = str.slice(PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted field envelope.');
  }
  const [ivB64, tagB64, ctB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(ctB64, 'base64');

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plaintext.toString('utf8');
}
