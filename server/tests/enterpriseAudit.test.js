import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import app from '../src/app.js';
import { connectDatabase } from '../src/config/database.js';
import { User } from '../src/models/User.js';
import { Article } from '../src/models/Article.js';
import { PasswordReset } from '../src/models/PasswordReset.js';
import { env } from '../src/config/env.js';
import { createToken } from '../src/utils/jwt.js';
import { generateOpaqueToken, hashSecretValue } from '../src/utils/security.js';
import { getAvatarStorageStatus } from '../src/services/avatarStorageService.js';
import { classifySourceTier } from '../src/services/NewsFactVerificationService.js';
import { executeWithResilience, resetProviderResilience } from '../src/providers/providerResilience.js';
import { ProviderError, RESPONSE_STATES } from '../src/providers/providerStates.js';

let server;
let baseUrl;
let dbConnected = false;
const cleanupIds = { users: [], articles: [], resets: [] };
const runTag = crypto.randomBytes(4).toString('hex');

test.before(async () => {
  dbConnected = await connectDatabase();
  assert.equal(dbConnected, true, 'MongoDB required for enterprise audit tests.');
  await new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

test.after(async () => {
  if (dbConnected) {
    if (cleanupIds.users.length) await User.deleteMany({ _id: { $in: cleanupIds.users } });
    if (cleanupIds.articles.length) await Article.deleteMany({ _id: { $in: cleanupIds.articles } });
    if (cleanupIds.resets.length) await PasswordReset.deleteMany({ _id: { $in: cleanupIds.resets } });
  }
  resetProviderResilience();
  await new Promise((resolve) => server.close(resolve));
  if (dbConnected) await mongoose.disconnect();
});

test('Journey M & Draft Protection: full staff/admin RBAC matrix across protected routes and unpublished AI verification', async () => {
  const reader = await User.create({
    name: 'Audit Reader',
    email: `audit.reader.${runTag}@example.com`,
    password: 'StrongPassword#2026!',
    role: 'reader',
    emailVerifiedAt: new Date()
  });
  const editor = await User.create({
    name: 'Audit Editor',
    email: `audit.editor.${runTag}@example.com`,
    password: 'StrongPassword#2026!',
    role: 'editor',
    emailVerifiedAt: new Date()
  });
  cleanupIds.users.push(reader._id, editor._id);

  const draftArticle = await Article.create({
    articleId: `audit_draft_${runTag}`,
    slug: `audit-draft-${runTag}`,
    title: 'Unpublished Draft Security Check',
    excerpt: 'This draft must never leak verification details publicly.',
    content: 'Confidential editorial draft content.',
    canonicalUrl: `https://example.com/audit-draft-${runTag}`,
    normalizedHeadline: `unpublished draft security check ${runTag}`,
    category: 'World',
    country: { code: 'US', name: 'United States' },
    source: { name: 'Audit Wire', url: `https://example.com/audit-draft-${runTag}` },
    publishedAt: new Date(),
    editorialStatus: 'EDITOR_REVIEW',
    verificationStatus: 'needs_verification'
  });
  cleanupIds.articles.push(draftArticle._id);

  const readerCookie = `session=${createToken(reader._id)}`;
  const editorCookie = `session=${createToken(editor._id)}`;

  const staffRoutes = [
    ['GET', '/api/admin/dashboard'],
    ['POST', '/api/admin/backfill'],
    ['POST', '/api/ai-research/start'],
    ['GET', '/api/ai-research/jobs'],
    ['GET', '/api/ai-research/job_probe'],
    ['GET', '/api/ai-research/job_probe/sources'],
    ['GET', '/api/ai-research/job_probe/verification'],
    ['GET', '/api/editorial/queue'],
    ['GET', '/api/editorial/pending'],
    ['PATCH', '/api/ai/settings'],
    ['GET', '/api/ai/providers/usage'],
    ['POST', '/api/articles/refresh']
  ];

  for (const [method, path] of staffRoutes) {
    const unauth = await fetch(`${baseUrl}${path}`, {
      method,
      headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify({})
    });
    assert.equal(unauth.status, 401, `Expected 401 unauth for ${method} ${path}, got ${unauth.status}`);

    const asReader = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { Cookie: readerCookie, ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }) },
      body: method === 'GET' ? undefined : JSON.stringify({})
    });
    assert.equal(asReader.status, 403, `Expected 403 reader for ${method} ${path}, got ${asReader.status}`);
  }

  // Unpublished draft verification MUST return 404 to public & reader, 200 to editor
  assert.equal((await fetch(`${baseUrl}/api/ai-verification/${draftArticle.slug}`)).status, 404);
  assert.equal((await fetch(`${baseUrl}/api/ai-verification/${draftArticle.slug}`, { headers: { Cookie: readerCookie } })).status, 404);
  assert.equal((await fetch(`${baseUrl}/api/ai-verification/${draftArticle.slug}`, { headers: { Cookie: editorCookie } })).status, 200);
});

test('Journeys G, H, I, J & N: article detail, country filter, search/pagination, bookmark persistence, and logout/correlation ID', async () => {
  const user = await User.create({
    name: 'Journey User',
    email: `journey.${runTag}@example.com`,
    password: 'StrongPassword#2026!',
    role: 'reader',
    emailVerifiedAt: new Date()
  });
  cleanupIds.users.push(user._id);
  const cookie = `session=${createToken(user._id)}`;

  // Custom safe X-Request-Id echoed; malicious header replaced with UUID
  const echoRes = await fetch(`${baseUrl}/health`, { headers: { 'X-Request-Id': 'audit-trace-12345' } });
  assert.equal(echoRes.headers.get('x-request-id'), 'audit-trace-12345');
  const sanitizeRes = await fetch(`${baseUrl}/health`, { headers: { 'X-Request-Id': 'bad header!!@@##' } });
  assert.match(sanitizeRes.headers.get('x-request-id'), /^[a-f0-9-]{36}$/);

  // Journey G & I: list real articles -> open article detail -> search & paginate
  const listRes = await fetch(`${baseUrl}/api/articles?page=1&limit=2&sort=latest`);
  assert.equal(listRes.status, 200);
  const listData = await listRes.json();
  assert.ok(Array.isArray(listData.articles));

  if (listData.articles.length > 0) {
    const first = listData.articles[0];
    const detailRes = await fetch(`${baseUrl}/api/articles/${encodeURIComponent(first.slug)}`);
    assert.equal(detailRes.status, 200);

    // Journey J: save & remove bookmark round-trip
    const saveRes = await fetch(`${baseUrl}/api/users/bookmarks/${encodeURIComponent(first._id)}`, {
      method: 'POST',
      headers: { Cookie: cookie }
    });
    assert.equal(saveRes.status, 200);
    assert.equal((await saveRes.json()).saved, true);

    const listBm = await fetch(`${baseUrl}/api/users/bookmarks`, { headers: { Cookie: cookie } });
    assert.equal(listBm.status, 200);
    assert.ok((await listBm.json()).articles.some((a) => String(a._id) === String(first._id)));

    const unsaveRes = await fetch(`${baseUrl}/api/users/bookmarks/${encodeURIComponent(first._id)}`, {
      method: 'POST',
      headers: { Cookie: cookie }
    });
    assert.equal(unsaveRes.status, 200);
    assert.equal((await unsaveRes.json()).saved, false);
  }

  // Journey H: country-specific explore endpoint responds cleanly
  const inRes = await fetch(`${baseUrl}/api/news/explore?country=IN&preset=all&limit=3`);
  assert.equal(inRes.status, 200);
  const inData = await inRes.json();
  assert.ok(Array.isArray(inData.articles));

  // Journey N: session restore works with cookie and logout clears cookie
  assert.equal((await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookie } })).status, 200);
  const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST', headers: { Cookie: cookie } });
  assert.equal(logoutRes.status, 204);
  assert.match(logoutRes.headers.get('set-cookie') || '', /session=;/);
  assert.equal((await fetch(`${baseUrl}/api/auth/me`)).status, 401);
});

test('Journeys K & L: failing provider triggers cooldown isolation without breaking fallback or fabricating empty success', async () => {
  resetProviderResilience();

  // Failing provider raises structured AUTHENTICATION_ERROR (never SUCCESS_NO_RESULTS)
  await assert.rejects(
    () => executeWithResilience({
      providerId: 'audit_fail_prov',
      providerName: 'Audit Failing Provider',
      cacheKey: 'k1',
      maxRetries: 0,
      fn: async () => {
        throw new ProviderError({
          state: RESPONSE_STATES.AUTHENTICATION_ERROR,
          statusCode: 401,
          providerId: 'audit_fail_prov',
          providerName: 'Audit Failing Provider',
          message: 'Simulated 401 invalid token'
        });
      }
    }),
    (err) => err.state === RESPONSE_STATES.AUTHENTICATION_ERROR
  );

  // Subsequent call hits cooldown cleanly without invoking upstream again
  let calledAgain = false;
  await assert.rejects(
    () => executeWithResilience({
      providerId: 'audit_fail_prov',
      providerName: 'Audit Failing Provider',
      cacheKey: 'k2',
      maxRetries: 0,
      fn: async () => {
        calledAgain = true;
        return { articles: [] };
      }
    }),
    (err) => err.state === RESPONSE_STATES.AUTHENTICATION_ERROR
  );
  assert.equal(calledAgain, false);

  // Healthy fallback provider remains completely unaffected
  const fallback = await executeWithResilience({
    providerId: 'audit_ok_prov',
    providerName: 'Audit Healthy Fallback',
    cacheKey: 'ok1',
    maxRetries: 0,
    fn: async () => ({ articles: [{ title: 'Real fallback story' }] })
  });
  assert.equal(fallback.articles.length, 1);
  resetProviderResilience();
});

test('Security & validation: blocks NoSQL query injection, invalid calendar dates, ReDoS regex inputs, and Tier-A domain spoofing', async () => {
  const sqliRes = await fetch(`${baseUrl}/api/news/search?category[$ne]=World`);
  assert.equal(sqliRes.status, 400);

  const badDateRes = await fetch(`${baseUrl}/api/news/by-date?date=2026-02-31`);
  assert.equal(badDateRes.status, 400);

  const regexRes = await fetch(`${baseUrl}/api/events?state=${encodeURIComponent('[unclosed')}`);
  assert.equal(regexRes.status, 200);
  const regexBody = await regexRes.json();
  assert.ok(Array.isArray(regexBody.events));

  const tierCheck = classifySourceTier({
    sourceUrl: 'https://official.fakeblog.com/post',
    isOfficialDocument: true
  });
  assert.equal(tierCheck.tier, 'C');
  assert.equal(tierCheck.isOfficialDocument, false);
});

test('Database immutability & honest S3 storage reporting', async () => {
  const targetUser = await User.create({
    name: 'Immutability Guard User',
    email: `immutable.${runTag}@example.com`,
    password: 'StrongAuditPassword!123',
    role: 'reader',
    accountStatus: 'active',
    emailVerifiedAt: new Date()
  });
  cleanupIds.users.push(targetUser._id);

  await assert.rejects(
    () => User.updateOne({ _id: targetUser._id }, { $unset: { email: '' } }),
    (err) => err.code === 'EMAIL_IMMUTABLE'
  );
  await assert.rejects(
    () => User.findOneAndUpdate({ _id: targetUser._id }, { $rename: { email: 'oldEmail' } }),
    (err) => err.code === 'EMAIL_IMMUTABLE'
  );
  await assert.rejects(
    () => User.updateOne({ _id: targetUser._id }, [{ $set: { userId: 'ORB-TAMPERED000' } }], { updatePipeline: true }),
    (err) => err.code === 'USER_ID_IMMUTABLE'
  );

  const prevStorage = env.avatarStorageProvider;
  try {
    env.avatarStorageProvider = 's3';
    const s3Status = getAvatarStorageStatus();
    assert.equal(s3Status.provider, 's3');
    assert.equal(s3Status.configured, false);
    assert.equal(s3Status.persistent, false);
  } finally {
    env.avatarStorageProvider = prevStorage;
  }
});

test('Token revocation: JWT issued prior to logout, changePassword, or resetPassword returns 401', async () => {
  const initialPw = 'AuditTokenPassword!123';
  const changedPw = 'AuditTokenChanged!456';
  const resetPw = 'AuditTokenReset!!789';

  const user = await User.create({
    name: 'Token Revocation User',
    email: `token.rev.${runTag}@example.com`,
    password: initialPw,
    role: 'reader',
    accountStatus: 'active',
    emailVerifiedAt: new Date()
  });
  cleanupIds.users.push(user._id);

  // 1) Logout invalidates the current tokenVersion
  const t0 = createToken(user.id, user.tokenVersion || 0);
  assert.equal((await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: `session=${t0}` } })).status, 200);
  const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST',
    headers: { Cookie: `session=${t0}` }
  });
  assert.equal(logoutRes.status, 204);
  assert.equal((await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: `session=${t0}` } })).status, 401);

  // 2) changePassword invalidates prior sessions and issues a new valid session token
  const afterLogout = await User.findById(user._id).select('+tokenVersion');
  const t1 = createToken(afterLogout.id, afterLogout.tokenVersion);
  assert.equal((await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: `session=${t1}` } })).status, 200);

  const changeRes = await fetch(`${baseUrl}/api/users/password`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: `session=${t1}` },
    body: JSON.stringify({
      currentPassword: initialPw,
      newPassword: changedPw,
      newPasswordConfirm: changedPw
    })
  });
  assert.equal(changeRes.status, 200);
  assert.equal((await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: `session=${t1}` } })).status, 401);

  const changedCookie = (changeRes.headers.get('set-cookie') || '').split(';')[0];
  assert.ok(changedCookie.startsWith('session='));
  assert.equal((await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: changedCookie } })).status, 200);

  // 3) resetPassword invalidates prior sessions via tokenVersion increment
  const resetId = `audit_reset_${runTag}_${crypto.randomBytes(4).toString('hex')}`;
  const rawResetToken = generateOpaqueToken(24);
  const resetDoc = await PasswordReset.create({
    resetId,
    userRef: user._id,
    email: user.email,
    otpHash: 'consumed',
    otpExpiresAt: new Date(Date.now() + 60_000),
    lastOtpSentAt: new Date(),
    verifiedAt: new Date(),
    resetTokenHash: hashSecretValue(rawResetToken, 'pwd_reset'),
    resetTokenExpiresAt: new Date(Date.now() + 60_000),
    expiresAt: new Date(Date.now() + 60_000)
  });
  cleanupIds.resets.push(resetDoc._id);

  const resetRes = await fetch(`${baseUrl}/api/auth/forgot-password/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      resetId,
      resetToken: rawResetToken,
      password: resetPw,
      passwordConfirm: resetPw
    })
  });
  assert.equal(resetRes.status, 200);
  assert.equal((await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: changedCookie } })).status, 401);
});
