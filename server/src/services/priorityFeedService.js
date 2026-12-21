import { databaseReady } from '../config/database.js';
import { Article } from '../models/Article.js';
import {
  CONFLICT_KEYWORDS_REGEX,
  HYDRATED_PRIORITY_GROUPS,
  PRIORITY_COUNTRY_CODES,
  PRIORITY_DATA_METADATA
} from '../data/priorityCountries.js';

const PRIORITY_FEED_CACHE_TTL_MS = 60 * 1000;
const feedCache = new Map();

export function clearPriorityFeedCache() {
  feedCache.clear();
}

const PUBLIC_VISIBILITY_CLAUSE = {
  $or: [{ editorialStatus: { $exists: false } }, { editorialStatus: { $in: ['PUBLISHED', 'UPDATED'] } }]
};

function articleMatchesCountry(article, code) {
  if (!article || !code) return false;
  if (article.country?.code === code) return true;
  if (article.publisherCountry === code) return true;
  if (article.incidentLocation?.countryCode === code) return true;
  if (Array.isArray(article.aboutCountries) && article.aboutCountries.includes(code)) return true;
  if (Array.isArray(article.mentionedCountries) && article.mentionedCountries.includes(code)) return true;
  return false;
}

function isConflictRelevant(article) {
  const haystack = [
    article?.title || '',
    article?.excerpt || '',
    article?.summary || '',
    Array.isArray(article?.keywords) ? article.keywords.join(' ') : ''
  ].join(' ');
  return CONFLICT_KEYWORDS_REGEX.test(haystack);
}

function formatPreviewArticle(doc) {
  return {
    _id: doc._id,
    slug: doc.slug,
    articleId: doc.articleId,
    title: doc.title,
    excerpt: doc.excerpt || doc.summary || '',
    category: doc.category,
    imageUrl: doc.imageUrl || doc.generatedImageUrl || '',
    imageOrigin: doc.imageOrigin || 'publisher_original',
    imageLabel: doc.imageLabel || '',
    aiAssisted: Boolean(doc.aiAssisted),
    aiDisclosure: doc.aiDisclosure || '',
    publishedAt: doc.publishedAt,
    eventOccurredAt: doc.eventOccurredAt || null,
    eventDateConfidence: doc.eventDateConfidence || 'unknown',
    breaking: Boolean(doc.breaking),
    source: {
      name: doc.source?.name || 'Verified Publisher',
      url: doc.source?.url || '',
      country: doc.source?.country || doc.publisherCountry || ''
    },
    provider: {
      id: doc.provider?.id || 'rss',
      name: doc.provider?.name || 'Synchronized Feed'
    },
    country: doc.country || null,
    conflictRelevant: isConflictRelevant(doc)
  };
}

/**
 * Returns real, already-indexed MongoDB articles grouped across the priority countries.
 * Strictly NEVER issues upstream external API calls for all 35 countries on homepage load.
 */
export async function getPriorityFeed({
  windowHours = 72,
  perCountry = 4,
  group = 'all'
} = {}) {
  const safeWindowHours = Math.min(720, Math.max(1, Number(windowHours) || 72));
  const safePerCountry = Math.min(12, Math.max(1, Number(perCountry) || 4));
  const safeGroup = ['all', 'top-economies', 'conflict-watch', 'geopolitical-watch'].includes(group) ? group : 'all';

  const cacheKey = `${safeWindowHours}::${safePerCountry}::${safeGroup}`;
  const cached = feedCache.get(cacheKey);
  if (cached && (Date.now() - cached.ts < PRIORITY_FEED_CACHE_TTL_MS)) {
    return cached.payload;
  }

  const selectedGroups = safeGroup === 'all'
    ? HYDRATED_PRIORITY_GROUPS
    : HYDRATED_PRIORITY_GROUPS.filter((g) => g.id === safeGroup);

  if (!databaseReady()) {
    return {
      success: true,
      sourceStatus: 'SOURCE_UNAVAILABLE',
      message: 'MongoDB is disconnected. Connect MongoDB to display indexed priority-country coverage.',
      windowHours: safeWindowHours,
      perCountry: safePerCountry,
      totalUniqueCountries: PRIORITY_COUNTRY_CODES.length,
      metadata: PRIORITY_DATA_METADATA,
      generatedAt: new Date().toISOString(),
      groups: selectedGroups.map((g) => ({
        groupId: g.id,
        title: g.title,
        source: g.source,
        vintage: g.vintage,
        ...(g.reportingPeriod ? { reportingPeriod: g.reportingPeriod } : {}),
        countries: g.countries.map((c) => ({
          ...c,
          articleCount: 0,
          conflictArticleCount: 0,
          latestArticleAt: null,
          feedState: 'SOURCE_UNAVAILABLE',
          conflictStatus: g.id === 'top-economies' ? undefined : 'SOURCE_UNAVAILABLE',
          articles: []
        }))
      }))
    };
  }

  const sinceDate = new Date(Date.now() - safeWindowHours * 60 * 60 * 1000);
  const targetCodes = Array.from(new Set(selectedGroups.flatMap((g) => g.countries.map((c) => c.code))));

  const filter = {
    $and: [
      { isDemo: { $ne: true } },
      PUBLIC_VISIBILITY_CLAUSE,
      { publishedAt: { $gte: sinceDate } },
      {
        $or: [
          { 'country.code': { $in: targetCodes } },
          { aboutCountries: { $in: targetCodes } },
          { mentionedCountries: { $in: targetCodes } },
          { publisherCountry: { $in: targetCodes } },
          { 'incidentLocation.countryCode': { $in: targetCodes } }
        ]
      }
    ]
  };

  let docs = [];
  try {
    docs = await Article.find(filter)
      .sort({ publishedAt: -1 })
      .limit(1200)
      .select('slug articleId canonicalUrl title excerpt summary keywords category imageUrl generatedImageUrl imageOrigin imageLabel aiAssisted aiDisclosure publishedAt eventOccurredAt eventDateConfidence breaking source provider country aboutCountries mentionedCountries publisherCountry incidentLocation')
      .lean();
  } catch {
    return {
      success: false,
      sourceStatus: 'SOURCE_UNAVAILABLE',
      message: 'Could not query MongoDB for priority country articles right now.',
      windowHours: safeWindowHours,
      perCountry: safePerCountry,
      totalUniqueCountries: PRIORITY_COUNTRY_CODES.length,
      metadata: PRIORITY_DATA_METADATA,
      generatedAt: new Date().toISOString(),
      groups: selectedGroups.map((g) => ({
        groupId: g.id,
        title: g.title,
        source: g.source,
        vintage: g.vintage,
        countries: g.countries.map((c) => ({
          ...c,
          articleCount: 0,
          conflictArticleCount: 0,
          latestArticleAt: null,
          feedState: 'SOURCE_UNAVAILABLE',
          conflictStatus: g.id === 'top-economies' ? undefined : 'SOURCE_UNAVAILABLE',
          articles: []
        }))
      }))
    };
  }

  // Bucket & deduplicate per priority country code
  const buckets = new Map();
  for (const code of targetCodes) {
    buckets.set(code, { seen: new Set(), all: [], conflict: [] });
  }

  for (const doc of docs) {
    const dedupeKey = doc.canonicalUrl || doc.articleId || doc.slug || String(doc._id);
    const conflictFlag = isConflictRelevant(doc);
    for (const code of targetCodes) {
      if (!articleMatchesCountry(doc, code)) continue;
      const bucket = buckets.get(code);
      if (bucket.seen.has(dedupeKey)) continue;
      bucket.seen.add(dedupeKey);
      bucket.all.push(doc);
      if (conflictFlag) bucket.conflict.push(doc);
    }
  }

  const groups = selectedGroups.map((g) => {
    const isWatchGroup = g.id === 'conflict-watch' || g.id === 'geopolitical-watch';
    return {
      groupId: g.id,
      title: g.title,
      source: g.source,
      vintage: g.vintage,
      ...(g.reportingPeriod ? { reportingPeriod: g.reportingPeriod } : {}),
      countries: g.countries.map((c) => {
        const bucket = buckets.get(c.code) || { all: [], conflict: [] };
        const chosenList = isWatchGroup && bucket.conflict.length > 0 ? bucket.conflict : bucket.all;
        const previewArticles = chosenList.slice(0, safePerCountry).map(formatPreviewArticle);
        const latestAt = bucket.all[0]?.publishedAt ? new Date(bucket.all[0].publishedAt).toISOString() : null;

        // Safe conflict status — NEVER hardcode WAR_ACTIVE = true!
        let conflictStatus;
        if (isWatchGroup) {
          conflictStatus = bucket.conflict.length > 0
            ? 'RECENT_CONFLICT_COVERAGE'
            : 'NO_RECENT_CONFLICT_COVERAGE';
        }

        return {
          ...c,
          articleCount: bucket.all.length,
          conflictArticleCount: bucket.conflict.length,
          latestArticleAt: latestAt,
          feedState: bucket.all.length > 0 ? 'HAS_RECENT_ARTICLES' : 'NO_RECENT_ARTICLES',
          ...(isWatchGroup ? { monitoringStatus: 'WATCHLIST', conflictStatus } : {}),
          articles: previewArticles
        };
      })
    };
  });

  const payload = {
    success: true,
    sourceStatus: 'CONNECTED',
    windowHours: safeWindowHours,
    perCountry: safePerCountry,
    totalUniqueCountries: PRIORITY_COUNTRY_CODES.length,
    metadata: PRIORITY_DATA_METADATA,
    generatedAt: new Date().toISOString(),
    groups
  };

  if (feedCache.size >= 50) {
    const oldest = feedCache.keys().next().value;
    if (oldest !== undefined) feedCache.delete(oldest);
  }
  feedCache.set(cacheKey, { ts: Date.now(), payload });
  return payload;
}
