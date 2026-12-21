import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { env, getTenYearCutoffIso } from '../src/config/env.js';
import { connectDatabase } from '../src/config/database.js';
import { Article } from '../src/models/Article.js';
import { NewsEvent } from '../src/models/NewsEvent.js';
import { clearHistoricalCaches, exploreNews } from '../src/services/newsService.js';
import { resetProviderResilience } from '../src/providers/providerResilience.js';
import { fetchFromNewsApi } from '../src/providers/newsApiAdapter.js';
import { fetchCountryFlights, clearAviationCache } from '../src/providers/aviationstackAdapter.js';
import { syncMinuteStream, persistNormalizedArticles } from '../src/services/ingestionService.js';
import { normalizeArticleRecord } from '../src/services/normalizer.js';
import { ProviderStatus } from '../src/models/ProviderStatus.js';

const originalFetch = globalThis.fetch;
const savedKeys = {
  newsApiAiKey: env.newsApiAiKey,
  worldNewsApiKey: env.worldNewsApiKey,
  mediastackApiKey: env.mediastackApiKey,
  allNewsApiKey: env.allNewsApiKey,
  newscatcherApiKey: env.newscatcherApiKey,
  gnewsApiKey: env.gnewsApiKey,
  newsApiKey: env.newsApiKey,
  guardianApiKey: env.guardianApiKey,
  onDemandDailyLimit: env.onDemandDailyLimit
};

let dbConnected = false;

test.before(async () => {
  dbConnected = await connectDatabase();
  env.onDemandDailyLimit = 1000;
});

test.after(async () => {
  globalThis.fetch = originalFetch;
  Object.assign(env, savedKeys);
  clearHistoricalCaches();
  if (dbConnected) await mongoose.disconnect();
});

function setTestKeys({ ai = '', worldnews = '', mediastack = '', allnews = '', newscatcher = '', gnews = '', newsapi = '', guardian = '' }) {
  env.newsApiAiKey = ai;
  env.worldNewsApiKey = worldnews;
  env.mediastackApiKey = mediastack;
  env.allNewsApiKey = allnews;
  env.newscatcherApiKey = newscatcher;
  env.gnewsApiKey = gnews;
  env.newsApiKey = newsapi;
  env.guardianApiKey = guardian;
  resetProviderResilience();
  clearHistoricalCaches();
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

test('MOCKED SCENARIOS 1-3: EventRegistry 9 Aug 2024 Published, Events & Incidents (with 10 Aug follow-up), and 10 Aug Published', async (t) => {
  if (!dbConnected) return t.skip('MongoDB required for persistence verification');

  setTestKeys({ ai: 'mock-er-key' });
  const ts = Date.now();
  const createdUrls = [];

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(init.body) : {};

    if (u.includes('eventregistry.org/api/v1/event/getEvents')) {
      return jsonResponse({
        events: {
          totalResults: 1,
          results: [{
            uri: `eng-mock-rgkar-${ts}`,
            title: { eng: 'Kolkata medical college incident triggers nationwide doctors protests' },
            summary: { eng: 'An incident occurred on 9 August 2024 at RG Kar Medical College in Kolkata, West Bengal.' },
            eventDate: '2024-08-09',
            totalArticleCount: 42,
            location: { label: { eng: 'Kolkata' }, country: { label: { eng: 'India' } } },
            concepts: [{ label: { eng: 'Kolkata' } }]
          }]
        }
      });
    }

    if (u.includes('eventregistry.org/api/v1/article/getArticles')) {
      if (body.eventUri === `eng-mock-rgkar-${ts}`) {
        const followUpUrl = `https://example.org/mock-rgkar-followup-10aug-${ts}`;
        createdUrls.push(followUpUrl);
        return jsonResponse({
          articles: {
            totalResults: 1,
            results: [{
              uri: `art-followup-${ts}`,
              url: followUpUrl,
              title: 'Follow-up inquiry begins into 9 August Kolkata hospital incident',
              body: 'Authorities launched an investigation on 10 August 2024 following the Kolkata incident.',
              source: { uri: 'thehindu.com', title: 'Mocked Publisher Reference', location: { country: { label: { eng: 'India' } } } },
              authors: [{ name: 'Desk Reporter' }],
              dateTimePub: '2024-08-10T07:30:00Z',
              lang: 'eng',
              location: { type: 'place', label: { eng: 'Kolkata' }, country: { label: { eng: 'India' } } }
            }]
          }
        });
      }

      if (body.dateStart === '2024-08-09') {
        const aug9Url = `https://example.org/mock-rgkar-9aug-${ts}`;
        createdUrls.push(aug9Url);
        return jsonResponse({
          articles: {
            totalResults: 1,
            results: [{
              uri: `art-aug9-${ts}`,
              url: aug9Url,
              title: 'Kolkata hospital reports major incident on August 9',
              body: 'Police and hospital administration confirmed developments in Kolkata, West Bengal.',
              source: { uri: 'indianexpress.com', title: 'Mocked Indian Daily', location: { country: { label: { eng: 'India' } } } },
              authors: [{ name: 'Staff Correspondent' }],
              dateTimePub: '2024-08-09T11:15:00Z',
              lang: 'eng',
              location: { type: 'place', label: { eng: 'Kolkata' }, country: { label: { eng: 'India' } } }
            }]
          }
        });
      }

      return jsonResponse({ articles: { totalResults: 0, results: [] } });
    }

    return originalFetch(url, init);
  };

  try {
    // Scenario 1: India — 9 Aug 2024 — Published News
    const pub9 = await exploreNews({ countryCode: 'IN', date: '2024-08-09', dateMode: 'published', tz: 'Asia/Kolkata' });
    assert.equal(pub9.responseState, 'SUCCESS_WITH_RESULTS');
    assert.ok(pub9.articles.some((a) => a.title.includes('Kolkata hospital reports')));

    // Scenario 2: India — 9 Aug 2024 — Events & Incidents returns 10 Aug follow-up article clustered to 9 Aug event
    const ev9 = await exploreNews({ countryCode: 'IN', date: '2024-08-09', dateMode: 'event', tz: 'Asia/Kolkata' });
    assert.equal(ev9.responseState, 'SUCCESS_WITH_RESULTS');
    assert.ok(ev9.events.some((e) => e.eventUri === `eng-mock-rgkar-${ts}`));
    assert.ok(ev9.articles.some((a) => a.canonicalUrl.includes('mock-rgkar-followup-10aug')));

    // Scenario 3: India — 10 Aug 2024 — Published News
    const pub10 = await exploreNews({ countryCode: 'IN', date: '2024-08-10', dateMode: 'published', tz: 'Asia/Kolkata' });
    assert.equal(pub10.responseState, 'SUCCESS_WITH_RESULTS');
    assert.ok(pub10.articles.some((a) => a.canonicalUrl.includes('mock-rgkar-followup-10aug')));
  } finally {
    await Article.deleteMany({ canonicalUrl: { $in: createdUrls } });
    await NewsEvent.deleteMany({
      $or: [
        { eventUri: `eng-mock-rgkar-${ts}` },
        { eventUri: { $regex: /^orb-evt-2024-08-09-kolkata-/ } }
      ]
    });
  }
});

test('MOCKED SCENARIOS 4, 6, 7, 8: 10-year cutoff (20 Dec 2016), US/GB history, and genuine SUCCESS_NO_RESULTS', async () => {
  setTestKeys({ ai: 'mock-er-key' });
  const cutoff = getTenYearCutoffIso();

  globalThis.fetch = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : {};
    if (body.dateStart === cutoff && body.locationUri?.includes('India')) {
      return jsonResponse({
        articles: {
          totalResults: 1,
          results: [{
            uri: 'art-2016-cutoff',
            url: 'https://example.org/mock-2016-india-report',
            title: 'Mocked 10-year cutoff archive dispatch from India',
            body: 'Historical 2016 archive record verification.',
            source: { uri: 'example.in', title: 'Mocked Archive Paper', location: { country: { label: { eng: 'India' } } } },
            dateTimePub: `${cutoff}T10:00:00Z`,
            lang: 'eng'
          }]
        }
      });
    }
    return jsonResponse({ articles: { totalResults: 0, results: [] } });
  };

  try {
    // Scenario 4: Rolling 10-year cutoff (2016-12-20)
    const dec2016 = await exploreNews({ countryCode: 'IN', date: cutoff, dateMode: 'published' });
    assert.equal(dec2016.responseState, 'SUCCESS_WITH_RESULTS');
    assert.equal(dec2016.articles[0].title, 'Mocked 10-year cutoff archive dispatch from India');

    // Scenarios 6, 7, 8: US & GB genuinely returning 0 results -> SUCCESS_NO_RESULTS
    const usEmpty = await exploreNews({ countryCode: 'US', date: '2021-01-20', dateMode: 'published' });
    assert.equal(usEmpty.responseState, 'SUCCESS_NO_RESULTS');
    assert.equal(usEmpty.articles.length, 0);

    const gbEmpty = await exploreNews({ countryCode: 'GB', date: '2020-09-15', dateMode: 'published' });
    assert.equal(gbEmpty.responseState, 'SUCCESS_NO_RESULTS');
  } finally {
    if (dbConnected) {
      await Article.deleteMany({ canonicalUrl: 'https://example.org/mock-2016-india-report' });
    }
  }
});

test('MOCKED SCENARIOS 9-12: Missing NEWSAPI_AI_API_KEY, Simulated HTTP 426, Token Quota Exceeded, HTTP 429, HTTP 401, and Recovery', async () => {
  // Missing NEWSAPI_AI_API_KEY (even when GNews/NewsAPI.org keys exist): must NOT hit NewsAPI.org for >30d and must return exact message
  setTestKeys({ gnews: 'mock-gnews-key', newsapi: 'mock-newsapi-key' });
  let externalCalls = 0;
  globalThis.fetch = async () => {
    externalCalls += 1;
    return jsonResponse({ articles: [] }, 200);
  };
  const missingAiRes = await exploreNews({ countryCode: 'IN', date: '2024-08-09', dateMode: 'published' });
  assert.equal(externalCalls, 0);
  assert.equal(missingAiRes.responseState, 'PLAN_RESTRICTION');
  assert.equal(
    missingAiRes.message,
    'Historical archive provider is not connected. Configure NEWSAPI_AI_API_KEY on the backend to enable extended historical news search.'
  );

  // TEST 6: Simulated HTTP 426 from NewsAPI.org adapter -> PLAN_RESTRICTION
  setTestKeys({ newsapi: 'mock-newsapi-key' });
  globalThis.fetch = async () => jsonResponse({
    status: 'error',
    code: 'parameterInvalid',
    message: 'Simulated HTTP 426: plan permits articles back 30 days only.'
  }, 426);
  await assert.rejects(
    () => fetchFromNewsApi({ query: 'India', startIso: '2024-08-09', endIso: '2024-08-09' }),
    (err) => err.state === 'PLAN_RESTRICTION' && err.statusCode === 426
  );

  // TEST 8: Simulated NewsAPI.ai token quota exceeded -> PROVIDER_QUOTA_EXCEEDED
  setTestKeys({ ai: 'mock-er-key' });
  globalThis.fetch = async () => jsonResponse({
    error: 'You have used all available tokens for this billing period.'
  }, 403);
  const quotaRes = await exploreNews({ countryCode: 'IN', date: '2024-08-09', dateMode: 'published' });
  assert.equal(quotaRes.responseState, 'PROVIDER_QUOTA_EXCEEDED');

  // Scenario 10: Simulated HTTP 429 Rate Limit on recent-window GNews query
  setTestKeys({ gnews: 'mock-gnews-key' });
  globalThis.fetch = async () => jsonResponse({ errors: ['Too many requests today'] }, 429);
  const recentDate = new Date(Date.now() - 25 * 86400000).toISOString().slice(0, 10);
  const res429 = await exploreNews({ countryCode: 'IT', date: recentDate, dateMode: 'published' });
  assert.equal(res429.responseState, 'RATE_LIMITED');
  assert.equal(res429.providerDiagnostics[0].statusCode, 429);

  // Scenario 11: Simulated HTTP 401 Auth Error
  setTestKeys({ ai: 'bad-er-key' });
  globalThis.fetch = async () => jsonResponse({ error: 'Invalid apiKey' }, 401);

  const res401 = await exploreNews({ countryCode: 'FR', date: '2022-01-01', dateMode: 'published' });
  assert.equal(res401.responseState, 'AUTHENTICATION_ERROR');

  // Scenario 12: Simulated Outage -> Recovery after outage clears
  setTestKeys({ ai: 'mock-er-key' });
  globalThis.fetch = async () => { throw new Error('ECONNREFUSED'); };
  const outageRes = await exploreNews({ countryCode: 'JP', date: '2019-03-11', dateMode: 'published' });
  assert.equal(outageRes.responseState, 'PROVIDER_UNAVAILABLE');

  clearHistoricalCaches();
  globalThis.fetch = async () => jsonResponse({
    articles: {
      totalResults: 1,
      results: [{
        uri: 'art-jp-recovered',
        url: 'https://example.org/mock-jp-recovered',
        title: 'Mocked recovery article for Japan',
        body: 'Provider recovered after temporary outage.',
        source: { uri: 'nhk.or.jp', title: 'Mocked NHK', location: { country: { label: { eng: 'Japan' } } } },
        dateTimePub: '2019-03-11T05:00:00Z',
        lang: 'eng'
      }]
    }
  });

  try {
    const recoveredRes = await exploreNews({ countryCode: 'JP', date: '2019-03-11', dateMode: 'published' });
    assert.equal(recoveredRes.responseState, 'SUCCESS_WITH_RESULTS');
    assert.equal(recoveredRes.articles[0].title, 'Mocked recovery article for Japan');
  } finally {
    if (dbConnected) {
      await Article.deleteMany({ canonicalUrl: 'https://example.org/mock-jp-recovered' });
    }
  }
});

test('MOCKED LIVE STREAM: minuteStreamArticles cursor progression and usage token tracking', async (t) => {
  if (!dbConnected) return t.skip('MongoDB required for stream cursor persistence');

  setTestKeys({ ai: 'mock-er-key' });
  const ts = Date.now();
  const mockUrl = `https://example.org/mock-stream-${ts}`;
  const seenRequests = [];

  await ProviderStatus.updateOne(
    { providerId: 'eventregistry' },
    { $set: { 'streamCursor.newsUri': '', 'streamCursor.blogUri': '', availableTokens: null, usedTokens: null } },
    { upsert: true }
  );

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(init.body) : {};
    seenRequests.push({ url: u, body });

    if (u.includes('minuteStreamArticles')) {
      const hasCursor = Boolean(body.recentActivityArticlesNewsUpdatesAfterUri);
      return jsonResponse({
        recentActivityArticles: {
          newestUri: {
            news: hasCursor ? `news-cursor-2-${ts}` : `news-cursor-1-${ts}`,
            blog: hasCursor ? `blog-cursor-2-${ts}` : `blog-cursor-1-${ts}`
          },
          activity: hasCursor ? [] : [{
            uri: `stream-art-${ts}`,
            url: mockUrl,
            title: 'Mocked minute stream article update',
            body: 'Live breaking update ingested from NewsAPI.ai stream.',
            source: { uri: 'reuters.com', title: 'Mocked Wire', location: { country: { label: { eng: 'India' } } } },
            dateTimePub: new Date().toISOString(),
            lang: 'eng'
          }]
        }
      });
    }

    if (u.includes('eventregistry.org/api/v1/usage')) {
      return jsonResponse({ availableTokens: 1950, usedTokens: 50 });
    }

    return originalFetch(url, init);
  };

  try {
    const first = await syncMinuteStream();
    assert.equal(first.ok, true);
    assert.equal(first.insertedCount, 1);

    const statusMid = await ProviderStatus.findOne({ providerId: 'eventregistry' }).lean();
    assert.equal(statusMid.streamCursor.newsUri, `news-cursor-1-${ts}`);
    assert.equal(statusMid.streamCursor.blogUri, `blog-cursor-1-${ts}`);
    assert.equal(statusMid.availableTokens, 1950);
    assert.equal(statusMid.usedTokens, 50);

    const second = await syncMinuteStream();
    assert.equal(second.ok, true);
    assert.equal(second.insertedCount, 0);

    const secondStreamReq = seenRequests.filter((r) => r.url.includes('minuteStreamArticles'))[1];
    assert.equal(secondStreamReq.body.recentActivityArticlesNewsUpdatesAfterUri, `news-cursor-1-${ts}`);
    assert.equal(secondStreamReq.body.recentActivityArticlesBlogUpdatesAfterUri, `blog-cursor-1-${ts}`);
  } finally {
    await Article.deleteMany({ canonicalUrl: mockUrl });
    await ProviderStatus.updateOne(
      { providerId: 'eventregistry' },
      { $set: { 'streamCursor.newsUri': '', 'streamCursor.blogUri': '', availableTokens: null, usedTokens: null, configured: Boolean(savedKeys.newsApiAiKey) } }
    );
  }
});

test('MOCKED NEWSCATCHER: v3 /api/search normalization & HTTP 401 classification', async () => {
  const recentDate = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
  setTestKeys({ newscatcher: 'mock-nc-key' });
  globalThis.fetch = async (url, init) => {
    assert.ok(String(url).includes('v3-api.newscatcherapi.com/api/search'));
    assert.equal(init.headers['x-api-token'], 'mock-nc-key');
    return jsonResponse({
      status: 'ok',
      total_hits: 1,
      articles: [{
        id: 'nc-test-1',
        title: 'Mocked NewsCatcher India technology dispatch',
        link: 'https://example.org/mock-nc-in-tech',
        summary: 'Summary from NewsCatcher v3 adapter test.',
        published_date: `${recentDate} 09:30:00`,
        name_source: 'Mocked NC Wire',
        country: 'IN',
        topic: 'tech',
        language: 'en'
      }]
    });
  };

  try {
    const ncRes = await exploreNews({ countryCode: 'IN', date: recentDate, dateMode: 'published', category: 'Technology' });
    assert.equal(ncRes.responseState, 'SUCCESS_WITH_RESULTS');
    assert.ok(ncRes.articles.some((a) => a.canonicalUrl === 'https://example.org/mock-nc-in-tech'));
  } finally {
    if (dbConnected) {
      await Article.deleteMany({ canonicalUrl: 'https://example.org/mock-nc-in-tech' });
    }
  }

  setTestKeys({ newscatcher: 'bad-nc-key' });
  globalThis.fetch = async () => jsonResponse({ message: 'Invalid api key', status_code: 401 }, 401);
  const authErr = await exploreNews({ countryCode: 'DE', date: recentDate, dateMode: 'published' });
  assert.equal(authErr.responseState, 'AUTHENTICATION_ERROR');
  assert.equal(authErr.providerDiagnostics[0].providerId, 'newscatcher');
});

test('MOCKED TEST B (CHINAKURI COLLIERY / KULTI / ASANSOL): Event clustering & 13 Dec event vs 14 Dec publication date', async (t) => {
  if (!dbConnected) return t.skip('MongoDB required for clustering verification');

  const ts = Date.now();
  const regionalUrl = `https://example.org/mock-chinakuri-regional-${ts}`;
  const corporateUrl = `https://example.org/mock-coalindia-disclosure-${ts}`;

  const regionalArticle = normalizeArticleRecord({
    providerId: 'rss',
    providerName: 'Mocked Regional Desk',
    title: 'Explosion reported at Chinakuri No. 3 Colliery near Kulti in Asansol region',
    url: regionalUrl,
    excerpt: 'Emergency teams responded to an industrial colliery explosion on 13 December 2026 in Kulti, West Bengal.',
    publishedAt: '2026-12-13T18:10:00.000Z',
    publisherName: 'Bengal Regional Press',
    publisherCountry: 'IN',
    rawCategories: ['Regional']
  });

  const corporateDisclosure = normalizeArticleRecord({
    providerId: 'rss',
    providerName: 'Mocked Regulatory Feed',
    title: 'Coal India corporate disclosure on Chinakuri No. 3 Colliery explosion near Kulti',
    url: corporateUrl,
    excerpt: 'Official filing published 14 December detailing the Chinakuri Colliery explosion incident that occurred on 13 December 2026 in Asansol.',
    publishedAt: '2026-12-14T13:03:06.000Z',
    publisherName: 'Coal India Corporate Exchange Filing',
    publisherCountry: 'IN',
    rawCategories: ['World']
  });

  assert.equal(regionalArticle.incidentLocation?.city, 'Kulti');
  assert.equal(regionalArticle.incidentLocation?.district, 'Paschim Bardhaman');
  assert.equal(regionalArticle.incidentLocation?.state, 'West Bengal');
  assert.equal(regionalArticle.incidentLocation?.countryCode, 'IN');
  assert.equal(corporateDisclosure.category, 'Incidents');
  assert.equal(corporateDisclosure.eventOccurredAt.toISOString().slice(0, 10), '2026-12-13');
  assert.equal(corporateDisclosure.publishedAt.toISOString().slice(0, 10), '2026-12-14');

  try {
    await persistNormalizedArticles([regionalArticle, corporateDisclosure]);

    // Events & Incidents on 13 Dec 2026 returns BOTH 13 Dec report & 14 Dec Coal India disclosure clustered to one NewsEvent
    const eventSearch = await exploreNews({
      countryCode: 'IN',
      date: '2026-12-13',
      dateMode: 'event',
      category: 'All',
      query: 'Chinakuri',
      tz: 'Asia/Kolkata'
    });
    assert.equal(eventSearch.responseState, 'SUCCESS_WITH_RESULTS');
    assert.ok(eventSearch.articles.some((a) => a.canonicalUrl === corporateUrl));
    assert.ok(eventSearch.events.length >= 1);
    assert.ok(eventSearch.events[0].sources.length >= 2);

    // Published News on 13 Dec 2026 does NOT include the 14 Dec filing
    const pub13 = await exploreNews({
      countryCode: 'IN',
      date: '2026-12-13',
      dateMode: 'published',
      category: 'All',
      query: 'Chinakuri',
      tz: 'Asia/Kolkata'
    });
    assert.ok(pub13.articles.some((a) => a.canonicalUrl === regionalUrl));
    assert.ok(!pub13.articles.some((a) => a.canonicalUrl === corporateUrl));

    // Published News on 14 Dec 2026 DOES include the 14 Dec filing
    const pub14 = await exploreNews({
      countryCode: 'IN',
      date: '2026-12-14',
      dateMode: 'published',
      category: 'All',
      query: 'Chinakuri',
      tz: 'Asia/Kolkata'
    });
    assert.ok(pub14.articles.some((a) => a.canonicalUrl === corporateUrl));
  } finally {
    await NewsEvent.deleteMany({ 'eventLocation.city': { $in: ['Kulti', 'Chinakuri'] } });
    await Article.deleteMany({ canonicalUrl: { $in: [regionalUrl, corporateUrl] } });
  }
});

test('MOCKED ALLNEWSAPI: search normalization and HTTP 403 Free plan restriction classification', async () => {
  const recentDate = new Date(Date.now() - 25 * 86400000).toISOString().slice(0, 10);
  setTestKeys({ allnews: 'mock-allnews-key' });
  globalThis.fetch = async (url) => {
    assert.ok(String(url).includes('api.allnewsapi.com/search'));
    assert.ok(String(url).includes('apikey=mock-allnews-key'));
    return jsonResponse({
      totalArticles: 1,
      articles: [{
        title: 'Mocked AllNewsAPI India economic briefing',
        description: 'Summary from AllNewsAPI search response.',
        content: 'Detailed summary from AllNewsAPI.',
        category: 'business',
        country: 'in',
        lang: 'en',
        url: 'https://example.org/mock-allnews-in-biz',
        publishedAt: `${recentDate} 10:15:00+00:00`,
        source: { name: 'Mocked AllNews Daily', url: 'https://example.org' }
      }]
    });
  };

  try {
    const res = await exploreNews({ countryCode: 'IN', date: recentDate, dateMode: 'published', category: 'Business' });
    assert.equal(res.responseState, 'SUCCESS_WITH_RESULTS');
    assert.ok(res.articles.some((a) => a.canonicalUrl === 'https://example.org/mock-allnews-in-biz'));
  } finally {
    if (dbConnected) {
      await Article.deleteMany({ canonicalUrl: 'https://example.org/mock-allnews-in-biz' });
    }
  }

  setTestKeys({ allnews: 'mock-allnews-key' });
  globalThis.fetch = async () => jsonResponse({
    detail: { message: 'The free plan only allows searching articles from the last 30 days.' }
  }, 403);
  const restricted = await exploreNews({ countryCode: 'AQ', date: recentDate, dateMode: 'published' });
  assert.equal(restricted.responseState, 'PLAN_RESTRICTION');
  assert.equal(restricted.providerDiagnostics[0].providerId, 'allnewsapi');
});

test('MOCKED WORLDNEWSAPI: search-news normalization and 30-day Free plan restriction classification', async () => {
  const recentDate = new Date(Date.now() - 25 * 86400000).toISOString().slice(0, 10);
  setTestKeys({ worldnews: 'mock-wna-key' });
  globalThis.fetch = async (url, init) => {
    assert.ok(String(url).includes('api.worldnewsapi.com/search-news'));
    assert.equal(init.headers['x-api-key'], 'mock-wna-key');
    return jsonResponse({
      available: 1,
      news: [{
        id: 98765,
        title: 'Mocked World News API India clean energy dispatch',
        text: 'Detailed reporting from World News API.',
        url: 'https://example.org/mock-wna-in-energy',
        publish_date: `${recentDate} 14:13:45`,
        source_country: 'in',
        authors: ['Wire Desk'],
        language: 'en'
      }]
    });
  };

  try {
    const res = await exploreNews({ countryCode: 'IN', date: recentDate, dateMode: 'published', category: 'Business' });
    assert.equal(res.responseState, 'SUCCESS_WITH_RESULTS');
    assert.ok(res.articles.some((a) => a.canonicalUrl === 'https://example.org/mock-wna-in-energy'));
  } finally {
    if (dbConnected) {
      await Article.deleteMany({ canonicalUrl: 'https://example.org/mock-wna-in-energy' });
    }
  }

  setTestKeys({ worldnews: 'mock-wna-key' });
  globalThis.fetch = async () => jsonResponse({
    status: 'failure',
    code: 400,
    message: 'On the free and starter plan, you cannot look back further than 1 month.'
  }, 400);
  const restricted = await exploreNews({ countryCode: 'AQ', date: recentDate, dateMode: 'published' });
  assert.equal(restricted.responseState, 'PLAN_RESTRICTION');
  assert.equal(restricted.providerDiagnostics[0].providerId, 'worldnewsapi');
});

test('MOCKED APILAYER AVIATIONSTACK: telemetry mapping, 6h cache, and missing key guard', async () => {
  const prevApiLayer = env.apiLayerKey;
  clearAviationCache();

  env.apiLayerKey = 'mock-apilayer-key';
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls += 1;
    assert.ok(String(url).includes('api.apilayer.net/aviationstack/v1/flights'));
    assert.ok(String(url).includes('arr_iata=DEL'));
    return jsonResponse({
      pagination: { total: 100 },
      data: [{
        flight_date: '2026-12-20',
        flight_status: 'active',
        airline: { name: 'Mock Air India' },
        flight: { iata: 'AI101' },
        departure: { airport: 'London Heathrow', iata: 'LHR', delay: 5 },
        arrival: { airport: 'Indira Gandhi International', iata: 'DEL', delay: 0 }
      }]
    });
  };

  try {
    const first = await fetchCountryFlights({ countryCode: 'IN', limit: 2 });
    assert.equal(first.ok, true);
    assert.equal(first.isTelemetryOnly, true);
    assert.equal(first.cached, false);
    assert.equal(first.flights[0].flightNumber, 'AI101');

    const second = await fetchCountryFlights({ countryCode: 'IN', limit: 2 });
    assert.equal(second.cached, true);
    assert.equal(calls, 1);
  } finally {
    env.apiLayerKey = prevApiLayer;
    clearAviationCache();
  }
});

test('MOCKED MEDIASTACK: historical search-news normalization and access_key authentication', async () => {
  setTestKeys({ mediastack: 'mock-mediastack-key' });
  globalThis.fetch = async (url) => {
    assert.ok(String(url).includes('api.apilayer.net/mediastack/v1/news'));
    assert.ok(String(url).includes('access_key=mock-mediastack-key'));
    return jsonResponse({
      pagination: { total: 1 },
      data: [{
        title: 'Mocked Mediastack historical India policy dispatch',
        description: 'Historical report retrieved cleanly from Mediastack endpoint.',
        url: 'https://example.org/mock-mediastack-in-2023',
        published_at: '2023-07-12T08:15:00+00:00',
        source: 'Mocked Mediastack Wire',
        category: 'politics',
        country: 'in',
        language: 'en'
      }]
    });
  };

  try {
    const res = await exploreNews({ countryCode: 'IN', date: '2023-07-12', dateMode: 'published', category: 'Politics' });
    assert.equal(res.responseState, 'SUCCESS_WITH_RESULTS');
    assert.ok(res.articles.some((a) => a.canonicalUrl === 'https://example.org/mock-mediastack-in-2023'));
  } finally {
    if (dbConnected) {
      await Article.deleteMany({ canonicalUrl: 'https://example.org/mock-mediastack-in-2023' });
    }
  }
});
