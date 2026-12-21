import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import app from '../src/app.js';
import { connectDatabase } from '../src/config/database.js';
import { env } from '../src/config/env.js';
import { Article } from '../src/models/Article.js';
import {
  HYDRATED_PRIORITY_GROUPS,
  PRIORITY_COUNTRY_CODES,
  PRIORITY_SELECTOR_GROUPS,
  UNIQUE_PRIORITY_COUNTRIES,
  getPriorityCountriesPayload,
  getPriorityMeta
} from '../src/data/priorityCountries.js';
import { getCountry } from '../src/data/countries.js';
import { clearPriorityFeedCache, getPriorityFeed } from '../src/services/priorityFeedService.js';
import {
  executeWithResilience,
  getProviderResilienceSnapshot,
  resetProviderResilience
} from '../src/providers/providerResilience.js';
import { ProviderError, RESPONSE_STATES } from '../src/providers/providerStates.js';
import { fetchFromGnews } from '../src/providers/gnewsAdapter.js';
import { newscatcherProvider } from '../src/providers/newscatcherAdapter.js';
import { worldNewsApiProvider } from '../src/providers/worldNewsApiAdapter.js';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const originalFetch = globalThis.fetch;
const savedEnv = {
  gnewsApiKey: env.gnewsApiKey,
  newscatcherApiKey: env.newscatcherApiKey,
  worldNewsApiKey: env.worldNewsApiKey
};

let dbConnected = false;
let server;
let baseUrl;

test.before(async () => {
  dbConnected = await connectDatabase();
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

test.after(async () => {
  globalThis.fetch = originalFetch;
  Object.assign(env, savedEnv);
  resetProviderResilience();
  clearPriorityFeedCache();
  if (server) await new Promise((resolve) => server.close(resolve));
  if (dbConnected) await mongoose.disconnect();
});

test('1-6: Priority country count (35 unique), ISO codes, no duplicates, GDP ordering, Conflict Index ordering, flags & names', () => {
  assert.equal(UNIQUE_PRIORITY_COUNTRIES.length, 35, 'Must have exactly 35 unique priority countries (BR overlaps)');
  assert.equal(new Set(PRIORITY_COUNTRY_CODES).size, 35, 'Unique priority country codes must contain no duplicates');

  const topEcon = HYDRATED_PRIORITY_GROUPS.find((g) => g.id === 'top-economies');
  const conflict = HYDRATED_PRIORITY_GROUPS.find((g) => g.id === 'conflict-watch');
  const geo = HYDRATED_PRIORITY_GROUPS.find((g) => g.id === 'geopolitical-watch');

  assert.equal(topEcon.countries.length, 20);
  assert.equal(conflict.countries.length, 10);
  assert.equal(geo.countries.length, 6);

  // GDP ordering strictly descending and rank 1..20
  for (let i = 0; i < topEcon.countries.length; i += 1) {
    assert.equal(topEcon.countries[i].gdpRank, i + 1);
    if (i > 0) {
      assert.ok(
        topEcon.countries[i - 1].gdpTrillion >= topEcon.countries[i].gdpTrillion,
        `GDP ordering violated at rank ${i + 1}`
      );
    }
  }

  // Conflict index ordering 1..10
  for (let i = 0; i < conflict.countries.length; i += 1) {
    assert.equal(conflict.countries[i].conflictRank, i + 1);
  }

  // Geopolitical watch entries must NOT invent ACLED conflictRank
  for (const c of geo.countries) {
    assert.equal(c.conflictRank, undefined, `${c.code} must not have an invented conflictRank`);
    assert.equal(c.monitoringType, 'geopolitical-watch');
  }

  // Brazil carries both GDP #10 and ACLED #10
  const br = getPriorityMeta('BR');
  assert.equal(br.gdpRank, 10);
  assert.equal(br.conflictRank, 10);
  assert.deepEqual(br.groups.sort(), ['conflict-watch', 'top-economies']);

  // Every priority country resolves name & flag from canonical countries dataset
  for (const c of UNIQUE_PRIORITY_COUNTRIES) {
    const canonical = getCountry(c.code);
    assert.ok(canonical, `Missing canonical country for ${c.code}`);
    assert.equal(c.name, canonical.name);
    assert.equal(c.flag, canonical.flag);
    assert.ok(c.flag.length >= 2);
  }

  // Selector groups combine cleanly into 2 sections (20 + 16 entries, BR present in both)
  assert.equal(PRIORITY_SELECTOR_GROUPS.length, 2);
  assert.equal(PRIORITY_SELECTOR_GROUPS[0].countries.length, 20);
  assert.equal(PRIORITY_SELECTOR_GROUPS[1].countries.length, 16);

  const payload = getPriorityCountriesPayload();
  assert.equal(payload.success, true);
  assert.equal(payload.total, 35);
  assert.ok(payload.generatedAt);
});

test('7 & 14: GET /api/news/priority-countries and backward-compatible /api/news/countries + /api/news/country/:code', async () => {
  const res = await fetch(`${baseUrl}/api/news/priority-countries`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.success, true);
  assert.equal(body.total, 35);
  assert.equal(body.groups.length, 3);
  assert.equal(body.selectorGroups.length, 2);

  // Legacy canonical directory still exposes 240+ countries including non-priority Norway (NO)
  const allRes = await fetch(`${baseUrl}/api/news/countries`);
  assert.equal(allRes.status, 200);
  const allBody = await allRes.json();
  assert.ok(allBody.total > 200);
  assert.ok(allBody.countries.some((c) => c.code === 'NO'));

  // Non-priority direct country route still works cleanly
  const noRes = await fetch(`${baseUrl}/api/news/country/NO?preset=today&limit=4`);
  assert.equal(noRes.status, 200);
  const noBody = await noRes.json();
  assert.equal(noBody.country?.code, 'NO');
});

test('8-10: GET /api/news/priority-feed filters real indexed articles, excludes demo/unpublished, returns safe conflict & empty states', async (t) => {
  if (!dbConnected) return t.skip('MongoDB required for priority-feed test');

  const stamp = Date.now();
  const now = new Date();
  const slugs = [
    `prio-ua-conflict-${stamp}`,
    `prio-in-demo-${stamp}`,
    `prio-in-rejected-${stamp}`,
    `prio-in-real-${stamp}`
  ];

  await Article.insertMany([
    {
      articleId: `art-ua-${stamp}`,
      canonicalUrl: `https://example.org/prio-ua-${stamp}`,
      normalizedHeadline: `ceasefire talks resume ${stamp}`,
      title: 'Ceasefire talks resume amid border tension and missile alerts',
      slug: slugs[0],
      excerpt: 'Diplomats met over military operations and humanitarian corridors in Ukraine.',
      category: 'World',
      country: { code: 'UA', name: 'Ukraine' },
      aboutCountries: ['UA'],
      source: { name: 'Mock Global Wire', url: 'https://example.org', country: 'UA' },
      publishedAt: now,
      editorialStatus: 'PUBLISHED',
      isDemo: false
    },
    {
      articleId: `art-in-demo-${stamp}`,
      canonicalUrl: `https://example.org/prio-in-demo-${stamp}`,
      normalizedHeadline: `demo headline ${stamp}`,
      title: 'Should be excluded demo article for India',
      slug: slugs[1],
      excerpt: 'Demo record.',
      category: 'National',
      country: { code: 'IN', name: 'India' },
      aboutCountries: ['IN'],
      source: { name: 'Demo Wire', url: 'https://example.org', country: 'IN' },
      publishedAt: now,
      editorialStatus: 'PUBLISHED',
      isDemo: true
    },
    {
      articleId: `art-in-rej-${stamp}`,
      canonicalUrl: `https://example.org/prio-in-rej-${stamp}`,
      normalizedHeadline: `rejected headline ${stamp}`,
      title: 'Should be excluded rejected article for India',
      slug: slugs[2],
      excerpt: 'Rejected record.',
      category: 'National',
      country: { code: 'IN', name: 'India' },
      aboutCountries: ['IN'],
      source: { name: 'Mock Desk', url: 'https://example.org', country: 'IN' },
      publishedAt: now,
      editorialStatus: 'REJECTED',
      isDemo: false
    },
    {
      articleId: `art-in-real-${stamp}`,
      canonicalUrl: `https://example.org/prio-in-real-${stamp}`,
      normalizedHeadline: `real india economy ${stamp}`,
      title: `India services exports rise strongly ${stamp}`,
      slug: slugs[3],
      excerpt: 'Real non-demo published report concerning India.',
      category: 'Business',
      country: { code: 'IN', name: 'India' },
      aboutCountries: ['IN'],
      source: { name: 'Mock Business Desk', url: 'https://example.org', country: 'IN' },
      publishedAt: now,
      editorialStatus: 'PUBLISHED',
      isDemo: false
    }
  ]);

  try {
    clearPriorityFeedCache();
    const res = await fetch(`${baseUrl}/api/news/priority-feed?windowHours=24&perCountry=4`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.equal(data.sourceStatus, 'CONNECTED');

    const econ = data.groups.find((g) => g.groupId === 'top-economies');
    const conflict = data.groups.find((g) => g.groupId === 'conflict-watch');

    const india = econ.countries.find((c) => c.code === 'IN');
    assert.equal(india.feedState, 'HAS_RECENT_ARTICLES');
    assert.ok(india.articles.some((a) => a.slug === slugs[3]));
    assert.ok(!india.articles.some((a) => a.slug === slugs[1]), 'Demo article must be excluded');
    assert.ok(!india.articles.some((a) => a.slug === slugs[2]), 'Rejected article must be excluded');

    const ukraine = conflict.countries.find((c) => c.code === 'UA');
    assert.equal(ukraine.conflictStatus, 'RECENT_CONFLICT_COVERAGE');
    assert.equal(ukraine.monitoringStatus, 'WATCHLIST');
    assert.ok(ukraine.conflictArticleCount >= 1);
    assert.equal(ukraine.WAR_ACTIVE, undefined, 'Must never invent WAR_ACTIVE=true');

    // Empty-state validation directly against priorityFeedService with narrow check
    const fallbackFeed = await getPriorityFeed({ windowHours: 1, perCountry: 2, group: 'geopolitical-watch' });
    for (const c of fallbackFeed.groups[0].countries) {
      assert.ok(['RECENT_CONFLICT_COVERAGE', 'NO_RECENT_CONFLICT_COVERAGE'].includes(c.conflictStatus));
      assert.equal(c.WAR_ACTIVE, undefined);
    }
  } finally {
    await Article.deleteMany({ slug: { $in: slugs } });
    clearPriorityFeedCache();
  }
});

test('11-13: Provider resilience — HTTP 401 auth cooldown, HTTP 429 Retry-After backoff, single-flight dedup, and caching', async () => {
  resetProviderResilience();
  env.newscatcherApiKey = 'mock-invalid-nc-token';
  env.gnewsApiKey = 'mock-gnews-key';
  env.worldNewsApiKey = 'mock-wna-key';

  // A. NewsCatcher HTTP 401 opens auth circuit breaker immediately without burning extra requests
  let ncCalls = 0;
  globalThis.fetch = async () => {
    ncCalls += 1;
    return new Response(JSON.stringify({ message: "The 'x-api-token' parameter has an invalid value." }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  await assert.rejects(
    () => newscatcherProvider.fetchArticles({ country: { code: 'IN', name: 'India' }, live: true }),
    (err) => err instanceof ProviderError && err.state === RESPONSE_STATES.AUTHENTICATION_ERROR && err.statusCode === 401
  );
  // Second call immediately hits cooldown without hitting upstream
  await assert.rejects(
    () => newscatcherProvider.fetchArticles({ country: { code: 'US', name: 'United States' }, live: true }),
    (err) => err instanceof ProviderError && err.state === RESPONSE_STATES.AUTHENTICATION_ERROR && err.details?.cooldownActive === true
  );
  assert.equal(ncCalls, 1, 'Circuit breaker must block repeated calls after HTTP 401');
  assert.equal(getProviderResilienceSnapshot('newscatcher').circuitState, 'open');

  // B. GNews HTTP 429 retries once with backoff and succeeds cleanly
  let gnewsCalls = 0;
  globalThis.fetch = async () => {
    gnewsCalls += 1;
    if (gnewsCalls === 1) {
      return new Response(JSON.stringify({ errors: ['Too many requests per second'] }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '1' }
      });
    }
    return new Response(JSON.stringify({
      articles: [{
        title: 'Mocked GNews headline for India',
        url: 'https://example.org/gnews-retry-ok',
        description: 'Retry succeeded after 429.',
        publishedAt: new Date().toISOString(),
        source: { name: 'Mock GNews Wire' }
      }]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const gnewsItems = await fetchFromGnews({ country: { code: 'IN', name: 'India' }, live: true });
  assert.equal(gnewsItems.length, 1);
  assert.equal(gnewsCalls, 2, 'Transient 429 must retry once');

  // C. World News API single-flight dedup & response cache
  let wnaCalls = 0;
  globalThis.fetch = async () => {
    wnaCalls += 1;
    await new Promise((r) => setTimeout(r, 25));
    return new Response(JSON.stringify({
      top_news: [{
        news: [{
          id: 1,
          title: 'Mocked World News item for Japan',
          url: 'https://example.org/wna-jp',
          summary: 'Summary',
          publish_date: new Date().toISOString().replace('T', ' ').slice(0, 19),
          source_country: 'jp',
          language: 'en'
        }]
      }]
    }), { status: 200, headers: { 'Content-Type': 'application/json', 'x-api-quota-left': '42' } });
  };

  const [r1, r2] = await Promise.all([
    worldNewsApiProvider.fetchArticles({ country: { code: 'JP', name: 'Japan' }, live: true, limit: 5 }),
    worldNewsApiProvider.fetchArticles({ country: { code: 'JP', name: 'Japan' }, live: true, limit: 5 })
  ]);
  const r3 = await worldNewsApiProvider.fetchArticles({ country: { code: 'JP', name: 'Japan' }, live: true, limit: 5 });

  assert.equal(wnaCalls, 1, 'Simultaneous identical calls and subsequent cached calls must hit upstream once');
  assert.equal(r1.articles.length, 1);
  assert.equal(r2.articles.length, 1);
  assert.equal(r3.articles.length, 1);
  const wnaSnap = getProviderResilienceSnapshot('worldnewsapi');
  assert.equal(wnaSnap.quotaRemaining, 42);
  assert.equal(wnaSnap.lastSuccessfulCountry, 'JP');
  assert.ok(wnaSnap.deduplicatedCalls >= 1);
  assert.ok(wnaSnap.cacheHits >= 1);

  // D. Minimum interval queue helper executes serially
  const timestamps = [];
  await Promise.all([
    executeWithResilience({
      providerId: 'queue_test',
      providerName: 'Queue Test',
      minIntervalMs: 30,
      fn: async () => { timestamps.push(Date.now()); return 'a'; }
    }),
    executeWithResilience({
      providerId: 'queue_test',
      providerName: 'Queue Test',
      minIntervalMs: 30,
      fn: async () => { timestamps.push(Date.now()); return 'b'; }
    })
  ]);
  assert.equal(timestamps.length, 2);
  assert.ok(timestamps[1] - timestamps[0] >= 20, 'Queue must space consecutive upstream requests');
});

test('15: Frontend CountrySelector wires priority grouping, search by name/alias/code, and ALL option', () => {
  const selectorSrc = readFileSync(path.resolve(__dirname, '../../client/src/components/CountrySelector.jsx'), 'utf8');
  assert.match(selectorSrc, /priorityData\?\.selectorGroups/);
  assert.match(selectorSrc, /All Countries \(Global\)/);
  assert.match(selectorSrc, /aliasStr\.includes\(q\)/);
  assert.match(selectorSrc, /c\.code\.toLowerCase\(\)\.includes\(q\)/);
  assert.match(selectorSrc, /GDP #/);
  assert.match(selectorSrc, /Index #/);
  assert.match(selectorSrc, /Watchlist/);

  const homeSrc = readFileSync(path.resolve(__dirname, '../../client/src/pages/HomePage.jsx'), 'utf8');
  assert.doesNotMatch(homeSrc, /PriorityCountriesSection/);

  const sectionSrc = readFileSync(path.resolve(__dirname, '../../client/src/components/PriorityCountriesSection.jsx'), 'utf8');
  assert.match(sectionSrc, /GLOBAL PRIORITY COUNTRIES/);
  assert.match(sectionSrc, /Top Global Economies/);
  assert.match(sectionSrc, /Conflict &amp; Security Watch/);
  assert.match(sectionSrc, /api\.getPriorityFeed/);
});
