import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import mongoose from 'mongoose';
import app from '../src/app.js';
import { connectDatabase } from '../src/config/database.js';
import { Article } from '../src/models/Article.js';
import { User } from '../src/models/User.js';
import { SyncJob } from '../src/models/SyncJob.js';
import { ContactMessage } from '../src/models/ContactMessage.js';
import { createToken } from '../src/utils/jwt.js';
import { dateRangeToUtcBounds } from '../src/utils/timezone.js';
import { classifyGeography, extractEventDate } from '../src/services/classifier.js';
import { canonicalizeUrl, normalizeArticleRecord } from '../src/services/normalizer.js';
import { persistNormalizedArticles } from '../src/services/ingestionService.js';

let server;
let baseUrl;
let dbConnected = false;

test.before(async () => {
  dbConnected = await connectDatabase();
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
  await new Promise((resolve) => server.close(resolve));
  if (dbConnected) await mongoose.disconnect();
});

test('dateRangeToUtcBounds computes exact UTC intervals for timezones', () => {
  const ist = dateRangeToUtcBounds({ date: '2026-12-20', timeZone: 'Asia/Kolkata' });
  assert.equal(ist.start.toISOString(), '2026-12-19T18:30:00.000Z');
  assert.equal(ist.end.toISOString(), '2026-12-20T18:29:59.999Z');
});

test('extractEventDate distinguishes incident occurrence date from publication date conservatively', () => {
  const pub = '2026-12-19T09:00:00.000Z';

  const explicit = extractEventDate({
    title: 'Grid maintenance completed after outage on 18 December 2026',
    excerpt: 'Engineers restored full power across substations.',
    publishedAt: pub
  });
  assert.equal(explicit.eventDateConfidence, 'confirmed');
  assert.equal(explicit.eventOccurredAt.toISOString().slice(0, 10), '2026-12-18');

  const inferred = extractEventDate({
    title: 'Parliament passes transit bill yesterday',
    excerpt: 'Lawmakers concluded debate.',
    publishedAt: pub
  });
  assert.equal(inferred.eventDateConfidence, 'inferred');
  assert.equal(inferred.eventOccurredAt.toISOString().slice(0, 10), '2026-12-18');

  const unknown = extractEventDate({
    title: 'Analysts review quarterly clean energy investment trends',
    excerpt: 'Sector reports show steady grid capacity growth.',
    publishedAt: pub
  });
  assert.equal(unknown.eventDateConfidence, 'unknown');
  assert.equal(unknown.eventOccurredAt, undefined);
});

test('classifyGeography maps city/state/country and distinguishes publisher vs topic', () => {
  const geo = classifyGeography({
    title: 'Railway infrastructure upgrade opens near Asansol junction',
    excerpt: 'Officials in West Bengal reviewed regional rail capacity.',
    publisherCountry: 'GB'
  });
  assert.equal(geo.publisherCountry, 'GB');
  assert.equal(geo.incidentLocation.city, 'Asansol');
  assert.equal(geo.incidentLocation.state, 'West Bengal');
  assert.equal(geo.incidentLocation.countryCode, 'IN');
  assert.ok(geo.aboutCountries.includes('IN'));
});

test('normalizeArticleRecord canonicalizes URLs, preserves publishedAt, and prevents stale breaking tags', () => {
  const cleanUrl = canonicalizeUrl('https://example.org/news/story-1/?utm_source=x&fbclid=123');
  assert.equal(cleanUrl, 'https://example.org/news/story-1');

  const oldDate = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
  const normalized = normalizeArticleRecord({
    providerId: 'rss',
    providerName: 'Official Publisher RSS',
    title: 'BREAKING: Major observatory calibration completed',
    url: 'https://example.org/news/story-1?utm_medium=rss',
    excerpt: '<p>Summary &amp; context.</p>',
    publishedAt: oldDate,
    publisherName: 'Example News',
    publisherCountry: 'US'
  });
  assert.equal(normalized.canonicalUrl, 'https://example.org/news/story-1');
  assert.equal(normalized.excerpt, 'Summary & context.');
  assert.equal(normalized.publishedAt.toISOString(), oldDate);
  assert.equal(normalized.breaking, false);
});

test('persistNormalizedArticles prevents duplicates and preserves original publishedAt', async (t) => {
  if (!dbConnected) return t.skip('MongoDB not connected');

  const ts = Date.now();
  const originalPub = '2026-12-10T06:00:00.000Z';
  const recA = normalizeArticleRecord({
    providerId: 'rss',
    providerName: 'Test Fixture',
    title: `Fixture Dedup Story ${ts}`,
    url: `https://example.org/fixture-${ts}?utm_source=feed1`,
    excerpt: 'Synthetic unit test fixture.',
    publishedAt: originalPub,
    publisherName: 'Fixture Press',
    publisherCountry: 'US'
  });
  const recB = normalizeArticleRecord({
    providerId: 'gnews',
    providerName: 'Test Fixture 2',
    title: `Fixture Dedup Story ${ts}`,
    url: `https://example.org/fixture-${ts}?utm_source=feed2`,
    excerpt: 'Synthetic unit test fixture duplicate.',
    publishedAt: new Date().toISOString(),
    publisherName: 'Fixture Press',
    publisherCountry: 'US'
  });

  try {
    const first = await persistNormalizedArticles([recA, recB]);
    assert.equal(first.insertedCount, 1);
    assert.equal(first.skippedDuplicates, 1);

    const stored = await Article.findOne({ articleId: recA.articleId }).lean();
    assert.equal(new Date(stored.publishedAt).toISOString(), originalPub);
  } finally {
    await Article.deleteMany({ articleId: recA.articleId });
  }
});

test('GET /api/news/by-date and /api/news/by-event-date distinguish event date from publication date', async (t) => {
  if (!dbConnected) return t.skip('MongoDB not connected');

  const ts = Date.now();
  const slug = `test-event-vs-pub-${ts}`;
  const doc = await Article.create({
    articleId: slug,
    title: 'Port freight terminal incident test record',
    slug,
    excerpt: 'Incident occurred on 18 December 2025 and was published on 19 December 2025.',
    category: 'Business',
    country: { code: 'IN', name: 'India' },
    aboutCountries: ['IN'],
    publisherCountry: 'IN',
    source: { name: 'Archive Test Wire', url: `https://example.com/${slug}`, country: 'IN' },
    publishedAt: new Date('2025-12-19T08:00:00.000Z'),
    eventOccurredAt: new Date('2025-12-18T10:00:00.000Z'),
    eventDateConfidence: 'confirmed',
    eventDateSource: 'explicit_date_mention',
    isDemo: false
  });

  try {
    // 1. Event date query for 2025-12-18 finds it
    const evRes = await fetch(`${baseUrl}/api/news/by-event-date?country=IN&date=2025-12-18&category=Business&tz=Asia/Kolkata`);
    assert.equal(evRes.status, 200);
    const evData = await evRes.json();
    assert.ok(evData.articles.some((a) => a.slug === slug));

    // 2. Published date query for 2025-12-18 does NOT return an article published on 19th
    const pub18Res = await fetch(`${baseUrl}/api/news/by-date?country=IN&date=2025-12-18&dateMode=published&category=Business&tz=Asia/Kolkata`);
    assert.equal(pub18Res.status, 200);
    const pub18Data = await pub18Res.json();
    assert.ok(!pub18Data.articles.some((a) => a.slug === slug));

    // 3. Published date query for 2025-12-19 DOES find it
    const pub19Res = await fetch(`${baseUrl}/api/news/by-date?country=IN&date=2025-12-19&dateMode=published&category=Business&tz=Asia/Kolkata`);
    assert.equal(pub19Res.status, 200);
    const pub19Data = await pub19Res.json();
    assert.ok(pub19Data.articles.some((a) => a.slug === slug));

    // 4. Date availability endpoint reflects stored published & event counts
    const availRes = await fetch(`${baseUrl}/api/news/date-availability?country=IN&month=2025-12&tz=Asia/Kolkata`);
    assert.equal(availRes.status, 200);
    const availData = await availRes.json();
    assert.ok(availData.dateMap['2025-12-19']?.publishedCount >= 1);
    assert.ok(availData.dateMap['2025-12-18']?.eventCount >= 1);
  } finally {
    await Article.deleteOne({ _id: doc._id });
  }
});

test('GET /api/news/date-range, /api/providers/status, /api/news/sources, and /api/countries work', async () => {
  const [r, p, s, st, c] = await Promise.all([
    fetch(`${baseUrl}/api/news/date-range?country=US&from=2026-12-10&to=2026-12-20&page=1&limit=5`),
    fetch(`${baseUrl}/api/providers/status`),
    fetch(`${baseUrl}/api/news/sources`),
    fetch(`${baseUrl}/api/news/sync-status`),
    fetch(`${baseUrl}/api/countries`)
  ]);
  assert.equal(r.status, 200);
  assert.equal(p.status, 200);
  assert.equal(s.status, 200);
  assert.equal(st.status, 200);
  assert.equal(c.status, 200);

  const pData = await p.json();
  assert.ok(pData.providers.some((x) => x.providerId === 'rss' && x.status !== 'unconfigured' && !('configured' in x)));
  const sData = await s.json();
  assert.ok(sData.sources.length >= 20);
});

test('Real synchronized articles are served via /api/news, /api/news/latest, /api/news/country/IN, and /api/articles/:slug', async (t) => {
  if (!dbConnected) return t.skip('MongoDB not connected');
  const realCount = await Article.countDocuments({ isDemo: { $ne: true } });
  if (realCount === 0) return t.skip('No synced real articles in DB yet');

  const [feedRes, latestRes, inRes] = await Promise.all([
    fetch(`${baseUrl}/api/news?limit=5`),
    fetch(`${baseUrl}/api/news/latest?limit=5`),
    fetch(`${baseUrl}/api/news/country/IN?preset=7d`)
  ]);
  assert.equal(feedRes.status, 200);
  assert.equal(latestRes.status, 200);
  assert.equal(inRes.status, 200);

  const feedData = await feedRes.json();
  assert.equal(feedData.mode, 'live');
  assert.ok(feedData.articles.length > 0);
  assert.equal(feedData.articles[0].isDemo, false);

  const detailRes = await fetch(`${baseUrl}/api/articles/${feedData.articles[0].slug}`);
  assert.equal(detailRes.status, 200);
  const detailData = await detailRes.json();
  assert.equal(detailData.article.slug, feedData.articles[0].slug);
});

test('GET /api/news/by-date validates future dates, 10-year cutoff, and classifies 2024-08-09 plan restrictions', async () => {
  const futureRes = await fetch(`${baseUrl}/api/news/by-date?country=US&date=2099-01-01`);
  assert.equal(futureRes.status, 400);

  const tooOldRes = await fetch(`${baseUrl}/api/news/by-date?country=IN&date=2015-01-01`);
  assert.equal(tooOldRes.status, 200);
  const tooOldData = await tooOldRes.json();
  assert.equal(tooOldData.responseState, 'OUTSIDE_ARCHIVE_WINDOW');
  assert.equal(tooOldData.articles.length, 0);

  const histRes = await fetch(`${baseUrl}/api/news/by-date?country=IN&date=2024-08-09&dateMode=published&category=World`);
  assert.equal(histRes.status, 200);
  const histData = await histRes.json();
  assert.equal(histData.isHistorical, true);
  assert.equal(histData.articles.length, 0);
  // With free GNews/NewsAPI keys (or unactivated NewsCatcher), must NEVER show SUCCESS_NO_RESULTS
  if (histData.providerDiagnostics?.length > 0) {
    assert.ok(
      ['PLAN_RESTRICTION', 'RATE_LIMITED', 'PROVIDER_QUOTA_EXCEEDED', 'AUTHENTICATION_ERROR'].includes(histData.responseState),
      `Expected restriction/rate/auth state, got ${histData.responseState}`
    );
  }
});

test('POST /api/contact and /api/newsletter validate inputs', async () => {
  const badContact = await fetch(`${baseUrl}/api/contact`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'A', email: 'bad', subject: 'Hi', message: 'short' })
  });
  assert.equal(badContact.status, 400);

  const uniqueEmail = `alex-test-${Date.now()}@example.com`;
  const okContact = await fetch(`${baseUrl}/api/contact`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Alex Reader',
      email: uniqueEmail,
      category: 'General',
      subject: 'Feedback on date search',
      message: 'Calendar picker and event vs publication date modes work cleanly.'
    })
  });
  assert.equal(okContact.status, 201);
  if (dbConnected) {
    await ContactMessage.deleteMany({ email: uniqueEmail });
  }
});

test('Phase 12 coverage, events, health/usage, sync status, by-country, and admin RBAC endpoints work', async () => {
  const [byCountry, evRes, healthRes, usageRes, covRes, syncRes, adminUnauth, backfillUnauth] = await Promise.all([
    fetch(`${baseUrl}/api/news/by-country/IN?preset=today&limit=3`),
    fetch(`${baseUrl}/api/events?country=IN&limit=5`),
    fetch(`${baseUrl}/api/providers/health`),
    fetch(`${baseUrl}/api/providers/usage`),
    fetch(`${baseUrl}/api/coverage`),
    fetch(`${baseUrl}/api/sync/status`),
    fetch(`${baseUrl}/api/admin/dashboard`),
    fetch(`${baseUrl}/api/admin/backfill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ country: 'IN', from: '2026-12-18', to: '2026-12-19' })
    })
  ]);

  assert.equal(byCountry.status, 200);
  assert.equal(evRes.status, 200);
  assert.equal(healthRes.status, 200);
  assert.equal(usageRes.status, 401);
  assert.equal(covRes.status, 200);
  assert.equal(syncRes.status, 200);
  assert.equal(adminUnauth.status, 401);
  assert.equal(backfillUnauth.status, 401);

  // Verify /health, /health/ready, X-Request-Id, and RBAC hardening on /api/ai-research/:jobId
  const [livenessRes, readyRes, aiStatusRes, aiJobUnauth, aiSrcUnauth, aiVerUnauth, badImgRes] = await Promise.all([
    fetch(`${baseUrl}/health`),
    fetch(`${baseUrl}/health/ready`),
    fetch(`${baseUrl}/api/ai/providers/status`),
    fetch(`${baseUrl}/api/ai-research/job_test_123`),
    fetch(`${baseUrl}/api/ai-research/job_test_123/sources`),
    fetch(`${baseUrl}/api/ai-research/job_test_123/verification`),
    fetch(`${baseUrl}/api/ai-images/file/..%2F..%2Fpackage.json`)
  ]);
  assert.equal(livenessRes.status, 200);
  assert.ok(livenessRes.headers.get('x-request-id'));
  const livenessJson = await livenessRes.json();
  assert.equal(livenessJson.status, 'ok');
  assert.equal('emailOtp' in livenessJson, false);
  assert.equal('avatarStorage' in livenessJson, false);
  assert.equal(readyRes.status, 200);
  const readyJson = await readyRes.json();
  assert.equal(readyJson.status, 'ready');
  assert.equal('checks' in readyJson, false);
  assert.equal('emailOtp' in readyJson, false);
  assert.equal('avatarStorage' in readyJson, false);
  assert.equal(aiStatusRes.status, 200);
  const aiStatusJson = await aiStatusRes.json();
  for (const p of aiStatusJson.providers || []) {
    assert.equal('configured' in p, false);
    assert.equal('model' in p, false);
  }
  assert.equal(aiJobUnauth.status, 401);
  assert.equal(aiSrcUnauth.status, 401);
  assert.equal(aiVerUnauth.status, 401);
  assert.equal(badImgRes.status, 400);

  const covData = await covRes.json();
  assert.equal('limitations' in covData, false);
  assert.equal('failedProviderRequests' in (covData.totals || {}), false);
  assert.equal('duplicatesPrevented' in (covData.totals || {}), false);
  assert.ok(typeof covData.totals?.articles === 'number');
  const healthData = await healthRes.json();
  assert.ok(healthData.totalProviders >= 7);
  for (const p of healthData.providers || []) {
    assert.equal('configured' in p, false);
    assert.equal('dailyLimit' in p, false);
    assert.equal('requestsToday' in p, false);
  }
  const syncData = await syncRes.json();
  assert.equal('latestJob' in syncData, false);

  if (dbConnected) {
    const ts = Date.now();
    const readerUser = await User.create({
      name: 'Reader Tester',
      email: `reader-${ts}@example.com`,
      password: 'Password123!',
      role: 'reader',
      emailVerifiedAt: new Date()
    });
    const adminUser = await User.create({
      name: 'Admin Tester',
      email: `admin-${ts}@example.com`,
      password: 'Password123!',
      role: 'admin',
      emailVerifiedAt: new Date()
    });

    try {
      const readerCookie = `session=${createToken(readerUser._id)}`;
      const adminCookie = `session=${createToken(adminUser._id)}`;

      const readerAdminRes = await fetch(`${baseUrl}/api/admin/dashboard`, {
        headers: { Cookie: readerCookie }
      });
      assert.equal(readerAdminRes.status, 403);

      const adminDashRes = await fetch(`${baseUrl}/api/admin/dashboard`, {
        headers: { Cookie: adminCookie }
      });
      assert.equal(adminDashRes.status, 200);
      const adminDash = await adminDashRes.json();
      assert.ok(Array.isArray(adminDash.historicalDates));

      // Verify bounded 31-day cap rejects oversized backfill spans
      const oversizedBackfill = await fetch(`${baseUrl}/api/admin/backfill`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ country: 'IN', from: '2026-01-01', to: '2026-12-01' })
      });
      assert.equal(oversizedBackfill.status, 400);

      // Verify valid 1-day bounded admin backfill
      const todayIso = new Date().toISOString().slice(0, 10);
      const validBackfill = await fetch(`${baseUrl}/api/admin/backfill`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ country: 'IN', from: todayIso, to: todayIso, category: 'All', chunkDays: 1 })
      });
      assert.equal(validBackfill.status, 200);
      const bfData = await validBackfill.json();
      assert.equal(bfData.chunks.length, 1);
      if (bfData.job?._id) await SyncJob.deleteOne({ _id: bfData.job._id });
    } finally {
      await User.deleteMany({ _id: { $in: [readerUser._id, adminUser._id] } });
    }
  }
});
