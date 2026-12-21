import mongoose from 'mongoose';
import { Article } from '../models/Article.js';
import { NewsEvent } from '../models/NewsEvent.js';
import { ProviderStatus } from '../models/ProviderStatus.js';
import { databaseReady } from '../config/database.js';
import { env, getTenYearCutoffIso } from '../config/env.js';
import { getCountry } from '../data/countries.js';
import { fetchFromGnews } from '../providers/gnewsAdapter.js';
import { fetchFromNewsApi } from '../providers/newsApiAdapter.js';
import { fetchFromGuardian } from '../providers/guardianAdapter.js';
import { eventRegistryProvider } from '../providers/eventRegistryAdapter.js';
import { newscatcherProvider } from '../providers/newscatcherAdapter.js';
import { allNewsApiProvider } from '../providers/allNewsApiAdapter.js';
import { worldNewsApiProvider } from '../providers/worldNewsApiAdapter.js';
import { mediastackProvider } from '../providers/mediastackAdapter.js';
import { ProviderError, RESPONSE_STATES } from '../providers/providerStates.js';
import {
  persistEvents,
  persistNormalizedArticles,
  recordProviderOutcome,
  syncNews
} from './ingestionService.js';
import { clearPriorityFeedCache } from './priorityFeedService.js';
import {
  dateRangeToUtcBounds,
  formatDateInTimeZone,
  resolveTimeZone,
  shiftIsoDate
} from '../utils/timezone.js';

const BREAKING_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const ON_DEMAND_TTL_MS = 10 * 60 * 1000;
const COUNTRY_FETCH_TTL_MS = 30 * 60 * 1000;
const HISTORICAL_REFRESH_COOLDOWN_MS = 120 * 1000;
const HISTORICAL_QUERY_CACHE_TTL_MS = 30 * 60 * 1000;

const MAX_MAP_CACHE = 250;
function boundedSet(map, key, value) {
  if (map.size >= MAX_MAP_CACHE && !map.has(key)) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

const onDemandCache = new Map();
const onDemandMemQuota = new Map();

export function resetOnDemandQuotaForTests() {
  onDemandMemQuota.clear();
  onDemandCache.clear();
  historicalQueryCache.clear();
  eventFetchCache.clear();
}

/**
 * Enforces a global daily cap per external provider for anonymous/on-demand searches
 * and page views so unauthenticated traffic cannot drain paid API quotas.
 * Returns true if the call is allowed, false if MongoDB-only fallback must be used.
 */
export async function consumeOnDemandQuota(providerId, { limit = env.onDemandDailyLimit, bypass = false } = {}) {
  if (bypass) return true;
  if (!Number.isFinite(limit) || limit <= 0) return false;
  const today = formatDateInTimeZone(new Date(), 'UTC');

  if (databaseReady()) {
    try {
      await ProviderStatus.updateOne(
        { providerId, onDemandQuotaDate: { $ne: today } },
        {
          $set: { onDemandQuotaDate: today, onDemandRequestsToday: 0 },
          $setOnInsert: { name: providerId, kind: 'aggregator_api' }
        },
        { upsert: true }
      ).catch(() => {});
      const updated = await ProviderStatus.findOneAndUpdate(
        { providerId, onDemandQuotaDate: today, onDemandRequestsToday: { $lt: limit } },
        { $inc: { onDemandRequestsToday: 1 } },
        { returnDocument: 'after' }
      ).lean();
      return Boolean(updated);
    } catch {
      // Fall through to in-memory cap rather than permitting unbounded upstream spend
    }
  }

  const key = `${providerId}::${today}`;
  const used = onDemandMemQuota.get(key) || 0;
  if (used >= limit) return false;
  boundedSet(onDemandMemQuota, key, used + 1);
  return true;
}

function quotaExhaustedDiag(providerId, providerName) {
  return {
    providerId,
    providerName,
    state: RESPONSE_STATES.RATE_LIMITED,
    statusCode: 429,
    message: 'Daily on-demand query budget reached; serving stored MongoDB articles.'
  };
}
const countryFetchCache = new Map();
const historicalRefreshCache = new Map();
const historicalQueryCache = new Map();
const eventFetchCache = new Map();

export function clearHistoricalCaches() {
  onDemandCache.clear();
  countryFetchCache.clear();
  historicalQueryCache.clear();
  eventFetchCache.clear();
  clearPriorityFeedCache();
}

function hasKeyedProvider() {
  return Boolean(env.newsApiAiKey || env.worldNewsApiKey || env.mediastackApiKey || env.allNewsApiKey || env.newscatcherApiKey || env.gnewsApiKey || env.newsApiKey || env.guardianApiKey);
}

function toDiagnostic(err, fallbackProviderId, fallbackProviderName) {
  if (err instanceof ProviderError) {
    return {
      providerId: err.providerId,
      providerName: err.providerName,
      state: err.state,
      statusCode: err.statusCode,
      message: err.message
    };
  }
  return {
    providerId: fallbackProviderId,
    providerName: fallbackProviderName,
    state: RESPONSE_STATES.PROVIDER_UNAVAILABLE,
    statusCode: err?.statusCode || 503,
    message: err?.message || 'Provider unavailable.'
  };
}

function pickPrimaryFailureState(diagnostics = []) {
  const priority = [
    RESPONSE_STATES.AUTHENTICATION_ERROR,
    RESPONSE_STATES.PROVIDER_QUOTA_EXCEEDED,
    RESPONSE_STATES.RATE_LIMITED,
    RESPONSE_STATES.PLAN_RESTRICTION,
    RESPONSE_STATES.INVALID_REQUEST,
    RESPONSE_STATES.PROVIDER_UNAVAILABLE
  ];
  for (const state of priority) {
    const match = diagnostics.find((d) => d.state === state);
    if (match) return match;
  }
  return diagnostics[0] || null;
}

/**
 * Queries configured providers in capability-aware order, returning both articles/events
 * and structured per-provider diagnostics (never masking 426/429/401 as empty results).
 */
async function fetchFromConfiguredProviders({
  country,
  startIso,
  endIso,
  query,
  category = 'All',
  language = 'en',
  dateMode = 'published',
  live = true,
  scope = 'all',
  page = 1,
  limit = 20,
  minCombined = 6,
  bypassOnDemandCap = false
}) {
  const combinedArticles = [];
  const combinedEvents = [];
  const usedProviders = [];
  const diagnostics = [];

  const recentWindowStartIso = shiftIsoDate(formatDateInTimeZone(new Date(), 'UTC'), -30);
  const isOlderThanRecentWindow = Boolean(startIso && startIso < recentWindowStartIso);

  // 1. NewsAPI.ai / Event Registry (primary 10-year historical & event provider since 2014)
  if (env.newsApiAiKey) {
    if (!(await consumeOnDemandQuota('eventregistry', { bypass: bypassOnDemandCap }))) {
      diagnostics.push(quotaExhaustedDiag('eventregistry', 'NewsAPI.ai (Event Registry)'));
    } else try {
      if (dateMode === 'event') {
        const erEvents = await eventRegistryProvider.fetchEvents({ country, startIso, endIso, query, category, page, count: 10 });
        combinedEvents.push(...(erEvents.events || []));
        combinedArticles.push(...(erEvents.articles || []));
        usedProviders.push('NewsAPI.ai (Event Registry)');
        diagnostics.push({ providerId: 'eventregistry', providerName: 'NewsAPI.ai (Event Registry)', state: (erEvents.articles?.length ? RESPONSE_STATES.SUCCESS_WITH_RESULTS : RESPONSE_STATES.SUCCESS_NO_RESULTS), statusCode: 200, count: erEvents.articles?.length || 0 });
        await recordProviderOutcome('eventregistry', { ok: true, count: erEvents.articles?.length || 0, requests: 1 });
      } else {
        const erRes = await eventRegistryProvider.fetchArticles({ country, startIso, endIso, query, category, language, scope, page, count: limit });
        combinedArticles.push(...(erRes.articles || []));
        usedProviders.push('NewsAPI.ai (Event Registry)');
        diagnostics.push({ providerId: 'eventregistry', providerName: 'NewsAPI.ai (Event Registry)', state: (erRes.articles?.length ? RESPONSE_STATES.SUCCESS_WITH_RESULTS : RESPONSE_STATES.SUCCESS_NO_RESULTS), statusCode: 200, count: erRes.articles?.length || 0 });
        await recordProviderOutcome('eventregistry', { ok: true, count: erRes.articles?.length || 0, requests: 1 });
      }
    } catch (err) {
      const diag = toDiagnostic(err, 'eventregistry', 'NewsAPI.ai (Event Registry)');
      diagnostics.push(diag);
      await recordProviderOutcome('eventregistry', { ok: false, errorMessage: diag.message, requests: 1, statusCode: diag.statusCode });
    }
  } else if (isOlderThanRecentWindow && !env.mediastackApiKey && !env.guardianApiKey) {
    diagnostics.push({
      providerId: 'eventregistry',
      providerName: 'NewsAPI.ai (Event Registry)',
      state: RESPONSE_STATES.PLAN_RESTRICTION,
      statusCode: 503,
      message: 'Historical archive provider is not connected. Configure NEWSAPI_AI_API_KEY on the backend to enable extended historical news search.'
    });
  }

  // 1b. APILayer Mediastack (if explicitly configured for Mediastack, up to 5 years archive)
  if (env.mediastackApiKey && combinedArticles.length < minCombined && env.newsProvider !== 'eventregistry') {
    if (!(await consumeOnDemandQuota('mediastack', { bypass: bypassOnDemandCap }))) {
      diagnostics.push(quotaExhaustedDiag('mediastack', 'APILayer Mediastack'));
    } else try {
      const msRes = await mediastackProvider.fetchArticles({ country, startIso, endIso, query, category, language, scope, page, limit });
      const items = msRes.articles || [];
      combinedArticles.push(...items);
      usedProviders.push('APILayer Mediastack');
      diagnostics.push({ providerId: 'mediastack', providerName: 'APILayer Mediastack', state: items.length ? RESPONSE_STATES.SUCCESS_WITH_RESULTS : RESPONSE_STATES.SUCCESS_NO_RESULTS, statusCode: 200, count: items.length });
      await recordProviderOutcome('mediastack', { ok: true, count: items.length, requests: 1, statusCode: 200, countryCode: country?.code || null });
    } catch (err) {
      const diag = toDiagnostic(err, 'mediastack', 'APILayer Mediastack');
      diagnostics.push(diag);
      await recordProviderOutcome('mediastack', { ok: false, errorMessage: diag.message, requests: 1, statusCode: diag.statusCode });
    }
  }

  // 2. World News API (Free plan: 50 points/day, 30-day archive window — skip >30-day historical queries)
  if (!isOlderThanRecentWindow && env.worldNewsApiKey && combinedArticles.length < minCombined && env.newsProvider !== 'eventregistry') {
    if (!(await consumeOnDemandQuota('worldnewsapi', { bypass: bypassOnDemandCap }))) {
      diagnostics.push(quotaExhaustedDiag('worldnewsapi', 'World News API'));
    } else try {
      const wnaRes = await worldNewsApiProvider.fetchArticles({ country, startIso, endIso, query, category, language, live, scope, page, limit });
      const items = wnaRes.articles || [];
      combinedArticles.push(...items);
      usedProviders.push('World News API');
      diagnostics.push({ providerId: 'worldnewsapi', providerName: 'World News API', state: items.length ? RESPONSE_STATES.SUCCESS_WITH_RESULTS : RESPONSE_STATES.SUCCESS_NO_RESULTS, statusCode: 200, count: items.length });
      await recordProviderOutcome('worldnewsapi', { ok: true, count: items.length, requests: 1, statusCode: 200, countryCode: country?.code || null, quotaRemaining: wnaRes.quotaLeft });
    } catch (err) {
      const diag = toDiagnostic(err, 'worldnewsapi', 'World News API');
      diagnostics.push(diag);
      await recordProviderOutcome('worldnewsapi', { ok: false, errorMessage: diag.message, requests: 1, statusCode: diag.statusCode });
    }
  }

  // 3. AllNewsAPI (Free plan: 50 req/day, 30-day archive window — skip >30-day historical queries)
  if (!isOlderThanRecentWindow && env.allNewsApiKey && combinedArticles.length < minCombined && env.newsProvider !== 'eventregistry') {
    if (!(await consumeOnDemandQuota('allnewsapi', { bypass: bypassOnDemandCap }))) {
      diagnostics.push(quotaExhaustedDiag('allnewsapi', 'AllNewsAPI'));
    } else try {
      const anRes = await allNewsApiProvider.fetchArticles({ country, startIso, endIso, query, category, live, scope, page, limit });
      const items = anRes.articles || [];
      combinedArticles.push(...items);
      usedProviders.push('AllNewsAPI');
      diagnostics.push({ providerId: 'allnewsapi', providerName: 'AllNewsAPI', state: items.length ? RESPONSE_STATES.SUCCESS_WITH_RESULTS : RESPONSE_STATES.SUCCESS_NO_RESULTS, statusCode: 200, count: items.length });
      await recordProviderOutcome('allnewsapi', { ok: true, count: items.length, requests: 1, statusCode: 200, countryCode: country?.code || null });
    } catch (err) {
      const diag = toDiagnostic(err, 'allnewsapi', 'AllNewsAPI');
      diagnostics.push(diag);
      await recordProviderOutcome('allnewsapi', { ok: false, errorMessage: diag.message, requests: 1, statusCode: diag.statusCode });
    }
  }

  // 3. NewsCatcher API v3 (recent window / non-legacy mode when configured)
  if (!isOlderThanRecentWindow && env.newscatcherApiKey && combinedArticles.length < minCombined && env.newsProvider !== 'eventregistry') {
    if (!(await consumeOnDemandQuota('newscatcher', { bypass: bypassOnDemandCap }))) {
      diagnostics.push(quotaExhaustedDiag('newscatcher', 'NewsCatcher API v3'));
    } else try {
      const ncRes = await newscatcherProvider.fetchArticles({ country, startIso, endIso, query, category, language, live, scope, page, limit });
      const items = ncRes.articles || [];
      combinedArticles.push(...items);
      usedProviders.push('NewsCatcher API v3');
      diagnostics.push({ providerId: 'newscatcher', providerName: 'NewsCatcher API v3', state: items.length ? RESPONSE_STATES.SUCCESS_WITH_RESULTS : RESPONSE_STATES.SUCCESS_NO_RESULTS, statusCode: 200, count: items.length });
      await recordProviderOutcome('newscatcher', { ok: true, count: items.length, requests: 1, statusCode: 200, countryCode: country?.code || null });
    } catch (err) {
      const diag = toDiagnostic(err, 'newscatcher', 'NewsCatcher API v3');
      diagnostics.push(diag);
      await recordProviderOutcome('newscatcher', { ok: false, errorMessage: diag.message, requests: 1, statusCode: diag.statusCode });
    }
  }

  // 3. The Guardian Open Platform (deep historical archive since 1999)
  if (env.guardianApiKey && combinedArticles.length < minCombined) {
    if (!(await consumeOnDemandQuota('guardian', { bypass: bypassOnDemandCap }))) {
      diagnostics.push(quotaExhaustedDiag('guardian', 'The Guardian Open Platform'));
    } else try {
      const items = await fetchFromGuardian({ country, startIso, endIso, query, category });
      combinedArticles.push(...items);
      usedProviders.push('The Guardian Open Platform');
      diagnostics.push({ providerId: 'guardian', providerName: 'The Guardian Open Platform', state: items.length ? RESPONSE_STATES.SUCCESS_WITH_RESULTS : RESPONSE_STATES.SUCCESS_NO_RESULTS, statusCode: 200, count: items.length });
      await recordProviderOutcome('guardian', { ok: true, count: items.length, requests: 1, statusCode: 200, countryCode: country?.code || null });
    } catch (err) {
      const diag = toDiagnostic(err, 'guardian', 'The Guardian Open Platform');
      diagnostics.push(diag);
      await recordProviderOutcome('guardian', { ok: false, errorMessage: diag.message, requests: 1, statusCode: diag.statusCode });
    }
  }

  // 4. GNews API v4 (free tier: 30-day window only — do not send >30-day historical queries)
  if (!isOlderThanRecentWindow && env.gnewsApiKey && combinedArticles.length < minCombined && env.newsProvider !== 'eventregistry') {
    if (!(await consumeOnDemandQuota('gnews', { bypass: bypassOnDemandCap }))) {
      diagnostics.push(quotaExhaustedDiag('gnews', 'GNews API v4'));
    } else try {
      const items = await fetchFromGnews({ country, startIso, endIso, query, category, language, live, scope });
      combinedArticles.push(...items);
      usedProviders.push('GNews API v4');
      diagnostics.push({ providerId: 'gnews', providerName: 'GNews API v4', state: items.length ? RESPONSE_STATES.SUCCESS_WITH_RESULTS : RESPONSE_STATES.SUCCESS_NO_RESULTS, statusCode: 200, count: items.length });
      await recordProviderOutcome('gnews', { ok: true, count: items.length, requests: 1, statusCode: 200, countryCode: country?.code || null });
    } catch (err) {
      const diag = toDiagnostic(err, 'gnews', 'GNews API v4');
      diagnostics.push(diag);
      await recordProviderOutcome('gnews', { ok: false, errorMessage: diag.message, requests: 1, statusCode: diag.statusCode });
    }
  }

  // 5. NewsAPI.org v2 (developer tier: 30-day window only — do not send >30-day historical queries)
  if (!isOlderThanRecentWindow && env.newsApiKey && combinedArticles.length < minCombined && env.newsProvider !== 'eventregistry') {
    if (!(await consumeOnDemandQuota('newsapi', { bypass: bypassOnDemandCap }))) {
      diagnostics.push(quotaExhaustedDiag('newsapi', 'NewsAPI.org v2'));
    } else try {
      const items = await fetchFromNewsApi({ country, startIso, endIso, query, category, language, live, scope });
      combinedArticles.push(...items);
      usedProviders.push('NewsAPI.org v2');
      diagnostics.push({ providerId: 'newsapi', providerName: 'NewsAPI.org v2', state: items.length ? RESPONSE_STATES.SUCCESS_WITH_RESULTS : RESPONSE_STATES.SUCCESS_NO_RESULTS, statusCode: 200, count: items.length });
      await recordProviderOutcome('newsapi', { ok: true, count: items.length, requests: 1, statusCode: 200, countryCode: country?.code || null });
    } catch (err) {
      const diag = toDiagnostic(err, 'newsapi', 'NewsAPI.org v2');
      diagnostics.push(diag);
      await recordProviderOutcome('newsapi', { ok: false, errorMessage: diag.message, requests: 1, statusCode: diag.statusCode });
    }
  }

  const errorDiagnostics = diagnostics.filter((d) =>
    ![RESPONSE_STATES.SUCCESS_WITH_RESULTS, RESPONSE_STATES.SUCCESS_NO_RESULTS].includes(d.state)
  );

  return {
    articles: combinedArticles,
    events: combinedEvents,
    providerLabel: usedProviders.join(' + '),
    diagnostics,
    errorDiagnostics
  };
}

const PUBLIC_VISIBILITY_CLAUSE = {
  $or: [{ editorialStatus: { $exists: false } }, { editorialStatus: { $in: ['PUBLISHED', 'UPDATED'] } }]
};

function buildListFilter({ category, query, breaking }) {
  const clauses = [{ isDemo: { $ne: true } }, PUBLIC_VISIBILITY_CLAUSE];
  if (category && category !== 'All') {
    if (category === 'Breaking') {
      const cutoff = new Date(Date.now() - BREAKING_MAX_AGE_MS);
      clauses.push({ publishedAt: { $gte: cutoff } });
      clauses.push({ $or: [{ breaking: true }, { category: 'Breaking' }] });
    } else {
      clauses.push({ category });
    }
  }
  if (breaking) {
    clauses.push({ publishedAt: { $gte: new Date(Date.now() - BREAKING_MAX_AGE_MS) } });
    clauses.push({ breaking: true });
  }
  if (query) clauses.push({ $text: { $search: query } });

  return clauses.length > 1 ? { $and: clauses } : clauses[0];
}

export async function listArticles({ category, query, sort = 'latest', page = 1, limit = 12, breaking = false }) {
  const numericPage = Math.max(1, Number(page) || 1);
  const numericLimit = Math.min(30, Math.max(1, Number(limit) || 12));

  if (!databaseReady()) {
    return {
      articles: [],
      pagination: { page: numericPage, limit: numericLimit, total: 0, pages: 1 },
      mode: 'unavailable',
      responseState: RESPONSE_STATES.PROVIDER_UNAVAILABLE,
      message: 'MongoDB is not connected. Connect MongoDB to access synchronized publisher articles.'
    };
  }

  const filter = buildListFilter({ category, query, breaking });
  const sortBy = sort === 'trending' ? { trendScore: -1, publishedAt: -1 } : { publishedAt: -1 };

  let [articles, total] = await Promise.all([
    Article.find(filter).sort(sortBy).skip((numericPage - 1) * numericLimit).limit(numericLimit).lean(),
    Article.countDocuments(filter)
  ]);

  const canEnrich = numericPage === 1 && total === 0 && hasKeyedProvider() && (Boolean(query) || (category && category !== 'All' && category !== 'Breaking'));
  if (canEnrich) {
    const cacheKey = `${category || 'All'}::${String(query || '').toLowerCase().trim()}`;
    const lastTried = onDemandCache.get(cacheKey) || 0;
    if (Date.now() - lastTried >= ON_DEMAND_TTL_MS) {
      boundedSet(onDemandCache, cacheKey, Date.now());
      const fetched = await fetchFromConfiguredProviders({
        country: null,
        query: query || undefined,
        category: category || 'All',
        live: true,
        scope: 'all'
      });
      if (fetched.articles.length > 0) {
        await persistNormalizedArticles(fetched.articles).catch(() => {});
        [articles, total] = await Promise.all([
          Article.find(filter).sort(sortBy).skip(0).limit(numericLimit).lean(),
          Article.countDocuments(filter)
        ]);
      }
    }
  }

  if (total === 0) {
    return {
      articles: [],
      pagination: { page: numericPage, limit: numericLimit, total: 0, pages: 1 },
      mode: 'unavailable',
      responseState: RESPONSE_STATES.SUCCESS_NO_RESULTS,
      message: 'No matching synchronized publisher articles found. Try refreshing news or clearing filters.'
    };
  }

  return {
    articles,
    pagination: { page: numericPage, limit: numericLimit, total, pages: Math.max(1, Math.ceil(total / numericLimit)) },
    mode: 'live',
    responseState: RESPONSE_STATES.SUCCESS_WITH_RESULTS
  };
}

export async function getArticle(identifier) {
  if (!databaseReady()) return null;

  const query = mongoose.isValidObjectId(identifier)
    ? { $or: [{ slug: identifier }, { _id: identifier }], isDemo: { $ne: true }, $and: [PUBLIC_VISIBILITY_CLAUSE] }
    : { slug: identifier, isDemo: { $ne: true }, ...PUBLIC_VISIBILITY_CLAUSE };

  const article = await Article.findOne(query).lean();
  if (!article) return null;

  const relatedArticles = await Article.find({
    _id: { $ne: article._id },
    isDemo: { $ne: true },
    category: article.category,
    ...PUBLIC_VISIBILITY_CLAUSE
  })
    .sort({ publishedAt: -1 })
    .limit(3)
    .lean();

  return { ...article, relatedArticles };
}

export async function getTrendingArticles() {
  const result = await listArticles({ sort: 'trending', limit: 6 });
  return result.articles;
}

export async function refreshFromProvider() {
  clearHistoricalCaches();
  return syncNews({ trigger: 'manual' });
}

function buildCountryScopeFilter(countryCode, scope) {
  if (!countryCode || countryCode === 'ALL') return null;
  if (scope === 'published_in') {
    return { $or: [{ publisherCountry: countryCode }, { 'source.country': countryCode }] };
  }
  if (scope === 'about') {
    return { $or: [{ aboutCountries: countryCode }, { mentionedCountries: countryCode }, { 'country.code': countryCode }] };
  }
  return {
    $or: [
      { aboutCountries: countryCode },
      { mentionedCountries: countryCode },
      { publisherCountry: countryCode },
      { 'country.code': countryCode }
    ]
  };
}

async function queryStoredExplorerArticles({
  countryCode,
  scope,
  bounds,
  dateMode = 'published',
  category,
  language,
  publisher,
  query,
  sort = 'latest',
  page = 1,
  limit = 12
}) {
  if (!databaseReady()) return { articles: [], events: [], total: 0 };

  const clauses = [{ isDemo: { $ne: true } }, PUBLIC_VISIBILITY_CLAUSE];

  const countryClause = buildCountryScopeFilter(countryCode, scope);
  if (countryClause) clauses.push(countryClause);

  if (language && language !== 'all') {
    clauses.push({ language: String(language).toLowerCase() });
  }

  if (publisher && String(publisher).trim()) {
    const escaped = String(publisher).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(escaped, 'i');
    clauses.push({ $or: [{ 'source.name': rx }, { sourcePublisherNames: rx }] });
  }

  if (bounds?.start && bounds?.end) {
    if (dateMode === 'event') {
      clauses.push({
        eventOccurredAt: { $gte: bounds.start, $lte: bounds.end },
        eventDateConfidence: { $in: ['confirmed', 'inferred'] }
      });
    } else {
      clauses.push({ publishedAt: { $gte: bounds.start, $lte: bounds.end } });
    }
  } else if (dateMode === 'event') {
    clauses.push({ eventDateConfidence: { $in: ['confirmed', 'inferred'] } });
  }

  if (category && category !== 'All') {
    if (category === 'Breaking') {
      clauses.push({ publishedAt: { $gte: new Date(Date.now() - BREAKING_MAX_AGE_MS) } });
      clauses.push({ $or: [{ breaking: true }, { category: 'Breaking' }] });
    } else {
      clauses.push({ category });
    }
  }
  if (query) {
    clauses.push({ $text: { $search: query } });
  }

  const filter = clauses.length > 1 ? { $and: clauses } : clauses[0];
  const dateField = dateMode === 'event' ? 'eventOccurredAt' : 'publishedAt';
  const sortOrder = sort === 'oldest'
    ? { [dateField]: 1 }
    : sort === 'trending'
      ? { trendScore: -1, [dateField]: -1 }
      : { [dateField]: -1 };

  const skip = (page - 1) * limit;
  const eventFilter = dateMode === 'event' && bounds?.start && bounds?.end
    ? {
      ...(countryCode && countryCode !== 'ALL' ? { countryCodes: countryCode } : {}),
      eventDate: { $gte: bounds.start, $lte: bounds.end }
    }
    : null;

  const [articles, total, events] = await Promise.all([
    Article.find(filter).sort(sortOrder).skip(skip).limit(limit).lean(),
    Article.countDocuments(filter),
    eventFilter ? NewsEvent.find(eventFilter).sort({ articleCount: -1, eventDate: -1 }).limit(10).lean() : Promise.resolve([])
  ]);

  return { articles, events, total };
}

/**
 * Combined Country, Scope, Timezone-Aware 10-Year Date/Range, Event vs Published Date Mode,
 * Category, Search, Historical Refresh, and Archive Explorer.
 */
export async function exploreNews({
  countryCode = 'ALL',
  scope = 'all',
  dateMode = 'published',
  preset = 'today',
  date,
  from,
  to,
  tz = 'UTC',
  query = '',
  publisher = '',
  category = 'All',
  language = 'en',
  sort = 'latest',
  page = 1,
  limit = 12,
  refresh = false
}) {
  const timeZone = resolveTimeZone(tz);
  const todayIso = formatDateInTimeZone(new Date(), timeZone);
  const tenYearCutoff = getTenYearCutoffIso();
  const normalizedCode = String(countryCode || 'ALL').toUpperCase();
  const country = normalizedCode === 'ALL'
    ? { code: 'ALL', name: 'All Countries', flag: '🌍', region: 'Global' }
    : getCountry(normalizedCode);

  if (!country) {
    const error = new Error('Choose a valid ISO 3166-1 country code.');
    error.statusCode = 400;
    throw error;
  }

  let effectiveFrom = from || date || null;
  let effectiveTo = to || date || null;

  if (!effectiveFrom && !effectiveTo) {
    if (preset === 'today') {
      effectiveFrom = todayIso;
      effectiveTo = todayIso;
    } else if (preset === 'yesterday') {
      const y = shiftIsoDate(todayIso, -1);
      effectiveFrom = y;
      effectiveTo = y;
    } else if (preset === '7d') {
      effectiveFrom = shiftIsoDate(todayIso, -6);
      effectiveTo = todayIso;
    } else if (preset === '30d') {
      effectiveFrom = shiftIsoDate(todayIso, -29);
      effectiveTo = todayIso;
    }
  }

  if (effectiveTo && effectiveTo > todayIso) {
    const error = new Error('Future dates do not have published news yet.');
    error.statusCode = 400;
    throw error;
  }
  if (effectiveFrom && effectiveTo && effectiveFrom > effectiveTo) {
    const error = new Error('Start date cannot be after end date.');
    error.statusCode = 400;
    throw error;
  }

  if (effectiveFrom && effectiveFrom < tenYearCutoff) {
    return {
      articles: [],
      events: [],
      pagination: { page: 1, limit: Number(limit) || 12, total: 0, pages: 1 },
      country,
      filters: { country: normalizedCode, scope, dateMode, preset, date: date || null, from: effectiveFrom, to: effectiveTo, tz: timeZone, category, query, sort },
      mode: 'unavailable',
      responseState: RESPONSE_STATES.OUTSIDE_ARCHIVE_WINDOW,
      tenYearCutoff,
      provider: 'Archive Policy Guard',
      providerDiagnostics: [],
      live: false,
      isHistorical: true,
      message: `Selected date (${effectiveFrom}) is outside the supported rolling 10-year archive window (${tenYearCutoff} to ${todayIso}).`
    };
  }

  const bounds = (effectiveFrom && effectiveTo)
    ? dateRangeToUtcBounds({ from: effectiveFrom, to: effectiveTo, timeZone })
    : null;

  const recentWindowStartIso = shiftIsoDate(todayIso, -30);
  const isOlderThanRecentWindow = Boolean(effectiveFrom && effectiveFrom < recentWindowStartIso);
  const isHistorical = Boolean((effectiveTo && effectiveTo < todayIso) || preset === 'all');
  const isLiveToday = Boolean(!isHistorical && effectiveFrom === todayIso && effectiveTo === todayIso);
  const numericPage = Math.max(1, Number(page) || 1);
  const numericLimit = Math.min(30, Math.max(1, Number(limit) || 12));

  const providerEndIso = (dateMode === 'event' && effectiveTo)
    ? (shiftIsoDate(effectiveTo, 2) > todayIso ? todayIso : shiftIsoDate(effectiveTo, 2))
    : effectiveTo;

  const queryCacheKey = `${normalizedCode}::${scope}::${dateMode}::${effectiveFrom || 'all'}::${effectiveTo || 'all'}::${timeZone}::${sort}::${category}::${language}::${publisher || ''}::${query}::${numericPage}::${numericLimit}`;

  let activeProviderLabel = 'MongoDB Synchronized Archive';
  let providerDiagnostics = [];
  let errorDiagnostics = [];
  let refreshStats = null;

  if (refresh && (hasKeyedProvider() || isOlderThanRecentWindow)) {
    historicalQueryCache.delete(queryCacheKey);
    const refreshKey = `${normalizedCode}::${effectiveFrom || 'all'}::${effectiveTo || 'all'}::${dateMode}::${category}`;
    const lastRefresh = historicalRefreshCache.get(refreshKey) || 0;
    const elapsed = Date.now() - lastRefresh;

    if (elapsed < HISTORICAL_REFRESH_COOLDOWN_MS) {
      refreshStats = {
        refreshed: false,
        cooldownApplied: true,
        retryAfterSeconds: Math.ceil((HISTORICAL_REFRESH_COOLDOWN_MS - elapsed) / 1000)
      };
    } else {
      boundedSet(historicalRefreshCache, refreshKey, Date.now());
      const fetched = await fetchFromConfiguredProviders({
        country,
        startIso: effectiveFrom,
        endIso: providerEndIso,
        query,
        category,
        language,
        dateMode,
        live: isLiveToday,
        scope,
        page: numericPage,
        limit: numericLimit,
        bypassOnDemandCap: true
      });
      providerDiagnostics = fetched.diagnostics;
      errorDiagnostics = fetched.errorDiagnostics;
      if (fetched.providerLabel) activeProviderLabel = `MongoDB + ${fetched.providerLabel}`;
      if (fetched.events?.length) await persistEvents(fetched.events).catch(() => {});
      if (fetched.articles.length > 0) {
        const persisted = await persistNormalizedArticles(fetched.articles).catch(() => ({ insertedCount: 0, updatedCount: 0, skippedDuplicates: 0 }));
        refreshStats = {
          refreshed: true,
          cooldownApplied: false,
          fetchedCount: fetched.articles.length,
          insertedCount: persisted.insertedCount,
          updatedCount: persisted.updatedCount,
          skippedDuplicates: persisted.skippedDuplicates
        };
      } else {
        refreshStats = {
          refreshed: true,
          cooldownApplied: false,
          fetchedCount: 0,
          insertedCount: 0,
          updatedCount: 0,
          skippedDuplicates: 0
        };
      }
    }
  } else if (isLiveToday && normalizedCode !== 'ALL' && hasKeyedProvider()) {
    const countryKey = `${normalizedCode}::${scope}::${category}::${language}::${publisher || ''}::${dateMode}::${effectiveFrom || 'all'}::${effectiveTo || 'all'}::${query || ''}`;
    const lastCountrySync = countryFetchCache.get(countryKey) || 0;
    if (Date.now() - lastCountrySync >= COUNTRY_FETCH_TTL_MS) {
      boundedSet(countryFetchCache, countryKey, Date.now());
      const fetched = await fetchFromConfiguredProviders({
        country,
        startIso: effectiveFrom,
        endIso: providerEndIso,
        query,
        category,
        dateMode,
        live: true,
        scope,
        page: numericPage,
        limit: numericLimit,
        bypassOnDemandCap: false
      });
      providerDiagnostics = fetched.diagnostics;
      errorDiagnostics = fetched.errorDiagnostics;
      if (fetched.events?.length) await persistEvents(fetched.events).catch(() => {});
      if (fetched.articles.length > 0) {
        await persistNormalizedArticles(fetched.articles).catch(() => {});
        activeProviderLabel = `MongoDB + ${fetched.providerLabel}`;
      }
    }
  }

  // 1. Check MongoDB archive/cache
  let stored = await queryStoredExplorerArticles({
    countryCode: normalizedCode,
    scope,
    bounds,
    dateMode,
    category,
    language,
    publisher,
    query,
    sort,
    page: numericPage,
    limit: numericLimit
  });

  if (stored.total > 0) {
    // If user is in Events & Incidents mode and EventRegistry is configured, ensure provider event clusters were checked
    if (dateMode === 'event' && !stored.events.some((e) => e.providerId === 'eventregistry') && env.newsApiAiKey && !refresh) {
      const evKey = `${normalizedCode}::${effectiveFrom || 'all'}::${effectiveTo || 'all'}::${category}::${query || ''}`;
      const lastEvCheck = eventFetchCache.get(evKey) || 0;
      if (Date.now() - lastEvCheck >= HISTORICAL_QUERY_CACHE_TTL_MS && (await consumeOnDemandQuota('eventregistry', { bypass: false }))) {
        boundedSet(eventFetchCache, evKey, Date.now());
        try {
          const erEvents = await eventRegistryProvider.fetchEvents({
            country,
            startIso: effectiveFrom,
            endIso: effectiveTo,
            query,
            category,
            page: numericPage,
            count: 10
          });
          if (erEvents.events?.length) await persistEvents(erEvents.events).catch(() => {});
          if (erEvents.articles?.length) await persistNormalizedArticles(erEvents.articles).catch(() => {});
          stored = await queryStoredExplorerArticles({
            countryCode: normalizedCode,
            scope,
            bounds,
            dateMode,
            category,
            language,
            query,
            sort,
            page: numericPage,
            limit: numericLimit
          });
        } catch (err) {
          errorDiagnostics.push(toDiagnostic(err, 'eventregistry', 'NewsAPI.ai (Event Registry)'));
        }
      }
    }

    const responseState = errorDiagnostics.length > 0
      ? RESPONSE_STATES.PARTIAL_SUCCESS
      : RESPONSE_STATES.SUCCESS_WITH_RESULTS;
    return {
      articles: stored.articles,
      events: stored.events,
      pagination: {
        page: numericPage,
        limit: numericLimit,
        total: stored.total,
        pages: Math.max(1, Math.ceil(stored.total / numericLimit))
      },
      country,
      filters: { country: normalizedCode, scope, dateMode, preset, date: date || null, from: effectiveFrom, to: effectiveTo, tz: timeZone, category, query, sort },
      mode: isHistorical ? 'archive' : 'live',
      responseState,
      tenYearCutoff,
      provider: activeProviderLabel,
      providerDiagnostics,
      live: isLiveToday,
      isHistorical,
      refreshStats
    };
  }

  // 2. Check short-lived historical query cache before hitting upstream again
  const cachedQuery = !refresh ? historicalQueryCache.get(queryCacheKey) : null;
  if (cachedQuery && (Date.now() - cachedQuery.ts < HISTORICAL_QUERY_CACHE_TTL_MS)) {
    return cachedQuery.payload;
  }

  // 3. Query configured external historical/live providers on demand
  let remoteArticles = [];
  let remoteEvents = [];
  if (!refresh && (hasKeyedProvider() || isOlderThanRecentWindow)) {
    const fetched = await fetchFromConfiguredProviders({
      country,
      startIso: effectiveFrom,
      endIso: providerEndIso,
      query,
      category,
      language,
      dateMode,
      live: isLiveToday,
      scope,
      page: numericPage,
      limit: numericLimit
    });
    remoteArticles = fetched.articles;
    remoteEvents = fetched.events || [];
    providerDiagnostics = fetched.diagnostics;
    errorDiagnostics = fetched.errorDiagnostics;
    if (fetched.providerLabel) activeProviderLabel = fetched.providerLabel;
  }

  if (remoteEvents.length) {
    await persistEvents(remoteEvents).catch(() => {});
  }

  if (remoteArticles.length) {
    await persistNormalizedArticles(remoteArticles).catch(() => {});
    stored = await queryStoredExplorerArticles({
      countryCode: normalizedCode,
      scope,
      bounds,
      dateMode,
      category,
      language,
      query,
      sort,
      page: numericPage,
      limit: numericLimit
    });

    const finalArticles = stored.total > 0 ? stored.articles : remoteArticles.slice(0, numericLimit);
    const finalTotal = stored.total > 0 ? stored.total : remoteArticles.length;
    const responseState = errorDiagnostics.length > 0
      ? RESPONSE_STATES.PARTIAL_SUCCESS
      : RESPONSE_STATES.SUCCESS_WITH_RESULTS;

    return {
      articles: finalArticles,
      events: stored.events.length ? stored.events : remoteEvents,
      pagination: {
        page: numericPage,
        limit: numericLimit,
        total: finalTotal,
        pages: Math.max(1, Math.ceil(finalTotal / numericLimit))
      },
      country,
      filters: { country: normalizedCode, scope, dateMode, preset, date: date || null, from: effectiveFrom, to: effectiveTo, tz: timeZone, category, query, sort },
      mode: isHistorical ? 'archive' : 'live',
      responseState,
      tenYearCutoff,
      provider: activeProviderLabel,
      providerDiagnostics,
      live: !isHistorical,
      isHistorical,
      refreshStats
    };
  }

  // 4. Determine exact failure vs genuine empty state (NEVER confuse 426/429/401/503 with SUCCESS_NO_RESULTS!)
  let publishedOnDateCount = 0;
  if (dateMode === 'event' && bounds) {
    const pubCheck = await queryStoredExplorerArticles({
      countryCode: normalizedCode,
      scope,
      bounds,
      dateMode: 'published',
      language,
      publisher,
      query,
      page: 1,
      limit: 1
    });
    publishedOnDateCount = pubCheck.total;
  }

  const periodLabel = preset === 'all'
    ? 'stored history'
    : (effectiveFrom === effectiveTo ? effectiveFrom : `${effectiveFrom} to ${effectiveTo}`);

  const primaryFailure = pickPrimaryFailureState(errorDiagnostics);
  const responseState = primaryFailure ? primaryFailure.state : RESPONSE_STATES.SUCCESS_NO_RESULTS;

  let message = '';
  if (primaryFailure) {
    if (primaryFailure.state === RESPONSE_STATES.PLAN_RESTRICTION && !env.newsApiAiKey && isOlderThanRecentWindow) {
      message = 'Historical archive provider is not connected. Configure NEWSAPI_AI_API_KEY on the backend to enable extended historical news search.';
    } else if (primaryFailure.state === RESPONSE_STATES.PLAN_RESTRICTION) {
      message = `Historical news retrieval for ${country.name} (${periodLabel}) is restricted by your active provider plan: ${primaryFailure.message} Connect NewsAPI.ai / Event Registry (NEWSAPI_AI_API_KEY) for 10-year historical retrieval since ${tenYearCutoff}.`;
    } else if (primaryFailure.state === RESPONSE_STATES.RATE_LIMITED || primaryFailure.state === RESPONSE_STATES.PROVIDER_QUOTA_EXCEEDED) {
      message = `Historical provider quota/rate limit reached while querying ${country.name} (${periodLabel}): ${primaryFailure.message}`;
    } else if (primaryFailure.state === RESPONSE_STATES.AUTHENTICATION_ERROR) {
      message = `Provider authentication failed for ${primaryFailure.providerName}: ${primaryFailure.message}`;
    } else {
      message = `Historical news retrieval is temporarily unavailable for ${country.name} (${periodLabel}): ${primaryFailure.message}`;
    }
  } else if (dateMode === 'event') {
    message = `Search completed with 0 articles matching verified or inferred event occurrence dates for ${country.name} (${periodLabel}).${publishedOnDateCount > 0 ? ` However, ${publishedOnDateCount} article(s) were published on this date—switch Date Mode to "Published News" to inspect them.` : ''}`;
  } else {
    message = isHistorical
      ? `Search completed with 0 matching articles for ${country.name} (${periodLabel}).`
      : `No live articles currently match ${country.name} (${periodLabel}).`;
  }

  const finalPayload = {
    articles: [],
    events: remoteEvents,
    pagination: { page: numericPage, limit: numericLimit, total: 0, pages: 1 },
    country,
    filters: { country: normalizedCode, scope, dateMode, preset, date: date || null, from: effectiveFrom, to: effectiveTo, tz: timeZone, category, query, sort },
    mode: primaryFailure ? 'error' : 'unavailable',
    responseState,
    historicalArchiveConnected: Boolean(env.newsApiAiKey),
    tenYearCutoff,
    provider: activeProviderLabel,
    providerDiagnostics,
    live: false,
    isHistorical,
    publishedOnDateCount,
    refreshStats,
    message
  };

  // Never cache upstream auth/quota/rate/plan/outage errors for 30 minutes
  if (!refresh && !primaryFailure) {
    boundedSet(historicalQueryCache, queryCacheKey, { ts: Date.now(), payload: finalPayload });
  }

  return finalPayload;
}

export async function getDateAvailability({ countryCode = 'ALL', tz = 'UTC', month } = {}) {
  const timeZone = resolveTimeZone(tz);
  const normalizedCode = String(countryCode || 'ALL').toUpperCase();
  const tenYearCutoff = getTenYearCutoffIso();

  const baseCapabilities = {
    mongodb: { name: 'MongoDB Synchronized Archive', available: databaseReady(), lookbackStart: tenYearCutoff, note: 'Retains all synchronized articles and clustered events.' },
    eventregistry: { name: 'NewsAPI.ai (Event Registry)', configured: Boolean(env.newsApiAiKey), archiveStart: '2014-01-01', note: env.newsApiAiKey ? 'Active 10-year article & event archive.' : 'Unconfigured: set NEWSAPI_AI_API_KEY for 10-year historical & event search.' },
    allnewsapi: { name: 'AllNewsAPI', configured: Boolean(env.allNewsApiKey), lookbackDays: 30, note: env.allNewsApiKey ? 'Free plan: 50 req/day, keyword search across 244 countries (last 30 days).' : 'Not configured.' },
    worldnewsapi: { name: 'World News API', configured: Boolean(env.worldNewsApiKey), lookbackDays: 30, note: env.worldNewsApiKey ? 'Free plan: 50 points/day across 210+ countries (last 30 days).' : 'Not configured.' },
    newscatcher: { name: 'NewsCatcher API v3', configured: Boolean(env.newscatcherApiKey), lookbackDays: null, note: env.newscatcherApiKey ? 'Configured via NEWSCATCHER_API_KEY (x-api-token).' : 'Not configured.' },
    gnews: { name: 'GNews API v4', configured: Boolean(env.gnewsApiKey), lookbackDays: 30, note: 'Free plan covers the last 30 days only (strips older articles).' },
    newsapi: { name: 'NewsAPI.org v2', configured: Boolean(env.newsApiKey), lookbackDays: 30, note: 'Free Developer plan covers the last ~30 days (returns HTTP 426 for older dates).' },
    guardian: { name: 'The Guardian Open Platform', configured: Boolean(env.guardianApiKey), archiveStart: '1999-01-01', note: env.guardianApiKey ? 'Deep archive since 1999 active.' : 'Not configured.' },
    rss: { name: 'Official Publisher RSS Feeds', configured: env.enableRssIngestion, lookbackDays: null, note: 'Provides current publisher feeds; stored in MongoDB once synced.' }
  };

  if (!databaseReady()) {
    return {
      countryCode: normalizedCode,
      timeZone,
      tenYearCutoff,
      totalArticles: 0,
      earliestDate: null,
      latestDate: null,
      availableDates: [],
      dateMap: {},
      providerCapabilities: baseCapabilities
    };
  }

  const matchClauses = [{ isDemo: { $ne: true } }];
  const countryClause = buildCountryScopeFilter(normalizedCode, 'all');
  if (countryClause) matchClauses.push(countryClause);

  if (month && /^\d{4}-\d{2}$/.test(month)) {
    const [y, m] = month.split('-').map(Number);
    const startIso = `${month}-01`;
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const endIso = `${month}-${String(lastDay).padStart(2, '0')}`;
    const bounds = dateRangeToUtcBounds({ from: startIso, to: endIso, timeZone });
    if (bounds) matchClauses.push({ publishedAt: { $gte: bounds.start, $lte: bounds.end } });
  }

  const matchFilter = matchClauses.length > 1 ? { $and: matchClauses } : matchClauses[0];

  const [publishedAgg, eventAgg, boundsAgg] = await Promise.all([
    Article.aggregate([
      { $match: matchFilter },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$publishedAt', timezone: timeZone } }, count: { $sum: 1 } } },
      { $sort: { _id: -1 } },
      { $limit: 120 }
    ]),
    Article.aggregate([
      {
        $match: {
          ...matchFilter,
          eventOccurredAt: { $type: 'date' },
          eventDateConfidence: { $in: ['confirmed', 'inferred'] }
        }
      },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$eventOccurredAt', timezone: timeZone } }, count: { $sum: 1 } } }
    ]),
    Article.aggregate([
      { $match: countryClause ? { $and: [{ isDemo: { $ne: true } }, countryClause] } : { isDemo: { $ne: true } } },
      { $group: { _id: null, earliest: { $min: '$publishedAt' }, latest: { $max: '$publishedAt' }, total: { $sum: 1 } } }
    ])
  ]);

  const dateMap = {};
  for (const row of publishedAgg) {
    if (!row._id) continue;
    dateMap[row._id] = { date: row._id, publishedCount: row.count, eventCount: 0 };
  }
  for (const row of eventAgg) {
    if (!row._id) continue;
    if (!dateMap[row._id]) dateMap[row._id] = { date: row._id, publishedCount: 0, eventCount: 0 };
    dateMap[row._id].eventCount = row.count;
  }

  const availableDates = Object.values(dateMap).sort((a, b) => b.date.localeCompare(a.date));
  const summary = boundsAgg[0] || {};

  return {
    countryCode: normalizedCode,
    timeZone,
    tenYearCutoff,
    totalArticles: summary.total || 0,
    earliestDate: summary.earliest ? formatDateInTimeZone(summary.earliest, timeZone) : null,
    latestDate: summary.latest ? formatDateInTimeZone(summary.latest, timeZone) : null,
    availableDates,
    dateMap,
    providerCapabilities: baseCapabilities
  };
}

export async function getCountryNews(params) {
  return exploreNews(params);
}
