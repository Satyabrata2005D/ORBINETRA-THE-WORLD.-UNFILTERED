import crypto from 'node:crypto';
import { databaseReady } from '../config/database.js';
import { Article } from '../models/Article.js';
import { NewsEvent } from '../models/NewsEvent.js';
import { dateRangeToUtcBounds, resolveTimeZone } from '../utils/timezone.js';

const STOPWORDS = new Set([
  'about', 'after', 'against', 'among', 'article', 'authorities', 'because', 'before', 'being',
  'between', 'confirmed', 'could', 'country', 'daily', 'during', 'first', 'following', 'from',
  'global', 'government', 'incident', 'including', 'india', 'indian', 'inquiry', 'into', 'local',
  'major', 'media', 'more', 'national', 'news', 'official', 'officials', 'other', 'over', 'people',
  'police', 'press', 'public', 'release', 'report', 'reported', 'reports', 'said', 'says', 'since',
  'state', 'states', 'story', 'their', 'there', 'these', 'they', 'this', 'through', 'today',
  'under', 'until', 'updates', 'west', 'bengal', 'where', 'which', 'while', 'with', 'world', 'yesterday'
]);

export function extractSignificantTokens(text = '') {
  const words = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOPWORDS.has(w));
  return Array.from(new Set(words)).slice(0, 12);
}

const PUBLIC_EVENT_VISIBILITY = {
  $or: [{ editorialStatus: { $exists: false } }, { editorialStatus: { $in: ['PUBLISHED', 'UPDATED'] } }]
};

function escapeRegex(value) {
  return String(value || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function objectiveSeverity(articleCount, category, providerId) {
  if (providerId === 'usgs' || (category === 'Incidents' && articleCount >= 4)) return 'high';
  if (articleCount >= 5) return 'high';
  if (articleCount >= 2) return 'medium';
  return 'standard';
}

/**
 * Clusters newly persisted articles with verified/inferred occurrence dates (or explicit eventUri)
 * into deduplicated NewsEvent records without conflating distinct events.
 */
export async function clusterArticlesIntoEvents(articles = []) {
  if (!databaseReady() || !articles.length) return { clusteredEvents: 0 };

  const candidates = articles.filter(
    (a) => a && a.isDemo !== true && (a.eventUri || (a.eventOccurredAt && a.eventDateConfidence !== 'unknown'))
  );
  if (!candidates.length) return { clusteredEvents: 0 };

  let clusteredEvents = 0;

  for (const art of candidates) {
    const dbArticle = art._id
      ? art
      : await Article.findOne({ canonicalUrl: art.canonicalUrl }).select('_id title excerpt category eventOccurredAt eventDateConfidence eventUri incidentLocation aboutCountries country source provider').lean();

    if (!dbArticle) continue;

    const eventDate = dbArticle.eventOccurredAt ? new Date(dbArticle.eventOccurredAt) : null;
    if (!eventDate || Number.isNaN(eventDate.getTime())) continue;

    const dateDay = eventDate.toISOString().slice(0, 10);
    const countryCode = dbArticle.incidentLocation?.countryCode || dbArticle.country?.code || dbArticle.aboutCountries?.[0];
    const tokens = extractSignificantTokens(`${dbArticle.title} ${dbArticle.excerpt}`);
    const sourceName = dbArticle.source?.name || 'Global Publisher';

    let targetEvent = null;

    if (dbArticle.eventUri) {
      targetEvent = await NewsEvent.findOne({ eventUri: dbArticle.eventUri });
    }

    if (!targetEvent && countryCode && tokens.length >= 2) {
      const start = new Date(`${dateDay}T00:00:00.000Z`);
      const end = new Date(`${dateDay}T23:59:59.999Z`);
      const sameDayEvents = await NewsEvent.find({
        countryCodes: countryCode,
        eventOccurredAt: { $gte: start, $lte: end }
      }).limit(25);

      for (const existing of sameDayEvents) {
        const existingTokens = new Set([
          ...extractSignificantTokens(existing.title),
          ...(existing.concepts || []).map((c) => c.toLowerCase())
        ]);
        let overlap = 0;
        for (const t of tokens) {
          if (existingTokens.has(t)) overlap += 1;
        }
        const sameCity = !existing.eventLocation?.city || !dbArticle.incidentLocation?.city
          || existing.eventLocation.city.toLowerCase() === dbArticle.incidentLocation.city.toLowerCase();
        if (sameCity && overlap >= 2) {
          targetEvent = existing;
          break;
        }
      }
    }

    if (targetEvent) {
      const nextCount = Math.max(targetEvent.articleCount || 1, (targetEvent.relatedArticleIds?.length || 0) + 1);
      await NewsEvent.updateOne(
        { _id: targetEvent._id },
        {
          $addToSet: {
            relatedArticleIds: dbArticle._id,
            sources: sourceName,
            ...(countryCode ? { countryCodes: countryCode } : {}),
            concepts: { $each: tokens.slice(0, 6) }
          },
          $set: {
            lastSyncedAt: new Date(),
            articleCount: nextCount,
            severity: objectiveSeverity(nextCount, targetEvent.category, dbArticle.provider?.id)
          }
        }
      );
      if (!dbArticle.eventUri) {
        await Article.updateOne({ _id: dbArticle._id }, { $set: { eventUri: targetEvent.eventUri } });
      }
      clusteredEvents += 1;
    } else {
      const citySlug = (dbArticle.incidentLocation?.city || countryCode || 'global').toLowerCase().replace(/[^a-z0-9]/g, '');
      const hash = crypto.createHash('sha256').update(`${dateDay}:${citySlug}:${tokens.slice(0, 4).join('-') || dbArticle.title}`).digest('hex').slice(0, 12);
      const eventUri = dbArticle.eventUri || `orb-evt-${dateDay}-${citySlug}-${hash}`;

      await NewsEvent.findOneAndUpdate(
        { eventUri },
        {
          $setOnInsert: {
            eventUri,
            eventId: eventUri,
            title: dbArticle.title,
            summary: dbArticle.excerpt || '',
            eventDate,
            eventOccurredAt: eventDate,
            eventDateConfidence: dbArticle.eventDateConfidence || 'confirmed',
            eventLocation: {
              city: dbArticle.incidentLocation?.city,
              district: dbArticle.incidentLocation?.district,
              state: dbArticle.incidentLocation?.state,
              locality: dbArticle.incidentLocation?.locality,
              countryCode,
              countryName: dbArticle.incidentLocation?.countryName || dbArticle.country?.name,
              coordinates: dbArticle.incidentLocation?.coordinates
            },
            category: dbArticle.category || 'World',
            providerId: dbArticle.eventUri ? (dbArticle.provider?.id || 'eventregistry') : 'orbinetra_cluster',
            firstDetectedAt: new Date()
          },
          $addToSet: {
            relatedArticleIds: dbArticle._id,
            sources: sourceName,
            ...(countryCode ? { countryCodes: countryCode } : {}),
            concepts: { $each: tokens.slice(0, 6) }
          },
          $set: {
            lastSyncedAt: new Date(),
            articleCount: 1,
            severity: objectiveSeverity(1, dbArticle.category, dbArticle.provider?.id)
          }
        },
        { upsert: true }
      );
      if (!dbArticle.eventUri) {
        await Article.updateOne({ _id: dbArticle._id }, { $set: { eventUri } });
      }
      clusteredEvents += 1;
    }
  }

  return { clusteredEvents };
}

/**
 * Queries clustered real-world NewsEvent records alongside their related reporting articles.
 */
export async function listEvents({
  countryCode = 'ALL',
  date,
  from,
  to,
  tz = 'UTC',
  category = 'All',
  city,
  state,
  page = 1,
  limit = 12
} = {}) {
  if (!databaseReady()) {
    return {
      events: [],
      pagination: { page: 1, limit: Number(limit) || 12, total: 0, pages: 1 },
      databaseConnected: false
    };
  }

  const normalizedCode = String(countryCode || 'ALL').toUpperCase();
  const timeZone = resolveTimeZone(tz);
  const clauses = [PUBLIC_EVENT_VISIBILITY];

  if (normalizedCode !== 'ALL') {
    clauses.push({ $or: [{ countryCodes: normalizedCode }, { 'eventLocation.countryCode': normalizedCode }] });
  }
  if (category && category !== 'All') {
    clauses.push({ category });
  }
  if (state) {
    clauses.push({ 'eventLocation.state': new RegExp(escapeRegex(state), 'i') });
  }
  if (city) {
    clauses.push({ 'eventLocation.city': new RegExp(escapeRegex(city), 'i') });
  }

  const effectiveFrom = from || date;
  const effectiveTo = to || date;
  if (effectiveFrom || effectiveTo) {
    const bounds = dateRangeToUtcBounds({
      from: effectiveFrom || effectiveTo,
      to: effectiveTo || effectiveFrom,
      timeZone
    });
    if (bounds) {
      clauses.push({
        $or: [
          { eventOccurredAt: { $gte: bounds.start, $lte: bounds.end } },
          { eventDate: { $gte: bounds.start, $lte: bounds.end } }
        ]
      });
    }
  }

  const filter = clauses.length > 1 ? { $and: clauses } : (clauses[0] || {});
  const numPage = Math.max(1, Number(page) || 1);
  const numLimit = Math.min(30, Math.max(1, Number(limit) || 12));

  const [events, total] = await Promise.all([
    NewsEvent.find(filter)
      .sort({ eventOccurredAt: -1, eventDate: -1, articleCount: -1 })
      .skip((numPage - 1) * numLimit)
      .limit(numLimit)
      .populate({
        path: 'relatedArticleIds',
        match: { isDemo: { $ne: true }, ...PUBLIC_EVENT_VISIBILITY },
        select: 'title slug source publishedAt eventOccurredAt eventDateConfidence incidentLocation category imageUrl imageOrigin imageLabel aiAssisted aiDisclosure'
      })
      .lean(),
    NewsEvent.countDocuments(filter)
  ]);

  return {
    events,
    pagination: {
      page: numPage,
      limit: numLimit,
      total,
      pages: Math.max(1, Math.ceil(total / numLimit))
    },
    databaseConnected: true
  };
}
