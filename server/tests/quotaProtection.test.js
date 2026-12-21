import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import mongoose from 'mongoose';
import app from '../src/app.js';
import { connectDatabase } from '../src/config/database.js';
import { ProviderStatus } from '../src/models/ProviderStatus.js';
import { User } from '../src/models/User.js';
import { consumeOnDemandQuota, resetOnDemandQuotaForTests } from '../src/services/newsService.js';
import { createToken } from '../src/utils/jwt.js';

let server;
let baseUrl;
let dbConnected = false;
const cleanupUserIds = [];
const quotaProviderId = `test-ondemand-${Date.now()}`;

before(async () => {
  dbConnected = await connectDatabase();
  await new Promise((resolve) => {
    server = app.listen(0, () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

after(async () => {
  resetOnDemandQuotaForTests();
  if (dbConnected) {
    if (cleanupUserIds.length) await User.deleteMany({ _id: { $in: cleanupUserIds } });
    await ProviderStatus.deleteOne({ providerId: quotaProviderId });
  }
  await new Promise((resolve) => server.close(resolve));
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
});

test('Task 1: Refresh endpoints require staff role, refresh=true ignored for non-staff, and daily on-demand cap blocks excess calls', async () => {
  assert.equal(dbConnected, true);

  // Anonymous requests blocked with 401
  for (const path of ['/api/news/refresh', '/api/news/archive/refresh']) {
    const res = await fetch(`${baseUrl}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 401, `Expected 401 for anonymous POST ${path}`);
  }

  // Reader role blocked with 403
  const stamp = Date.now();
  const reader = await User.create({
    userId: `ORB-QRD-${String(stamp).slice(-6)}`,
    name: 'Quota Reader',
    email: `quota-reader-${stamp}@example.com`,
    emailVerifiedAt: new Date(),
    countryOfOrigin: 'IN',
    password: 'StrongTestPassword!123',
    role: 'reader',
    accountStatus: 'active',
    onboardingComplete: true
  });
  cleanupUserIds.push(reader._id);
  const readerCookie = `session=${createToken(reader._id.toString(), reader.tokenVersion || 0)}`;

  for (const path of ['/api/news/refresh', '/api/news/archive/refresh']) {
    const res = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: readerCookie },
      body: '{}'
    });
    assert.equal(res.status, 403, `Expected 403 for reader POST ${path}`);
  }

  // refresh=true ignored for anonymous and reader on explore/by-date/by-event-date/date-range/archive
  const routes = [
    '/api/news/explore?country=IN&preset=today&refresh=true',
    '/api/news/by-date?country=IN&preset=today&refresh=true',
    '/api/news/by-event-date?country=IN&preset=today&refresh=true',
    '/api/news/date-range?country=IN&preset=today&refresh=true',
    '/api/news/archive?country=IN&preset=today&refresh=true'
  ];
  for (const route of routes) {
    const anonBody = await fetch(`${baseUrl}${route}`).then((r) => r.json());
    assert.equal(anonBody.refreshStats ?? null, null, `Anonymous refresh=true must be ignored on ${route}`);

    const readerBody = await fetch(`${baseUrl}${route}`, { headers: { Cookie: readerCookie } }).then((r) => r.json());
    assert.equal(readerBody.refreshStats ?? null, null, `Reader refresh=true must be ignored on ${route}`);
  }

  // Global daily on-demand cap stops excess calls cleanly, bypass allows explicit staff refresh
  assert.equal(await consumeOnDemandQuota(quotaProviderId, { limit: 2, bypass: false }), true);
  assert.equal(await consumeOnDemandQuota(quotaProviderId, { limit: 2, bypass: false }), true);
  assert.equal(await consumeOnDemandQuota(quotaProviderId, { limit: 2, bypass: false }), false);
  assert.equal(await consumeOnDemandQuota(quotaProviderId, { limit: 2, bypass: true }), true);
});
