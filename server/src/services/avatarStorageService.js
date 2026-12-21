import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { env } from '../config/env.js';

export const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp']);
const SAFE_FILENAME_RX = /^av_[a-f0-9]{36}\.webp$/;

let storageOverride = null;

export function setAvatarStorageOverride(override) {
  storageOverride = override;
}

export function getAvatarStorageStatus() {
  if (env.avatarStorageProvider === 's3') {
    // S3 SDK client is not yet wired in this build — report honestly so readiness checks never lie.
    return {
      provider: 's3',
      persistent: false,
      configured: false,
      note: 'S3 avatar storage adapter is not yet implemented in this build.'
    };
  }
  return {
    provider: 'local',
    persistent: env.nodeEnv !== 'production',
    configured: true,
    note: env.nodeEnv === 'production'
      ? 'Local disk storage is development/single-node only. Configure AVATAR_STORAGE_PROVIDER=s3 for durable production storage.'
      : 'Local disk storage active for development.'
  };
}

/**
 * Validates actual image binary signature via sharp (never trusting client MIME type),
 * strips all EXIF/metadata, applies optional circular crop offset & zoom,
 * and re-encodes as a clean 512x512 WebP avatar buffer.
 */
export async function validateAndProcessAvatar(buffer, { cropX = 0.5, cropY = 0.5, zoom = 1 } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    const err = new Error('Please upload a valid image file.');
    err.statusCode = 400;
    throw err;
  }
  if (buffer.length > MAX_AVATAR_BYTES) {
    const err = new Error('Profile photograph must be 5 MB or smaller.');
    err.statusCode = 413;
    throw err;
  }

  let meta;
  try {
    meta = await sharp(buffer, { failOn: 'error', limitInputPixels: 40_000_000 }).metadata();
  } catch {
    const err = new Error('Uploaded file is not a valid JPG, PNG, or WebP image.');
    err.statusCode = 400;
    throw err;
  }

  if (!meta?.format || !ALLOWED_FORMATS.has(meta.format)) {
    const err = new Error('Only JPG, JPEG, PNG, and WebP profile photographs are accepted.');
    err.statusCode = 400;
    throw err;
  }

  const safeZoom = Math.min(3, Math.max(1, Number(zoom) || 1));
  const safeX = Math.min(1, Math.max(0, Number.isFinite(Number(cropX)) ? Number(cropX) : 0.5));
  const safeY = Math.min(1, Math.max(0, Number.isFinite(Number(cropY)) ? Number(cropY) : 0.5));

  // Auto-orient pixel buffer once, strip all EXIF/XMP/IPTC metadata via clean re-encode
  const oriented = await sharp(buffer, { failOn: 'error', limitInputPixels: 40_000_000 })
    .rotate()
    .toBuffer({ resolveWithObject: true });
  const srcW = oriented.info.width || meta.width;
  const srcH = oriented.info.height || meta.height;

  const side = Math.max(1, Math.floor(Math.min(srcW, srcH) / safeZoom));
  const maxLeft = Math.max(0, srcW - side);
  const maxTop = Math.max(0, srcH - side);
  const left = Math.round(maxLeft * safeX);
  const top = Math.round(maxTop * safeY);

  const webpBuffer = await sharp(oriented.data, { failOn: 'error', limitInputPixels: 40_000_000 })
    .extract({ left, top, width: Math.min(side, srcW - left), height: Math.min(side, srcH - top) })
    .resize(512, 512, { fit: 'cover' })
    .webp({ quality: 86 })
    .toBuffer();

  return {
    buffer: webpBuffer,
    contentType: 'image/webp',
    width: 512,
    height: 512,
    size: webpBuffer.length
  };
}

export async function storeAvatarBuffer(webpBuffer) {
  const filename = `av_${crypto.randomBytes(18).toString('hex')}.webp`;

  if (storageOverride?.store) {
    return storageOverride.store(filename, webpBuffer);
  }

  if (env.avatarStorageProvider === 's3') {
    const err = new Error('S3 avatar storage selected but S3 client/credentials are not configured on this server.');
    err.statusCode = 503;
    throw err;
  }

  await fs.mkdir(env.avatarLocalDir, { recursive: true });
  const target = path.resolve(env.avatarLocalDir, filename);
  if (!target.startsWith(path.resolve(env.avatarLocalDir) + path.sep)) {
    throw new Error('Invalid avatar storage path.');
  }
  await fs.writeFile(target, webpBuffer);

  return {
    storageKey: filename,
    url: `/api/avatars/${filename}`
  };
}

export async function deleteAvatarByKey(storageKey) {
  if (!storageKey) return;
  if (storageOverride?.remove) {
    await storageOverride.remove(storageKey);
    return;
  }
  if (!SAFE_FILENAME_RX.test(storageKey)) return;
  if (env.avatarStorageProvider === 'local') {
    const target = path.resolve(env.avatarLocalDir, storageKey);
    if (target.startsWith(path.resolve(env.avatarLocalDir) + path.sep)) {
      await fs.unlink(target).catch(() => {});
    }
  }
}

export async function readLocalAvatar(filename) {
  if (!SAFE_FILENAME_RX.test(String(filename || ''))) return null;
  if (storageOverride?.read) {
    return storageOverride.read(filename);
  }
  const target = path.resolve(env.avatarLocalDir, filename);
  if (!target.startsWith(path.resolve(env.avatarLocalDir) + path.sep)) return null;
  try {
    return await fs.readFile(target);
  } catch {
    return null;
  }
}
