import { env } from '../config/env.js';
import { countries } from '../data/countries.js';
import { normalizeArticleRecord } from '../services/normalizer.js';
import { NewsProviderInterface } from './providerInterface.js';
import { classifyProviderHttpError, ProviderError, RESPONSE_STATES } from './providerStates.js';

const WIKI_URI_OVERRIDES = {
  US: 'http://en.wikipedia.org/wiki/United_States',
  GB: 'http://en.wikipedia.org/wiki/United_Kingdom',
  KR: 'http://en.wikipedia.org/wiki/South_Korea',
  KP: 'http://en.wikipedia.org/wiki/North_Korea',
  RU: 'http://en.wikipedia.org/wiki/Russia',
  AE: 'http://en.wikipedia.org/wiki/United_Arab_Emirates',
  TW: 'http://en.wikipedia.org/wiki/Taiwan',
  VN: 'http://en.wikipedia.org/wiki/Vietnam',
  CZ: 'http://en.wikipedia.org/wiki/Czech_Republic',
  TR: 'http://en.wikipedia.org/wiki/Turkey'
};

export function countryToWikiLocationUri(country) {
  if (!country || country.code === 'ALL') return undefined;
  if (WIKI_URI_OVERRIDES[country.code]) return WIKI_URI_OVERRIDES[country.code];
  const slug = String(country.name || '').trim().replace(/\s+/g, '_');
  return slug ? `http://en.wikipedia.org/wiki/${slug}` : undefined;
}

function matchCountryCodeByName(name) {
  if (!name) return undefined;
  const lower = String(name).trim().toLowerCase();
  const match = countries.find((c) => c.name.toLowerCase() === lower || (c.aliases || []).some((a) => a.toLowerCase() === lower));
  return match?.code;
}

export const eventRegistryProviderMeta = {
  providerId: 'eventregistry',
  name: 'NewsAPI.ai (Event Registry)',
  kind: 'aggregator_api',
  docsUrl: 'https://newsapi.ai/documentation',
  dailyLimit: 0,
  supportsHistorical: true,
  archiveStartDate: '2014-01-01',
  supportsEventSearch: true,
  notes: 'Full historical archive since 2014 with dedicated article search (/article/getArticles) and clustered event occurrence search (/event/getEvents). Requires NEWSAPI_AI_API_KEY and token quota.'
};

export class EventRegistryProvider extends NewsProviderInterface {
  constructor() {
    super(eventRegistryProviderMeta);
  }

  isConfigured() {
    return Boolean(env.newsApiAiKey);
  }

  async postJson(endpoint, body) {
    if (!this.isConfigured()) {
      throw new ProviderError({
        state: RESPONSE_STATES.AUTHENTICATION_ERROR,
        statusCode: 401,
        providerId: this.providerId,
        providerName: this.name,
        message: 'NEWSAPI_AI_API_KEY is not configured on the server.'
      });
    }

    let response;
    try {
      response = await fetch(`https://eventregistry.org/api/v1/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ ...body, apiKey: env.newsApiAiKey }),
        signal: AbortSignal.timeout(12000)
      });
    } catch (err) {
      throw new ProviderError({
        state: RESPONSE_STATES.PROVIDER_UNAVAILABLE,
        statusCode: 503,
        providerId: this.providerId,
        providerName: this.name,
        message: `NewsAPI.ai connection failed: ${err.message}`
      });
    }

    const rawText = await response.text();
    let payload = {};
    try { payload = JSON.parse(rawText); } catch { payload = {}; }

    if (!response.ok || payload?.error) {
      throw classifyProviderHttpError({
        providerId: this.providerId,
        providerName: this.name,
        status: response.ok ? 403 : response.status,
        payload: payload?.error ? { message: payload.error } : payload,
        rawText
      });
    }

    return payload;
  }

  normalizeEventRegistryArticle(item, { country, category, eventOccurredAt, eventUri } = {}) {
    const pubIso = item.dateTimePub || item.dateTime || (item.date ? `${item.date}T${item.time || '00:00:00'}Z` : null);
    const publisherCountryName = item.source?.location?.country?.label?.eng || item.source?.location?.label?.eng;
    const publisherCountryCode = matchCountryCodeByName(publisherCountryName);
    const locCountryName = item.location?.country?.label?.eng;
    const locCountryCode = matchCountryCodeByName(locCountryName) || (country?.code !== 'ALL' ? country?.code : undefined);

    const normalized = normalizeArticleRecord({
      providerId: this.providerId,
      providerName: this.name,
      providerArticleId: item.uri,
      title: item.title,
      url: item.url,
      excerpt: item.body ? String(item.body).slice(0, 480) : item.title,
      content: item.body ? String(item.body).slice(0, 1200) : item.title,
      imageUrl: item.image,
      publishedAt: pubIso,
      author: item.authors?.[0]?.name || item.source?.title,
      rawCategories: [...(item.categories || []).map((c) => c.label?.split('/').pop()), category],
      defaultCategory: category && category !== 'All' ? category : 'World',
      publisherName: item.source?.title || item.source?.uri || 'Global Publisher',
      publisherCountry: publisherCountryCode,
      explicitCountryCode: locCountryCode,
      language: item.lang === 'eng' ? 'en' : item.lang,
      keywords: (item.concepts || []).slice(0, 6).map((c) => c.label?.eng).filter(Boolean),
      explicitEventDate: eventOccurredAt
    });

    if (!normalized) return null;

    if (item.location?.label?.eng || locCountryName) {
      normalized.incidentLocation = normalized.incidentLocation || {
        city: item.location?.type === 'place' ? item.location?.label?.eng : undefined,
        countryCode: locCountryCode,
        countryName: locCountryName || country?.name
      };
    }

    normalized.eventUri = eventUri || item.eventUri || undefined;
    normalized.rightsAndRetentionMetadata = {
      provider: this.name,
      attributionRequired: true,
      maxExcerptStored: true
    };
    return normalized;
  }

  async fetchArticles({ country, startIso, endIso, query, category = 'All', language = 'en', scope = 'all', page = 1, count = 20 } = {}) {
    const locationUri = countryToWikiLocationUri(country);
    const body = {
      action: 'getArticles',
      resultType: 'articles',
      ...(language && language !== 'all' ? { lang: language === 'en' ? 'eng' : language } : {}),
      dataType: ['news'],
      articlesPage: page,
      articlesCount: Math.min(50, count),
      articlesSortBy: 'date',
      articlesSortByAsc: false,
      articlesArticleBodyLen: 600,
      includeArticleLocation: true,
      includeArticleConcepts: true,
      includeArticleCategories: true,
      includeSourceLocation: true,
      isDuplicateFilter: 'skipDuplicates'
    };

    if (startIso) body.dateStart = startIso;
    if (endIso) body.dateEnd = endIso;
    if (query) body.keyword = query;
    else if (category && category !== 'All') body.keyword = category;

    if (locationUri) {
      if (scope === 'published_in') body.sourceLocationUri = locationUri;
      else body.locationUri = locationUri;
    }

    const payload = await this.postJson('article/getArticles', body);
    const results = payload?.articles?.results || [];
    const totalResults = payload?.articles?.totalResults || results.length;

    const articles = results
      .map((item) => this.normalizeEventRegistryArticle(item, { country, category }))
      .filter(Boolean);

    return { articles, totalResults };
  }

  async fetchEvents({ country, startIso, endIso, query, category = 'All', page = 1, count = 10 } = {}) {
    const locationUri = countryToWikiLocationUri(country);
    const body = {
      resultType: 'events',
      lang: 'eng',
      eventsPage: page,
      eventsCount: Math.min(20, count),
      eventsSortBy: 'rel',
      includeEventLocation: true,
      includeEventSummary: true,
      includeEventConcepts: true,
      includeEventCategories: true
    };

    if (startIso) body.dateStart = startIso;
    if (endIso) body.dateEnd = endIso;
    if (query) body.keyword = query;
    else if (category && category !== 'All') body.keyword = category;
    if (locationUri) body.locationUri = locationUri;

    const payload = await this.postJson('event/getEvents', body);
    const rawEvents = payload?.events?.results || [];
    const normalizedEvents = [];
    const clusteredArticles = [];

    for (const ev of rawEvents) {
      const eventDate = ev.eventDate ? new Date(`${ev.eventDate}T12:00:00Z`) : null;
      if (!eventDate || Number.isNaN(eventDate.getTime())) continue;

      const locCountryName = ev.location?.country?.label?.eng;
      const locCountryCode = matchCountryCodeByName(locCountryName) || (country?.code !== 'ALL' ? country?.code : undefined);
      const eventObj = {
        eventUri: ev.uri,
        eventId: ev.uri,
        title: ev.title?.eng || Object.values(ev.title || {})[0] || 'Untitled Event',
        summary: ev.summary?.eng || Object.values(ev.summary || {})[0] || '',
        eventDate,
        eventOccurredAt: eventDate,
        eventDateConfidence: 'confirmed',
        eventLocation: {
          city: ev.location?.label?.eng,
          countryCode: locCountryCode,
          countryName: locCountryName || country?.name
        },
        countryCodes: locCountryCode ? [locCountryCode] : [],
        category: category && category !== 'All' ? category : 'World',
        articleCount: ev.totalArticleCount || ev.articlesCount || 0,
        concepts: (ev.concepts || []).slice(0, 8).map((c) => c.label?.eng).filter(Boolean),
        providerId: this.providerId,
        lastSyncedAt: new Date()
      };
      normalizedEvents.push(eventObj);

      // Fetch representative reporting articles for top 3 events so Events & Incidents displays real attributed articles
      if (normalizedEvents.length <= 3) {
        try {
          const artPayload = await this.postJson('article/getArticles', {
            action: 'getArticles',
            resultType: 'articles',
            eventUri: ev.uri,
            lang: 'eng',
            articlesCount: 4,
            articlesSortBy: 'sourceImportance',
            articlesArticleBodyLen: 600,
            includeArticleLocation: true,
            includeSourceLocation: true
          });
          const evArticles = (artPayload?.articles?.results || [])
            .map((item) => this.normalizeEventRegistryArticle(item, {
              country,
              category: eventObj.category,
              eventOccurredAt: eventDate,
              eventUri: ev.uri
            }))
            .filter(Boolean);
          clusteredArticles.push(...evArticles);
        } catch {
          // Non-fatal if per-event article fetch fails
        }
      }
    }

    return {
      events: normalizedEvents,
      articles: clusteredArticles,
      totalResults: payload?.events?.totalResults || normalizedEvents.length
    };
  }

  /**
   * Poll NewsAPI.ai minuteStreamArticles using persisted cursors
   * (`recentActivityArticlesNewsUpdatesAfterUri` & `recentActivityArticlesBlogUpdatesAfterUri`).
   */
  async fetchMinuteStream({ newsUpdatesAfterUri, blogUpdatesAfterUri, updatesAfterMinsAgo = 5, count = 50, lang = 'eng' } = {}) {
    const body = {
      lang,
      dataType: ['news'],
      recentActivityArticlesMaxArticleCount: Math.min(100, Math.max(1, Number(count) || 50)),
      includeArticleLocation: true,
      includeArticleConcepts: true,
      includeArticleCategories: true,
      includeSourceLocation: true,
      articleBodyLen: 600
    };

    if (newsUpdatesAfterUri) {
      body.recentActivityArticlesNewsUpdatesAfterUri = newsUpdatesAfterUri;
    }
    if (blogUpdatesAfterUri) {
      body.recentActivityArticlesBlogUpdatesAfterUri = blogUpdatesAfterUri;
    }
    if (!newsUpdatesAfterUri && !blogUpdatesAfterUri) {
      body.recentActivityArticlesUpdatesAfterMinsAgo = Math.min(240, Math.max(1, Number(updatesAfterMinsAgo) || 5));
    }

    const payload = await this.postJson('minuteStreamArticles', body);
    const activity = payload?.recentActivityArticles?.activity || [];
    const newestUri = payload?.recentActivityArticles?.newestUri || {};

    const articles = activity
      .map((item) => this.normalizeEventRegistryArticle(item, { category: 'World' }))
      .filter(Boolean);

    return {
      articles,
      newestUri: {
        news: newestUri.news || newsUpdatesAfterUri || '',
        blog: newestUri.blog || blogUpdatesAfterUri || ''
      },
      totalActivity: activity.length
    };
  }

  /**
   * Poll NewsAPI.ai minuteStreamEvents for emerging clustered events with cursor persistence.
   */
  async fetchMinuteStreamEvents({ updatesAfterMinsAgo = 15, count = 25, lang = 'eng' } = {}) {
    const body = {
      lang,
      recentActivityEventsMaxEventCount: Math.min(50, Math.max(1, Number(count) || 25)),
      recentActivityEventsUpdatesAfterMinsAgo: Math.min(240, Math.max(1, Number(updatesAfterMinsAgo) || 15)),
      includeEventLocation: true,
      includeEventSummary: true,
      includeEventConcepts: true
    };
    const payload = await this.postJson('minuteStreamEvents', body);
    const activity = payload?.recentActivityEvents?.activity || [];
    const events = [];
    for (const ev of activity) {
      const eventDate = ev.eventDate ? new Date(`${ev.eventDate}T12:00:00Z`) : null;
      if (!eventDate || Number.isNaN(eventDate.getTime())) continue;
      const locCountryName = ev.location?.country?.label?.eng;
      const locCountryCode = matchCountryCodeByName(locCountryName);
      events.push({
        eventUri: ev.uri,
        eventId: ev.uri,
        title: ev.title?.eng || Object.values(ev.title || {})[0] || 'Untitled Event',
        summary: ev.summary?.eng || Object.values(ev.summary || {})[0] || '',
        eventDate,
        eventOccurredAt: eventDate,
        eventDateConfidence: 'confirmed',
        eventLocation: {
          city: ev.location?.label?.eng,
          countryCode: locCountryCode,
          countryName: locCountryName
        },
        countryCodes: locCountryCode ? [locCountryCode] : [],
        category: 'World',
        articleCount: ev.totalArticleCount || ev.articlesCount || 0,
        concepts: (ev.concepts || []).slice(0, 8).map((c) => c.label?.eng).filter(Boolean),
        providerId: this.providerId,
        lastSyncedAt: new Date()
      });
    }
    return {
      events,
      newestUri: payload?.recentActivityEvents?.newestUri || {}
    };
  }

  /**
   * Retrieve NewsAPI.ai / Event Registry account token usage (`availableTokens`, `usedTokens`).
   */
  async fetchUsage() {
    const payload = await this.postJson('usage', {});
    return {
      availableTokens: typeof payload?.availableTokens === 'number' ? payload.availableTokens : null,
      usedTokens: typeof payload?.usedTokens === 'number' ? payload.usedTokens : null
    };
  }
}

export const eventRegistryProvider = new EventRegistryProvider();
