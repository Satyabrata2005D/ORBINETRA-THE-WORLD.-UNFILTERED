import { z } from 'zod';
import { FILTER_CATEGORIES } from '../data/categories.js';
import { parseStrictIsoDate } from '../utils/security.js';
import { countries } from '../data/countries.js';
import { getPriorityCountriesPayload } from '../data/priorityCountries.js';
import { getPriorityFeed } from '../services/priorityFeedService.js';
import { exploreNews, getDateAvailability, listArticles } from '../services/newsService.js';
import { listEvents } from '../services/eventService.js';
import { getCoverageSummary, runAdminBackfill } from '../services/coverageService.js';
import { fetchCountryFlights } from '../providers/aviationstackAdapter.js';
import {
  getProvidersSummary,
  getSourcesSummary,
  getSyncStatusSummary,
  newsEvents,
  recordProviderOutcome,
  syncNews
} from '../services/ingestionService.js';

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;
const validIsoDate = z.string().regex(isoDateRegex, 'Use YYYY-MM-DD for the date.').refine((v) => Boolean(parseStrictIsoDate(v)), 'Invalid calendar date.');

function isStaffUser(req) {
  return Boolean(req.user && ['editor', 'admin'].includes(req.user.role));
}

function sanitizeProviderForPublic(p) {
  return {
    providerId: p.providerId,
    name: p.name,
    kind: p.kind,
    docsUrl: p.docsUrl,
    notes: p.notes || '',
    status: p.status,
    totalSynced: p.totalSynced || 0,
    supportsHistorical: p.supportsHistorical,
    archiveStartDate: p.archiveStartDate,
    supportsEventSearch: p.supportsEventSearch
  };
}

const MAX_SSE_CLIENTS = 100;
let activeSseClients = 0;

const latestQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(30).default(12)
});

const searchQuerySchema = z.object({
  query: z.string().trim().max(100).optional(),
  q: z.string().trim().max(100).optional(),
  category: z.enum(FILTER_CATEGORIES).optional(),
  sort: z.enum(['latest', 'oldest', 'trending']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(30).default(12)
});

const explorerSchema = z.object({
  country: z.string().trim().min(2).max(3).transform((v) => v.toUpperCase()).default('ALL'),
  scope: z.enum(['all', 'about', 'published_in']).default('all'),
  dateMode: z.enum(['published', 'event']).default('published'),
  preset: z.enum(['today', 'yesterday', '7d', '30d', 'all', 'custom']).default('today'),
  date: validIsoDate.optional(),
  from: validIsoDate.optional(),
  to: validIsoDate.optional(),
  tz: z.string().trim().max(64).optional(),
  query: z.string().trim().max(100).optional(),
  publisher: z.string().trim().max(80).optional(),
  category: z.enum(FILTER_CATEGORIES).default('All'),
  language: z.string().trim().min(2).max(5).default('en'),
  sort: z.enum(['latest', 'oldest', 'trending']).default('latest'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(30).default(12),
  refresh: z.enum(['true', 'false']).optional()
});

const availabilitySchema = z.object({
  country: z.string().trim().min(2).max(3).transform((v) => v.toUpperCase()).default('ALL'),
  tz: z.string().trim().max(64).optional(),
  month: z.string().regex(/^\d{4}-\d{2}$/, 'Use YYYY-MM for month.').optional()
});

const priorityFeedSchema = z.object({
  windowHours: z.coerce.number().int().min(1).max(720).default(72),
  perCountry: z.coerce.number().int().min(1).max(12).default(4),
  group: z.enum(['all', 'top-economies', 'conflict-watch', 'geopolitical-watch']).default('all')
});

export function listCountries(req, res) {
  res.set('Cache-Control', 'public, max-age=86400');
  res.json({ countries, total: countries.length });
}

export function listPriorityCountries(req, res) {
  res.set('Cache-Control', 'public, max-age=3600');
  res.json(getPriorityCountriesPayload());
}

export async function priorityFeed(req, res, next) {
  try {
    const input = priorityFeedSchema.parse(req.query);
    res.set('Cache-Control', 'public, max-age=60');
    const result = await getPriorityFeed(input);
    return res.json(result);
  } catch (error) { return next(error); }
}

export async function explore(req, res, next) {
  try {
    const input = explorerSchema.parse(req.query);
    const result = await exploreNews({
      countryCode: input.country,
      scope: input.scope,
      dateMode: input.dateMode,
      preset: input.date || input.from || input.to ? 'custom' : input.preset,
      date: input.date,
      from: input.from,
      to: input.to,
      tz: input.tz,
      query: input.query,
      publisher: input.publisher,
      category: input.category,
      language: input.language,
      sort: input.sort,
      page: input.page,
      limit: input.limit,
      refresh: isStaffUser(req) && input.refresh === 'true'
    });
    return res.json(result);
  } catch (error) { return next(error); }
}

export async function byEventDate(req, res, next) {
  try {
    const input = explorerSchema.parse({ ...req.query, dateMode: 'event' });
    const result = await exploreNews({
      countryCode: input.country,
      scope: input.scope,
      dateMode: 'event',
      preset: input.date || input.from || input.to ? 'custom' : input.preset,
      date: input.date,
      from: input.from,
      to: input.to,
      tz: input.tz,
      query: input.query,
      publisher: input.publisher,
      category: input.category,
      language: input.language,
      sort: input.sort,
      page: input.page,
      limit: input.limit,
      refresh: isStaffUser(req) && input.refresh === 'true'
    });
    return res.json(result);
  } catch (error) { return next(error); }
}

export async function dateAvailability(req, res, next) {
  try {
    const input = availabilitySchema.parse(req.query);
    const result = await getDateAvailability({
      countryCode: input.country,
      tz: input.tz,
      month: input.month
    });
    return res.json(result);
  } catch (error) { return next(error); }
}

export async function refreshHistoricalDate(req, res, next) {
  try {
    const input = explorerSchema.parse({ ...req.body, refresh: 'true' });
    const result = await exploreNews({
      countryCode: input.country,
      scope: input.scope,
      dateMode: input.dateMode,
      preset: input.date || input.from || input.to ? 'custom' : input.preset,
      date: input.date,
      from: input.from,
      to: input.to,
      tz: input.tz,
      query: input.query,
      publisher: input.publisher,
      category: input.category,
      language: input.language,
      sort: input.sort,
      page: input.page,
      limit: input.limit,
      refresh: true
    });
    return res.json(result);
  } catch (error) { return next(error); }
}

export async function byCountryParam(req, res, next) {
  try {
    const input = explorerSchema.parse({ ...req.query, country: req.params.countryCode });
    const result = await exploreNews({
      countryCode: input.country,
      scope: input.scope,
      dateMode: input.dateMode,
      preset: input.date || input.from || input.to ? 'custom' : input.preset,
      date: input.date,
      from: input.from,
      to: input.to,
      tz: input.tz,
      query: input.query,
      publisher: input.publisher,
      category: input.category,
      language: input.language,
      sort: input.sort,
      page: input.page,
      limit: input.limit
    });
    return res.json(result);
  } catch (error) { return next(error); }
}

export async function latest(req, res, next) {
  try {
    const input = latestQuerySchema.parse(req.query);
    const result = await listArticles({ sort: 'latest', page: input.page, limit: input.limit });
    return res.json(result);
  } catch (error) { return next(error); }
}

export async function search(req, res, next) {
  try {
    const input = searchQuerySchema.parse(req.query);
    const result = await listArticles({
      query: input.query || input.q,
      category: input.category,
      sort: input.sort,
      page: input.page,
      limit: input.limit
    });
    return res.json(result);
  } catch (error) { return next(error); }
}

export async function sources(req, res, next) {
  try {
    const list = await getSourcesSummary();
    return res.json({ sources: list, total: list.length });
  } catch (error) { return next(error); }
}

export async function syncStatus(req, res, next) {
  try {
    const status = await getSyncStatusSummary();
    if (!isStaffUser(req)) {
      return res.json({
        liveDataAvailable: Boolean(status?.liveDataAvailable),
        databaseConnected: Boolean(status?.databaseConnected),
        totalArticles: Number(status?.totalArticles || 0),
        lastUpdatedAt: status?.lastUpdatedAt || null
      });
    }
    return res.json(status);
  } catch (error) { return next(error); }
}

export async function providersStatus(req, res, next) {
  try {
    const providers = await getProvidersSummary();
    return res.json({ providers: isStaffUser(req) ? providers : providers.map(sanitizeProviderForPublic) });
  } catch (error) { return next(error); }
}

export async function refreshNews(req, res, next) {
  try {
    const result = await syncNews({ trigger: 'manual' });
    if (result.blocked) return res.status(503).json(result);
    if (result.rateLimited) return res.status(429).json(result);
    return res.json(result);
  } catch (error) { return next(error); }
}

/**
 * Server-Sent Events (SSE) stream pushing backend synchronization notifications
 * to connected clients after `syncNews` or `syncMinuteStream` completes.
 */
export function streamUpdates(req, res) {
  if (activeSseClients >= MAX_SSE_CLIENTS) {
    return res.status(503).json({ message: 'Too many live stream subscribers. Please retry shortly.' });
  }
  activeSseClients += 1;

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, connectedAt: new Date().toISOString() })}\n\n`);

  const staff = isStaffUser(req);
  const onSync = (payload) => {
    const safePayload = staff ? payload : { trigger: payload?.trigger, syncedAt: payload?.syncedAt, insertedCount: payload?.insertedCount };
    res.write(`event: sync\ndata: ${JSON.stringify(safePayload)}\n\n`);
  };
  const onAIResearch = (payload) => {
    if (!staff) return;
    res.write(`event: ai_research\ndata: ${JSON.stringify(payload)}\n\n`);
  };

  const heartbeat = setInterval(() => {
    res.write(': keepalive\n\n');
  }, 25000);

  newsEvents.on('sync', onSync);
  if (staff) newsEvents.on('ai_research', onAIResearch);
  req.on('close', () => {
    activeSseClients = Math.max(0, activeSseClients - 1);
    clearInterval(heartbeat);
    newsEvents.off('sync', onSync);
    if (staff) newsEvents.off('ai_research', onAIResearch);
  });
}

const eventsQuerySchema = z.object({
  country: z.string().trim().min(2).max(3).transform((v) => v.toUpperCase()).default('ALL'),
  date: validIsoDate.optional(),
  from: validIsoDate.optional(),
  to: validIsoDate.optional(),
  tz: z.string().trim().max(64).optional(),
  category: z.enum(FILTER_CATEGORIES).default('All'),
  city: z.string().trim().max(60).optional(),
  state: z.string().trim().max(60).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(30).default(12)
});

export async function eventsList(req, res, next) {
  try {
    const input = eventsQuerySchema.parse(req.query);
    const result = await listEvents({
      countryCode: input.country,
      date: input.date,
      from: input.from,
      to: input.to,
      tz: input.tz,
      category: input.category,
      city: input.city,
      state: input.state,
      page: input.page,
      limit: input.limit
    });
    return res.json(result);
  } catch (error) { return next(error); }
}

export async function providersHealth(req, res, next) {
  try {
    const providers = await getProvidersSummary();
    const healthyCount = providers.filter((p) => p.status === 'healthy').length;
    return res.json({
      ok: healthyCount > 0,
      healthyCount,
      totalProviders: providers.length,
      providers: isStaffUser(req) ? providers : providers.map(sanitizeProviderForPublic)
    });
  } catch (error) { return next(error); }
}

export async function providersUsage(req, res, next) {
  try {
    const providers = await getProvidersSummary();
    return res.json({
      usage: providers.map((p) => ({
        providerId: p.providerId,
        name: p.name,
        configured: p.configured,
        status: p.status,
        dailyLimit: p.dailyLimit || null,
        requestsToday: p.requestsToday || 0,
        quotaDate: p.quotaDate || null,
        totalSynced: p.totalSynced || 0,
        availableTokens: typeof p.availableTokens === 'number' ? p.availableTokens : null,
        usedTokens: typeof p.usedTokens === 'number' ? p.usedTokens : null,
        lastSuccessAt: p.lastSuccessAt || null
      }))
    });
  } catch (error) { return next(error); }
}

export async function coverageReport(req, res, next) {
  try {
    const report = await getCoverageSummary();
    if (!isStaffUser(req)) {
      const t = report.totals || {};
      return res.json({
        databaseConnected: report.databaseConnected,
        tenYearCutoff: report.tenYearCutoff,
        historicalArchiveConnected: report.historicalArchiveConnected,
        totals: {
          articles: t.articles || 0,
          events: t.events || 0,
          sources: t.sources || 0,
          countriesCovered: t.countriesCovered || 0,
          languages: t.languages || []
        },
        countryBreakdown: report.countryBreakdown
      });
    }
    return res.json(report);
  } catch (error) { return next(error); }
}

const backfillSchema = z.object({
  country: z.string().trim().min(2).max(3).transform((v) => v.toUpperCase()).default('IN'),
  from: validIsoDate,
  to: validIsoDate,
  dateMode: z.enum(['published', 'event']).default('published'),
  category: z.enum(FILTER_CATEGORIES).default('All'),
  source: z.string().trim().max(60).optional(),
  language: z.string().trim().max(5).optional(),
  query: z.string().trim().max(100).optional(),
  chunkDays: z.coerce.number().int().min(1).max(7).default(7)
});

export async function adminBackfill(req, res, next) {
  try {
    const input = backfillSchema.parse(req.body || {});
    const result = await runAdminBackfill({
      countryCode: input.country,
      from: input.from,
      to: input.to,
      dateMode: input.dateMode,
      category: input.category,
      source: input.source,
      language: input.language,
      query: input.query,
      chunkDays: input.chunkDays
    });
    return res.json(result);
  } catch (error) { return next(error); }
}

const flightsSchema = z.object({
  country: z.string().trim().min(2).max(3).transform((v) => v.toUpperCase()).default('ALL'),
  limit: z.coerce.number().int().min(1).max(10).default(6),
  refresh: z.enum(['true', 'false']).optional()
});

export async function aviationFlights(req, res, next) {
  try {
    const input = flightsSchema.parse(req.query);
    const result = await fetchCountryFlights({
      countryCode: input.country,
      limit: input.limit,
      forceRefresh: input.refresh === 'true' && isStaffUser(req)
    });
    if (!result.cached) {
      await recordProviderOutcome('apilayer_aviationstack', { ok: true, count: result.flights.length, requests: 1 });
    }
    return res.json(result);
  } catch (error) {
    await recordProviderOutcome('apilayer_aviationstack', { ok: false, errorMessage: error.message, requests: 1 }).catch(() => {});
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        ok: false,
        state: error.state || 'PROVIDER_UNAVAILABLE',
        message: error.message
      });
    }
    return next(error);
  }
}
