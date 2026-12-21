import { EventEmitter } from 'node:events';
import { env } from '../config/env.js';
import { databaseReady } from '../config/database.js';
import { Article } from '../models/Article.js';
import { NewsEvent } from '../models/NewsEvent.js';
import { NewsSource } from '../models/NewsSource.js';
import { ProviderStatus } from '../models/ProviderStatus.js';
import { SyncJob } from '../models/SyncJob.js';
import { OFFICIAL_RSS_FEEDS } from '../providers/rssFeeds.js';
import { fetchAllRssFeeds } from '../providers/rssAdapter.js';
import { fetchFromGnews, gnewsProviderMeta } from '../providers/gnewsAdapter.js';
import { fetchFromNewsApi, newsApiProviderMeta } from '../providers/newsApiAdapter.js';
import { fetchFromGuardian, guardianProviderMeta } from '../providers/guardianAdapter.js';
import { eventRegistryProvider, eventRegistryProviderMeta } from '../providers/eventRegistryAdapter.js';
import { newscatcherProvider, newscatcherProviderMeta } from '../providers/newscatcherAdapter.js';
import { allNewsApiProvider, allNewsApiProviderMeta } from '../providers/allNewsApiAdapter.js';
import { worldNewsApiProvider, worldNewsApiProviderMeta } from '../providers/worldNewsApiAdapter.js';
import { aviationstackProviderMeta } from '../providers/aviationstackAdapter.js';
import { mediastackProvider, mediastackProviderMeta } from '../providers/mediastackAdapter.js';
import { getProviderResilienceSnapshot } from '../providers/providerResilience.js';
import { clusterArticlesIntoEvents } from './eventService.js';
import { notifySubscribersForNewArticles } from './notificationService.js';

export const newsEvents = new EventEmitter();
let activeSyncPromise = null;
let lastManualSyncAt = 0;

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

async function withRetry(fn, retries = 1) {
  try {
    return await fn();
  } catch (err) {
    if (retries <= 0 || (err.statusCode && err.statusCode >= 400 && err.statusCode < 500)) throw err;
    await new Promise((r) => setTimeout(r, 800));
    return fn();
  }
}

export async function ensureProviderStatuses() {
  if (!databaseReady()) return [];
  const defs = [
    {
      providerId: 'rss',
      name: 'Official Publisher RSS Feeds',
      kind: 'rss',
      configured: env.enableRssIngestion,
      status: env.enableRssIngestion ? 'healthy' : 'unconfigured',
      docsUrl: 'https://www.rssboard.org/rss-specification',
      dailyLimit: 0,
      notes: `${OFFICIAL_RSS_FEEDS.length} public publisher RSS/Atom feeds (BBC, NPR, The Hindu, DW, France 24, Al Jazeera, CBC, ABC AU, CNA, NHK). No API key required.`
    },
    { ...eventRegistryProviderMeta, configured: Boolean(env.newsApiAiKey) },
    { ...newscatcherProviderMeta, configured: Boolean(env.newscatcherApiKey) },
    { ...allNewsApiProviderMeta, configured: Boolean(env.allNewsApiKey) },
    { ...worldNewsApiProviderMeta, configured: Boolean(env.worldNewsApiKey) },
    { ...mediastackProviderMeta, configured: Boolean(env.mediastackApiKey) },
    { ...aviationstackProviderMeta, configured: Boolean(env.apiLayerKey) },
    { ...guardianProviderMeta, configured: Boolean(env.guardianApiKey) },
    { ...gnewsProviderMeta, configured: Boolean(env.gnewsApiKey) },
    { ...newsApiProviderMeta, configured: Boolean(env.newsApiKey) }
  ];

  const today = todayKey();
  for (const def of defs) {
    const existing = await ProviderStatus.findOne({ providerId: def.providerId });
    if (!existing) {
      await ProviderStatus.create({
        ...def,
        status: def.configured ? 'healthy' : 'unconfigured',
        quotaDate: today,
        requestsToday: 0
      });
    } else {
      existing.configured = def.configured;
      existing.notes = def.notes;
      if (!def.configured) existing.status = 'unconfigured';
      else if (existing.status === 'unconfigured') existing.status = 'healthy';
      if (existing.quotaDate !== today) {
        existing.quotaDate = today;
        existing.requestsToday = 0;
      }
      await existing.save();
    }
  }
  return ProviderStatus.find().sort({ configured: -1, providerId: 1 }).lean();
}

export async function recordProviderOutcome(
  providerId,
  { ok, count = 0, errorMessage = '', requests = 1, statusCode = null, countryCode = null, quotaRemaining = null }
) {
  if (!databaseReady()) return;
  const today = todayKey();
  const doc = await ProviderStatus.findOne({ providerId });
  if (!doc) return;
  if (doc.quotaDate !== today) {
    doc.quotaDate = today;
    doc.requestsToday = 0;
  }
  doc.lastAttemptAt = new Date();
  doc.requestsToday += requests;
  if (typeof quotaRemaining === 'number') doc.quotaRemaining = quotaRemaining;
  if (ok) {
    doc.status = 'healthy';
    doc.lastHttpStatus = statusCode || 200;
    doc.lastSuccessAt = new Date();
    doc.totalSynced += count;
    doc.lastErrorMessage = '';
    if (countryCode && countryCode !== 'ALL') {
      doc.lastSuccessfulCountry = String(countryCode).toUpperCase();
      doc.lastSuccessfulCountryAt = new Date();
    }
  } else {
    const inferredStatus = statusCode || (/\b401\b|invalid.*token|invalid api key/i.test(errorMessage) ? 401 : (/\b402\b|points? limit|quota/i.test(errorMessage) ? 402 : (/\b429\b|rate limit/i.test(errorMessage) ? 429 : null)));
    if (inferredStatus) doc.lastHttpStatus = inferredStatus;
    if (inferredStatus === 401 || (inferredStatus === 403 && !/plan|upgrade|subscription/i.test(errorMessage)) || /invalid.*token|invalid api key|unauthorized/i.test(errorMessage)) {
      doc.status = 'auth_error';
    } else if (inferredStatus === 402 || inferredStatus === 429 || /rate limit|too many requests|points? limit|quota exceeded/i.test(errorMessage)) {
      doc.status = 'rate_limited';
    } else {
      doc.status = 'degraded';
    }
    doc.lastErrorAt = new Date();
    doc.lastErrorMessage = errorMessage;
  }
  await doc.save();
}

/**
 * Multi-key duplicate detection & idempotent MongoDB persistence:
 * Matches against articleId, canonicalUrl, or (normalizedHeadline + source.name).
 */
export async function persistNormalizedArticles(articles) {
  if (!databaseReady() || !articles.length) {
    return { insertedCount: 0, updatedCount: 0, skippedDuplicates: 0, persisted: [] };
  }

  // Deduplicate incoming batch first
  const batchByKey = new Map();
  for (const item of articles) {
    const key = item.canonicalUrl || item.articleId;
    if (!batchByKey.has(key)) batchByKey.set(key, item);
  }
  const uniqueBatch = Array.from(batchByKey.values());

  const existingDocs = await Article.find({
    $or: [
      { articleId: { $in: uniqueBatch.map((a) => a.articleId) } },
      { canonicalUrl: { $in: uniqueBatch.map((a) => a.canonicalUrl) } },
      {
        $or: uniqueBatch.map((a) => ({
          normalizedHeadline: a.normalizedHeadline,
          'source.name': a.source.name
        }))
      }
    ]
  })
    .select('_id articleId canonicalUrl normalizedHeadline source.name publishedAt eventOccurredAt')
    .lean();

  const existingById = new Map();
  const existingByUrl = new Map();
  const existingByHeadline = new Map();

  for (const doc of existingDocs) {
    if (doc.articleId) existingById.set(doc.articleId, doc);
    if (doc.canonicalUrl) existingByUrl.set(doc.canonicalUrl, doc);
    if (doc.normalizedHeadline && doc.source?.name) {
      existingByHeadline.set(`${doc.normalizedHeadline}::${doc.source.name}`, doc);
    }
  }

  const now = new Date();
  const operations = [];
  const insertedDocs = [];
  let insertedCount = 0;
  let updatedCount = 0;
  let skippedDuplicates = 0;

  for (const article of uniqueBatch) {
    const match = existingById.get(article.articleId)
      || existingByUrl.get(article.canonicalUrl)
      || existingByHeadline.get(`${article.normalizedHeadline}::${article.source.name}`);

    if (match) {
      // Already stored: update sync timestamp & trend score without altering original publishedAt or duplicating
      operations.push({
        updateOne: {
          filter: { _id: match._id },
          update: {
            $set: {
              lastSyncedAt: now,
              trendScore: article.trendScore,
              breaking: article.breaking,
              ...(article.eventOccurredAt && !match.eventOccurredAt
                ? {
                  eventOccurredAt: article.eventOccurredAt,
                  eventDateConfidence: article.eventDateConfidence,
                  eventDateSource: article.eventDateSource
                }
                : {})
            }
          }
        }
      });
      updatedCount += 1;
      skippedDuplicates += 1;
    } else {
      const docToInsert = {
        ...article,
        firstIngestedAt: now,
        lastSyncedAt: now
      };
      operations.push({
        insertOne: {
          document: docToInsert
        }
      });
      insertedDocs.push(docToInsert);
      insertedCount += 1;
    }
  }

  if (operations.length) {
    await Article.bulkWrite(operations, { ordered: false }).catch((err) => {
      // Only swallow 11000 duplicate-key collisions; rethrow genuine write/validation failures.
      const onlyDupes = err?.code === 11000
        || (Array.isArray(err?.writeErrors) && err.writeErrors.length > 0 && err.writeErrors.every((we) => we.code === 11000));
      if (!onlyDupes) throw err;
    });
    await clusterArticlesIntoEvents(uniqueBatch).catch(() => {});
    if (env.nodeEnv !== 'test' && insertedDocs.length > 0) {
      notifySubscribersForNewArticles(insertedDocs).catch(() => {});
    }
  }

  return {
    insertedCount,
    updatedCount,
    skippedDuplicates: articles.length - uniqueBatch.length + skippedDuplicates,
    persistedCount: insertedCount + updatedCount
  };
}

export async function persistEvents(events = []) {
  if (!databaseReady() || !events.length) return { persistedEvents: 0 };
  const operations = events.map((ev) => ({
    updateOne: {
      filter: { eventUri: ev.eventUri },
      update: {
        $set: {
          ...ev,
          eventId: ev.eventId || ev.eventUri,
          eventOccurredAt: ev.eventOccurredAt || ev.eventDate
        },
        $setOnInsert: { firstDetectedAt: new Date() }
      },
      upsert: true
    }
  }));
  await NewsEvent.bulkWrite(operations, { ordered: false }).catch(() => {});
  return { persistedEvents: events.length };
}

async function syncSourcesMetadata(sourceReports) {
  if (!databaseReady() || !sourceReports.length) return;
  const now = new Date();
  const ops = sourceReports.map(({ feed, ok, count, error }) => ({
    updateOne: {
      filter: { sourceId: feed.sourceId },
      update: {
        $set: {
          sourceId: feed.sourceId,
          name: feed.name,
          url: feed.url,
          rssUrl: feed.rssUrl,
          countryCode: feed.countryCode,
          countryName: feed.countryName,
          providerId: 'rss',
          sourceType: feed.sourceType || 'national_press',
          geographicCoverage: feed.geographicCoverage || 'national',
          state: feed.state,
          city: feed.city,
          defaultCategory: feed.defaultCategory,
          language: feed.language,
          updateFrequencyMinutes: feed.updateFrequencyMinutes || 15,
          reliabilityTier: feed.reliabilityTier || 'verified_official_feed',
          accessPermissions: feed.accessPermissions || 'public_rss_summary',
          active: true,
          lastFetchedAt: now,
          lastError: ok ? '' : (error || 'Fetch error')
        },
        ...(ok ? { $inc: { articleCount: count } } : {})
      },
      upsert: true
    }
  }));
  await NewsSource.bulkWrite(ops, { ordered: false });
}

export async function syncNews({ trigger = 'manual', force = false } = {}) {
  if (!databaseReady()) {
    return {
      ok: false,
      blocked: true,
      message: 'MongoDB must be connected before news synchronization can run.'
    };
  }

  if (trigger === 'manual' && !force) {
    const elapsedSec = (Date.now() - lastManualSyncAt) / 1000;
    if (lastManualSyncAt > 0 && elapsedSec < env.refreshCooldownSeconds) {
      const retryAfterSeconds = Math.ceil(env.refreshCooldownSeconds - elapsedSec);
      return {
        ok: false,
        rateLimited: true,
        retryAfterSeconds,
        message: `Please wait ${retryAfterSeconds}s before refreshing again to respect provider rate limits.`
      };
    }
  }

  if (activeSyncPromise) {
    return activeSyncPromise;
  }

  if (trigger === 'manual') lastManualSyncAt = Date.now();

  activeSyncPromise = (async () => {
    const startedAt = new Date();
    await ensureProviderStatuses();

    const job = await SyncJob.create({
      trigger,
      status: 'running',
      startedAt,
      providersUsed: []
    });

    const collected = [];
    const errors = [];
    const providersUsed = [];

    try {
      // 1. Official Publisher RSS Feeds (no API key required)
      if (env.enableRssIngestion) {
        providersUsed.push('rss');
        try {
          const rssRes = await withRetry(() => fetchAllRssFeeds({ perFeedLimit: 10 }), 1);
          collected.push(...rssRes.articles);
          errors.push(...rssRes.errors);
          await syncSourcesMetadata(rssRes.sourceReports);
          await recordProviderOutcome('rss', {
            ok: rssRes.articles.length > 0,
            count: rssRes.articles.length,
            errorMessage: rssRes.errors[0]?.message || '',
            requests: OFFICIAL_RSS_FEEDS.length
          });
        } catch (err) {
          errors.push({ provider: 'rss', source: 'all', message: err.message });
          await recordProviderOutcome('rss', { ok: false, errorMessage: err.message, requests: 1 });
        }
      }

      // Keyed APIs respect daily rate-limit budgets: run on manual/startup, or hourly on scheduled ticks
      const keyedCooldownMs = 60 * 60 * 1000;
      const shouldSyncKeyed = async (providerId) => {
        if (trigger === 'manual' || trigger === 'startup') return true;
        const statusDoc = await ProviderStatus.findOne({ providerId }).lean();
        if (!statusDoc) return true;
        if (statusDoc.dailyLimit > 0 && statusDoc.requestsToday >= Math.max(1, statusDoc.dailyLimit - 20)) return false;
        if (!statusDoc.lastSuccessAt) return true;
        return (Date.now() - new Date(statusDoc.lastSuccessAt).getTime()) >= keyedCooldownMs;
      };

      // 2. NewsAPI.ai / Event Registry (if key configured)
      if (env.newsApiAiKey && await shouldSyncKeyed('eventregistry')) {
        providersUsed.push('eventregistry');
        try {
          const erRes = await withRetry(() => eventRegistryProvider.fetchArticles({ category: 'World', count: 15 }), 1);
          collected.push(...(erRes.articles || []));
          await recordProviderOutcome('eventregistry', { ok: true, count: (erRes.articles || []).length, requests: 1 });
        } catch (err) {
          errors.push({ provider: 'eventregistry', source: 'eventregistry.org', message: err.message });
          await recordProviderOutcome('eventregistry', { ok: false, errorMessage: err.message, requests: 1 });
        }
      }

      // 3. Guardian Open Platform (if key configured)
      if (env.guardianApiKey && await shouldSyncKeyed('guardian')) {
        providersUsed.push('guardian');
        try {
          const guardianItems = await withRetry(() => fetchFromGuardian({ category: 'World' }), 1);
          collected.push(...guardianItems);
          await recordProviderOutcome('guardian', { ok: true, count: guardianItems.length, requests: 1 });
        } catch (err) {
          errors.push({ provider: 'guardian', source: 'content.guardianapis.com', message: err.message });
          await recordProviderOutcome('guardian', { ok: false, errorMessage: err.message, requests: 1 });
        }
      }

      // 3. GNews API (if key configured)
      if (env.gnewsApiKey && await shouldSyncKeyed('gnews')) {
        providersUsed.push('gnews');
        try {
          const gnewsItems = await withRetry(() => fetchFromGnews({ category: 'All', live: true }), 1);
          collected.push(...gnewsItems);
          await recordProviderOutcome('gnews', { ok: true, count: gnewsItems.length, requests: 1, statusCode: 200 });
        } catch (err) {
          errors.push({ provider: 'gnews', source: 'gnews.io', message: err.message });
          await recordProviderOutcome('gnews', { ok: false, errorMessage: err.message, requests: 1, statusCode: err.statusCode || null });
        }
      }

      // 4. AllNewsAPI (if key configured, respects 50 req/day quota)
      if (env.allNewsApiKey && await shouldSyncKeyed('allnewsapi')) {
        providersUsed.push('allnewsapi');
        try {
          const allNewsRes = await withRetry(() => allNewsApiProvider.fetchArticles({ category: 'World', live: true, limit: 10 }), 1);
          collected.push(...(allNewsRes.articles || []));
          await recordProviderOutcome('allnewsapi', { ok: true, count: (allNewsRes.articles || []).length, requests: 1, statusCode: 200 });
        } catch (err) {
          errors.push({ provider: 'allnewsapi', source: 'api.allnewsapi.com', message: err.message });
          await recordProviderOutcome('allnewsapi', { ok: false, errorMessage: err.message, requests: 1, statusCode: err.statusCode || null });
        }
      }

      // 5. World News API (if key configured, respects 50 points/day quota)
      if (env.worldNewsApiKey && await shouldSyncKeyed('worldnewsapi')) {
        providersUsed.push('worldnewsapi');
        try {
          const wnaRes = await withRetry(() => worldNewsApiProvider.fetchArticles({ category: 'World', live: true, limit: 10 }), 1);
          collected.push(...(wnaRes.articles || []));
          await recordProviderOutcome('worldnewsapi', { ok: true, count: (wnaRes.articles || []).length, requests: 1, statusCode: 200, quotaRemaining: wnaRes.quotaLeft });
        } catch (err) {
          errors.push({ provider: 'worldnewsapi', source: 'api.worldnewsapi.com', message: err.message });
          await recordProviderOutcome('worldnewsapi', { ok: false, errorMessage: err.message, requests: 1, statusCode: err.statusCode || null });
        }
      }

      // 6. NewsCatcher API v3 (if key configured)
      if (env.newscatcherApiKey && await shouldSyncKeyed('newscatcher')) {
        providersUsed.push('newscatcher');
        try {
          const ncRes = await withRetry(() => newscatcherProvider.fetchArticles({ category: 'World', live: true, limit: 15 }), 1);
          collected.push(...(ncRes.articles || []));
          await recordProviderOutcome('newscatcher', { ok: true, count: (ncRes.articles || []).length, requests: 1, statusCode: 200 });
        } catch (err) {
          errors.push({ provider: 'newscatcher', source: 'v3-api.newscatcherapi.com', message: err.message });
          await recordProviderOutcome('newscatcher', { ok: false, errorMessage: err.message, requests: 1, statusCode: err.statusCode || null });
        }
      }

      // 5. NewsAPI.org (if key configured)
      if (env.newsApiKey && await shouldSyncKeyed('newsapi')) {
        providersUsed.push('newsapi');
        try {
          const newsApiItems = await withRetry(() => fetchFromNewsApi({ category: 'All', live: true }), 1);
          collected.push(...newsApiItems);
          await recordProviderOutcome('newsapi', { ok: true, count: newsApiItems.length, requests: 1, statusCode: 200 });
        } catch (err) {
          errors.push({ provider: 'newsapi', source: 'newsapi.org', message: err.message });
          await recordProviderOutcome('newsapi', { ok: false, errorMessage: err.message, requests: 1, statusCode: err.statusCode || null });
        }
      }

      const persistStats = await persistNormalizedArticles(collected);
      const finishedAt = new Date();
      const status = collected.length === 0 && errors.length > 0
        ? 'failed'
        : errors.length > 0
          ? 'partial'
          : 'completed';

      job.status = status;
      job.finishedAt = finishedAt;
      job.durationMs = finishedAt.getTime() - startedAt.getTime();
      job.providersUsed = providersUsed;
      job.fetchedCount = collected.length;
      job.insertedCount = persistStats.insertedCount;
      job.updatedCount = persistStats.updatedCount;
      job.skippedDuplicates = persistStats.skippedDuplicates;
      job.providerErrors = errors.slice(0, 20);
      await job.save();

      if (env.newsApiAiKey) {
        eventRegistryProvider.fetchUsage()
          .then(async (usage) => {
            await ProviderStatus.updateOne(
              { providerId: 'eventregistry' },
              { $set: { availableTokens: usage.availableTokens, usedTokens: usage.usedTokens } }
            );
          })
          .catch(() => {});
      }

      const payload = {
        ok: status !== 'failed',
        job: job.toObject(),
        providers: await ProviderStatus.find().sort({ configured: -1, providerId: 1 }).lean(),
        message: status === 'failed'
          ? 'Synchronization failed across configured providers; previously stored articles remain available.'
          : `Synchronized ${persistStats.insertedCount} new and ${persistStats.updatedCount} existing articles.`
      };
      newsEvents.emit('sync', {
        trigger,
        insertedCount: persistStats.insertedCount,
        updatedCount: persistStats.updatedCount,
        lastUpdatedAt: finishedAt.toISOString()
      });
      return payload;
    } catch (fatal) {
      job.status = 'failed';
      job.finishedAt = new Date();
      job.providerErrors = [{ provider: 'pipeline', source: 'syncNews', message: fatal.message }];
      await job.save().catch(() => {});
      throw fatal;
    } finally {
      activeSyncPromise = null;
    }
  })();

  return activeSyncPromise;
}

export async function getSyncStatusSummary() {
  if (!databaseReady()) {
    return {
      databaseConnected: false,
      liveDataAvailable: false,
      historicalArchiveConnected: Boolean(env.newsApiAiKey),
      historicalArchiveMessage: env.newsApiAiKey
        ? 'NewsAPI.ai / Event Registry connected for extended 10-year historical retrieval.'
        : 'Historical archive provider is not connected. Configure NEWSAPI_AI_API_KEY on the backend to enable extended historical news search.',
      totalArticles: 0,
      lastSync: null,
      recentJobs: [],
      syncInProgress: false
    };
  }

  const [totalArticles, latestRealArticle, latestJob, recentJobs] = await Promise.all([
    Article.countDocuments({ isDemo: { $ne: true } }),
    Article.findOne({ isDemo: { $ne: true } }).sort({ lastSyncedAt: -1 }).select('lastSyncedAt publishedAt').lean(),
    SyncJob.findOne().sort({ startedAt: -1 }).lean(),
    SyncJob.find().sort({ startedAt: -1 }).limit(5).lean()
  ]);

  return {
    databaseConnected: true,
    liveDataAvailable: totalArticles > 0,
    historicalArchiveConnected: Boolean(env.newsApiAiKey),
    historicalArchiveMessage: env.newsApiAiKey
      ? 'NewsAPI.ai / Event Registry connected for extended 10-year historical retrieval.'
      : 'Historical archive provider is not connected. Configure NEWSAPI_AI_API_KEY on the backend to enable extended historical news search.',
    totalArticles,
    lastUpdatedAt: latestJob?.finishedAt || latestRealArticle?.lastSyncedAt || null,
    lastSync: latestJob,
    recentJobs,
    syncInProgress: Boolean(activeSyncPromise),
    cooldownSeconds: env.refreshCooldownSeconds,
    syncIntervalMinutes: env.syncIntervalMinutes
  };
}

/**
 * Poll NewsAPI.ai minuteStreamArticles using persisted stream cursors
 * (`recentActivityArticlesNewsUpdatesAfterUri` and `recentActivityArticlesBlogUpdatesAfterUri`).
 */
export async function syncMinuteStream() {
  if (!env.newsApiAiKey || !databaseReady()) {
    return { ok: false, skipped: true, reason: !env.newsApiAiKey ? 'NEWSAPI_AI_API_KEY unconfigured' : 'MongoDB disconnected' };
  }

  await ensureProviderStatuses();
  const statusDoc = await ProviderStatus.findOne({ providerId: 'eventregistry' }).lean();
  const newsUri = statusDoc?.streamCursor?.newsUri || '';
  const blogUri = statusDoc?.streamCursor?.blogUri || '';

  try {
    const streamRes = await eventRegistryProvider.fetchMinuteStream({
      newsUpdatesAfterUri: newsUri || undefined,
      blogUpdatesAfterUri: blogUri || undefined,
      updatesAfterMinsAgo: 5,
      count: 50
    });

    const persistStats = await persistNormalizedArticles(streamRes.articles || []);
    const updates = {
      'streamCursor.newsUri': streamRes.newestUri?.news || newsUri,
      'streamCursor.blogUri': streamRes.newestUri?.blog || blogUri
    };

    try {
      const usage = await eventRegistryProvider.fetchUsage();
      if (usage.availableTokens !== null) updates.availableTokens = usage.availableTokens;
      if (usage.usedTokens !== null) updates.usedTokens = usage.usedTokens;
    } catch {
      // Usage lookup is optional
    }

    await ProviderStatus.updateOne({ providerId: 'eventregistry' }, { $set: updates });
    await recordProviderOutcome('eventregistry', {
      ok: true,
      count: streamRes.articles?.length || 0,
      requests: 1
    });

    if (persistStats.insertedCount > 0 || persistStats.updatedCount > 0) {
      newsEvents.emit('sync', {
        trigger: 'minute_stream',
        insertedCount: persistStats.insertedCount,
        updatedCount: persistStats.updatedCount,
        lastUpdatedAt: new Date().toISOString()
      });
    }

    return {
      ok: true,
      fetchedCount: streamRes.articles?.length || 0,
      insertedCount: persistStats.insertedCount,
      updatedCount: persistStats.updatedCount,
      skippedDuplicates: persistStats.skippedDuplicates,
      newestUri: streamRes.newestUri
    };
  } catch (err) {
    await recordProviderOutcome('eventregistry', {
      ok: false,
      errorMessage: err.message,
      requests: 1
    });
    return {
      ok: false,
      error: err.message,
      state: err.state || 'PROVIDER_UNAVAILABLE'
    };
  }
}

function mapStatusState(doc, snap) {
  if (!doc.configured) return 'DISCONNECTED';
  if (snap?.lastErrorState === 'AUTHENTICATION_ERROR' || doc.status === 'auth_error') return 'AUTHENTICATION_ERROR';
  if (snap?.circuitState === 'open' && snap?.lastErrorState === 'PROVIDER_QUOTA_EXCEEDED') return 'QUOTA_EXCEEDED';
  if (snap?.circuitState === 'open' && snap?.lastErrorState === 'RATE_LIMITED') return 'RATE_LIMITED';
  if (doc.status === 'healthy') return 'CONNECTED';
  if (doc.status === 'rate_limited') return 'RATE_LIMITED';
  const msg = String(doc.lastErrorMessage || '').toLowerCase();
  if (/401|invalid api|invalid value|x-api-token|authentication/.test(msg)) return 'AUTHENTICATION_ERROR';
  if (/quota|tokens|402|points/.test(msg)) return 'QUOTA_EXCEEDED';
  if (/426|upgrade your plan|free plan|look back|subscription tier/.test(msg)) return 'PLAN_RESTRICTED';
  if (/403/.test(msg)) return 'AUTHENTICATION_ERROR';
  if (/timeout|econn|503|unavailable/.test(msg)) return 'PROVIDER_UNAVAILABLE';
  return 'PARTIALLY_AVAILABLE';
}

function mapAuthenticationStatus(doc, snap) {
  if (!doc.configured) return 'NOT_CONFIGURED';
  if (doc.kind === 'rss') return 'NOT_REQUIRED';
  if (doc.status === 'auth_error' || snap?.lastErrorState === 'AUTHENTICATION_ERROR' || /401|invalid.*token|invalid api key/i.test(String(doc.lastErrorMessage || ''))) {
    return 'INVALID_OR_REJECTED';
  }
  if (doc.lastSuccessAt || snap?.lastSuccessAt) return 'VERIFIED';
  return 'CONFIGURED_UNVERIFIED';
}

function mapRateLimitStatus(doc, snap) {
  if (!doc.configured) return 'NOT_APPLICABLE';
  if (snap?.circuitState === 'open' && (snap?.lastErrorState === 'RATE_LIMITED' || snap?.lastErrorState === 'PROVIDER_QUOTA_EXCEEDED')) {
    return 'COOLING_DOWN';
  }
  if (doc.status === 'rate_limited') return 'RATE_LIMITED';
  if (doc.dailyLimit > 0 && doc.requestsToday >= doc.dailyLimit) return 'DAILY_LIMIT_REACHED';
  return 'OK';
}

const CAPABILITY_META = {
  rss: { earliestAvailableDate: null, maxResultsPerRequest: 15, supportedLanguages: ['en'], countryFilter: 'feed_regional', categoryFilter: true, dateFilter: false, subscriptionRestrictions: 'Live RSS/Atom feeds (retains history from ingestion onward).' },
  eventregistry: { earliestAvailableDate: '2014-01-01', maxResultsPerRequest: 50, supportedLanguages: ['multilingual'], countryFilter: 'location_uri', categoryFilter: true, dateFilter: true, subscriptionRestrictions: 'Token-billed account; requires NEWSAPI_AI_API_KEY.' },
  worldnewsapi: { earliestAvailableDate: 'rolling_30d_free', maxResultsPerRequest: 20, supportedLanguages: ['multilingual'], countryFilter: 'source-country', categoryFilter: true, dateFilter: true, subscriptionRestrictions: 'Free plan: 50 points/day, 30-day archive window (since 2022 on paid plans).' },
  allnewsapi: { earliestAvailableDate: 'rolling_30d_free', maxResultsPerRequest: 5, supportedLanguages: ['en'], countryFilter: 'keyword_free_tier', categoryFilter: 'keyword_free_tier', dateFilter: true, subscriptionRestrictions: 'Free plan: 50 req/day, max 5 items/req, 30-day window.' },
  gnews: { earliestAvailableDate: 'rolling_30d_free', maxResultsPerRequest: 10, supportedLanguages: ['multilingual'], countryFilter: 'supported_71_countries', categoryFilter: true, dateFilter: true, subscriptionRestrictions: 'Free plan: 100 req/day, 12h delay, 30-day window (since 2020 on paid plans).' },
  newsapi: { earliestAvailableDate: 'rolling_30d_free', maxResultsPerRequest: 20, supportedLanguages: ['multilingual'], countryFilter: 'top_headlines_subset', categoryFilter: true, dateFilter: '30d_max', subscriptionRestrictions: 'Developer plan: 100 req/day, 24h delay, ~30-day lookback, HTTP 426 on older dates.' },
  newscatcher: { earliestAvailableDate: null, maxResultsPerRequest: 50, supportedLanguages: ['multilingual'], countryFilter: 'countries_array', categoryFilter: 'keyword_search', dateFilter: true, subscriptionRestrictions: 'Requires valid active NewsCatcher v3 x-api-token.' },
  mediastack: { earliestAvailableDate: 'rolling_5y_paid', maxResultsPerRequest: 50, supportedLanguages: ['multilingual'], countryFilter: 'countries', categoryFilter: true, dateFilter: true, subscriptionRestrictions: 'Requires active Mediastack plan (not included in Aviationstack APILayer key).' },
  guardian: { earliestAvailableDate: '1999-01-01', maxResultsPerRequest: 20, supportedLanguages: ['en'], countryFilter: 'keyword_section', categoryFilter: true, dateFilter: true, subscriptionRestrictions: 'Non-commercial Guardian archive; requires GUARDIAN_API_KEY.' },
  apilayer_aviationstack: { earliestAvailableDate: null, maxResultsPerRequest: 10, supportedLanguages: ['en'], countryFilter: 'airport_iata', categoryFilter: false, dateFilter: false, subscriptionRestrictions: 'Free plan: 100 req/month live airport telemetry (not news articles).' }
};

function enrichProviderDoc(doc) {
  const snap = getProviderResilienceSnapshot(doc.providerId);
  const statusState = mapStatusState(doc, snap);
  const dailyRemaining = doc.dailyLimit > 0 ? Math.max(0, doc.dailyLimit - (doc.requestsToday || 0)) : null;
  const quotaRemaining = typeof snap.quotaRemaining === 'number'
    ? snap.quotaRemaining
    : (typeof doc.quotaRemaining === 'number' ? doc.quotaRemaining : dailyRemaining);

  return {
    ...doc,
    statusState,
    authenticationStatus: mapAuthenticationStatus(doc, snap),
    rateLimitStatus: mapRateLimitStatus(doc, snap),
    lastHttpStatus: snap.lastHttpStatus ?? doc.lastHttpStatus ?? null,
    quotaRemaining,
    lastSuccessfulCountry: snap.lastSuccessfulCountry || doc.lastSuccessfulCountry || null,
    lastSuccessfulCountryAt: snap.lastSuccessfulCountryAt || doc.lastSuccessfulCountryAt || null,
    circuitState: snap.circuitState,
    cooldownUntil: snap.cooldownUntil,
    cooldownReason: snap.cooldownReason,
    cacheHits: snap.cacheHits,
    deduplicatedCalls: snap.deduplicatedCalls,
    capabilities: CAPABILITY_META[doc.providerId] || {}
  };
}

export async function getProvidersSummary() {
  if (!databaseReady()) {
    return [
      { providerId: 'rss', name: 'Official Publisher RSS Feeds', kind: 'rss', configured: env.enableRssIngestion, status: 'unconfigured' },
      { ...eventRegistryProviderMeta, configured: Boolean(env.newsApiAiKey), status: 'unconfigured' },
      { ...newscatcherProviderMeta, configured: Boolean(env.newscatcherApiKey), status: 'unconfigured' },
      { ...allNewsApiProviderMeta, configured: Boolean(env.allNewsApiKey), status: 'unconfigured' },
      { ...worldNewsApiProviderMeta, configured: Boolean(env.worldNewsApiKey), status: 'unconfigured' },
      { ...mediastackProviderMeta, configured: Boolean(env.mediastackApiKey), status: 'unconfigured' },
      { ...aviationstackProviderMeta, configured: Boolean(env.apiLayerKey), status: 'unconfigured' },
      { ...guardianProviderMeta, configured: Boolean(env.guardianApiKey), status: 'unconfigured' },
      { ...gnewsProviderMeta, configured: Boolean(env.gnewsApiKey), status: 'unconfigured' },
      { ...newsApiProviderMeta, configured: Boolean(env.newsApiKey), status: 'unconfigured' }
    ].map(enrichProviderDoc);
  }
  const docs = await ensureProviderStatuses();
  return docs.map(enrichProviderDoc);
}

export async function getSourcesSummary() {
  if (!databaseReady()) {
    return OFFICIAL_RSS_FEEDS.map((f) => ({
      sourceId: f.sourceId,
      name: f.name,
      url: f.url,
      countryCode: f.countryCode,
      countryName: f.countryName,
      providerId: 'rss',
      defaultCategory: f.defaultCategory,
      active: true
    }));
  }
  return NewsSource.find({ active: true }).sort({ countryName: 1, name: 1 }).lean();
}
