import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import mongoose from 'mongoose';
import app from '../src/app.js';
import { connectDatabase } from '../src/config/database.js';
import { Subscriber } from '../src/models/Subscriber.js';
import { User } from '../src/models/User.js';
import { createUnsubscribeToken, setMailTransportOverride } from '../src/services/emailService.js';
import { notifySubscribersForNewArticles } from '../src/services/notificationService.js';
import { createToken } from '../src/utils/jwt.js';

let server;
let baseUrl;
let dbConnected = false;
const sentEmails = [];
const cleanupEmails = [];
const cleanupUserIds = [];

before(async () => {
  dbConnected = await connectDatabase();
  setMailTransportOverride(async (msg) => {
    sentEmails.push(msg);
    return { delivered: true, mode: 'mock_test', messageId: `mock-${sentEmails.length}` };
  });
  await new Promise((resolve) => {
    server = app.listen(0, () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

after(async () => {
  setMailTransportOverride(null);
  if (dbConnected) {
    if (cleanupEmails.length) await Subscriber.deleteMany({ email: { $in: cleanupEmails } });
    if (cleanupUserIds.length) await User.deleteMany({ _id: { $in: cleanupUserIds } });
  }
  await new Promise((resolve) => server.close(resolve));
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
});

test('Guest breaking subscribe, registered one-click region subscribe, spoofing guard, targeted notifications, dedup & unsubscribe', async () => {
  assert.equal(dbConnected, true, 'Local MongoDB must be running for newsletter alert tests');

  const stamp = Date.now();
  const guestEmail = `guest-alert-${stamp}@example.com`;
  const indiaEmail = `india-user-${stamp}@example.com`;
  const usEmail = `us-user-${stamp}@example.com`;
  cleanupEmails.push(guestEmail, indiaEmail, usEmail);

  const [indiaUser, usUser] = await User.create([
    {
      userId: `ORB-TIN-${String(stamp).slice(-6)}`,
      name: 'India Reader',
      email: indiaEmail,
      emailVerifiedAt: new Date(),
      countryOfOrigin: 'IN',
      password: 'StrongTestPassword!123',
      role: 'reader',
      accountStatus: 'active',
      onboardingComplete: true,
      preferences: { preferredCountry: 'IN' }
    },
    {
      userId: `ORB-TUS-${String(stamp).slice(-6)}`,
      name: 'US Reader',
      email: usEmail,
      emailVerifiedAt: new Date(),
      countryOfOrigin: 'US',
      password: 'StrongTestPassword!123',
      role: 'reader',
      accountStatus: 'active',
      onboardingComplete: true,
      preferences: { preferredCountry: 'US' }
    }
  ]);
  cleanupUserIds.push(indiaUser._id, usUser._id);

  const indiaCookie = `session=${createToken(indiaUser._id.toString(), indiaUser.tokenVersion || 0)}`;
  const usCookie = `session=${createToken(usUser._id.toString(), usUser.tokenVersion || 0)}`;

  // 1. Guest subscribes with email -> breaking news alerts + confirmation email
  const guestRes = await fetch(`${baseUrl}/api/newsletter`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: guestEmail })
  });
  assert.equal(guestRes.status, 201);
  const guestData = await guestRes.json();
  assert.equal(guestData.subscriptionType, 'breaking');
  assert.equal(guestData.regionCode, null);
  assert.equal(guestData.confirmationSent, true);

  // 2. Signed-in India user checks status before subscribing
  const stBefore = await fetch(`${baseUrl}/api/newsletter/status`, {
    headers: { Cookie: indiaCookie }
  }).then((r) => r.json());
  assert.equal(stBefore.authenticated, true);
  assert.equal(stBefore.subscribed, false);
  assert.equal(stBefore.regionCode, 'IN');
  assert.equal(stBefore.regionName, 'India');

  // 3. Signed-in India user subscribes with NO email field in body (spoofed email ignored too!)
  const inSubRes = await fetch(`${baseUrl}/api/newsletter`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: indiaCookie },
    body: JSON.stringify({ email: 'attacker-spoof@evil.example' })
  });
  assert.equal(inSubRes.status, 201);
  const inSubData = await inSubRes.json();
  assert.equal(inSubData.email, indiaEmail);
  assert.equal(inSubData.subscriptionType, 'region');
  assert.equal(inSubData.regionCode, 'IN');
  assert.equal(inSubData.confirmationSent, true);
  assert.equal(await Subscriber.findOne({ email: 'attacker-spoof@evil.example' }), null);

  // Subscribe US user cleanly as well
  const usSubRes = await fetch(`${baseUrl}/api/newsletter`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: usCookie },
    body: JSON.stringify({})
  });
  assert.equal(usSubRes.status, 201);

  // Clear confirmation emails before testing article-publish alerts
  sentEmails.length = 0;

  // 4. Publish a NON-breaking India article -> ONLY India subscriber notified
  const indiaArticle = {
    articleId: `test-in-art-${stamp}`,
    slug: `test-in-art-${stamp}`,
    title: 'ISRO completes orbital milestone test in Bengaluru',
    excerpt: 'Verified test excerpt covering India region dispatch.',
    country: { code: 'IN', name: 'India' },
    aboutCountries: ['IN'],
    source: { name: 'The Hindu', url: 'https://example.com/in', country: 'IN' },
    breaking: false,
    editorialStatus: 'PUBLISHED'
  };
  await notifySubscribersForNewArticles([indiaArticle], { force: true });
  const inRecipients = sentEmails.map((m) => m.to);
  assert.deepEqual(inRecipients, [indiaEmail]);
  assert.match(sentEmails[0].subject, /India Alert/);

  // 5. Duplicate delivery guard: re-running same article sends 0 emails
  sentEmails.length = 0;
  await notifySubscribersForNewArticles([indiaArticle], { force: true });
  assert.equal(sentEmails.length, 0);

  // 6. Publish a BREAKING US article -> notifies Guest (breaking) + US subscriber, NOT India subscriber
  const usBreaking = {
    articleId: `test-us-brk-${stamp}`,
    slug: `test-us-brk-${stamp}`,
    title: 'Breaking US policy bill reaches final vote',
    excerpt: 'Breaking dispatch for United States and global breaking alert subscribers.',
    country: { code: 'US', name: 'United States' },
    aboutCountries: ['US'],
    source: { name: 'NPR News', url: 'https://example.com/us', country: 'US' },
    breaking: true,
    editorialStatus: 'PUBLISHED'
  };
  await notifySubscribersForNewArticles([usBreaking], { force: true });
  const brkRecipients = sentEmails.map((m) => m.to).sort();
  assert.deepEqual(brkRecipients, [guestEmail, usEmail].sort());

  // 7. Signed-in India user unsubscribes via button API
  const unsubAuth = await fetch(`${baseUrl}/api/newsletter/unsubscribe`, {
    method: 'POST',
    headers: { Cookie: indiaCookie }
  });
  assert.equal(unsubAuth.status, 200);
  const inDocAfter = await Subscriber.findOne({ email: indiaEmail }).lean();
  assert.equal(inDocAfter.active, false);

  // 8. One-click HMAC unsubscribe link rejects bad token and works for valid token
  const badTokenRes = await fetch(`${baseUrl}/api/newsletter/unsubscribe?email=${encodeURIComponent(guestEmail)}&token=badtoken`);
  assert.equal(badTokenRes.status, 400);

  const validToken = createUnsubscribeToken(guestEmail);
  const okTokenRes = await fetch(`${baseUrl}/api/newsletter/unsubscribe?email=${encodeURIComponent(guestEmail)}&token=${encodeURIComponent(validToken)}`);
  assert.equal(okTokenRes.status, 200);
  const guestAfter = await Subscriber.findOne({ email: guestEmail }).lean();
  assert.equal(guestAfter.active, false);
});
