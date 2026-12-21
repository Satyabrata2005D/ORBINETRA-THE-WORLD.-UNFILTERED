import { databaseReady } from '../config/database.js';
import { getTenYearCutoffIso } from '../config/env.js';
import { getCountry } from '../data/countries.js';
import { Article } from '../models/Article.js';
import { CountryCoverage } from '../models/CountryCoverage.js';
import { NewsEvent } from '../models/NewsEvent.js';
import { NewsSource } from '../models/NewsSource.js';
import { ProviderStatus } from '../models/ProviderStatus.js';
import { SyncJob } from '../models/SyncJob.js';
import { formatDateInTimeZone, shiftIsoDate } from '../utils/timezone.js';
import { getProvidersSummary, getSyncStatusSummary } from './ingestionService.js';
import { exploreNews } from './newsService.js';

/**
 * Computes real MongoDB + provider coverage metrics without fabricating coverage percentages.
 */
export async function getCoverageSummary() {
  const tenYearCutoff = getTenYearCutoffIso();
  const [providers, syncStatus] = await Promise.all([
    getProvidersSummary(),
    getSyncStatusSummary()
  ]);

  if (!databaseReady()) {
    return {
      databaseConnected: false,
      tenYearCutoff,
      historicalArchiveConnected: Boolean(syncStatus.historicalArchiveConnected),
      totals: {
        articles: 0,
        events: 0,
        sources: 0,
        countriesCovered: 0,
        languages: [],
        duplicatesPrevented: 0
      },
      countryBreakdown: [],
      providers,
      syncStatus,
      limitations: [
        'MongoDB is disconnected. Connect MongoDB to track article, event, and country coverage.'
      ]
    };
  }

  const [
    totalArticles,
    totalEvents,
    totalSources,
    languagesAgg,
    distinctCountriesAgg,
    countryAgg,
    jobStatsAgg,
    sourcesByCountryAgg,
    historicalDatesAgg
  ] = await Promise.all([
    Article.countDocuments({ isDemo: { $ne: true } }),
    NewsEvent.countDocuments(),
    NewsSource.countDocuments({ active: true }),
    Article.distinct('language', { isDemo: { $ne: true } }),
    Article.distinct('aboutCountries', { isDemo: { $ne: true } }),
    Article.aggregate([
      { $match: { isDemo: { $ne: true } } },
      { $unwind: '$aboutCountries' },
      {
        $group: {
          _id: '$aboutCountries',
          totalArticles: { $sum: 1 },
          earliest: { $min: '$publishedAt' },
          latest: { $max: '$publishedAt' },
          dates: { $addToSet: { $dateToString: { format: '%Y-%m-%d', date: '$publishedAt', timezone: 'UTC' } } }
        }
      },
      { $sort: { totalArticles: -1 } },
      { $limit: 40 }
    ]),
    SyncJob.aggregate([
      {
        $group: {
          _id: null,
          totalDuplicatesRemoved: { $sum: '$skippedDuplicates' },
          totalJobs: { $sum: 1 },
          failedProviderRequests: { $sum: { $size: { $ifNull: ['$providerErrors', []] } } }
        }
      }
    ]),
    NewsSource.aggregate([
      { $match: { active: true } },
      { $group: { _id: '$countryCode', count: { $sum: 1 } } }
    ]),
    Article.aggregate([
      { $match: { isDemo: { $ne: true } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$publishedAt', timezone: 'UTC' } },
          count: { $sum: 1 }
        }
      },
      { $sort: { _id: -1 } },
      { $limit: 45 }
    ])
  ]);

  const sourceCountMap = new Map(sourcesByCountryAgg.map((s) => [s._id, s.count]));
  const countryBreakdown = [];
  const coverageOps = [];

  for (const row of countryAgg) {
    if (!row._id) continue;
    const meta = getCountry(row._id);
    const entry = {
      countryCode: row._id,
      countryName: meta?.name || row._id,
      flag: meta?.flag || '🌍',
      totalArticles: row.totalArticles,
      indexedDatesCount: row.dates?.length || 0,
      earliestDate: row.earliest ? formatDateInTimeZone(row.earliest, 'UTC') : null,
      latestDate: row.latest ? formatDateInTimeZone(row.latest, 'UTC') : null,
      sourcesCount: sourceCountMap.get(row._id) || 0
    };
    countryBreakdown.push(entry);

    coverageOps.push({
      updateOne: {
        filter: { countryCode: row._id },
        update: {
          $set: {
            countryName: entry.countryName,
            totalArticles: entry.totalArticles,
            earliestArticleAt: row.earliest,
            latestArticleAt: row.latest,
            indexedDatesCount: entry.indexedDatesCount,
            sourcesCount: entry.sourcesCount,
            lastSyncedAt: new Date()
          }
        },
        upsert: true
      }
    });
  }
  if (coverageOps.length > 0) {
    await CountryCoverage.bulkWrite(coverageOps, { ordered: false }).catch(() => {});
  }

  const jobTotals = jobStatsAgg[0] || { totalDuplicatesRemoved: 0, totalJobs: 0, failedProviderRequests: 0 };
  const limitations = [];
  const erProvider = providers.find((p) => p.providerId === 'eventregistry');
  const ncProvider = providers.find((p) => p.providerId === 'newscatcher');

  if (!erProvider?.configured) {
    limitations.push('NewsAPI.ai / Event Registry (NEWSAPI_AI_API_KEY) is not connected; automated >30-day multi-year historical and /event/getEvents retrieval is unavailable.');
  }
  if (ncProvider?.configured && ncProvider.status === 'degraded') {
    limitations.push('NewsCatcher API v3 key is reporting errors/degraded status; verify active subscription and token.');
  }
  limitations.push('GNews Free, NewsAPI.org Developer, AllNewsAPI Free, and World News API Free plans restrict searches to recent (~30-day) windows only.');
  limitations.push('Current APILayer key provides Aviationstack telemetry (100 req/month), not Mediastack news articles.');
  limitations.push('Local district/town incidents depend on RSS/regional feeds or licensed historical archives indexing those specific outlets.');

  return {
    databaseConnected: true,
    tenYearCutoff,
    historicalArchiveConnected: Boolean(syncStatus.historicalArchiveConnected),
    totals: {
      articles: totalArticles,
      events: totalEvents,
      sources: totalSources,
      countriesCovered: (distinctCountriesAgg || []).filter(Boolean).length,
      languages: (languagesAgg || []).filter(Boolean).sort(),
      duplicatesPrevented: jobTotals.totalDuplicatesRemoved || 0,
      syncJobsCount: jobTotals.totalJobs || 0,
      failedProviderRequests: jobTotals.failedProviderRequests || 0
    },
    countryBreakdown,
    historicalDates: (historicalDatesAgg || []).map((d) => ({ date: d._id, count: d.count })),
    providers,
    syncStatus,
    limitations
  };
}

/**
 * Admin-controlled bounded chunked backfill (never runs unrestricted global multi-year scrapes).
 */
export async function runAdminBackfill({
  countryCode = 'IN',
  from,
  to,
  category = 'All',
  dateMode = 'published',
  source,
  language,
  query,
  chunkDays = 7
} = {}) {
  if (!databaseReady()) {
    const err = new Error('MongoDB connection required to run historical backfill.');
    err.statusCode = 503;
    throw err;
  }

  const todayIso = formatDateInTimeZone(new Date(), 'UTC');
  const startIso = from || shiftIsoDate(todayIso, -7);
  const endIso = to || startIso;
  if (endIso > todayIso || startIso > endIso) {
    const err = new Error('Invalid backfill date range.');
    err.statusCode = 400;
    throw err;
  }

  const maxSpanDays = 31;
  const startMs = Date.parse(`${startIso}T00:00:00Z`);
  const endMs = Date.parse(`${endIso}T00:00:00Z`);
  const spanDays = Math.floor((endMs - startMs) / 86400000) + 1;
  if (spanDays > maxSpanDays) {
    const err = new Error(`Backfill requests are capped at ${maxSpanDays} days per job for quota safety.`);
    err.statusCode = 400;
    throw err;
  }

  const step = Math.min(7, Math.max(1, Number(chunkDays) || 7));
  const startedAt = new Date();
  const job = await SyncJob.create({ trigger: 'backfill', status: 'running', startedAt });

  const chunks = [];
  let totalInserted = 0;
  let totalDuplicates = 0;
  const providerErrors = [];

  try {
    let cursor = startIso;
    while (cursor <= endIso) {
      const candidateEnd = shiftIsoDate(cursor, step - 1);
      const chunkEnd = candidateEnd > endIso ? endIso : candidateEnd;

      const res = await exploreNews({
        countryCode,
        from: cursor,
        to: chunkEnd,
        dateMode,
        category,
        language: language || 'en',
        publisher: source || undefined,
        query: query || undefined,
        preset: 'custom',
        limit: 20,
        refresh: true
      });

      const inserted = res.refreshStats?.insertedCount || 0;
      const skipped = res.refreshStats?.skippedDuplicates || 0;
      totalInserted += inserted;
      totalDuplicates += skipped;

      for (const diag of res.providerDiagnostics || []) {
        if (!['SUCCESS_WITH_RESULTS', 'SUCCESS_NO_RESULTS'].includes(diag.state)) {
          providerErrors.push({ provider: diag.providerId, source: `${cursor}..${chunkEnd}`, message: diag.message });
        }
      }

      chunks.push({
        from: cursor,
        to: chunkEnd,
        responseState: res.responseState,
        articlesCount: res.pagination?.total || 0,
        inserted
      });

      cursor = shiftIsoDate(chunkEnd, 1);
    }

    const finishedAt = new Date();
    job.status = providerErrors.length > 0 && totalInserted === 0 ? 'failed' : (providerErrors.length > 0 ? 'partial' : 'completed');
    job.finishedAt = finishedAt;
    job.durationMs = finishedAt.getTime() - startedAt.getTime();
    job.fetchedCount = chunks.reduce((acc, c) => acc + c.articlesCount, 0);
    job.insertedCount = totalInserted;
    job.skippedDuplicates = totalDuplicates;
    job.providerErrors = providerErrors.slice(0, 20);
    await job.save();

    await CountryCoverage.updateOne(
      { countryCode: String(countryCode).toUpperCase() },
      { $set: { lastQueriedAt: finishedAt } },
      { upsert: true }
    ).catch(() => {});

    return {
      ok: job.status !== 'failed',
      job: job.toObject(),
      chunks,
      providers: await ProviderStatus.find().lean()
    };
  } catch (fatal) {
    job.status = 'failed';
    job.finishedAt = new Date();
    job.providerErrors = [{ provider: 'backfill', source: `${startIso}..${endIso}`, message: fatal.message }];
    await job.save().catch(() => {});
    throw fatal;
  }
}
