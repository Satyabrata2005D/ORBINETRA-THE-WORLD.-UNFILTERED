import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import sharp from 'sharp';
import bcrypt from 'bcryptjs';
import app from '../src/app.js';
import { connectDatabase } from '../src/config/database.js';
import { env } from '../src/config/env.js';
import { User } from '../src/models/User.js';
import { PendingRegistration } from '../src/models/PendingRegistration.js';
import { AvatarUpload } from '../src/models/AvatarUpload.js';
import { PasswordReset } from '../src/models/PasswordReset.js';
import { setMailTransportOverride, validateSmtpConfig, verifySmtpConnection } from '../src/services/emailService.js';
import { setAvatarStorageOverride } from '../src/services/avatarStorageService.js';
import { migrateLegacyUserAccounts } from '../src/scripts/migrateUserAccounts.js';
import { calculateAgeYears, parseStrictIsoDate } from '../src/utils/security.js';

let server;
let baseUrl;
let dbConnected = false;
const sentEmails = [];
const memoryAvatars = new Map();
const deletedKeys = [];
const testRunTag = crypto.randomBytes(4).toString('hex');
const createdEmails = [];

function trackEmail(e) {
  const norm = e.toLowerCase();
  createdEmails.push(norm);
  return norm;
}

function getLastOtp(toEmail, purpose) {
  const target = toEmail.toLowerCase();
  for (let i = sentEmails.length - 1; i >= 0; i -= 1) {
    const m = sentEmails[i];
    if (m.to.toLowerCase() === target && (!purpose || m.purpose === purpose)) {
      return m.otp;
    }
  }
  return null;
}

function extractSessionCookie(res) {
  const raw = res.headers.get('set-cookie') || '';
  const match = raw.match(/session=[^;]+/);
  return match ? match[0] : '';
}

async function makePngBuffer(w = 64, h = 64) {
  return sharp({
    create: { width: w, height: h, channels: 4, background: { r: 16, g: 185, b: 129, alpha: 1 } }
  }).png().toBuffer();
}

async function makeExifJpegBuffer() {
  return sharp({
    create: { width: 80, height: 60, channels: 3, background: { r: 12, g: 59, b: 46 } }
  })
    .withMetadata({ exif: { IFD0: { Artist: 'ORBINETRA-EXIF-TEST' } } })
    .jpeg()
    .toBuffer();
}

async function uploadTestAvatar(buf, filename = 'avatar.png', mime = 'image/png', extraFields = {}) {
  const fd = new FormData();
  fd.append('avatar', new Blob([buf], { type: mime }), filename);
  Object.entries(extraFields).forEach(([k, v]) => fd.append(k, String(v)));
  return fetch(`${baseUrl}/api/auth/register/avatar`, { method: 'POST', body: fd });
}

test.before(async () => {
  dbConnected = await connectDatabase();
  assert.equal(dbConnected, true, 'MongoDB must be connected for authIdentity tests.');

  setMailTransportOverride(async (mail) => {
    sentEmails.push(mail);
    return { delivered: true, mode: 'mock_test', messageId: `mock_${sentEmails.length}` };
  });

  setAvatarStorageOverride({
    store: async (filename, webpBuffer) => {
      memoryAvatars.set(filename, webpBuffer);
      return { storageKey: filename, url: `/api/avatars/${filename}` };
    },
    read: async (filename) => memoryAvatars.get(filename) || null,
    remove: async (key) => {
      deletedKeys.push(key);
      memoryAvatars.delete(key);
    }
  });

  await new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

test.after(async () => {
  setMailTransportOverride(null);
  setAvatarStorageOverride(null);
  if (dbConnected && createdEmails.length > 0) {
    await User.deleteMany({ email: { $in: createdEmails } });
    await PendingRegistration.deleteMany({ email: { $in: createdEmails } });
    await PasswordReset.deleteMany({ email: { $in: createdEmails } });
    await AvatarUpload.deleteMany({ storageKey: { $in: [...memoryAvatars.keys(), ...deletedKeys] } });
  }
  await new Promise((resolve) => server.close(resolve));
  if (dbConnected) await mongoose.disconnect();
});

test('calling codes endpoint returns ISO countries with dial codes', async () => {
  const res = await fetch(`${baseUrl}/api/auth/calling-codes`);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(Array.isArray(data.callingCodes) && data.callingCodes.length > 200);
  const india = data.callingCodes.find((c) => c.code === 'IN');
  assert.equal(india?.callingCode, '+91');
  assert.equal(typeof data.minimumAgeYears, 'number');
});

test('legacy direct POST /api/auth/register is disabled with 410 Gone', async () => {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Bypass User', email: 'bypass@example.com', password: 'LongEnoughPassword123!' })
  });
  assert.equal(res.status, 410);
});

test('avatar validation rejects missing, spoofed non-image, and oversized files; accepts JPEG/PNG and strips EXIF', async () => {
  // Missing file
  const missingRes = await fetch(`${baseUrl}/api/auth/register/avatar`, { method: 'POST', body: new FormData() });
  assert.equal(missingRes.status, 400);

  // Fake PNG containing plain text
  const spoofRes = await uploadTestAvatar(Buffer.from('not really a png file'), 'fake.png', 'image/png');
  assert.equal(spoofRes.status, 400);

  // Oversized > 5 MB
  const bigBuf = Buffer.alloc(5 * 1024 * 1024 + 1024, 0xff);
  const bigRes = await uploadTestAvatar(bigBuf, 'big.jpg', 'image/jpeg');
  assert.equal(bigRes.status, 413);

  // Valid JPEG with EXIF artist tag -> converted to WebP with EXIF stripped
  const exifJpeg = await makeExifJpegBuffer();
  const okRes = await uploadTestAvatar(exifJpeg, 'portrait.jpg', 'image/jpeg', { zoom: '1.2', cropX: '0.4', cropY: '0.6' });
  assert.equal(okRes.status, 201);
  const okData = await okRes.json();
  assert.ok(okData.avatarUploadToken);
  assert.match(okData.previewUrl, /^\/api\/avatars\/av_[a-f0-9]{36}\.webp$/);

  const imgRes = await fetch(`${baseUrl}${okData.previewUrl}`);
  assert.equal(imgRes.status, 200);
  assert.equal(imgRes.headers.get('content-type'), 'image/webp');
  assert.equal(imgRes.headers.get('x-content-type-options'), 'nosniff');
  const storedBuf = Buffer.from(await imgRes.arrayBuffer());
  assert.equal(storedBuf.includes('ORBINETRA-EXIF-TEST'), false);
  const meta = await sharp(storedBuf).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.width, 512);
  assert.equal(meta.height, 512);

  // Path traversal rejected
  const travRes = await fetch(`${baseUrl}/api/avatars/..%2F..%2Fpackage.json`);
  assert.equal(travRes.status, 404);
});

test('age calculation uses exact UTC calendar month/day boundary', () => {
  const ref = new Date(Date.UTC(2026, 11, 21)); // 2026-12-21
  assert.equal(calculateAgeYears(parseStrictIsoDate('2013-12-21'), ref), 13);
  assert.equal(calculateAgeYears(parseStrictIsoDate('2013-12-22'), ref), 12);
  assert.equal(parseStrictIsoDate('2020-02-30'), null);
});

test('SMTP config validation returns safe diagnostics without exposing secrets', async () => {
  const cfg = validateSmtpConfig();
  assert.equal(typeof cfg.valid, 'boolean');
  assert.ok(Array.isArray(cfg.missing));
  if (!cfg.valid) {
    const v = await verifySmtpConnection();
    assert.equal(v.ok, false);
    assert.equal(v.mode, 'unconfigured');
    assert.ok(typeof v.diagnostic === 'string' && v.diagnostic.length > 0);
  }
});

test('full 7-step OTP registration, validation, OTP invalidation, strict immutable email & ID, dual login & forgot password', async () => {
  const email = trackEmail(`alice.${testRunTag}@example.com`);
  const altEmail = trackEmail(`alice.new.${testRunTag}@example.com`);
  const pngBuf = await makePngBuffer(100, 100);

  // 1. Upload avatar
  const avRes = await uploadTestAvatar(pngBuf, 'alice.png', 'image/png');
  assert.equal(avRes.status, 201);
  const { avatarUploadToken, previewUrl } = await avRes.json();

  // 2–3. Request OTP with Unicode name
  const reqOtpRes = await fetch(`${baseUrl}/api/auth/register/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'सत्यब्रत Alice', email: email.toUpperCase(), avatarUploadToken })
  });
  assert.equal(reqOtpRes.status, 200);
  const otpData = await reqOtpRes.json();
  assert.ok(otpData.registrationId);
  const firstOtp = getLastOtp(email, 'register');
  assert.match(firstOtp, /^\d{6}$/);

  // OTP must NOT be stored plaintext in PendingRegistration
  const pendingDoc = await PendingRegistration.findOne({ registrationId: otpData.registrationId }).select('+otpHash').lean();
  assert.notEqual(pendingDoc.otpHash, firstOtp);
  assert.equal(pendingDoc.email, email);

  // Resend cooldown enforced
  const cooldownRes = await fetch(`${baseUrl}/api/auth/register/resend-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ registrationId: otpData.registrationId })
  });
  assert.equal(cooldownRes.status, 429);

  // Wrong OTP rejected and decrements remaining attempts
  const wrongRes = await fetch(`${baseUrl}/api/auth/register/verify-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ registrationId: otpData.registrationId, otp: firstOtp === '000000' ? '111111' : '000000' })
  });
  assert.equal(wrongRes.status, 400);

  // Expired OTP rejected
  await PendingRegistration.updateOne({ registrationId: otpData.registrationId }, { $set: { otpExpiresAt: new Date(Date.now() - 5000) } });
  const expRes = await fetch(`${baseUrl}/api/auth/register/verify-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ registrationId: otpData.registrationId, otp: firstOtp })
  });
  assert.equal(expRes.status, 400);

  // Issuing a brand-new registration OTP for the same email invalidates the previous pending OTP
  await PendingRegistration.updateOne({ registrationId: otpData.registrationId }, { $set: { lastOtpSentAt: new Date(Date.now() - 120_000) } });
  const freshReqRes = await fetch(`${baseUrl}/api/auth/register/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'सत्यब्रत Alice', email, avatarUploadToken })
  });
  assert.equal(freshReqRes.status, 200);
  const freshOtpData = await freshReqRes.json();
  assert.notEqual(freshOtpData.registrationId, otpData.registrationId);
  // Old registration session/OTP must now be rejected
  const staleCheck = await fetch(`${baseUrl}/api/auth/register/verify-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ registrationId: otpData.registrationId, otp: firstOtp })
  });
  assert.equal(staleCheck.status, 400);
  const activeRegId = freshOtpData.registrationId;
  const activeOtp1 = getLastOtp(email, 'register');

  // Simulate elapsed cooldown -> resend rotates OTP & resets attempts
  await PendingRegistration.updateOne({ registrationId: activeRegId }, { $set: { lastOtpSentAt: new Date(Date.now() - 120_000), otpAttempts: 4 } });
  const resendRes = await fetch(`${baseUrl}/api/auth/register/resend-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ registrationId: activeRegId })
  });
  assert.equal(resendRes.status, 200);
  const rotatedOtp = getLastOtp(email, 'register');
  assert.match(rotatedOtp, /^\d{6}$/);
  assert.ok(activeOtp1);

  // Attempt lockout after configured max wrong attempts (respects EMAIL_OTP_MAX_ATTEMPTS in .env)
  const badOtp = rotatedOtp === '999999' ? '888888' : '999999';
  for (let i = 0; i < env.emailOtpMaxAttempts; i += 1) {
    const r = await fetch(`${baseUrl}/api/auth/register/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ registrationId: activeRegId, otp: badOtp })
    });
    assert.equal(r.status, 400);
  }
  const lockedRes = await fetch(`${baseUrl}/api/auth/register/verify-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ registrationId: activeRegId, otp: rotatedOtp })
  });
  assert.equal(lockedRes.status, 429);

  // Reset cooldown & attempts, resend, then verify legitimately
  await PendingRegistration.updateOne({ registrationId: activeRegId }, { $set: { lastOtpSentAt: new Date(Date.now() - 120_000) } });
  assert.equal((await fetch(`${baseUrl}/api/auth/register/resend-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ registrationId: activeRegId })
  })).status, 200);
  const validOtp = getLastOtp(email, 'register');

  const verifyRes = await fetch(`${baseUrl}/api/auth/register/verify-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ registrationId: activeRegId, otp: validOtp })
  });
  assert.equal(verifyRes.status, 200);
  const { completionToken } = await verifyRes.json();
  assert.ok(completionToken);

  // OTP cannot be reused
  const replayOtpRes = await fetch(`${baseUrl}/api/auth/register/verify-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ registrationId: activeRegId, otp: validOtp })
  });
  assert.equal(replayOtpRes.status, 400);

  // Step 4–7 validations (should NOT burn completionToken on invalid fields!)
  const badPhoneRes = await fetch(`${baseUrl}/api/auth/register/complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      registrationId: activeRegId,
      completionToken,
      phoneNumber: '+9112',
      dateOfBirth: '1998-05-14',
      countryOfOrigin: 'IN',
      password: 'StrongPassword#2026!',
      passwordConfirm: 'StrongPassword#2026!'
    })
  });
  assert.equal(badPhoneRes.status, 400);

  const underageRes = await fetch(`${baseUrl}/api/auth/register/complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      registrationId: activeRegId,
      completionToken,
      phoneNumber: '+919876543210',
      dateOfBirth: `${new Date().getUTCFullYear() - 5}-01-01`,
      countryOfOrigin: 'IN',
      password: 'StrongPassword#2026!',
      passwordConfirm: 'StrongPassword#2026!'
    })
  });
  assert.equal(underageRes.status, 400);

  const weakPwRes = await fetch(`${baseUrl}/api/auth/register/complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      registrationId: activeRegId,
      completionToken,
      phoneNumber: '+919876543210',
      dateOfBirth: '1998-05-14',
      countryOfOrigin: 'IN',
      password: 'short',
      passwordConfirm: 'short'
    })
  });
  assert.equal(weakPwRes.status, 400);

  const badCountryRes = await fetch(`${baseUrl}/api/auth/register/complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      registrationId: activeRegId,
      completionToken,
      phoneNumber: '+919876543210',
      dateOfBirth: '1998-05-14',
      countryOfOrigin: 'ZZ',
      password: 'StrongPassword#2026!',
      passwordConfirm: 'StrongPassword#2026!'
    })
  });
  assert.equal(badCountryRes.status, 400);

  // Valid completion
  const completeRes = await fetch(`${baseUrl}/api/auth/register/complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      registrationId: activeRegId,
      completionToken,
      phoneNumber: '+91 98765 43210',
      dateOfBirth: '1998-05-14',
      countryOfOrigin: 'IN',
      password: 'StrongPassword#2026!',
      passwordConfirm: 'StrongPassword#2026!'
    })
  });
  assert.equal(completeRes.status, 201);
  let cookie = extractSessionCookie(completeRes);
  assert.ok(cookie);
  const { user: createdUser } = await completeRes.json();
  assert.match(createdUser.userId, /^ORB-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{12}$/);
  assert.equal(createdUser.name, 'सत्यब्रत Alice');
  assert.equal(createdUser.email, email);
  assert.equal(createdUser.emailVerified, true);
  assert.equal(createdUser.phoneNumber, '+919876543210');
  assert.equal(createdUser.dateOfBirth, '1998-05-14');
  assert.equal(createdUser.countryOfOrigin, 'IN');
  assert.equal(createdUser.preferences.preferredCountry, 'IN');
  assert.equal(createdUser.avatarUrl, previewUrl);
  assert.equal(createdUser.avatarUrl.startsWith('data:'), false);
  assert.equal(createdUser.onboardingComplete, true);

  // Completion token replay fails
  const replayComplete = await fetch(`${baseUrl}/api/auth/register/complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      registrationId: activeRegId,
      completionToken,
      phoneNumber: '+919876543210',
      dateOfBirth: '1998-05-14',
      countryOfOrigin: 'IN',
      password: 'StrongPassword#2026!'
    })
  });
  assert.equal(replayComplete.status, 400);

  // Check DB password is Argon2id and publicProfile hides private fields
  const dbUser = await User.findById(createdUser.id).select('+password +phoneNumber +dateOfBirth +avatarStorageKey');
  assert.ok(dbUser.password.startsWith('$argon2id$'));
  const pub = dbUser.publicProfile();
  assert.equal('phoneNumber' in pub, false);
  assert.equal('dateOfBirth' in pub, false);
  assert.equal('avatarStorageKey' in pub, false);
  assert.equal('email' in pub, false);

  // Duplicate email request returns 409 EMAIL_ALREADY_REGISTERED and sends NO OTP
  const sentBefore = sentEmails.length;
  const dupAv = await (await uploadTestAvatar(pngBuf, 'dup.png', 'image/png')).json();
  const dupReq = await fetch(`${baseUrl}/api/auth/register/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Second Try', email, avatarUploadToken: dupAv.avatarUploadToken })
  });
  assert.equal(dupReq.status, 409);
  const dupBody = await dupReq.json();
  assert.equal(dupBody.code, 'EMAIL_ALREADY_REGISTERED');
  assert.equal(dupBody.message, 'This email address is already associated with an ORBINETRA account. Please sign in or use Forgot Password.');
  assert.equal(sentEmails.length, sentBefore);

  // Generic identical 401 for nonexistent user vs wrong password
  const badUserLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: 'missing.user@example.com', password: 'WrongPassword123!' })
  });
  const badPwLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: email, password: 'WrongPassword123!' })
  });
  assert.equal(badUserLogin.status, 401);
  assert.equal(badPwLogin.status, 401);
  assert.equal((await badUserLogin.json()).message, (await badPwLogin.json()).message);

  // Login by verified email works
  const loginEmailRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: email, password: 'StrongPassword#2026!' })
  });
  assert.equal(loginEmailRes.status, 200);

  // Login by ORBINETRA User ID (case-insensitive) works and accesses same account
  const loginIdRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: createdUser.userId.toLowerCase(), password: 'StrongPassword#2026!' })
  });
  assert.equal(loginIdRes.status, 200);
  const idUserData = (await loginIdRes.json()).user;
  assert.equal(idUserData.id, createdUser.id);
  cookie = extractSessionCookie(loginIdRes);

  // Manual preferredCountry change preserved when updating countryOfOrigin
  assert.equal((await fetch(`${baseUrl}/api/users/preferences`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ preferredCountry: 'JP' })
  })).status, 200);

  // Direct edits to userId or email are strictly rejected with 403 at API AND Mongoose model level
  assert.equal((await fetch(`${baseUrl}/api/users/profile`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ userId: 'ORB-CUSTOM123456' })
  })).status, 403);
  assert.equal((await fetch(`${baseUrl}/api/users/profile`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ email: altEmail })
  })).status, 403);
  assert.equal((await fetch(`${baseUrl}/api/users/email/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ newEmail: altEmail })
  })).status, 403);
  assert.equal((await fetch(`${baseUrl}/api/users/email/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ otp: '123456' })
  })).status, 403);

  // Mongoose schema immutability guard
  dbUser.email = altEmail;
  await assert.rejects(() => dbUser.save(), { code: 'EMAIL_IMMUTABLE' });
  dbUser.email = email;
  dbUser.userId = 'ORB-TAMPERED1234';
  await assert.rejects(() => dbUser.save(), { code: 'USER_ID_IMMUTABLE' });
  await assert.rejects(() => User.findOneAndUpdate({ _id: dbUser._id }, { $set: { email: altEmail } }), { code: 'EMAIL_IMMUTABLE' });
  await assert.rejects(() => User.findOneAndUpdate({ _id: dbUser._id }, { $set: { userId: 'ORB-TAMPERED1234' } }), { code: 'USER_ID_IMMUTABLE' });

  const profRes = await fetch(`${baseUrl}/api/users/profile`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ name: 'Alice Updated', countryOfOrigin: 'GB' })
  });
  assert.equal(profRes.status, 200);
  const profUser = (await profRes.json()).user;
  assert.equal(profUser.countryOfOrigin, 'GB');
  assert.equal(profUser.email, email);
  assert.equal(profUser.preferences.preferredCountry, 'JP'); // manual pref preserved!
  assert.equal(profUser.userId, createdUser.userId);

  // Avatar replacement deletes previous key
  const oldStorageKey = dbUser.avatarStorageKey;
  const repFd = new FormData();
  repFd.append('avatar', new Blob([pngBuf], { type: 'image/png' }), 'new.png');
  const repRes = await fetch(`${baseUrl}/api/users/avatar`, {
    method: 'POST',
    headers: { Cookie: cookie },
    body: repFd
  });
  assert.equal(repRes.status, 200);
  assert.ok(deletedKeys.includes(oldStorageKey));

  // Password change requires current password
  assert.equal((await fetch(`${baseUrl}/api/users/password`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ currentPassword: 'WrongPassword123!', newPassword: 'BrandNewPassword#2027!' })
  })).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/users/password`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ currentPassword: 'StrongPassword#2026!', newPassword: 'BrandNewPassword#2027!' })
  })).status, 200);

  // Forgot password flow via ORB ID sends OTP to permanent email and never changes email or userId
  const fpReq = await fetch(`${baseUrl}/api/auth/forgot-password/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: createdUser.userId })
  });
  assert.equal(fpReq.status, 200);
  const { resetId } = await fpReq.json();
  const fpOtp = getLastOtp(email, 'reset');
  assert.match(fpOtp, /^\d{6}$/);

  const fpVer = await fetch(`${baseUrl}/api/auth/forgot-password/verify-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ resetId, otp: fpOtp })
  });
  assert.equal(fpVer.status, 200);
  const { resetToken } = await fpVer.json();

  const fpReset = await fetch(`${baseUrl}/api/auth/forgot-password/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ resetId, resetToken, password: 'RecoveredPassword#2028!', passwordConfirm: 'RecoveredPassword#2028!' })
  });
  assert.equal(fpReset.status, 200);

  // Login with recovered password succeeds and preserves permanent ORB ID
  const loginAfterReset = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: createdUser.userId, password: 'RecoveredPassword#2028!' })
  });
  assert.equal(loginAfterReset.status, 200);
  assert.equal((await loginAfterReset.json()).user.userId, createdUser.userId);
});

test('legacy bcrypt account migrates idempotently, preserves hash/role/prefs, never invents emailVerifiedAt, rejects unverified/suspended login, and upgrades hash on login', async () => {
  const legacyEmail = trackEmail(`legacy.${testRunTag}@example.com`);
  const legacyHash = await bcrypt.hash('LegacyPass123!', 10);

  // Insert raw legacy document bypassing schema defaults
  await User.collection.insertOne({
    name: 'Legacy Reader',
    email: legacyEmail,
    password: legacyHash,
    role: 'editor',
    bookmarks: [],
    preferences: { theme: 'midnight', preferredCountry: 'DE', preferredCategories: ['World'] },
    createdAt: new Date('2025-01-01T00:00:00Z'),
    updatedAt: new Date('2025-01-01T00:00:00Z')
  });

  const rep1 = await migrateLegacyUserAccounts();
  assert.ok(rep1.assignedIds >= 1);
  const after1 = await User.findOne({ email: legacyEmail }).select('+password');
  assert.match(after1.userId, /^ORB-/);
  assert.equal(after1.emailVerifiedAt, null); // NEVER invented!
  assert.equal(after1.password, legacyHash);
  assert.equal(after1.role, 'editor');
  assert.equal(after1.preferences.preferredCountry, 'DE');

  // Second run is idempotent
  const rep2 = await migrateLegacyUserAccounts();
  assert.equal(rep2.assignedIds, 0);
  const after2 = await User.findOne({ email: legacyEmail });
  assert.equal(after2.userId, after1.userId);

  // Unverified legacy user login rejected with 403 AFTER password check
  const unvRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: legacyEmail, password: 'LegacyPass123!' })
  });
  assert.equal(unvRes.status, 403);

  // Suspended user rejected with 403
  await User.updateOne({ email: legacyEmail }, { $set: { emailVerifiedAt: new Date(), accountStatus: 'suspended' } });
  const suspRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: legacyEmail, password: 'LegacyPass123!' })
  });
  assert.equal(suspRes.status, 403);

  // Reactivated user logs in with legacy bcrypt password -> hash transparently upgrades to Argon2id!
  await User.updateOne({ email: legacyEmail }, { $set: { accountStatus: 'active' } });
  const okLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: legacyEmail, password: 'LegacyPass123!' })
  });
  assert.equal(okLogin.status, 200);
  const upgraded = await User.findOne({ email: legacyEmail }).select('+password');
  assert.ok(upgraded.password.startsWith('$argon2id$'));
});
